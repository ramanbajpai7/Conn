'use strict';
/* The review pass (teammates phase 5): every few finished turns in a
   teammate's chat, a short separate call reads the turns since the last
   review and proposes up to three notes. It never runs inside the chat's own
   session, which would put a turn in the transcript the person did not ask
   for, and it always runs on the teammate's own agent CLI with the person's
   own login, on the smallest model Conn can name for that CLI.

   One review at a time per Conn process, in a queue of at most ten (the
   oldest dropped). A due review waits until the chat has been idle twenty
   seconds, so it never competes with a turn and its line lands after the
   reply; a turn starting meanwhile puts it off until that turn ends.

   The runners take { cwd, model, system, prompt } and answer the reply's
   text. Each leaves nothing in the CLI's own history where the CLI allows
   it: Claude with persistSession false, codex on an ephemeral thread, and an
   ACP agent in a separate session Conn's own history views hide. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const M = require('../shared/memory');

const RUN_MS = 3 * 60 * 1000;

function createReviewer({
  memory,
  chatInfo,          // (chat) => { mate, provider, model, session } | null
  readThread,        // async (chat) => entries, as thread-read gives them
  runners = {},      // { claude, codex, acp } (provider, opts) => Promise<text>
  log = () => {},
  emit = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const turns = new Map();     // chat -> finished turns since the last review
  const due = new Set();       // chats with a review waiting for idle
  const timers = new Map();    // chat -> idle timer
  const queue = [];            // { chat, requested, resolve }
  let running = null;

  const every = () => {
    const n = Number(memory.settings().every);
    return Number.isFinite(n) ? Math.min(M.LIMITS.everyMax, Math.max(M.LIMITS.everyMin, Math.round(n))) : M.LIMITS.every;
  };

  // Whether this chat's teammate has reviews on: memory on, and Learn from
  // chats on for it (the default on every agent).
  function enabled(info) {
    return !!info?.mate && memory.isOn(info.mate) && info.mate.review !== false;
  }

  function idleLater(chat) {
    clearTimer(timers.get(chat));
    timers.set(chat, setTimer(() => {
      timers.delete(chat);
      if (!due.has(chat)) return;
      due.delete(chat);
      enqueue({ chat, requested: false });
    }, M.LIMITS.idleMs));
  }

  /* A turn in a chat finished and did not fail or stop. Counted for a
     teammate's chat with reviews on; the sixth (or the setting) makes a
     review due once the chat has been idle. */
  function turnEnded({ chat } = {}) {
    if (!chat) return;
    const info = chatInfo(chat);
    if (!enabled(info)) return;
    const n = (turns.get(chat) || 0) + 1;
    turns.set(chat, n);
    if (n >= every()) due.add(chat);
    if (due.has(chat)) idleLater(chat);
  }

  // A turn started in this chat: whatever review was waiting for idle waits
  // for this turn to end instead.
  function busy(chat) {
    clearTimer(timers.get(chat));
    timers.delete(chat);
  }

  function forget(chat) {
    busy(chat);
    due.delete(chat);
    turns.delete(chat);
  }

  function enqueue(job) {
    return new Promise((resolve) => {
      if (queue.some((q) => q.chat === job.chat) || running?.chat === job.chat) {
        resolve({ error: 'A review of this chat is already under way.' });
        return;
      }
      queue.push({ ...job, resolve });
      while (queue.length > M.LIMITS.queue) queue.shift().resolve({ error: 'Too many reviews were waiting; this one was dropped.' });
      pump();
    });
  }

  /* Review this chat now, whatever the count: the palette's Review this chat
     for memories and the Profile's Review recent chats. */
  function reviewNow(chat, { session = null } = {}) {
    const info = chatInfo(chat, { session });
    if (!info?.mate) return Promise.resolve({ error: 'Only a teammate\'s chat can be reviewed for memories.' });
    if (!memory.isOn(info.mate)) return Promise.resolve({ error: `Memory is off for ${info.mate.name}. Turn it on in Settings › Teammates or the teammate's editor.` });
    busy(chat);
    due.delete(chat);
    return enqueue({ chat, session, requested: true });
  }

  async function pump() {
    if (running || !queue.length) return;
    running = queue.shift();
    const job = running;
    let out;
    try {
      out = await review(job.chat, job.session);
    } catch (e) {
      out = { error: e?.message || String(e) };
    }
    if (out.error) log(`[conn] memory review: ${out.error}`);
    running = null;
    job.resolve(out);
    pump();
  }

  /* One review: the turns since the last mark, Conn's prompt, the runner,
     then each proposal through the same checks as remember. */
  async function review(chat, hint = null) {
    const info = chatInfo(chat, { session: hint });
    if (!info?.mate) return { error: 'the chat is gone or is not a teammate\'s' };
    const { mate, session } = info;
    if (!session) return { saved: 0, nothing: true };
    const entries = await readThread(chat);
    const mark = memory.reviewMark(session)?.item || null;
    const from = mark ? entries.findIndex((e) => e.id === mark) + 1 : 0;
    const fresh = entries.slice(Math.max(0, from));
    const read = M.reviewTurns(fresh);
    turns.set(chat, 0);
    if (!read.length) return { saved: 0, nothing: true };
    const last = [...fresh].reverse().find((e) => e.role === 'assistant' && e.kind === 'message') || fresh[fresh.length - 1];
    const lastItem = last?.id || null;

    const { system, prompt } = M.reviewPrompt({ me: mate, memories: memory.list(mate.id), turns: read });
    const runner = runners[info.provider === 'claude' ? 'claude' : info.provider === 'codex' ? 'codex' : 'acp'];
    if (!runner) return { error: `no review runner for ${info.provider}` };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-review-'));
    let text;
    try {
      text = await withTimeout(runner(info.provider, { cwd: tmp, model: info.model, system, prompt, mate }), RUN_MS);
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
    const parsed = M.parseReview(text);
    memory.markReviewed(session, lastItem);
    if (!parsed) return { error: 'the review gave no answer Conn could read' };

    const by = { kind: 'review', chat, session, item: lastItem };
    const ids = [];
    for (const t of parsed.add) {
      const res = memory.add({ teammate: mate.id, text: t, source: { ...by, origin: null } });
      if (res.memory) ids.push(res.memory.id);
    }
    const mine = new Map(memory.list(mate.id).map((m) => [m.id, m]));
    for (const r of parsed.replace) {
      const m = mine.get(r.id);
      if (!m || m.pinned) continue;
      const res = memory.update(r.id, { text: r.text }, by, { teammate: mate.id });
      if (res.memory) ids.push(r.id);
    }
    if (ids.length) memory.changed(mate.id, ids, { chat, review: true });
    emit('reviewed', { chat, teammate: mate.id, saved: ids.length });
    return { saved: ids.length, nothing: !ids.length, teammate: mate.id };
  }

  return {
    turnEnded, busy, forget, reviewNow,
    // For the fast check and a test: what is counted and waiting.
    state: () => ({ turns: Object.fromEntries(turns), due: [...due], queued: queue.map((q) => q.chat), running: running?.chat || null }),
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

/* Claude: a one-shot query on the same SDK and binary as a chat, with no
   tools, no MCP servers, nothing read from the folder (no CLAUDE.md, hooks,
   skills or plugins) and nothing written to ~/.claude/projects. Haiku first;
   if the account or a proxy refuses it, the chat's own model, once. */
function claudeRunner({ sdk, binary, env, log = () => {} }) {
  let fellBack = false;
  async function once({ cwd, model, system, prompt }) {
    const q = (await sdk()).query({
      prompt,
      options: {
        cwd,
        systemPrompt: system,
        tools: [],
        mcpServers: {},
        settingSources: [],
        persistSession: false,
        maxTurns: 1,
        canUseTool: async () => ({ behavior: 'deny', message: 'A memory review uses no tools.' }),
        env: env(),
        ...(model ? { model } : {}),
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
   model/list offers (an id ending -mini), else the teammate's own. */
function codexRunner({ AppServer, binary, models = () => [], client }) {
  const smallest = (fallback) => {
    const list = models() || [];
    const ids = list.map((m) => m.value || m.id).filter(Boolean);
    return ids.find((id) => /-mini$/.test(id)) || ids.find((id) => /mini/.test(id)) || fallback || null;
  };
  return async (_provider, { cwd, model, system, prompt }) => {
    const bin = binary();
    if (!bin) throw new Error('no codex on your PATH');
    const rpc = new AppServer({ bin, cwd });
    try {
      let text = '';
      let done;
      const finished = new Promise((resolve, reject) => { done = { resolve, reject }; });
      rpc.on('notification', (method, p) => {
        if (method === 'item/completed' && p?.item?.type === 'agentMessage' && p.item.text) text = p.item.text;
        if (method === 'turn/completed') {
          if (p?.turn?.status === 'failed') done.reject(new Error(p.turn?.error?.message || 'the review turn failed'));
          else done.resolve();
        }
      });
      // Nothing is approved: a review has no business running anything.
      rpc.on('request', (_m, _p, respond) => respond({ decision: 'decline' }));
      rpc.on('closed', (why) => done.reject(new Error(String(why || 'codex closed'))));
      await rpc.start({ clientInfo: client });
      const use = smallest(model);
      const res = await rpc.request('thread/start', {
        cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, developerInstructions: system, ...(use ? { model: use } : {}),
      });
      const threadId = res?.thread?.id;
      if (!threadId) throw new Error('codex started no thread');
      await rpc.request('turn/start', { threadId, input: [{ type: 'text', text: prompt }], ...(use ? { model: use } : {}), ...(use && use !== model ? {} : { effort: 'low' }) });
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

module.exports = { createReviewer, claudeRunner, codexRunner, acpRunner, withTimeout };
