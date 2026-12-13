/* How a chat reads as a conversation rather than a log.

   A turn is what follows one message from the person: the agent's replies,
   and the tool calls and thinking in between. The calls are the agent's
   working, not what it said, so by default a turn's calls fold into one quiet
   line that says how much of what ("Read 2 files · 3 browser steps · ran 1
   command") and opens back into the rows on a click.

   What never folds is anything the person has to see or answer: a permission
   card or a question, a plan, an error note, a subagent or a command still
   running, a call a subagent is stuck waiting on. Folding one of those away
   would hide the reason the chat is stopped.

   No JSX, so plain node checks the same rules the transcript is drawn by:
   scripts/turn-fold-check.mjs. */
import { bucketOf, toolLabel, toolSummary, toolTitle } from './tools.js';
import { browserSentence } from './browser-steps.js';
import { teamTool } from '../../../shared/team-message.js';
import { routineTool } from '../../../shared/routine-tool.js';
import { memoryTool, LINE_TOOLS as MEMORY_LINE_TOOLS } from '../../../shared/memory-tool.js';
import { skillTool } from '../../../shared/skill-tool.js';

const RUNNING = new Set(['input-streaming', 'input-available']);

/* Whether one top-level item may go into its turn's fold. */
export function foldable(item) {
  if (!item || item.parent) return false;
  if (item.kind === 'reasoning') return true;
  if (item.kind === 'agent') return item.status !== 'running' && !item.waiting;
  // A call you denied never ran. It folds with the rest, and the line says
  // "Denied" so the refusal is never hidden; open, it is the denied card.
  if (item.kind === 'perm') return item.decided === 'deny';
  if (item.kind !== 'tool') return false;
  // A plan proposed for approval is the thing being asked about.
  if (toolLabel(item.name) === 'ExitPlanMode') return false;
  // "Messaged Ada" is part of what the teammate said, never folded away.
  if (teamTool(item.name)) return false;
  // "Routine created · Morning report" is said in the conversation too.
  if (routineTool(item.name) === 'create_routine' || routineTool(item.name) === 'update_routine') return false;
  // A note saved or changed is counted by the turn's Memory line, never
  // folded into its summary.
  if (MEMORY_LINE_TOOLS.has(memoryTool(item.name))) return false;
  // A skill saved or suggested draws its own line or card (phase 6).
  if (skillTool(item.name) === 'save_skill') return false;
  if (item.waiting) return false;
  // A command left running in the background has a stop button on its row.
  if (item.taskId && (item.status === 'running' || item.status === 'stopping')) return false;
  return true;
}

const ORDER = ['history', 'file', 'search', 'fetch', 'browser', 'computer', 'edit', 'command', 'skill', 'agent', 'step'];

const PHRASE = {
  history: (n) => `looked back ${n} ${n === 1 ? 'time' : 'times'}`,
  file: (n) => `read ${n} ${n === 1 ? 'file' : 'files'}`,
  search: (n) => `${n} ${n === 1 ? 'search' : 'searches'}`,
  fetch: (n) => `fetched ${n} ${n === 1 ? 'page' : 'pages'}`,
  edit: (n) => `edited ${n} ${n === 1 ? 'file' : 'files'}`,
  command: (n) => `ran ${n} ${n === 1 ? 'command' : 'commands'}`,
  browser: (n) => `${n} browser ${n === 1 ? 'step' : 'steps'}`,
  computer: (n) => `${n} computer ${n === 1 ? 'step' : 'steps'}`,
  skill: (n) => `loaded ${n} ${n === 1 ? 'skill' : 'skills'}`,
  agent: (n) => `${n} ${n === 1 ? 'subagent' : 'subagents'}`,
  step: (n) => `${n} other ${n === 1 ? 'step' : 'steps'}`,
};

/* The one line a folded turn shows. Calls are counted by the kind of work they
   were, in the order work usually goes (look, use the page, change, run), so two turns that
   did the same things read the same. Thinking on its own is not counted, but
   a turn that only thought still says so. */
export function activityLine(items) {
  const counts = new Map();
  let thoughts = 0;
  for (const it of items) {
    if (it.kind === 'reasoning') { thoughts += 1; continue; }
    if (it.kind !== 'tool' && it.kind !== 'agent') continue;
    const k = bucketOf(it);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  // A turn that only used the browser says what it did there, in order.
  if (counts.size === 1 && counts.has('browser')) return browserSentence(items);
  const parts = ORDER.filter((k) => counts.has(k)).map((k) => PHRASE[k](counts.get(k)));
  if (!parts.length) return thoughts ? 'Thought it through' : '';
  const line = parts.join(' · ');
  return line[0].toUpperCase() + line.slice(1);
}

// How many of a fold's calls came back as errors, said beside the line so a
// failure is never hidden inside it.
export const failedIn = (items) => items.filter((it) => it.state === 'output-error').length;

// How many of a fold's calls you denied, said beside the line as "Denied".
export const deniedIn = (items) => items.filter((it) => it.kind === 'perm' && it.decided === 'deny').length;

// Whether a permission or question is still waiting on the person in these
// items, which the line says as "Blocked" while the card shows under it.
export const blockedIn = (items) => items.some((it) => it.kind === 'perm' && !it.decided);

// What the newest call in flight is doing, for a live turn's line.
export function doingNow(items) {
  const it = items.findLast((x) => x.kind === 'tool' && RUNNING.has(x.state));
  if (!it) return '';
  const label = toolLabel(it.name);
  return [toolTitle(label, it.state), toolSummary(label, it.input || {})].filter(Boolean).join(' ');
}

const SPEAKS = new Set(['assistant', 'tool', 'reasoning', 'agent', 'plan']);

/* Every turn in the transcript, by the id of the message that opened it
   (`start` for anything before the first one). Each says which of its items
   fold, which one the fold line stands in front of (`first`), and which one
   the agent's name and face stand in front of (`head`): the first thing in
   the turn the agent did, folded or not. `byItem` finds an item's turn. */
export function turnFolds(items, { busy = false } = {}) {
  const turns = new Map();
  const byItem = new Map();
  // A call a card is still asking about stays a row. The card trusts the row
  // to show what it would do (an edit's diff, say) and draws only the
  // question; folded, nothing on screen would say what is being approved.
  const asked = new Set(items.filter((it) => it.kind === 'perm' && !it.decided && it.forId).map((it) => it.forId));
  let cur = { id: 'start', items: [], ids: new Set(), first: null, head: null, live: false };
  turns.set(cur.id, cur);
  for (const it of items) {
    if (it.kind === 'user' && !it.parent) {
      cur = { id: it.id, items: [], ids: new Set(), first: null, head: null, live: false };
      turns.set(cur.id, cur);
      byItem.set(it.id, cur.id);
      continue;
    }
    byItem.set(it.id, cur.id);
    if (!cur.head && SPEAKS.has(it.kind)) cur.head = it.id;
    if (foldable(it) && !asked.has(it.id)) {
      cur.items.push(it);
      cur.ids.add(it.id);
      if (!cur.first) cur.first = it.id;
    }
  }
  if (busy) cur.live = true;
  return { turns, byItem };
}

/* "Today 9:40", "Yesterday 18:05", "Mon 3 Mar 11:20": what a messenger puts
   between two messages far apart in time. */
export function dayLabel(ms, now = Date.now()) {
  const d = new Date(ms);
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const today = day(new Date(now));
  const then = day(d);
  if (then === today) return `Today ${time}`;
  if (then === today - 86400000) return `Yesterday ${time}`;
  const name = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
  return `${name.replace(',', '')} ${time}`;
}

export const DAY_GAP_MS = 60 * 60 * 1000;

/* Which messages get a separator above them: any that came more than an hour
   after the one before. The first message gets none; there is nothing before
   it to set apart. A message with no time (an old transcript, a CLI that
   keeps none) breaks nothing. */
export function daySeparators(items, { gap = DAY_GAP_MS, now = Date.now() } = {}) {
  const out = new Map();
  let last = 0;
  for (const it of items) {
    if (it.kind !== 'user' || it.parent || !it.sentAt) continue;
    if (last && it.sentAt - last > gap) out.set(it.id, dayLabel(it.sentAt, now));
    last = it.sentAt;
  }
  return out;
}

// The latest thing an agent said, flattened to one line, for the rail.
export function lastReply(items, max = 200) {
  const it = (items || []).findLast((x) => x.kind === 'assistant' && !x.parent && x.text && !x.streaming);
  if (!it) return '';
  return plain(it.text).slice(0, max);
}

// Replays from older providers may only timestamp the user's turn. That is
// still a stable ordering key, unlike when a transcript was last touched.
export function lastReplyAt(items) {
  const index = (items || []).findLastIndex((x) => x.kind === 'assistant' && !x.parent && x.text && !x.streaming);
  if (index < 0) return 0;
  if (items[index].sentAt) return items[index].sentAt;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (items[i].kind === 'user' && !items[i].parent) return items[i].sentAt || 0;
  }
  return 0;
}

// Markdown down to the words, enough for a one-line preview.
export function plain(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\*\*|__|~~/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Which agent each message was sent to, by row id, in a chat that changed
   agent. Segment boundaries count the chat's raw items, subagent steps
   included, so the walk is over those and not the tree the transcript draws.
   One pass, so a long chat costs one lookup per row. Null for a chat that
   never changed agent: every row went to the one it is on. */
export function sentTo(items, segments) {
  if (!segments?.length) return null;
  const out = new Map();
  let k = 0;
  let provider = segments[0]?.provider || null;
  (items || []).forEach((it, i) => {
    while (k < segments.length && segments[k].from <= i) provider = segments[k++].provider;
    if (it.kind === 'user' && !it.parent) out.set(it.id, provider);
  });
  return out;
}
