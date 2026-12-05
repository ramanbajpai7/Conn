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

module.exports = {
  IDLE_MIN_TOKENS, GROWTH_SHARE, GROWTH_TOKENS, MAX_FAILURES, ttlFor, span, measureOf, howOf, grown, nextAction, compactionWorked,
};
