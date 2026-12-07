'use strict';
/* Keeping teammate chats small on purpose (teammates phase 5b, section 8).

   At a turn's end, a chat past the threshold is compacted where its agent
   can (Claude's /compact, codex's thread/compact/start, an ACP agent that
   offers a compact command), three seconds later while the prompt cache is
   still warm, which is when compaction is cheapest. Any other chat has a
   rollover armed, which costs nothing until the next message: then the old
   session is parked for good and the message goes to a fresh session with
   the last turns in front, built from Conn's own copy (handoff.js
   buildRollover), with no model call. A long chat the person comes back to
   after the prompt cache has expired rolls over the same way, with a
   shorter recap. The review pass runs first, so the teammate's notes are
   saved before anything is shed.

   Main does the shrinking; the window hears session:shrunk (the seam line)
   and agent:rollover (the new segment and its row), and asks session:state
   for what the meter says next. */
const P = require('../shared/context-policy');

const COMPACT_DELAY_MS = 3000;
const FLUSH_MS = 2 * 60 * 1000;
const COMPACT_MS = 5 * 60 * 1000;

const human = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n || 0)));

function createSessionSize({
  watch,                              // context-watch.js
  sessions,                           // chat key -> live agent session
  settings = () => ({}),              // settings.get('recall')
  chatPrefs,                          // managesSize / setManageSize
  reviewer = null,                    // memory-review.js, for the flush
  teammateOf = () => null,            // (chat) => the chat's teammate or null
  packetFor = () => null,             // (chat, { idle, idleFor }) => buildRollover's answer or null
  record = () => {},                  // (chat, provider, models, teammate): a compaction's spend
  emit = () => {},                    // (channel, payload) to the window
  log = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const timers = new Map();      // chat -> pending compaction timer
  const compacting = new Map();  // chat -> Promise of a compaction under way
  const asked = new WeakSet();   // Claude sessions already asked where they compact

  const opts = () => ({ on: true, shrinkAt: 70, shrink: 'auto', idleFresh: true, ...(settings() || {}) });
  const managed = (chat) => !!teammateOf(chat) && chatPrefs.managesSize(chat) !== false;

  function canCompact(chat) {
    const a = sessions.get(chat);
    const s = watch.get(chat) || {};
    if (a && !a.closed && typeof a.canCompact === 'boolean') return a.canCompact;
    if (s.canCompact !== null && s.canCompact !== undefined) return s.canCompact;
    // A chat with no session yet (just reopened, its key new to main) is
    // judged by the agent it will run on, not taken for one that cannot
    // compact: that read "fresh session at 70%" on a Claude chat.
    const provider = s.provider || chatPrefs.providerOf?.(chat, null);
    return provider === 'claude' || provider === 'codex';
  }

  function policyState(chat) {
    const s = watch.get(chat) || {};
    return { ...s, canCompact: canCompact(chat), manage: managed(chat) ? undefined : false };
  }

  // What the meter says next and its Session size block.
  function state(chat) {
    const s = watch.get(chat) || {};
    const ps = policyState(chat);
    const o = opts();
    const next = !teammateOf(chat)
      ? { action: 'none', sentence: '' }
      : compacting.has(chat) ? { action: 'none', sentence: 'compacting…' } : P.nextAction(ps, o, { now: now() });
    const measure = P.measureOf(s);
    return {
      chat,
      teammate: !!teammateOf(chat),
      used: s.used || 0,
      window: s.window || 0,
      effective: s.effective || 0,
      measure,
      percent: P.percentOf(s.used, s),
      threshold: o.shrinkAt,
      how: o.shrink,
      provider: s.provider || null,
      canCompact: canCompact(chat),
      manage: managed(chat),
      next,
      lastShrink: s.lastShrink || null,
      ttl: s.ttl || 0,
      lastTurnEndedAt: s.lastTurnEndedAt || 0,
      compacting: compacting.has(chat),
      armed: s.armed || null,
    };
  }

  const announce = (chat) => emit('session:state', state(chat));

  function shrunk(chat, payload) {
    const s = watch.raw(chat);
    s.lastShrink = { ...payload, at: now() };
    emit('session:shrunk', { chat, ...payload, at: now() });
    announce(chat);
  }

  /* The review pass for this teammate now, whatever its count, at most two
     minutes: the notes are saved before anything is shed. With memory or
     reviews off, or the plan nearly used, there is nothing to wait for. */
  async function flush(chat) {
    const mate = teammateOf(chat);
    if (!mate || !reviewer || typeof reviewer.flush !== 'function') return;
    let t;
    try {
      await Promise.race([
        Promise.resolve(reviewer.flush({ chat, teammate: mate.id })).catch(() => {}),
        new Promise((r) => { t = setTimer(r, FLUSH_MS); }),
      ]);
    } finally {
      clearTimer(t);
    }
  }

  // Waits for the session's next result, which ends the compaction turn.
  function nextResult(chat, ms = COMPACT_MS) {
    return new Promise((resolve) => {
      let t;
      const done = (c, m) => {
        if (c !== chat) return;
        watch.off('result', done);
        clearTimer(t);
        resolve(m);
      };
      watch.on('result', done);
      t = setTimer(() => { watch.off('result', done); resolve(null); }, ms);
    });
  }

  // A model's spend between two cumulative modelUsage readings.
  function spent(before = {}, after = {}) {
    const out = {};
    for (const [model, m] of Object.entries(after || {})) {
      const b = before?.[model] || {};
      const d = {};
      for (const k of ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens', 'costUSD']) d[k] = Math.max(0, (m?.[k] || 0) - (b[k] || 0));
      if (Object.values(d).some((v) => v > 0)) out[model] = d;
    }
    return out;
  }

  /* One compaction: flush, then the agent's own compaction, then the seam.
     Two that fail or leave the chat still near the threshold switch this
     chat to rollovers. `why` is 'size' or 'person' (Compact now). */
  function compact(chat, { why = 'size', skipFlush = false } = {}) {
    if (compacting.has(chat)) return compacting.get(chat);
    const run = (async () => {
      const s = watch.raw(chat);
      const before = s.used || 0;
      const percent = P.percentOf(before, s);
      emit('session:shrunk', { chat, kind: 'compact', phase: 'start', before, percent });
      s.shrinking = true;
      try {
        if (!skipFlush) await flush(chat);
        const agent = sessions.get(chat);
        if (!agent || agent.closed) throw new Error('the chat has no live session');
        if (agent.working ?? agent.busy) throw new Error('a turn was running');
        if (agent.canCompact === false || typeof agent.compact !== 'function') throw new Error('this agent cannot compact');
        const modelsBefore = s.models;
        const ended = nextResult(chat);
        await agent.compact();
        const res = await ended;
        if (!res) throw new Error('the compaction did not finish in time');
        if (res.is_error) throw new Error(res.turnError?.message || res.result || 'the compaction failed');
        const after = watch.get(chat)?.used || 0;
        const models = spent(modelsBefore, res.modelUsage);
        if (Object.keys(models).length) record(chat, s.provider, models, teammateOf(chat)?.id || null);
        const ok = P.compactionWorked(s, opts(), after);
        s.shrinks += 1;
        s.lastShrinkUsed = after;
        // An ACP agent keeps Conn's preamble only in its first message, so
        // the next message carries the whole essential block again (6.2).
        if (s.provider !== 'claude' && s.provider !== 'codex') s.agentCompacted = true;
        if (!ok) s.failures += 1; else s.failures = 0;
        shrunk(chat, { kind: 'compact', ok, before, after, percent, why: ok ? why : 'ineffective', ...(ok ? {} : { reason: `the chat is still ${human(after)} after compacting` }) });
        return { ok, before, after };
      } catch (e) {
        s.failures += 1;
        const label = { claude: 'Claude', codex: 'Codex' }[s.provider] || 'The agent';
        const reason = `${label} did not compact: ${e.message}. Conn will start a fresh session at the next message instead.`;
        log(`[conn] session size: ${reason}`);
        if (managed(chat)) s.armed = 'size';
        shrunk(chat, { kind: 'compact', ok: false, before, percent, why, reason });
        return { ok: false, error: e.message };
      } finally {
        s.shrinking = false;
        compacting.delete(chat);
      }
    })();
    compacting.set(chat, run);
    return run;
  }

  /* A turn ended. Claude is asked once per session where it would compact by
     itself; then the policy says whether to compact (in three seconds) or
     arm a rollover. */
  function turnEnded({ chat, failed = false }) {
    const agent = sessions.get(chat);
    const s = watch.raw(chat);
    if (agent && typeof agent.canCompact === 'boolean') s.canCompact = agent.canCompact;
    if (agent && s.provider === 'claude' && typeof agent.autoCompact === 'function' && !asked.has(agent)) {
      asked.add(agent);
      agent.autoCompact().then((a) => {
        if (!a?.enabled || !a.threshold) return;
        s.effective = P.effectiveOf(a.threshold, s.window || 0);
        // The meter reads its percent against this from now on.
        announce(chat);
      }).catch(() => {});
    }
    if (!teammateOf(chat)) return;
    const waiting = (agent?.pending?.size || 0) > 0;
    const next = P.nextAction(policyState(chat), opts(), { when: 'end', now: now(), failed, waiting });
    if (next.action === 'compact') {
      clearTimer(timers.get(chat));
      timers.set(chat, setTimer(() => { timers.delete(chat); compact(chat); }, COMPACT_DELAY_MS));
    } else if (next.action === 'rollover') {
      s.armed = 'size';
      // The notes are saved now, while nothing waits on it; the rollover
      // itself costs nothing until the next message.
      flush(chat).catch(() => {});
    }
    announce(chat);
  }

  // A turn started: a compaction about to start waits for it to end.
  function busy(chat) {
    if (timers.has(chat)) { clearTimer(timers.get(chat)); timers.delete(chat); }
  }

  /* Before a message goes (deliverTurn, ahead of ensureAgent): a compaction
     under way is waited for, then an armed rollover or the idle rule may
     move the chat to a fresh session. Answers null, or { packet, why,
     carried, total, turns, idleFor } for the caller to start the fresh
     session with. */
  async function beforeSend(chat, { resumes = false } = {}) {
    if (timers.has(chat)) { clearTimer(timers.get(chat)); timers.delete(chat); compact(chat, { skipFlush: false }); }
    if (compacting.has(chat)) await compacting.get(chat).catch(() => {});
    if (!teammateOf(chat) || !resumes) return null;
    const s = watch.raw(chat);
    const next = P.nextAction(policyState(chat), opts(), { when: 'send', now: now() });
    if (next.action !== 'rollover' && next.action !== 'idle-rollover') return null;
    const idle = next.action === 'idle-rollover';
    const idleFor = idle ? P.span(now() - (s.lastTurnEndedAt || now())) : '';
    let built = null;
    try { built = await packetFor(chat, { idle, idleFor }); } catch (e) { log(`[conn] session size: no rollover packet (${e.message})`); }
    const armed = s.armed;
    s.armed = null;
    if (!built?.text) {
      shrunk(chat, { kind: idle ? 'idle' : 'fresh', ok: false, reason: 'Conn has no copy of this chat to start a fresh session from.' });
      return null;
    }
    const before = s.used || 0;
    Object.assign(s, { used: 0, shrinks: s.shrinks + 1, lastShrinkUsed: 0, failures: 0, effective: 0 });
    const out = { packet: built.text, why: idle ? 'idle' : armed || 'size', carried: built.carried, total: built.total, turns: built.turns, tokens: built.tokens, idleFor, before };
    shrunk(chat, { kind: idle ? 'idle' : 'fresh', ok: true, before, after: built.tokens || 0, carried: built.carried, total: built.total, turns: built.turns, idleFor, why: out.why });
    return out;
  }

  // Compact now, from the meter's popover.
  function compactNow(chat) {
    if (!canCompact(chat)) return Promise.resolve({ ok: false, error: 'this agent cannot compact' });
    return compact(chat, { why: 'person' });
  }

  // Fresh session now: armed, and done at the next message, which costs nothing until then.
  // `why` is 'person' from the meter, or 'computer' when the teammate's computer
  // went on or off: a resumed session keeps the tools and notes it started with.
  function freshNow(chat, why = 'person') {
    watch.raw(chat).armed = why;
    announce(chat);
    return { ok: true, armed: true };
  }

  function manage(chat, on) {
    chatPrefs.setManageSize(chat, on);
    if (!on) {
      busy(chat);
      watch.raw(chat).armed = null;
    }
    announce(chat);
    return state(chat);
  }

  // The bridge's debug route: a chat's last turn aged by `minutes`.
  function debugIdle(chat, minutes) {
    const s = watch.raw(chat);
    s.lastTurnEndedAt = now() - Math.max(0, Number(minutes) || 0) * 60 * 1000;
    announce(chat);
    return state(chat);
  }

  function forget(chat) {
    busy(chat);
  }

  return { turnEnded, busy, beforeSend, compact, compactNow, freshNow, manage, state, debugIdle, forget, announce, ready: (chat) => compacting.get(chat) || Promise.resolve() };
}

module.exports = { createSessionSize, COMPACT_DELAY_MS };
