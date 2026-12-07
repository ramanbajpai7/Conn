/* What a project session has done so far for one piece of a teammate's work,
   read from that chat's own items, for the progress card in the teammate's
   chat: the steps in a few plain lines ("read 4 files", "edited README.md",
   "ran 2 commands"), the step it is on now, and the files it changed.
   Conn writes these itself, so watching costs no model turns. */
import { activityOf } from './messenger';

const base = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
const fileOf = (input) => base(input?.file_path || input?.path || input?.notebook_path || input?.filePath);
const short = (s, n = 48) => {
  const one = String(s || '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

// The kind of step a tool call is, and what it touched.
function stepOf(item) {
  const name = String(item.name || '').replace(/^mcp__[^_]+__/, '');
  const input = item.input && typeof item.input === 'object' ? item.input : {};
  switch (name) {
    case 'Read': case 'read': case 'NotebookRead':
      return { verb: 'read', what: fileOf(input) || 'a file' };
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': case 'edit': case 'Write': case 'write': case 'apply_patch': case 'patch':
      return { verb: 'edited', what: fileOf(input) || 'files', file: true };
    case 'Bash': case 'bash': case 'shell':
      return { verb: 'ran', what: short(input.command || input.description || 'a command'), command: true };
    case 'Grep': case 'Glob': case 'grep': case 'glob': case 'LS': case 'list':
      return { verb: 'searched', what: 'the code' };
    case 'WebFetch': case 'WebSearch': case 'webfetch': case 'websearch':
      return { verb: 'looked up', what: 'the web' };
    case 'TodoWrite': case 'todowrite':
      return { verb: 'planned', what: 'the steps' };
    case 'Task': case 'Agent':
      return { verb: 'handed off', what: short(input.description || 'a task') };
    default:
      return null;
  }
}

// One line for a run of steps of the same kind.
function lineOf(group) {
  const { verb, items } = group;
  const names = [...new Set(items.map((s) => s.what))];
  const failed = items.some((s) => s.failed);
  let text;
  if (verb === 'read') text = names.length === 1 ? `read ${names[0]}` : `read ${names.length} files`;
  else if (verb === 'edited') text = names.length <= 2 ? `edited ${names.join(', ')}` : `edited ${names.length} files`;
  else if (verb === 'ran') text = items.length === 1 ? `ran ${names[0]}` : `ran ${items.length} commands`;
  else if (verb === 'handed off') text = `handed off ${names[0]}`;
  else text = `${verb} ${names[0]}`;
  return { text, verb, failed, running: items.some((s) => s.running) };
}

/* The progress of work `id` in a project chat: the items after the message
   that handed it over (a follow-up starts its own run), folded into steps. */
export function workProgress(chat, id, taskOf) {
  if (!chat) return null;
  const items = chat.items || [];
  let start = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'user' && taskOf(items[i]) === id) { start = i; break; }
  }
  const run = start >= 0 ? items.slice(start + 1) : items;
  const groups = [];
  for (const it of run) {
    if (it.kind !== 'tool' || it.parent) continue;
    const step = stepOf(it);
    if (!step) continue;
    const running = it.state === 'input-available' || it.state === 'input-streaming';
    const failed = it.state === 'output-error';
    const last = groups[groups.length - 1];
    const entry = { ...step, running, failed };
    if (last && last.verb === step.verb) last.items.push(entry);
    else groups.push({ verb: step.verb, items: [entry] });
  }
  const steps = groups.map(lineOf);
  const edited = [...new Set(groups.filter((g) => g.verb === 'edited').flatMap((g) => g.items.map((s) => s.what)))];
  return {
    steps,
    edited,
    now: chat.busy ? activityOf(run) : '',
    startedAt: chat.busy ? chat.startedAt || 0 : 0,
    asks: run.filter((it) => it.kind === 'perm' && !it.decided),
  };
}
