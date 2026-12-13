// Token and cost accounting, read out of the SDK message stream.
//
// `modelUsage` on a result message is the field to account from: it is broken
// down per model, it counts subagents and the CLI's own internal calls, and it
// is cumulative across the turns of one query(). The turn-level `usage` field
// next to it covers the main loop only, and summing per-turn numbers double
// counts everything, so neither is used here.

// List prices, the cache rates and what one request carried are said once
// in shared/usage.js, so main counts a chat the way this meter does (phase
// 5b: main acts on how full a chat is and keeps cost per teammate).
//
// No rate rather than a guessed one: a codex chat matches none of the list
// prices, and an unpriced model reports its tokens and leaves the money blank.
import { priceOf, READ_RATE, WRITE_RATE, requestSize as sharedRequestSize } from '../../../shared/usage.js';

const windowOf = (model = '') => (/haiku/.test(model) ? 200_000 : 1_000_000);

export const blankUsage = () => ({
  // Totals banked from earlier query() calls under this chat. A chat parked
  // while idle is resumed under a fresh query(), and modelUsage starts over.
  banked: {},
  // What the query() running now has reported, replaced whole each result.
  live: {},
  // Requests still streaming, by the thread they belong to. The CLI only counts
  // a request into modelUsage once it finishes, so one cut off by Stop is
  // billed and never reported unless it is banked from here.
  inflight: {},
  // Size of the last request on the main thread, which is what fills the
  // window. Not a running total: it is one number that also goes down.
  context: 0,
  window: 0,
  model: null,
  turns: 0,
  reported: null,
});

const ZERO = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  costUSD: 0,
  contextWindow: 0,
};

const add = (a = ZERO, b = ZERO) => ({
  inputTokens: (a.inputTokens || 0) + (b.inputTokens || 0),
  outputTokens: (a.outputTokens || 0) + (b.outputTokens || 0),
  cacheReadInputTokens: (a.cacheReadInputTokens || 0) + (b.cacheReadInputTokens || 0),
  cacheCreationInputTokens: (a.cacheCreationInputTokens || 0) + (b.cacheCreationInputTokens || 0),
  costUSD: (a.costUSD || 0) + (b.costUSD || 0),
  contextWindow: b.contextWindow || a.contextWindow || 0,
});

const bank = (into, from) => {
  const out = { ...into };
  for (const [model, m] of Object.entries(from)) out[model] = add(out[model], m);
  return out;
};

const spent = (all) => Object.values(all)
  .reduce((n, m) => n + (m.inputTokens || 0) + (m.outputTokens || 0) + (m.cacheReadInputTokens || 0), 0);

// The tokens a request carried. Output is left out: this is what was sent, and
// it is the number the window fills with.
export const requestSize = sharedRequestSize;

/* How full a stored session's window was when it last answered: the reading
   an ACP agent reported, or else the newest main-thread request in the
   transcript. Zero when the transcript does not say, as codex's do not. */
export function storedContext(t) {
  const reading = t?.usage?.message?.usage;
  if (reading) return requestSize(reading);
  const messages = t?.messages || [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.type !== 'assistant' || !m.message?.usage) continue;
    const size = requestSize(m.message.usage);
    if (size) return size;
  }
  return 0;
}

// An assistant message on the main thread. A subagent has its own window, so
// its requests say nothing about how full this conversation is.
function withRequest(usage, apiUsage) {
  const size = requestSize(apiUsage);
  return size ? { ...usage, context: size } : usage;
}

function withReading(usage, u) {
  const costUSD = Number.isFinite(u.cost_usd) ? u.cost_usd : usage.reported?.costUSD ?? null;
  return { ...usage, context: requestSize(u), window: u.context_window, reported: { costUSD } };
}

const fromApi = (u = {}) => ({
  inputTokens: u.input_tokens || 0,
  outputTokens: u.output_tokens || 0,
  cacheReadInputTokens: u.cache_read_input_tokens || 0,
  cacheCreationInputTokens: u.cache_creation_input_tokens || 0,
});

// A request's own numbers, off the stream. message_start carries its input the
// moment it is accepted, long before the first assistant message, which waits
// for a whole thinking block. message_delta carries its output at the end.
function withStreamEvent(usage, ev, thread) {
  const inflight = usage.inflight || {};
  if (ev?.type === 'message_start' && ev.message?.usage) {
    const next = {
      ...usage,
      inflight: { ...inflight, [thread]: { model: ev.message.model || usage.model, ...fromApi(ev.message.usage) } },
    };
    return thread === 'main' ? withRequest(next, ev.message.usage) : next;
  }
  if (ev?.type === 'message_delta' && ev.usage?.output_tokens && inflight[thread]) {
    return { ...usage, inflight: { ...inflight, [thread]: { ...inflight[thread], outputTokens: ev.usage.output_tokens } } };
  }
  if (ev?.type === 'message_stop' && inflight[thread]) {
    const { [thread]: _done, ...rest } = inflight;
    return { ...usage, inflight: rest };
  }
  return usage;
}

// Stop was pressed. Whatever was still streaming has been paid for and will
// never reach modelUsage: an interrupted first turn gets no result at all, and
// a later one gets a result that repeats the previous totals.
export function withStop(usage) {
  const cut = Object.values(usage.inflight || {});
  if (!cut.length) return usage;
  let banked = usage.banked;
  for (const { model, ...m } of cut) banked = bank(banked, { [model || 'unknown']: m });
  return { ...usage, banked, inflight: {} };
}

// Every message that says anything about spend goes through here.
export function account(usage, msg) {
  const thread = msg.parent_tool_use_id || 'main';
  if (msg.type === 'stream_event') return withStreamEvent(usage, msg.event, thread);
  if (msg.type === 'assistant' && thread === 'main' && msg.message?.usage) {
    return msg.message.usage.context_window ? withReading(usage, msg.message.usage) : withRequest(usage, msg.message.usage);
  }
  if (msg.type === 'result') return { ...withResult(usage, msg), inflight: {} };
  return usage;
}

function withResult(usage, msg) {
  const live = msg.modelUsage || {};
  const now = spent(live);
  // A turn that died on the way up can report zeroes. Taking those would throw
  // away everything this query() had counted, so they are simply ignored.
  if (!now) return { ...usage, turns: usage.turns + 1 };
  // A total that went backwards means a new query() started and began counting
  // again, so what the last one reported is banked before the new numbers take
  // over. Self-correcting, which beats trying to catch every restart.
  const restarted = now < spent(usage.live);
  // Only the main-loop model's own entry: a Haiku subagent in the list has a
  // 200k window and nothing to say about the window this chat is filling.
  const entry = live[usage.model]
    || Object.values(live).find((m) => m.canonicalModel && usage.model?.startsWith(m.canonicalModel));
  return {
    ...usage,
    banked: restarted ? bank(usage.banked, usage.live) : usage.banked,
    live,
    turns: usage.turns + 1,
    window: entry?.contextWindow || usage.window,
  };
}

// Per model, everything this chat has been told it spent.
export const byModel = (usage) => bank(usage?.banked || {}, usage?.live || {});

// Everything the panel draws, from the two halves put back together.
export function totals(usage) {
  const all = byModel(usage);
  const rows = [];
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cost = 0;
  let estimated = false;
  // A model with no row in PRICES. Its tokens still count; its money does not.
  let unpriced = false;
  // A chat with no usage yet, or one handed in from anywhere else, draws as
  // zero rather than throwing.
  usage = usage || blankUsage();
  const { reported } = usage;

  for (const [model, m] of Object.entries(all)) {
    input += m.inputTokens || 0;
    output += m.outputTokens || 0;
    cacheRead += m.cacheReadInputTokens || 0;
    cacheWrite += m.cacheCreationInputTokens || 0;
    let own = reported ? 0 : m.costUSD || 0;
    if (!own && !reported) {
      const rate = priceOf(model);
      if (rate) {
        const [inRate, outRate] = rate;
        own = ((m.inputTokens || 0) * inRate
          + (m.cacheReadInputTokens || 0) * inRate * READ_RATE
          + (m.cacheCreationInputTokens || 0) * inRate * WRITE_RATE
          + (m.outputTokens || 0) * outRate) / 1e6;
        if (own) estimated = true;
      } else {
        unpriced = true;
      }
    }
    cost += own;
    rows.push({ model, cost: own, tokens: (m.inputTokens || 0) + (m.outputTokens || 0) + (m.cacheReadInputTokens || 0) + (m.cacheCreationInputTokens || 0) });
  }

  if (reported) {
    cost = reported.costUSD ?? 0;
    estimated = false;
    unpriced = reported.costUSD == null;
  }

  rows.sort((a, b) => b.cost - a.cost);
  const window = usage.window || windowOf(usage.model || '');
  return {
    input, output, cacheRead, cacheWrite, cost, rows, estimated, unpriced,
    window,
    context: usage.context,
    percent: window ? Math.min(999, Math.round((usage.context / window) * 100)) : 0,
    turns: usage.turns,
    model: usage.model,
    any: usage.context > 0 || rows.length > 0,
    reported: !!reported,
  };
}

// A decimal place only while it still says something, and never a trailing
// zero: the window reads `1M`, not `1.00M`.
const trim = (s) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);

export function compact(n) {
  if (!n) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 1e6) {
    const k = n / 1000;
    return `${trim(k < 9.95 ? k.toFixed(1) : String(Math.round(k)))}k`;
  }
  const m = n / 1e6;
  return `${trim(m < 9.995 ? m.toFixed(2) : m.toFixed(1))}M`;
}

export function money(n) {
  if (!n) return '$0';
  if (n < 0.01) return '<$0.01';
  if (n < 1) return `$${n.toFixed(3)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${Math.round(n)}`;
}

// Trim the run of digits and brackets the picker also hides, so the popover
// header reads the way the model dropdown does.
export const shortModel = (m) => String(m || '')
  .replace(/^claude-/, '')
  .replace(/-\d{8}$/, '');

export function resetsIn(iso) {
  if (!iso) return '';
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = mins / 60;
  return hours < 24 ? `${hours.toFixed(hours < 10 ? 1 : 0)}h` : `${Math.round(hours / 24)}d`;
}
