/* A run of browser calls read as one sentence of what was done to the page:
   "Opened a page, clicked, typed, captured page 2 times". The rows say which
   page and which button; the line says what happened, in the order it did.
   A batch counts as the steps inside it, since that is what it did.

   No JSX, so plain node checks it: scripts/browser-steps-check.mjs. */
import { toolImages, toolLabel } from './tools.js';

// Past tense, then present for the step still going.
const VERB = {
  navigate: ['opened', 'opening'],
  snapshot: ['read page', 'reading page'],
  text: ['read page', 'reading page'],
  html: ['read page', 'reading page'],
  screenshot: ['captured page', 'capturing page'],
  click: ['clicked', 'clicking'],
  type: ['typed', 'typing'],
  fill: ['typed', 'typing'],
  press: ['pressed a key', 'pressing a key'],
  find: ['found on page', 'finding on page'],
  evaluate: ['ran page script', 'running page script'],
  wait: ['waited', 'waiting'],
  waitFor: ['waited', 'waiting'],
  drag: ['dragged', 'dragging'],
  scroll: ['scrolled', 'scrolling'],
  select: ['selected', 'selecting'],
  hover: ['hovered', 'hovering'],
  tabs: ['checked tabs', 'checking tabs'],
  console: ['read console', 'reading console'],
  network: ['read network', 'reading network'],
  back: ['went back', 'going back'],
  forward: ['went forward', 'going forward'],
  reload: ['reloaded', 'reloading'],
  tab_new: ['opened a tab', 'opening a tab'],
  tab_select: ['switched tabs', 'switching tabs'],
  tab_close: ['closed a tab', 'closing a tab'],
  viewport: ['resized the page', 'resizing the page'],
  state: ['checked the browser', 'checking the browser'],
  show: ['showed the browser', 'showing the browser'],
  highlight: ['highlighted', 'highlighting'],
  record: ['recorded', 'recording'],
};

// Past six phrases a line stops being read, so it ends in a count instead.
const MAX_PHRASES = 6;
const SHOWN_WHEN_CUT = 4;
// Up to this many pictures ride on the line.
const MAX_THUMBS = 3;

const RUNNING = new Set(['input-available', 'input-streaming']);
const bare = (label) => String(label || '').replace(/^browser_/, '');

export const isBrowser = (item) => item?.kind === 'tool' && toolLabel(item.name).startsWith('browser_');

/* Every step the calls took, a batch opened into its own. Each is { tool },
   the bare name ("click"). */
export function browserActions(items) {
  const out = [];
  for (const it of items) {
    if (!isBrowser(it)) continue;
    const name = bare(toolLabel(it.name));
    const actions = name === 'batch' && Array.isArray(it.input?.actions) ? it.input.actions : null;
    if (actions?.length) for (const a of actions) out.push({ tool: bare(a?.tool) });
    else out.push({ tool: name });
  }
  return out;
}

const verb = (tool, now) => (VERB[tool] || [tool.replace(/_/g, ' '), tool.replace(/_/g, ' ')])[now ? 1 : 0];

/* The line. `running` puts the last step in the present tense, and that step
   is never folded into a repeat before it, so the line moves as it does. */
export function browserSentence(items, { running = false } = {}) {
  const actions = browserActions(items);
  if (!actions.length) return '';
  const phrases = [];
  actions.forEach((a, i) => {
    const now = running && i === actions.length - 1;
    const word = verb(a.tool, now);
    const prev = phrases.at(-1);
    if (prev && !now && !prev.now && prev.word === word) { prev.n += 1; prev.steps += 1; return; }
    phrases.push({ word, n: 1, steps: 1, now, tool: a.tool });
  });
  // "Opened a page" while the line is short enough to say so.
  if (phrases[0].tool === 'navigate' && phrases[0].n === 1 && phrases.length <= 3) {
    phrases[0].word = phrases[0].now ? 'opening a page' : 'opened a page';
  }
  const say = (p) => (p.n > 1 ? `${p.word} ${p.n} times` : p.word);
  let line;
  if (phrases.length > MAX_PHRASES) {
    const shown = phrases.slice(0, SHOWN_WHEN_CUT);
    const rest = phrases.slice(SHOWN_WHEN_CUT);
    const last = rest.at(-1);
    // A step still going is named, so the line says what is happening now.
    const more = rest.reduce((s, p) => s + p.steps, 0) - (last.now ? 1 : 0);
    line = `${shown.map(say).join(', ')}, and ${more} more ${more === 1 ? 'action' : 'actions'}`;
    if (last.now) line += `, ${say(last)}`;
  } else {
    line = phrases.map(say).join(', ');
    // One batch did all of it: say how many steps it took.
    const calls = items.filter(isBrowser);
    if (calls.length === 1 && actions.length > 1) line += ` in ${actions.length} steps`;
  }
  return line[0].toUpperCase() + line.slice(1);
}

/* Whether the run ends on a picture the agent took to look at last: a
   screenshot that is the final step and has landed. That one is drawn large
   under the line; the rest ride on it small. */
export function browserShots(items) {
  const calls = items.filter(isBrowser);
  const last = calls.at(-1);
  const all = calls.flatMap((it) => toolImages(it.output));
  const acts = browserActions(calls);
  const endsOnShot = !!last && !RUNNING.has(last.state) && last.state !== 'output-error'
    && acts.at(-1)?.tool === 'screenshot' && toolImages(last.output).length > 0;
  const shown = endsOnShot ? all.at(-1) : null;
  const thumbs = (shown ? all.slice(0, -1) : all).slice(-MAX_THUMBS);
  return { thumbs, shown };
}
