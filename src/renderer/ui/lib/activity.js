import { bucketOf, toolLabel, toolName, toolSummary, toolText } from './tools.js';
import { doingTool, isLive, nameOf } from './subagents.js';

/**
 * @typedef {'browser' | 'files' | 'changes'} Pane
 * @typedef {{ state: 'idle' }
 *   | { state: 'working', line: string, target: Pane | null }
 *   | { state: 'waiting', line: string }
 *   | { state: 'finished', line: string }} Activity
 *
 * `target` is the pane the call in flight touches, and null when nothing a
 * pane could show is going on: Bash runs inside the CLI, and thinking has no
 * call at all. `finished` is a turn that ended in a chat nobody has opened
 * since.
 */

export const IDLE = Object.freeze({ state: 'idle' });

const PANE = { browser: 'browser', file: 'files', edit: 'changes' };

const WANTS = {
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Write: 'write',
  Bash: 'run',
  Read: 'read',
  WebFetch: 'fetch',
};

const AT_ELEMENT = new Set(['browser_click', 'browser_hover', 'browser_highlight']);
const ELSEWHERE = 'in the page';
const REF = /^e\d+$/;

const PAGE_CHANGE = /browser_(navigate|back|forward|reload|tab_(select|new|close))$/;
const changesPage = (it) => PAGE_CHANGE.test(it.name);
// A find's lines are a snapshot's, so its refs are named the same way.
const isSnapshot = (it) => it.output != null && /browser_(snapshot|find)$/.test(it.name);

function elementName(items, before, ref) {
  for (let i = before - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== 'tool') continue;
    if (changesPage(it)) return null;
    if (!isSnapshot(it)) continue;
    const hit = new RegExp(`^\\s*- \\S+ ("(?:[^"\\\\]|\\\\.)*") \\[ref=${ref}\\]`, 'm').exec(toolText(it.output));
    return hit ? JSON.parse(hit[1]) : null;
  }
  return null;
}

function inputFor(items, at, label, input) {
  if (!AT_ELEMENT.has(label)) return input;
  const ref = input?.target;
  return { ...input, target: (REF.test(ref) && elementName(items, at, ref)) || ELSEWHERE };
}

export function wants(items, at) {
  const ask = items[at];
  if (ask.tool === 'AskUserQuestion') return 'Has a question';
  const label = toolLabel(ask.tool);
  return [
    'Wants to',
    WANTS[label] ?? toolName(label).toLowerCase(),
    toolSummary(label, inputFor(items, at, label, ask.input)),
  ].filter(Boolean).join(' ');
}

// One walk back from the newest item finds everything the line needs. The call
// or prose in flight only counts inside the current turn, so it stops counting
// at the message or note that opened or closed the turn. A permission, a live
// subagent or a command left running in the background counts wherever it sits.
function scan(items) {
  const found = { ask: -1, task: null, step: -1, edge: null };
  let behindTurnEdge = false;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    switch (it.kind) {
      case 'perm':
        if (!it.decided) found.ask = i;
        break;
      case 'agent':
        if (!found.task && isLive(it)) found.task = it;
        break;
      case 'tool':
        if (!found.task && it.taskId && isLive(it)) found.task = it;
        if (!behindTurnEdge && found.step < 0 && it.state === 'input-available') found.step = i;
        break;
      case 'assistant':
        if (!behindTurnEdge && found.step < 0 && it.streaming) found.step = i;
        break;
      case 'user':
        behindTurnEdge = true;
        found.edge ??= it;
        break;
      case 'note':
        behindTurnEdge = true;
        if (it.ended) found.edge ??= it;
        break;
    }
    if (found.ask >= 0) break;
  }
  return found;
}

const taskLine = (it) => (it.kind === 'agent' ? nameOf(it) : doingTool(it.name, it.input));

/**
 * @param {readonly object[]} items The chat's transcript, flat, subagent steps included.
 * @param {boolean} busy Whether a turn is running.
 * @param {boolean} seen Whether the person has opened the chat since its last turn ended.
 * @returns {Activity}
 */
export function chatActivity(items, busy, seen) {
  const { ask, task, step: at, edge } = scan(items);
  if (ask >= 0) return { state: 'waiting', line: wants(items, ask) };

  if (busy || task) {
    if (at < 0) return { state: 'working', line: task ? taskLine(task) : 'Thinking', target: null };
    const step = items[at];
    if (step.kind === 'assistant') return { state: 'working', line: 'Writing', target: null };
    const label = toolLabel(step.name);
    return {
      state: 'working',
      line: doingTool(step.name, inputFor(items, at, label, step.input)),
      target: PANE[bucketOf(step)] ?? null,
    };
  }

  if (!seen && edge?.ended) return { state: 'finished', line: edge.error ? 'Ended with an error' : 'Finished' };
  return IDLE;
}

/**
 * Every card in a chat still waiting on the person, oldest first, as Home's
 * Needs you strip draws them away from the chat: a permission (answerable
 * there with Allow or Deny), a question, or teammates paused on a request
 * (both opened in the chat, where the full card is). `line` is the same words
 * the rail's activity line uses, so the two never disagree.
 *
 * @param {readonly object[]} items
 * @returns {{ id: string, kind: 'permission' | 'question' | 'pause', line: string, tool?: string, at?: number }[]}
 */
export function pendingAsks(items) {
  const out = [];
  for (let i = 0; i < (items || []).length; i++) {
    const it = items[i];
    if (it.decided) continue;
    if (it.kind === 'teampause') {
      out.push({ id: it.id, kind: 'pause', line: it.title || 'Paused until you say', at: it.at });
    } else if (it.kind === 'perm') {
      const question = it.tool === 'AskUserQuestion';
      const first = question ? it.input?.questions?.[0]?.question : '';
      out.push({
        id: it.id,
        kind: question ? 'question' : 'permission',
        line: (question && typeof first === 'string' && first.trim()) || wants(items, i),
        tool: it.tool,
        at: it.at,
      });
    }
  }
  return out;
}
