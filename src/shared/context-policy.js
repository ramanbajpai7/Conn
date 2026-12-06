'use strict';
/* What Conn does about how full a chat's context is (teammates phase 5b,
   section 8), and what the meter says about it ahead of time. Pure, so main
   (session-size.js) acts on exactly what the window draws and
   scripts/recall-session-check.mjs holds every rule.

   Three things can happen. A chat past the threshold at the end of a turn
   is compacted, where its agent can do that, while the prompt cache is
   still warm; otherwise a rollover is armed, which costs nothing until the
   next message, when the chat moves to a fresh session seeded from Conn's
   copy. A long chat the person comes back to after the prompt cache has
   expired starts fresh with a short recap instead of re-reading everything
   at full price. */

const IDLE_MIN_TOKENS = 40000;   // below this, resuming is no dearer than a fresh start
const GROWTH_SHARE = 0.05;        // a second shrink needs this much growth of the window...
const GROWTH_TOKENS = 8000;       // ...or this many tokens, whichever is less
const MAX_FAILURES = 2;           // failed or ineffective compactions before rolling over instead
const INEFFECTIVE_MARGIN = 0.10;  // still above shrinkAt minus this after a compaction: ineffective

// The prompt cache's life, by agent and account (the research's figures).
function ttlFor(provider, { subscription = false } = {}) {
  if (provider === 'claude') return subscription ? 60 * 60 * 1000 : 5 * 60 * 1000;
  if (provider === 'codex') return 10 * 60 * 1000;
  return 5 * 60 * 1000;
}

const span = (ms) => {
  const min = Math.round((ms || 0) / 60000);
  return min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`;
};

// The window a threshold is measured against: the CLI's own compaction
// point when it reports one (Claude on a 1M model compacts near 400k).
const measureOf = (s) => {
  const w = s?.window > 0 ? s.window : 0;
  const e = s?.effective > 0 ? s.effective : 0;
  return e && w ? Math.min(e, w) : e || w;
};

/* How full the chat is, in percent of the same measure the threshold is
   read against, so the meter's number, its "compacts at 70%", the seam's
   "at 71%" and the policy all speak of one thing. Capped at 999. */
const percentOf = (used, s) => {
  const m = measureOf(s);
  return m > 0 ? Math.min(999, Math.round(((used || 0) / m) * 100)) : 0;
};

/* The meter's reading. `size` is main's session:state for a managed
   teammate chat (null otherwise), `usage` the window's live totals, and
   `detail` the CLI's /context answer when the popover asked for it. With a
   measure, the percent is of it, and `window` is the full window when the
   measure is smaller, for the "of 367k · window 1M" line; without, the
   CLI's own figure wins, then the window's. */
function meterReading({ usage = {}, detail = null, size = null } = {}) {
  const used = detail?.totalTokens || usage.context || 0;
  const measure = size?.measure > 0 ? size.measure : 0;
  if (measure) {
    const window = Math.max(size.window || 0, detail?.rawMaxTokens || 0, usage.window || 0);
    return { pct: percentOf(used, { window: measure }), used, max: measure, window: window > measure ? window : 0 };
  }
  return { pct: detail?.percentage ?? usage.percent ?? 0, used, max: detail?.rawMaxTokens || usage.window || 0, window: 0 };
}

/* The chat row a session:shrunk payload draws (the seam line). The
   payload's own `kind` (compact | fresh | idle) is the seam's, never the
   row's: spread last, it turned every seam into a row of kind 'compact'
   that nothing draws. */
const seamItem = (payload = {}, id) => {
  const { chat, phase, ...rest } = payload;
  return { ...rest, id, kind: 'seam', seam: rest.kind || 'compact' };
};

/* Where Claude says it will compact by itself (getContextUsage's
   autoCompactThreshold): a share of the window, a percent, or tokens. Zero
   for an answer that cannot be a compaction point, which leaves the chat
   measured against its window. */
function effectiveOf(threshold, window = 0) {
  const t = Number(threshold) || 0;
  if (t <= 0) return 0;
  const tokens = t <= 1 ? t * window : t <= 100 ? (t / 100) * window : t;
  if (!(tokens >= 20000)) return 0;
  return Math.round(window > 0 ? Math.min(tokens, window) : tokens);
}

// How Conn would shrink this chat: compact where the agent can, unless the
// setting says always start fresh or compaction has failed twice.
function howOf(state = {}, settings = {}) {
  if (settings.shrink === 'fresh') return 'rollover';
  if (!state.canCompact) return 'rollover';
  if ((state.failures || 0) >= MAX_FAILURES) return 'rollover';
  return 'compact';
}

/* Whether the chat has grown enough since its last shrink for another: at
   least 5% of the window or 8,000 tokens. */
function grown(state = {}) {
  if (!state.lastShrinkUsed && state.lastShrinkUsed !== 0) return true;
  if (!state.shrinks) return true;
  const need = Math.min(GROWTH_TOKENS, Math.max(1, Math.round((state.window || 0) * GROWTH_SHARE)));
  return (state.used || 0) - (state.lastShrinkUsed || 0) >= need;
}

const idlePast = (state, now) => !!state.lastTurnEndedAt && now - state.lastTurnEndedAt > (state.ttl || ttlFor(state.provider));

/* What Conn does now, and the meter's sentence.
   `state`: { used, window, effective, provider, canCompact, failures,
   shrinks, lastShrinkUsed, lastTurnEndedAt, ttl, manage, armed }.
   `settings`: { on, shrinkAt, shrink, idleFresh }.
   `when`: 'end' at a turn's result, 'send' before a message goes, 'meter'
   for the sentence alone. `failed` and `waiting` stop a shrink at a
   turn's end (a failed turn, a card or a question waiting). */
function nextAction(state = {}, settings = {}, { when = 'meter', now = Date.now(), failed = false, waiting = false } = {}) {
  const at = Math.round(Number(settings.shrinkAt) || 70);
  if (state.manage === false) return { action: 'none', sentence: 'Conn doesn\'t manage this chat' };
  if (settings.on === false || settings.shrink === 'off') return { action: 'none', sentence: '' };
  const how = howOf(state, settings);
  const measure = measureOf(state);
  const used = state.used || 0;
  const over = measure > 0 && used / measure >= at / 100;
  const idle = settings.idleFresh !== false && used >= IDLE_MIN_TOKENS && idlePast(state, now);

  // A rollover armed at a turn's end happens at the next send.
  if (state.armed) {
    return { action: when === 'send' ? 'rollover' : 'none', sentence: 'fresh session at next message', why: state.armed };
  }
  if (when === 'send' && idle) return { action: 'idle-rollover', sentence: 'fresh session at next message', why: 'idle' };
  if (when === 'end' && over && !failed && !waiting && grown(state)) {
    return { action: how, sentence: how === 'compact' ? 'compacting' : 'fresh session at next message', why: 'size' };
  }

  let sentence = how === 'compact' ? `compacts at ${at}%` : `fresh session at ${at}%`;
  if (when === 'meter' && idle) sentence = 'fresh session at next message';
  else if (settings.idleFresh !== false && used >= IDLE_MIN_TOKENS && !over) sentence = `fresh session if idle ${span(state.ttl || ttlFor(state.provider))}`;
  return { action: 'none', sentence };
}

/* After a compaction: whether it worked well enough. One that leaves the
   chat still above shrinkAt minus 10% counts as a failure. */
function compactionWorked(state = {}, settings = {}, after = 0) {
  const measure = measureOf(state);
  if (!measure || !after) return true;
  return after / measure < (Math.round(Number(settings.shrinkAt) || 70) / 100) - INEFFECTIVE_MARGIN;
}

/* Conn's own /compact (section 8.4), and how a stored transcript says one
   happened, so the seam a compaction drew is drawn again after a reload or
   a reopen. The CLI writes a compact_boundary entry (trigger, preTokens,
   postTokens), then the summary as a user message marked isCompactSummary,
   and the /compact command line with its arguments, which is how Conn's
   compaction is told from one the person typed or the CLI's own. */
const COMPACT_ARGS = 'Keep the current task, open work, decisions and file paths. Older detail is searchable with search_history.';
const COMPACT_PROMPT = `/compact ${COMPACT_ARGS}`;

const isConnCompact = (o) => {
  const c = o?.type === 'user' ? o.message?.content : null;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text || '').join('\n') : '';
  return /<command-name>\/compact<\/command-name>/.test(text) && text.includes(COMPACT_ARGS.slice(0, 40));
};

/* Reads a Claude transcript's entries in order and answers what each one
   becomes: the summary message is replaced by one `{ type: 'system',
   compact }` message in its place (so every later message keeps its index,
   and its replay id), and Conn's /compact line marks the compaction next to
   it as Conn's. `take(o, out)` answers true when it handled the entry. */
function compactReader() {
  let boundary = null;   // the last compact_boundary, until its summary
  let connNext = false;  // Conn's /compact line came before its boundary
  let lastAt = -1;       // where the last compaction landed in `out`
  return {
    take(o, out) {
      if (o?.type === 'system' && o.subtype === 'compact_boundary') {
        boundary = o;
        return true;
      }
      if (o?.type === 'user' && o.isCompactSummary) {
        const m = boundary?.compactMetadata || {};
        const compact = {
          trigger: m.trigger || 'auto',
          ...(m.preTokens > 0 && { before: m.preTokens }),
          ...(m.postTokens > 0 && { after: m.postTokens }),
          ...(connNext && { conn: true }),
        };
        out.push({ type: 'system', message: { role: 'system', content: [] }, compact, at: o.timestamp, uuid: o.uuid });
        lastAt = out.length - 1;
        boundary = null;
        connNext = false;
        return true;
      }
      if (isConnCompact(o)) {
        const last = out[lastAt];
        if (lastAt >= 0 && lastAt >= out.length - 2 && last?.compact && !last.compact.conn) last.compact.conn = true;
        else connNext = true;
        return true;
      }
      return false;
    },
  };
}

module.exports = {
  COMPACT_ARGS, COMPACT_PROMPT, isConnCompact, compactReader,
  IDLE_MIN_TOKENS, GROWTH_SHARE, GROWTH_TOKENS, MAX_FAILURES, ttlFor, span, measureOf, percentOf, effectiveOf, meterReading, seamItem, howOf, grown, nextAction, compactionWorked,
};
