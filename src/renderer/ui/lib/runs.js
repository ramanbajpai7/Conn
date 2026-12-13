// A turn is mostly tool calls, and one line each turns twenty greps into a
// screenful of scrolling past your own work. So a run of them folds: whatever
// is running stays a row you can read, and everything it already did becomes
// the one line above it saying how much of what. An edit that carries a diff
// breaks the run and keeps its own row, because that diff is something to
// read. An edit that only names a file is a step, and a stack of those is
// the same kind of noise as a stack of greps.
import { editHunks } from './diff.js';
import { toolLabel } from './tools.js';
import { isBrowser } from './browser-steps.js';
import { teamTool } from '../../../shared/team-message.js';
import { routineTool } from '../../../shared/routine-tool.js';
import { memoryTool, LINE_TOOLS as MEMORY_LINE_TOOLS } from '../../../shared/memory-tool.js';
import { skillTool } from '../../../shared/skill-tool.js';

// Two browser calls already read better as one sentence than as two rows.
export const BROWSER_FOLD_AT_CALLS = 2;

// Two calls are not a run worth folding: it would cost a click and save a line.
export const FOLD_AT_CALLS = 3;

const routineLine = (name) => {
  const r = routineTool(name);
  return r === 'create_routine' || r === 'update_routine';
};

export function runs(items) {
  const out = [];
  let thoughts = [];
  const releaseThoughts = () => {
    for (const it of thoughts) out.push({ id: it.id, item: it });
    thoughts = [];
  };
  for (const item of items) {
    const last = out[out.length - 1];
    if (item.kind === 'reasoning' && last?.run) {
      thoughts.push(item);
      continue;
    }
    const label = item.kind === 'tool' ? toolLabel(item.name) : '';
    // A message to a teammate is a line of the conversation, not a step.
    // Nor is a routine set up or changed: it draws as a line of its own.
    // A note saved or changed draws as the turn's Memory line, never a step.
    // A skill saved or suggested draws its own line or card (phase 6).
    const foldable = item.kind === 'tool' && label !== 'ExitPlanMode' && !teamTool(item.name) && !routineLine(item.name)
      && !MEMORY_LINE_TOOLS.has(memoryTool(item.name)) && skillTool(item.name) !== 'save_skill' && !editHunks(label, item.input || {});
    // Browser calls run apart from the rest, so they read as one sentence of
    // what was done to the page.
    if (foldable && last?.run && last.browser === isBrowser(item)) {
      last.run.push(...thoughts, item);
      last.calls += 1;
      thoughts = [];
      continue;
    }
    releaseThoughts();
    out.push(foldable ? { id: item.id, run: [item], calls: 1, browser: isBrowser(item) } : { id: item.id, item });
  }
  releaseThoughts();
  return out;
}

export const SHOW_AFTER_MS = 2000;

// Only a call that was watched has both ends. A replayed one has neither, and
// a duration made up from the transcript would be a guess.
export function callSpan(item) {
  const ms = item.at && item.end ? item.end - item.at : 0;
  return ms >= SHOW_AFTER_MS ? ms : null;
}

export function runSpan(items) {
  const starts = items.map((it) => it.at).filter(Boolean);
  const ends = items.map((it) => it.end).filter(Boolean);
  if (!starts.length || !ends.length) return null;
  const ms = Math.max(...ends) - Math.min(...starts);
  return ms >= SHOW_AFTER_MS ? ms : null;
}
