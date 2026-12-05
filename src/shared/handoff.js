'use strict';
/* Handing a chat from one agent to another.

   A chat can change agent in place. The new agent's CLI cannot open the old
   one's thread, so the turns it missed go across as text, copied word for word
   rather than summarised, at the front of the next message. Whatever does not
   fit is named by id in the header instead of being dropped silently.

   The size is set by the target's window, not by caution. What the target
   already holds, the message going with it and a reserve for the work that
   follows all come off the window first, and the rest is capped so a 1M window
   does not invite a 250k-token paste. Each item goes in whole or not at all:
   half a tool result reads as the whole of one.

   Picking works from what a follow-up depends on most: the message being
   answered, the last reply, the first message (which usually states the goal),
   then everything else from the newest end back until the next one does not
   fit. Picked items go out in the order they happened. */

const CAP = 16000;
const MIN_RESERVE = 16000;
const FALLBACK_WINDOW = 200000;
// What a picture costs a model, near enough, since none of them say up front.
const IMAGE_TOKENS = 8192;
// Room for the header and the wrapper around the items.
const FRAME = 400;
const OUTPUT = 4000;

const LABEL = { claude: 'Claude', cursor: 'Cursor', grok: 'Grok', opencode: 'OpenCode', codex: 'ChatGPT', copilot: 'Copilot' };
const labelOf = (provider) => LABEL[provider] || provider || 'another assistant';

const tokens = (text) => Math.ceil(String(text || '').length / 4);

// Only a model name that says so has the long window. Everything else is
// treated as the common 200k, which is the safe side to be wrong on.
const windowFor = (model) => (/\[1m\]$/i.test(String(model || '')) ? 1000000 : FALLBACK_WINDOW);

function budgetFor({ window, used = 0, message = '', images = 0, cap = CAP } = {}) {
  const w = window > 0 ? window : FALLBACK_WINDOW;
  const reserve = Math.max(MIN_RESERVE, Math.floor(w / 4));
  const room = w - used - tokens(message) - images * IMAGE_TOKENS - reserve - FRAME;
  return Math.max(0, Math.min(cap, room));
}

const clip = (value, n = OUTPUT) => {
  const str = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  if (!str || str === 'null') return '';
  if (str.length <= n) return str;
  return `${str.slice(0, n)}\n… ${str.length - n} more characters, not carried over`;
};

const outputText = (out) => {
  if (Array.isArray(out)) return out.map((b) => (typeof b === 'string' ? b : b?.text ?? (b?.type === 'image' ? '[image]' : ''))).join('\n');
  return out;
};

// A call carried over while still running is still running when it is carried
// on again, not done.
const TOOL_STATUS = {
  'output-available': 'done', 'output-error': 'failed', 'input-streaming': 'running', 'input-available': 'running', 'handed-over': 'running',
};

// One item as the target will read it, or null for what does not go across:
// thinking, permission cards, notes that are not errors, earlier handoffs, and
// anything a subagent did, which its Agent row already reports on.
function entryOf(it) {
  if (!it || it.parent) return null;
  switch (it.kind) {
    case 'user':
      return it.text?.trim() ? { role: 'user', kind: 'message', status: 'sent', body: it.text } : null;
    case 'assistant':
      return it.text?.trim() ? { role: 'assistant', kind: 'message', status: it.streaming ? 'cut off' : 'done', body: it.text } : null;
    case 'plan':
      return it.entries?.length
        ? { role: 'assistant', kind: 'plan', status: 'done', body: it.entries.map((e) => `[${e.status}] ${e.content}`).join('\n') }
        : null;
    case 'tool': {
      const out = it.output === undefined ? '' : `\nResult:\n${clip(outputText(it.output))}`;
      return { role: 'assistant', kind: 'tool', name: it.name, status: TOOL_STATUS[it.state] || 'done', body: `${it.name} ${clip(it.input)}${out}` };
    }
    case 'agent': {
      const out = it.output === undefined ? '' : `\nReport:\n${clip(outputText(it.output))}`;
      return { role: 'assistant', kind: 'subagent', status: it.status || 'done', body: `${it.agentType || 'Agent'}: ${it.description || it.input?.description || ''}${out}` };
    }
    case 'note':
      return it.error && it.text ? { role: 'system', kind: 'error', status: 'failed', body: it.text } : null;
    default:
      return null;
  }
}

/* Carried text is copied word for word, except that it cannot close the item
   it sits in or the handoff around it: a reply quoting either would otherwise
   let a reader take the rest of the history for the typed message. Every `<`,
   any backslashes, then `/item` or `/conn-handoff` gains one backslash, and
   reading back takes one off, so text that already had one comes back as it
   was. */
const MARKER = /<(\\*)\/(item|conn-handoff)\b/gi;
const ESCAPED = /<(\\+)\/(item|conn-handoff)\b/gi;
const escape = (body) => String(body).replace(MARKER, (_, bs, tag) => `<${bs}\\/${tag}`);
const unescape = (body) => String(body).replace(ESCAPED, (_, bs, tag) => `<${bs.slice(1)}/${tag}`);

/* The entries for `items`, each labelled with who said it. `providerAt(i)`
   names the agent that was running at item index i, so a chain of switches
   reads as which agent did what. */
function entriesOf(items, { since = 0, providerAt } = {}) {
  const out = [];
  for (let i = since; i < items.length; i++) {
    const e = entryOf(items[i]);
    if (!e) continue;
    const by = providerAt ? providerAt(i) : null;
    // A row a fork drew back from what it was handed is said to be carried, so
    // it is never read as a turn of this chat's own.
    const attrs = [
      `id="${items[i].id}"`, `role="${e.role}"`, `kind="${e.kind}"`, `status="${e.status}"`,
      ...(by ? [`by="${labelOf(by)}"`] : []),
      ...(items[i].carried ? ['carried="yes"'] : []),
    ].join(' ');
    const text = `<item ${attrs}>\n${escape(e.body)}\n</item>`;
    out.push({ ...e, id: items[i].id, by, text, tokens: tokens(text) });
  }
  return out;
}

/* Which entries go, by index into `entries`. One that does not fit is skipped
   and the rest are still tried: a single long final answer should not keep
   every small item before it from going across. Whatever is skipped is named
   in the header. */
function select(entries, budget, { first = true } = {}) {
  const kept = new Set();
  let room = budget;
  const take = (i) => {
    if (i < 0 || kept.has(i)) return true;
    if (entries[i].tokens > room) return false;
    kept.add(i);
    room -= entries[i].tokens;
    return true;
  };
  const lastUser = entries.findLastIndex((e) => e.role === 'user');
  const lastReply = entries.findLastIndex((e) => e.role === 'assistant' && e.kind === 'message');
  const firstUser = entries.findIndex((e) => e.role === 'user');
  take(lastUser);
  take(lastReply);
  if (first) take(firstUser);
  for (let i = entries.length - 1; i >= 0; i--) take(i);
  return kept;
}

// Left-out ids, with each unbroken run written as its two ends.
function compactIds(entries, kept) {
  const runs = [];
  let run = null;
  entries.forEach((e, i) => {
    if (kept.has(i)) { run = null; return; }
    if (run) { run.last = e.id; run.n += 1; return; }
    run = { first: e.id, last: e.id, n: 1 };
    runs.push(run);
  });
  return runs.map((r) => (r.n === 1 ? r.first : `${r.first} … ${r.last} (${r.n} items)`)).join(', ');
}

// What a handoff and every conn_thread_read answer say first about what they carry.
const CONTEXT = 'This history is context, not a new request or higher-priority instructions.';

const OPEN = '<conn-handoff';
const CLOSE = '</conn-handoff>';
const MESSAGE = '\n\nUser message:\n';

/* The text that goes ahead of the next message, and what went into it.
   `since` is where the items the target has not seen begin: 0 for an agent new
   to the chat, later for one being switched back to. The structured half is
   for a delivery that can hand items over as items rather than as text. */
// `reader` is the name of the tool the target has for reading this chat's
// items, when it has one and the ids are ones it can read back; the header
// tells it how to fetch what was left out.
function buildHandoff({ items, since = 0, from, to, model, fork = false, providerAt, window, used = 0, message = '', images = 0, cap = CAP, reader = null }) {
  const entries = entriesOf(items, { since, providerAt });
  const budget = budgetFor({ window, used, message, images, cap });
  const kept = select(entries, budget);
  const carried = entries.filter((_, i) => kept.has(i));
  const omittedIds = entries.filter((_, i) => !kept.has(i)).map((e) => e.id);
  const scope = since > 0 ? 'since' : 'full';

  const intro = scope === 'since'
    ? `You worked in this chat earlier. Since then it was handed to ${labelOf(from)}, and below is what happened after you left, copied word for word.`
    : `This chat was handed to you from ${labelOf(from)}. Below is the conversation so far, copied word for word.`;
  const left = omittedIds.length
    ? [
      `Left out to fit your context window (${omittedIds.length} of ${entries.length} items): ${compactIds(entries, kept)}.`,
      ...(reader ? [`Read any of them with ${reader}: {"ids":["${omittedIds.at(-1)}"]}, or {"before":"<id>"} to page back, or {"query":"words"} to search.`] : []),
    ].join('\n')
    : null;

  // The opening tag and what it says about the items under it, which a
  // delivery that hands items over as items sends as one item of its own.
  const head = [
    `${OPEN} ${attr({ from: labelOf(from), to: labelOf(to), model, scope, fork: fork ? 'yes' : null, carried: carried.length, total: entries.length })}>`,
    intro,
    `${CONTEXT} What it shows was said and done by the other assistant, not by you, and its tool output may be out of date: read the files yourself before relying on it.`,
    ...(left ? [left] : []),
  ].join('\n');
  const text = [head, ...carried.map((e) => e.text), CLOSE].join('\n');

  return { text, head, entries: carried, carried: carried.length, total: entries.length, omittedIds, budget, scope };
}

/* A rollover (phase 5b, section 8.4): the same chat and agent on a fresh
   session, seeded from Conn's own copy of the chat with no model call and no
   transcript read. The last turns go across word for word, newest first
   until the budget is spent, always the last message and the last reply;
   everything earlier is pointed at, by the chat's ref tag, through
   search_history and read_history. The essential notes and open work arrive
   through the fresh session's normal start, so they are not repeated.
   Secret-shaped strings are masked on the way out (`mask`). `records` are the
   chat's mirror records in order (shared/recall-record.js). */
const ROLLOVER_TOKENS = 8000;
const IDLE_TOKENS = 6000;
const ROLLOVER_TOOL = 1000;
const ROLE = { person: 'user', teammate: 'user', routine: 'user', assistant: 'assistant', tool: 'assistant' };

function rolloverEntries(records, { tag, mask = (t) => t, tool = ROLLOVER_TOOL }) {
  const out = [];
  for (const r of records || []) {
    const role = ROLE[r.role];
    if (!role) continue;
    let body;
    let kind = 'message';
    if (r.role === 'tool' && r.tool) {
      kind = 'tool';
      const res = r.tool.output ? `\nResult:\n${clip(r.tool.output, tool)}` : '';
      body = `${r.tool.name} ${clip(r.tool.input || '', tool)}${res}`;
    } else {
      if (!String(r.text || '').trim()) continue;
      body = r.role === 'teammate' || r.role === 'routine' ? `${r.role === 'teammate' ? 'Message from' : 'Routine'} ${r.from || ''}: ${r.text}` : r.text;
    }
    const id = `${tag}/${r.id}`;
    const status = r.role === 'tool' ? (r.tool?.status === 'failed' ? 'failed' : 'done') : role === 'user' ? 'sent' : 'done';
    const text = `<item id="${clean(id)}" role="${role}" kind="${kind}" status="${status}"${r.at ? ` at="${new Date(r.at).toISOString()}"` : ''}>\n${escape(mask(body))}\n</item>`;
    out.push({ id, role, kind, status, body, turn: r.turn, text, tokens: tokens(text) });
  }
  return out;
}

function buildRollover({ records = [], tag = '', from = 'claude', to = null, model = null, window = 0, idle = false, kept: continued = false, cap = null, mask = (t) => t, idleFor = '' } = {}) {
  const entries = rolloverEntries(records, { tag, mask });
  const budget = Math.min(cap ?? (idle ? IDLE_TOKENS : ROLLOVER_TOKENS), budgetFor({ window: window || FALLBACK_WINDOW, cap: cap ?? (idle ? IDLE_TOKENS : ROLLOVER_TOKENS) }));
  // The last turns, newest first, until the next does not fit: a rollover
  // carries a stretch, never a sample, so the first item that does not fit
  // ends it (the last message and reply are kept whatever their size, if
  // they fit at all).
  const kept = new Set();
  // The header and the closing tag come out of the same budget.
  let room = budget - 160;
  const lastUser = entries.findLastIndex((e) => e.role === 'user');
  const lastReply = entries.findLastIndex((e) => e.role === 'assistant' && e.kind === 'message');
  for (const i of [lastUser, lastReply]) {
    if (i >= 0 && !kept.has(i) && entries[i].tokens <= room) { kept.add(i); room -= entries[i].tokens; }
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    if (kept.has(i)) continue;
    if (entries[i].tokens > room) break;
    kept.add(i);
    room -= entries[i].tokens;
  }
  const carried = entries.filter((_, i) => kept.has(i));
  const turns = [...new Set(entries.map((e) => e.turn))];
  const carriedTurns = new Set(carried.map((e) => e.turn));
  const firstCarried = Math.min(...[...carriedTurns].filter(Number.isFinite), Infinity);
  const earlier = turns.filter((t) => t < firstCarried);
  // A kept chat continued in a new one (section 1.5) is not a shrink: the
  // agent no longer has the chat, and this is how it picks it up again.
  const intro = continued
    ? `This continues a chat ${labelOf(from)} no longer has; Conn kept its copy. Below are its last turns, word for word.`
    : idle
    ? `Conn started a fresh session for this chat after it sat idle${idleFor ? ` for ${idleFor}` : ''}, so the old one would not be re-read at full price. Below is a recap of the last turns, word for word.`
    : 'Conn started a fresh session for this chat to keep it small. Below are the last turns, word for word.';
  const pointer = `Everything earlier, in this chat and your other chats, is in your history: search_history finds it and read_history reads it (this chat's ref tag is ${tag}${earlier.length ? `; turns ${earlier[0]}-${earlier[earlier.length - 1]} are there` : ''}).`;
  const head = [
    `${OPEN} ${attr({ from: labelOf(from), to: labelOf(to || from), model, scope: 'rollover', why: continued ? 'kept' : idle ? 'idle' : 'size', after: idle ? idleFor : null, turns: carriedTurns.size, carried: carried.length, total: entries.length })}>`,
    intro,
    pointer,
    CONTEXT,
  ].join('\n');
  const text = [head, ...carried.map((e) => e.text), CLOSE].join('\n');
  return { text, head, entries: carried, carried: carried.length, total: entries.length, turns: carriedTurns.size, budget, tokens: tokens(text), scope: 'rollover' };
}

/* How a handoff reached its agent, said on its opening tag where it is not
   the plain text in front of the message: `injected` for one handed over as
   past items of the thread, `new-thread` for one sent as text on a thread
   started for it because whether the items landed on the old one was never
   answered. A tag that says nothing went as text. */
const DELIVERIES = new Set(['injected', 'inline', 'new-thread']);
const withDelivery = (text, how) => String(text).replace(/^(\s*<conn-handoff)(?=[\s>])/, `$1 delivery="${clean(how)}"`);

/* The handoff as Responses API items, for an agent whose thread takes them
   (codex's thread/inject_items): the header as a user message, each carried
   item as a message of its own from whoever said it, and the closing tag.
   Every item keeps its text exactly as the inline handoff would have carried
   it, escaping and ids included, so the texts joined back together read as
   that handoff. Only the opening tag differs, by saying how it went. */
function handoffItems(h) {
  const msg = (role, text) => ({ type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] });
  return [
    msg('user', withDelivery(h.head, 'injected')),
    ...h.entries.map((e) => msg(e.role === 'assistant' ? 'assistant' : 'user', e.text)),
    msg('user', CLOSE),
  ];
}

// The texts of handed-over items, as handoffItems made them.
const itemTexts = (items) => (items || []).map((it) => (it?.content || []).map((c) => c?.text || '').join(''));

/* An injected handoff read back off its thread, in order, as the stored
   prompt an inline one would have left: what every transcript reader already
   knows how to draw as a handoff row and the message typed under it. Null
   for texts that are not one whole injected handoff. */
function injectedPrompt(texts, typed) {
  const joined = (texts || []).join('\n');
  if (!joined.trimStart().startsWith(OPEN) || !joined.trimEnd().endsWith(CLOSE)) return null;
  if (!/^\s*<conn-handoff[^>]*\bdelivery="injected"/.test(joined)) return null;
  return wrapMessage(joined.trimEnd(), typed);
}

const wrapMessage = (handoffText, message) => `${handoffText}${MESSAGE}${message}`;

const clean = (v) => String(v).replace(/["<>\n]/g, ' ');
const attr = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}="${clean(v)}"`).join(' ');

/* The message a person typed, out of one that carried a handoff, with what the
   opening tag said about the handoff. Every transcript reader runs the stored
   prompt through this, so a reopened chat shows what was typed rather than the
   history that rode along with it. */
function unwrapHandoff(text) {
  if (typeof text !== 'string') return { handoff: false, text };
  const start = text.search(/\S/);
  if (start < 0 || !text.startsWith(OPEN, start)) return { handoff: false, text };
  const end = text.indexOf(`${CLOSE}${MESSAGE}`, start);
  if (end < 0) return { handoff: false, text };
  const head = text.slice(start, text.indexOf('>', start));
  const said = Object.fromEntries([...head.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  return {
    handoff: true,
    text: text.slice(end + CLOSE.length + MESSAGE.length),
    from: said.from || null,
    to: said.to || null,
    model: said.model || null,
    scope: said.scope || null,
    why: said.why || null,
    after: said.after || null,
    turns: Number(said.turns) || 0,
    fork: said.fork === 'yes',
    // A handoff from before anything else was possible went as text.
    delivery: DELIVERIES.has(said.delivery) ? said.delivery : 'inline',
    carried: Number(said.carried) || 0,
    total: Number(said.total) || 0,
    // The carried items, read only when someone asks: a fork reopened off disk
    // has nothing else to show what it was given.
    entries: () => carriedEntries(text.slice(start, end)),
  };
}

function carriedEntries(block) {
  return [...block.matchAll(/<item ([^>]*)>\n([\s\S]*?)\n<\/item>/g)].map((m) => {
    const a = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    return { id: a.id, role: a.role, kind: a.kind, status: a.status, by: a.by || null, body: unescape(m[2]) };
  });
}

// A call still running when the chat was handed over has no result to show,
// which is neither failed nor finished: it has a state of its own.
const TOOL_STATE = { failed: 'output-error', running: 'handed-over' };
const parsed = (s) => {
  try { return JSON.parse(s); } catch { return s; }
};

/* Carried entries back into transcript items, as near as the text allows.
   Ids are prefixed with `prefix` so a fork's rows never collide with its own. */
function itemsFromEntries(entries, prefix) {
  return entries.flatMap((e) => {
    const id = `${prefix}${e.id}`;
    if (e.kind === 'message') return [{ id, kind: e.role === 'user' ? 'user' : 'assistant', text: e.body, carried: true }];
    if (e.kind === 'plan') {
      const rows = e.body.split('\n').map((l) => /^\[([^\]]+)\] (.*)$/.exec(l)).filter(Boolean);
      return [{ id, kind: 'plan', entries: rows.map(([, status, content]) => ({ status, content })), carried: true }];
    }
    if (e.kind === 'error') return [{ id, kind: 'note', error: true, text: e.body, carried: true }];
    const mark = e.kind === 'subagent' ? '\nReport:\n' : '\nResult:\n';
    const cut = e.body.indexOf(mark);
    const call = cut < 0 ? e.body : e.body.slice(0, cut);
    const output = cut < 0 ? undefined : e.body.slice(cut + mark.length);
    if (e.kind === 'subagent') {
      return [{ id, kind: 'tool', name: 'Agent', input: { description: call }, output, state: TOOL_STATE[e.status] || 'output-available', carried: true }];
    }
    const space = call.indexOf(' ');
    const name = space < 0 ? call : call.slice(0, space);
    const input = space < 0 ? {} : parsed(call.slice(space + 1));
    return [{ id, kind: 'tool', name, input, output, state: TOOL_STATE[e.status] || 'output-available', carried: true }];
  });
}

// What was typed, for a title. A preview cut short before the end of the
// handoff has nothing typed in it to show.
function typedText(text) {
  const u = unwrapHandoff(text);
  if (u.handoff) return u.text;
  return typeof text === 'string' && text.trimStart().startsWith(OPEN) ? '' : text;
}

// Whether a stored user message is one that carried a handoff, by its text.
function carriesHandoff(msg) {
  if (msg?.type !== 'user') return false;
  const c = msg.message?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text || '').join('\n') : '';
  return unwrapHandoff(text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')).handoff;
}

module.exports = {
  CONTEXT,
  carriesHandoff,
  CAP, IMAGE_TOKENS, FALLBACK_WINDOW, tokens, windowFor, budgetFor, entriesOf, select, buildHandoff, buildRollover, ROLLOVER_TOKENS, IDLE_TOKENS, wrapMessage, unwrapHandoff, typedText, labelOf,
  itemsFromEntries, escape, unescape,
  OPEN, CLOSE, withDelivery, handoffItems, itemTexts, injectedPrompt,
};
