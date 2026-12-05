'use strict';
/* How full each chat's context is, kept in main (teammates phase 5b,
   section 8.1). Fed by every message of every session in ensureAgent: all
   three providers already emit the same reading, an assistant message whose
   usage gives the request size (Claude's SDK, codex.js from tokenUsage.last,
   acp-session.js from usage_update). The window used to be the only one
   that knew; now main acts on it (session-size.js), so both count the same
   way (shared/usage.js).

   Per chat key: { used, window, effective, provider, model, subscription,
   ttl, lastTurnEndedAt, shrinks, failures, lastShrinkUsed, lastShrink,
   armed, canCompact, models }. Kept for the life of the process, parked
   chats included, which is what the idle rule needs. */
const { EventEmitter } = require('events');
const { requestSize } = require('../shared/usage');
const { windowFor } = require('../shared/handoff');
const { ttlFor } = require('../shared/context-policy');

// An ACP agent's reading that falls by this much with nothing from Conn is
// taken for the agent's own compaction (section 6.2).
const DROP = 0.4;

function createContextWatch({ now = Date.now } = {}) {
  const chats = new Map();
  const bus = new EventEmitter();

  function stateOf(chat) {
    let s = chats.get(chat);
    if (!s) {
      s = {
        used: 0, window: 0, effective: 0, provider: null, model: null, subscription: false, ttl: 0,
        lastTurnEndedAt: 0, shrinks: 0, failures: 0, lastShrinkUsed: 0, lastShrink: null, armed: null,
        canCompact: null, models: null, agentCompacted: false, shrinking: false,
      };
      chats.set(chat, s);
    }
    return s;
  }

  /* One message of a chat's stream. `provider` is the chat's agent now. */
  function feed(chat, m, { provider = null } = {}) {
    if (!chat || !m || typeof m !== 'object') return;
    const s = stateOf(chat);
    if (provider && provider !== s.provider) {
      // A chat that moved agent is measured afresh against the new one.
      if (s.provider) Object.assign(s, { used: 0, window: 0, effective: 0, failures: 0, models: null });
      s.provider = provider;
    }
    if (m.type === 'system' && m.subtype === 'init') {
      if (m.model) s.model = m.model;
      if (m.apiKeySource) s.subscription = m.apiKeySource === 'none';
    }
    if (m.type === 'assistant' && !m.parent_tool_use_id) {
      if (m.message?.model) s.model = m.message.model;
      const u = m.message?.usage;
      const size = requestSize(u);
      if (size) {
        const before = s.used;
        s.used = size;
        if (u?.context_window > 0) s.window = u.context_window;
        const acp = s.provider && s.provider !== 'claude' && s.provider !== 'codex';
        if (acp && before && size < before * (1 - DROP) && !s.shrinking) s.agentCompacted = true;
      }
    }
    if (m.type === 'system' && m.subtype === 'compact_boundary') {
      const post = Number(m.compact_metadata?.post_tokens) || 0;
      if (post) s.used = post;
      s.lastBoundary = { at: now(), pre: Number(m.compact_metadata?.pre_tokens) || 0, post, trigger: m.compact_metadata?.trigger || null };
    }
    if (m.type === 'result') {
      s.lastTurnEndedAt = now();
      for (const v of Object.values(m.modelUsage || {})) if (v?.contextWindow > 0) s.window = v.contextWindow;
      if (m.modelUsage) {
        s.prevModels = s.models;
        s.models = m.modelUsage;
      }
      bus.emit('result', chat, m);
    }
    if (!s.window) s.window = windowFor(s.model);
    s.ttl = ttlFor(s.provider, { subscription: s.subscription });
  }

  const get = (chat) => (chats.has(chat) ? { ...chats.get(chat) } : null);
  const set = (chat, patch) => Object.assign(stateOf(chat), patch);
  const forget = (chat) => chats.delete(chat);

  // Whether the agent compacted itself since this was last asked: the lead's
  // memory delta then sends the whole essential block again.
  function takeAgentCompacted(chat) {
    const s = chats.get(chat);
    if (!s?.agentCompacted) return false;
    s.agentCompacted = false;
    return true;
  }

  return { feed, get, set, forget, takeAgentCompacted, on: (e, fn) => bus.on(e, fn), off: (e, fn) => bus.off(e, fn), raw: stateOf };
}

module.exports = { createContextWatch };
