'use strict';
/* The review pass (teammates phase 5, version 2 in phase 5b): every few
   finished turns of a teammate, across its chats, a short separate call
   reads what was said and done since it last stopped and proposes up to five
   changes to its notes and open work. It never runs inside a chat's own
   session, which would put a turn in the transcript the person did not ask
   for, and it always runs on the teammate's own agent CLI with the person's
   own login, on the smallest model Conn can name for that CLI, at the lowest
   effort.

   Version 2 reads Conn's mirror (recall/mirror.js) by a cursor per chat,
   the id of the last record reviewed. A pass collects every record after
   the cursors, oldest first across the teammate's chats, cuts it into
   chunks of at most 24,000 characters and sends at most three; whatever is
   left stays after the cursor for the next pass. The cursor only advances
   over what was sent, so a turn is never skipped (phase 5 dropped the
   oldest beyond 24k for good). Tool output goes in trimmed and fenced.

   Before a pass the reviewer asks how full the person's plan is, where Conn
   can know it (Claude, Codex). At or above the setting (90% by default) the
   pass is skipped: the cursor stays, and it retries after that window
   resets or at the next due moment, whichever is later.

   One pass at a time per Conn process, in a queue of at most ten teammates.
   A due pass waits until the chat that ended the last turn has been idle
   twenty seconds, so it never competes with a turn and its line lands after
   the reply; with fewer turns than the setting but at least two waiting, it
   runs fifteen minutes after the last turn. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const M = require('../shared/memory');
const X = require('../shared/recall-text');

const RUN_MS = 3 * 60 * 1000;
const LATE_MS = 15 * 60 * 1000;
const CALLS = 3;
const SHOWN_SEARCHABLE = 30;
const ALL_GAP_MS = 60 * 1000;

// A record id "17.3" in order: turn, then position.
const recKey = (id) => {
  const [t, s] = String(id || '0.0').split('.').map(Number);
  return [t || 0, s || 0];
};
const after = (r, cursor) => {
  if (!cursor) return true;
  const [t, s] = recKey(cursor);
  return r.turn > t || (r.turn === t && r.seq > s);
};

function createReviewer({
  memory,
  mirror = null,     // recall/mirror.js: chats(teammate), records(teammate, head), list(teammate)
  chatInfo,          // (chat) => { mate, provider, model, session, head } | null
  mateInfo = null,   // (teammate) => { mate, provider, model } | null, for a pass with no chat
  runners = {},      // { claude, codex, acp } (provider, opts) => Promise<text>
  planUsage = async () => null, // (provider) => { windows: [{ label, usedPercent, resetsAt }] } | null
  pauseAt = () => 90,           // the setting, or 0 for never
  onUsage = () => {},           // ({ teammate, provider, models }) for the ledger
  log = () => {},
  emit = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = Date.now,
  readThread = null,  // phase 5's reader, unused by version 2, kept for callers
} = {}) {
  const turns = new Map();     // teammate -> finished turns since the last pass
  const lastChat = new Map();  // teammate -> the chat that ended the last turn
  const timers = new Map();    // teammate -> due timer
  const paused = new Map();    // teammate -> { why, resetsAt, until }
  const queue = [];            // { teammate, chat, requested, flush, resolve }
  let running = null;

  const every = () => {
    const n = Number(memory.settings().every);
    return Number.isFinite(n) ? Math.min(M.LIMITS.everyMax, Math.max(M.LIMITS.everyMin, Math.round(n))) : M.LIMITS.every;
  };

  // Whether this teammate has reviews on: memory on, and Learn from chats on.
  const enabled = (mate) => !!mate && memory.isOn(mate) && mate.review !== false;

  function schedule(teammate) {
    clearTimer(timers.get(teammate));
    timers.delete(teammate);
    const n = turns.get(teammate) || 0;
    const ms = n >= every() ? M.LIMITS.idleMs : n >= 2 ? LATE_MS : 0;
    if (!ms) return;
    timers.set(teammate, setTimer(() => {
      timers.delete(teammate);
      enqueue({ teammate, chat: lastChat.get(teammate) || null, requested: false });
    }, ms));
  }

  /* A turn in a chat finished and did not fail or stop. Counted for the
     chat's teammate, across all its chats. */
  function turnEnded({ chat } = {}) {
    if (!chat) return;
    const info = chatInfo(chat);
    if (!enabled(info?.mate)) return;
    const id = info.mate.id;
    turns.set(id, (turns.get(id) || 0) + 1);
    lastChat.set(id, chat);
    schedule(id);
  }

  // A turn started in a chat: a pass waiting for its teammate to go idle
  // waits for this turn to end instead.
  function busy(chat) {
    const info = chatInfo(chat);
    const id = info?.mate?.id;
    if (!id) return;
    clearTimer(timers.get(id));
    timers.delete(id);
  }

  function forget(chat) {
    const info = chatInfo(chat);
    if (info?.mate?.id && lastChat.get(info.mate.id) === chat) lastChat.delete(info.mate.id);
  }

  function enqueue(job) {
    return new Promise((resolve) => {
      if (queue.some((q) => q.teammate === job.teammate) || running?.teammate === job.teammate) {
        resolve({ error: 'A review for this teammate is already under way.' });
        return;
      }
      queue.push({ ...job, resolve });
      while (queue.length > M.LIMITS.queue) queue.shift().resolve({ error: 'Too many reviews were waiting; this one was dropped.' });
      pump();
    });
  }

  /* Review now, whatever the count: the palette's Review this chat for
     memories and the Profile's Review recent chats. */
  function reviewNow(chat, { session = null } = {}) {
    const info = chatInfo(chat, { session });
    if (!info?.mate) return Promise.resolve({ error: 'Only a teammate\'s chat can be reviewed for memories.' });
    if (!memory.isOn(info.mate)) return Promise.resolve({ error: `Memory is off for ${info.mate.name}. Turn it on in Settings › Teammates or the teammate's editor.` });
    busy(chat);
    return enqueue({ teammate: info.mate.id, chat, requested: true });
  }

  /* The flush before a compaction or rollover (section 8.3): a pass of this
     teammate at once, whatever the count. Resolves when it ran or was
     skipped; the caller waits at most two minutes. */
  function flush({ chat = null, teammate = null } = {}) {
    const info = chat ? chatInfo(chat) : null;
    const id = teammate || info?.mate?.id;
    const mate = info?.mate || (id && mateInfo?.(id)?.mate) || null;
    if (!enabled(mate)) return Promise.resolve({ skipped: 'off' });
    clearTimer(timers.get(id));
    timers.delete(id);
    if (running?.teammate === id) return new Promise((r) => { const t = running; const prev = t.resolve; t.resolve = (o) => { prev(o); r(o); }; });
    return enqueue({ teammate: id, chat: chat || lastChat.get(id) || null, requested: true, flush: true });
  }

  /* Review all past chats: every cursor walked back to the start, then
     passes of three calls, one a minute, until nothing is left or a pass is
     skipped for the plan. `dry` answers what it would read. */
  async function reviewAll(teammate, { dry = false } = {}) {
    const info = mateInfo?.(teammate);
    if (!info?.mate) return { error: 'No such teammate.' };
    if (dry) {
      const items = pending(teammate, { fromStart: true });
      const chunks = M.reviewChunks(items, { calls: 1000 });
      const turnsN = new Set(items.map((i) => `${i.head}/${i.rec.turn}`)).size;
      return { turns: turnsN, calls: chunks.length, model: modelLabel(info.provider) };
    }
    memory.clearCursors(teammate);
    (async () => {
      for (let i = 0; i < 1000; i++) {
        const res = await enqueue({ teammate, chat: null, requested: true, all: true });
        if (res.skipped || res.error || res.nothing || !res.more) break;
        await new Promise((r) => setTimer(r, ALL_GAP_MS));
      }
    })().catch(() => {});
    return { started: true };
  }

  const modelLabel = (provider) => (provider === 'claude' ? 'Claude Haiku' : provider === 'codex' ? 'the smallest ChatGPT model' : 'the teammate\'s own model');

  async function pump() {
    if (running || !queue.length) return;
    running = queue.shift();
    const job = running;
    let out;
    try {
      out = await pass(job);
    } catch (e) {
      out = { error: e?.message || String(e) };
    }
    if (out.error) log(`[conn] memory review: ${out.error}`);
    running = null;
    job.resolve(out);
    pump();
  }

  /* The records after each chat's cursor, oldest first across the
     teammate's chats. A chat with no cursor yet starts after its backfilled
     turns, so the upgrade does not review everything (and pay for it);
     Review all past chats starts from the top. */
  function pending(teammate, { fromStart = false } = {}) {
    if (!mirror) return [];
    const cursors = fromStart ? {} : memory.cursors(teammate);
    const out = [];
    for (const c of mirror.chats(teammate)) {
      const cur = cursors[c.head]?.rec ?? (fromStart ? null : (c.pre ? `${c.pre}.9999` : null));
      // A chat reviewed to its last turn is not read at all: a heavy history
      // has thousands, and the Profile asks how far behind the review is.
      if (cur && recKey(cur)[0] >= c.turns) continue;
      for (const r of mirror.records(teammate, c.head)) if (after(r, cur)) out.push({ head: c.head, rec: r });
    }
    return out.sort((a, b) => (a.rec.at || 0) - (b.rec.at || 0));
  }

  // How many finished turns are waiting for the review, for the Profile.
  function behind(teammate) {
    return new Set(pending(teammate).map((i) => `${i.head}/${i.rec.turn}`)).size;
  }

  /* Whether the person's plan is too full for a pass now. Only Claude and
     Codex say; an ACP agent is never skipped for this. */
  async function tooFull(provider) {
    const at = Number(pauseAt());
    if (!at || (provider !== 'claude' && provider !== 'codex')) return null;
    let plan = null;
    try { plan = await planUsage(provider); } catch {}
    const full = (plan?.windows || []).filter((w) => Number(w.usedPercent) >= at).sort((a, b) => b.usedPercent - a.usedPercent)[0];
    if (!full) return null;
    return { why: `${provider === 'claude' ? 'Claude' : 'ChatGPT'}'s ${String(full.label || 'plan').toLowerCase()} limit is ${Math.round(full.usedPercent)}% used`, resetsAt: full.resetsAt || null, percent: full.usedPercent };
  }

  /* One pass for a teammate: up to three calls over what is after the
     cursors, each proposal through the same checks as remember. */
  async function pass(job) {
    const info = job.chat ? chatInfo(job.chat) : null;
    const base = info?.mate ? info : mateInfo?.(job.teammate);
    if (!base?.mate) return { error: 'the teammate is gone' };
    const { mate } = base;
    const provider = base.provider || mate.provider;
    const hold = paused.get(mate.id);
    if (hold && !job.flush && !job.requested && hold.until > now()) return { skipped: 'plan', ...hold };
    const full = await tooFull(provider);
    if (full) {
      const until = Math.max(now() + 60 * 1000, full.resetsAt ? Date.parse(full.resetsAt) || 0 : 0);
      paused.set(mate.id, { ...full, until });
      emit('paused', { teammate: mate.id, ...full });
      return { skipped: 'plan', ...full };
    }
    if (paused.delete(mate.id)) emit('paused', { teammate: mate.id, why: null });

    const items = pending(mate.id, { fromStart: false });
    turns.set(mate.id, 0);
    if (!items.length) return { saved: 0, nothing: true };
    const titles = (head) => mirror?.list(mate.id).chats[head]?.title || '';
    const chunks = M.reviewChunks(items, { calls: CALLS, titleOf: titles });
    if (!chunks.length) return { saved: 0, nothing: true };
    const runner = runners[provider === 'claude' ? 'claude' : provider === 'codex' ? 'codex' : 'acp'];
    if (!runner) return { error: `no review runner for ${provider}` };

    const ids = [];
    let lastHead = null;
    let lastRec = null;
    let sent = 0;
    for (const chunk of chunks) {
      const notes = memory.list(mate.id);
      const essential = notes.filter((m) => m.tier === 'essential' && !m.archived);
      const searchable = notes.filter((m) => !(m.tier === 'essential' && !m.archived));
      const near = searchable.length > SHOWN_SEARCHABLE
        ? X.memoryIndex(searchable.map((m) => ({ id: m.id, text: m.text }))).search(chunk.text, SHOWN_SEARCHABLE).map((h) => searchable.find((m) => m.id === h.id))
        : searchable;
      const work = memory.work(mate.id).filter((w) => w.state === 'open');
      const { system, prompt } = M.reviewPrompt({ me: mate, memories: [...essential, ...near], work, chat: chunk.text, now: now() });
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-review-'));
      let text;
      try {
        text = await withTimeout(Promise.resolve(runner(provider, {
          cwd: tmp, model: base.model, system, prompt, mate,
          onUsage: (models) => onUsage({ teammate: mate.id, provider, models }),
        })), RUN_MS);
      } catch (e) {
        // Codex's own app-server said the plan is too full: the cursor stays.
        if (e?.code === 'PLAN_FULL') {
          const hold = { why: e.message, resetsAt: e.resetsAt || null };
          paused.set(mate.id, { ...hold, until: Math.max(now() + 60 * 1000, hold.resetsAt ? Date.parse(hold.resetsAt) || 0 : 0) });
          emit('paused', { teammate: mate.id, ...hold });
          return { skipped: 'plan', ...hold, saved: ids.length };
        }
        throw e;
      } finally {
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      }
      if (text && typeof text === 'object') {
        if (text.models) onUsage({ teammate: mate.id, provider, models: text.models });
        text = text.text;
      }
      // The cursor advances over what was sent, whatever the answer.
      memory.setCursors(mate.id, chunk.upTo);
      sent += 1;
      const parsed = M.parseReview(text);
      if (!parsed) { log('[conn] memory review: the review gave no answer Conn could read'); continue; }
      const heads = Object.keys(chunk.last);
      lastHead = heads[heads.length - 1] || lastHead;
      lastRec = chunk.last[lastHead] || lastRec;
      ids.push(...apply(mate, parsed, { head: lastHead, rec: lastRec, chat: job.chat }));
    }
    const left = pending(mate.id).length;
    // The line lands after the last turn the pass read in that chat.
    if (ids.length) memory.changed(mate.id, ids, { chat: job.chat, head: lastHead, turn: lastRec?.turn ?? null, review: true });
    emit('reviewed', { chat: job.chat, teammate: mate.id, saved: ids.length, head: lastHead, turn: lastRec?.turn ?? null });
    return { saved: ids.length, nothing: !ids.length, teammate: mate.id, calls: sent, more: left > 0 };
  }

  /* A parsed answer applied: every entry through the same checks as the
     tools (secrets, duplicates, the cap, the essential budget, the person's
     lock). Answers the ids it changed. */
  function apply(mate, parsed, { head, rec, chat }) {
    const by = { kind: 'review', chat: chat || null, session: rec?.session || null, item: rec ? `${head}/${rec.id}` : null };
    const ids = [];
    for (const a of parsed.add) {
      const res = memory.add({ teammate: mate.id, text: a.text, essential: a.essential, until: a.until || undefined, source: { ...by, origin: null } });
      if (res.memory) ids.push(res.memory.id);
    }
    const mine = new Map(memory.list(mate.id).map((m) => [m.id, m]));
    for (const r of parsed.replace) {
      const m = mine.get(r.id);
      if (!m || m.locked === 'person') continue;
      const res = memory.update(r.id, { text: r.text }, by, { teammate: mate.id });
      if (res.memory) ids.push(r.id);
    }
    for (const e of parsed.end) {
      const m = mine.get(e.id);
      if (!m) continue;
      const res = memory.update(e.id, { until: e.on }, by, { teammate: mate.id });
      if (res.memory) ids.push(e.id);
    }
    for (const t of parsed.work.add) {
      const res = memory.workDo(mate.id, 'add', { text: t, source: by });
      if (res.item) ids.push(res.item.id);
    }
    for (const id of parsed.work.done) {
      const res = memory.workDo(mate.id, 'done', { id, source: by });
      if (res.item) ids.push(res.item.id);
    }
    return ids;
  }

  return {
    turnEnded, busy, forget, reviewNow, flush, reviewAll, behind,
    pausedOf: (teammate) => {
      const p = paused.get(teammate);
      return p && p.until > now() ? { why: p.why, resetsAt: p.resetsAt } : null;
    },
    // For the fast check and a test: what is counted and waiting.
    state: () => ({ turns: Object.fromEntries(turns), due: [...timers.keys()], queued: queue.map((q) => q.teammate), running: running?.teammate || null }),
  };
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error('the review took too long')), ms); }),
  ]);
}

// ------------------------------------------------------------ runners

/* The person's own cleanupPeriodDays, from ~/.claude/settings.json, or
   null. The runner reads none of the person's settings (settingSources is
   empty), so without this a CLI that sweeps old transcripts at start would
   sweep at its default 30 days during every review, even for someone who
   set 365. Passing their own value keeps their choice and changes nothing
   else; Conn never writes the file. */
function cleanupDays(home = os.homedir()) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).cleanupPeriodDays;
    return Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null;
  } catch {
    return null;
  }
}

/* Claude: a one-shot query on the same SDK and binary as a chat, with no
   tools, no MCP servers, nothing read from the folder (no CLAUDE.md, hooks,
   skills or plugins) and nothing written to ~/.claude/projects. Haiku first,
   at the lowest effort when the model list says Haiku takes one; if the
   account or a proxy refuses it, the chat's own model, once, logged. Its
   usage goes to `onUsage` for the ledger. */
function claudeRunner({ sdk, binary, env, log = () => {}, effortOf = () => null, home = () => os.homedir() }) {
  let fellBack = false;
  async function once({ cwd, model, system, prompt, onUsage = () => {} }) {
    const days = cleanupDays(home());
    const effort = effortOf(model || 'haiku');
    const q = (await sdk()).query({
      prompt,
      options: {
        cwd,
        systemPrompt: system,
        tools: [],
        mcpServers: {},
        settingSources: [],
        ...(days && { settings: { cleanupPeriodDays: days } }),
        persistSession: false,
        maxTurns: 1,
        canUseTool: async () => ({ behavior: 'deny', message: 'A memory review uses no tools.' }),
        env: env(),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        pathToClaudeCodeExecutable: binary(),
      },
    });
    let text = '';
    let failed = null;
    for await (const m of q) {
      if (m?.type === 'assistant') {
        const said = (m.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
        if (said) text = said;
      }
      if (m?.type === 'result') {
        if (m.modelUsage) {
          const models = {};
          for (const [k, u] of Object.entries(m.modelUsage)) models[k] = { ...u, costUSD: u.costUSD ?? 0 };
          // One model's reported cost stands for the call when it is the only one.
          const keys = Object.keys(models);
          if (keys.length === 1 && Number(m.total_cost_usd) > 0 && !models[keys[0]].costUSD) models[keys[0]].costUSD = Number(m.total_cost_usd);
          onUsage(models);
        }
        if (m.is_error || (m.subtype && m.subtype !== 'success')) failed = m.result || m.subtype || 'the review failed';
        else if (typeof m.result === 'string' && m.result) text = m.result;
      }
    }
    if (failed) throw new Error(String(failed));
    return text;
  }
  const run = async (_provider, opts) => {
    if (!binary()) throw new Error('no claude on your PATH');
    if (!fellBack) {
      try { return await once({ ...opts, model: 'haiku' }); } catch (e) {
        log(`[conn] memory review: haiku refused (${e.message}); using the chat's model`);
        fellBack = true;
      }
    }
    return once(opts);
  };
  run.fellBack = () => fellBack;
  return run;
}

/* Codex: a second app-server with an ephemeral, read-only thread that asks
   nothing and has no conn MCP server, then one turn. The smallest model
   model/list offers (an id ending -mini), else the teammate's own, always at
   the lowest effort it lists (minimal, else low). Before the thread starts
   it reads the account's rate limits on its own app-server and refuses
   (code PLAN_FULL) when a window is at or past `pauseAt`. */
function codexRunner({ AppServer, binary, models = () => [], client, pauseAt = () => 0 }) {
  const list = () => (models() || []);
  const smallest = (fallback) => {
    const ids = list().map((m) => m.value || m.id).filter(Boolean);
    return ids.find((id) => /-mini$/.test(id)) || ids.find((id) => /mini/.test(id)) || fallback || null;
  };
  const lowest = (model) => {
    const m = list().find((x) => (x.value || x.id) === model);
    const levels = (m?.effortLevels || m?.supportedReasoningEfforts || []).map((e) => (typeof e === 'string' ? e : e?.reasoningEffort || e?.value)).filter(Boolean);
    return levels.includes('minimal') ? 'minimal' : 'low';
  };
  return async (_provider, { cwd, model, system, prompt, onUsage = () => {} }) => {
    const bin = binary();
    if (!bin) throw new Error('no codex on your PATH');
    const rpc = new AppServer({ bin, cwd });
    try {
      let text = '';
      let done;
      const finished = new Promise((resolve, reject) => { done = { resolve, reject }; });
      const use = smallest(model);
      rpc.on('notification', (method, p) => {
        if (method === 'item/completed' && p?.item?.type === 'agentMessage' && p.item.text) text = p.item.text;
        if (method === 'thread/tokenUsage/updated' && p?.tokenUsage?.total) {
          const u = p.tokenUsage.total;
          onUsage({
            [use || model || 'codex']: {
              inputTokens: Math.max(0, (u.inputTokens || 0) - (u.cachedInputTokens || 0)), outputTokens: u.outputTokens || 0,
              cacheReadInputTokens: u.cachedInputTokens || 0, cacheCreationInputTokens: 0, costUSD: 0,
            },
          });
        }
        if (method === 'turn/completed') {
          if (p?.turn?.status === 'failed') done.reject(new Error(p.turn?.error?.message || 'the review turn failed'));
          else done.resolve();
        }
      });
      // Nothing is approved: a review has no business running anything.
      rpc.on('request', (_m, _p, respond) => respond({ decision: 'decline' }));
      rpc.on('closed', (why) => done.reject(new Error(String(why || 'codex closed'))));
      await rpc.start({ clientInfo: client });
      const at = Number(pauseAt());
      if (at) {
        const limits = await rpc.request('account/rateLimits/read', {}).catch(() => null);
        const r = limits?.rateLimits || limits;
        const full = ['primary', 'secondary'].map((k) => r?.[k]).filter(Boolean).find((w) => Number(w.usedPercent ?? w.used_percent) >= at);
        if (full) {
          const err = new Error(`ChatGPT's plan is ${Math.round(Number(full.usedPercent ?? full.used_percent))}% used`);
          err.code = 'PLAN_FULL';
          err.resetsAt = full.resetsAt ? new Date(Number(full.resetsAt) * 1000).toISOString() : null;
          throw err;
        }
      }
      const effort = lowest(use || model);
      const res = await rpc.request('thread/start', {
        cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, developerInstructions: system, ...(use ? { model: use } : {}),
      });
      const threadId = res?.thread?.id;
      if (!threadId) throw new Error('codex started no thread');
      await rpc.request('turn/start', { threadId, input: [{ type: 'text', text: prompt }], ...(use ? { model: use } : {}), effort });
      await finished;
      return text;
    } finally {
      rpc.close();
    }
  };
}

/* Cursor, Grok, Copilot, OpenCode: a fresh ACP session on the same binary
   with no conn MCP server, in a temp dir, in plan mode, one prompt, then
   closed. Every tool it asks about is refused. Its session id is kept so
   Conn's rail and Sessions leave it out. These CLIs offer no small model
   Conn can name for every account, so it runs on the teammate's own. */
function acpRunner({ createSession, hide = () => {} }) {
  return (provider, { cwd, model, system, prompt }) => new Promise((resolve, reject) => {
    const s = createSession(provider, { cwd, model, mode: 'plan', bridgeEnv: {}, mcp: null, shared: [] });
    if (!s) { reject(new Error(`no ${provider} to run the review on`)); return; }
    let text = '';
    const end = (fn) => { try { s.stop(); } catch {} fn(); };
    s.on('ready', (r) => { if (r?.sessionId) hide(r.sessionId); });
    s.on('permission', (p) => { try { s.decide(p.id, 'deny'); } catch {} });
    s.on('message', (m) => {
      // Every text block, in order: parseReview takes the first JSON object.
      if (m?.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') text += m.event.delta.text;
      if (m?.type === 'result') {
        if (m.is_error) end(() => reject(new Error(m.turnError?.message || 'the review turn failed')));
        else end(() => resolve(text));
      }
    });
    s.on('error', (e) => end(() => reject(new Error(String(e?.message || e)))));
    s.start().then(() => {
      if (s.sessionId) hide(s.sessionId);
      s.send(`${system}\n\n${prompt}`);
    }).catch((e) => end(() => reject(e)));
  });
}

module.exports = { createReviewer, claudeRunner, codexRunner, acpRunner, withTimeout, cleanupDays };
