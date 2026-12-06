import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './renderer-esm.mjs';

const require = createRequire(import.meta.url);
const { z } = require('zod');
const { browserTools } = require('../src/shared/browser-tools.js');
const { chatActivity, pendingAsks } = await import('../src/renderer/ui/lib/activity.js');

let n = 0;
const id = () => `i${++n}`;
const user = (text = 'go') => ({ id: id(), kind: 'user', text });
const said = (text = 'ok', streaming = false) => ({ id: id(), kind: 'assistant', text, streaming });
const tool = (name, input, over = {}) => ({ id: id(), kind: 'tool', name, input, state: 'input-available', ...over });
const done = (name, input, output) => tool(name, input, { state: 'output-available', output });
const perm = (name, input, over = {}) => ({ id: id(), kind: 'perm', tool: name, input, ...over });
const ended = (error = false) => ({ id: id(), kind: 'note', ended: true, error, text: error ? 'turn ended: error_during_execution 1.0s' : 'done in 1.0s' });
const note = (text) => ({ id: id(), kind: 'note', text });

const IDLE = { state: 'idle' };
const SNAPSHOT = [
  '- heading "Your cart" [ref=e2]',
  '- textbox "Coupon code" [ref=e12] value="SAVE10"',
  '- button "Apply" [ref=e13]',
  '- button "Checkout" [ref=e14]',
].join('\n');
const snapshot = (text = SNAPSHOT) => done('mcp__preview__browser_snapshot', {}, [{ type: 'text', text }]);

const is = (got, want, why) => assert.deepEqual(got, want, `${why}: ${JSON.stringify(got)}`);

is(chatActivity([], false, true), IDLE, 'an empty chat is idle');
is(chatActivity([user(), said(), done('Read', { file_path: '/r/a.js' }, 'x')], false, false), IDLE, 'a chat opened from disk is idle, not finished');

is(
  chatActivity([user(), tool('Read', { file_path: '/repo/src/cart.js' })], true, true),
  { state: 'working', line: 'Reading src/cart.js', target: 'files' },
  'a read in flight names the file and the Files pane',
);
is(
  chatActivity([user(), tool('Edit', { file_path: '/repo/src/cart.js' })], true, true),
  { state: 'working', line: 'Editing src/cart.js', target: 'changes' },
  'an edit in flight names the file and the Changes pane',
);
is(
  chatActivity([user(), tool('Bash', { command: 'npm test' })], true, true),
  { state: 'working', line: 'Running npm test', target: null },
  'a command touches no pane of ours, because it runs inside the CLI',
);
is(
  chatActivity([user(), said('Looking at the cart', true)], true, true),
  { state: 'working', line: 'Writing', target: null },
  'streaming prose reads as writing',
);
is(
  chatActivity([user(), done('Read', { file_path: '/r/a.js' }, 'x')], true, true),
  { state: 'working', line: 'Thinking', target: null },
  'a busy chat with nothing in flight is thinking',
);
is(
  chatActivity([user(), tool('Read', { file_path: '/r/a.js' }), tool('Grep', { pattern: 'applyCoupon' })], true, true),
  { state: 'working', line: 'Searching applyCoupon', target: null },
  'with two calls out, the newest names the line',
);

is(
  chatActivity([user('first'), tool('Read', { file_path: '/r/stale.js' }), note('interrupted'), user('second')], true, true),
  { state: 'working', line: 'Thinking', target: null },
  'a call left in flight by a stopped turn is not what the next turn is doing',
);

const agent = { id: id(), kind: 'agent', status: 'running', description: 'Audit the diff' };
is(
  chatActivity([user(), agent], false, true),
  { state: 'working', line: 'Audit the diff', target: null },
  'a subagent still running keeps an idle turn working and names itself',
);
is(
  chatActivity([user(), agent, tool('Grep', { pattern: 'rail' }, { parent: agent.id })], false, true),
  { state: 'working', line: 'Searching rail', target: null },
  'a subagent step in flight is what the chat is doing',
);
is(
  chatActivity([user(), { ...agent, status: 'done' }], false, true),
  IDLE,
  'a subagent that finished leaves the chat idle',
);

const server = tool('Bash', { command: 'npm run dev', run_in_background: true }, { state: 'output-available', output: 'started', taskId: 'b1', status: 'running' });
is(
  chatActivity([user(), server, ended()], false, true),
  { state: 'working', line: 'Running npm run dev', target: null },
  'a command left running in the background keeps an ended turn working',
);
is(
  chatActivity([user(), { ...server, status: 'done' }, ended()], false, false),
  { state: 'finished', line: 'Finished' },
  'a background command that finished lets the chat finish',
);
is(
  chatActivity([user(), tool('Read', { file_path: '/r/a.js' }, { state: 'output-available', output: 'x', status: 'running' }), ended()], false, true),
  IDLE,
  'a call with no task behind it is not background work',
);

is(
  chatActivity([user(), perm('Edit', { file_path: '/repo/src/cart.js' })], true, true),
  { state: 'waiting', line: 'Wants to edit src/cart.js' },
  'an undecided edit permission is waiting and names the file',
);
is(
  chatActivity([user(), perm('Bash', { command: 'npx playwright test checkout' })], true, true),
  { state: 'waiting', line: 'Wants to run npx playwright test checkout' },
  'a command permission says run',
);
is(
  chatActivity([user(), perm('Write', { file_path: '/repo/NOTES.md' })], true, true),
  { state: 'waiting', line: 'Wants to write repo/NOTES.md' },
  'a write permission says write',
);
is(
  chatActivity([user(), perm('AskUserQuestion', { questions: [] })], true, true),
  { state: 'waiting', line: 'Has a question' },
  'a question is waiting on the person too, and is not a request to run something',
);
is(
  chatActivity([user(), snapshot(), perm('mcp__preview__browser_click', { target: 'e13' })], true, true),
  { state: 'waiting', line: 'Wants to click Apply' },
  'a browser permission names the element the snapshot gave it',
);
is(
  chatActivity([user(), tool('Read', { file_path: '/r/a.js' }), perm('Edit', { file_path: '/r/b.js' })], true, true),
  { state: 'waiting', line: 'Wants to edit r/b.js' },
  'waiting wins over a call in flight',
);
is(
  chatActivity([user(), perm('Edit', { file_path: '/r/b.js' }, { decided: 'allow' })], true, true),
  { state: 'working', line: 'Thinking', target: null },
  'a decided permission no longer waits',
);

is(chatActivity([user(), said(), ended()], false, false), { state: 'finished', line: 'Finished' }, 'an unseen finished turn is finished');
is(chatActivity([user(), said(), ended(true)], false, false), { state: 'finished', line: 'Ended with an error' }, 'a failed turn says so');
is(chatActivity([user(), said(), ended()], false, true), IDLE, 'a finished turn the person has opened is idle');
is(
  chatActivity([user(), said(), ended(), note('the session ended, so its background work stopped')], false, false),
  { state: 'finished', line: 'Finished' },
  'a note after the turn ended does not hide that it ended',
);
is(chatActivity([user(), said(), ended(), user('more')], false, false), IDLE, 'a new message ends finished before the turn starts');
is(
  chatActivity([user(), said(), ended(), user('more'), tool('Bash', { command: 'ls' })], true, false),
  { state: 'working', line: 'Running ls', target: null },
  'the next turn is working whether or not the last one was seen',
);
is(chatActivity([user(), said(), note('context compacted')], false, false), IDLE, 'a note that does not end a turn does not finish one');

is(
  chatActivity([user(), snapshot(), tool('mcp__preview__browser_click', { target: 'e13' })], true, true),
  { state: 'working', line: 'Clicking Apply', target: 'browser' },
  'a click after a snapshot reads the element name',
);
is(
  chatActivity([user(), tool('mcp__preview__browser_click', { target: 'e13' })], true, true),
  { state: 'working', line: 'Clicking in the page', target: 'browser' },
  'a click with no snapshot has no name to give',
);
is(
  chatActivity([user(), snapshot(), tool('mcp__preview__browser_click', { target: 'e99' })], true, true),
  { state: 'working', line: 'Clicking in the page', target: 'browser' },
  'a ref the snapshot does not hold has no name to give',
);
is(
  chatActivity([user(), snapshot(), tool('mcp__preview__browser_click', { target: '#apply' })], true, true),
  { state: 'working', line: 'Clicking in the page', target: 'browser' },
  'a selector is not a name',
);
const PAGE_CHANGES = ['browser_navigate', 'browser_back', 'browser_forward', 'browser_reload', 'browser_tab_select', 'browser_tab_new', 'browser_tab_close'];
for (const name of PAGE_CHANGES) {
  for (const spelling of [`mcp__preview__${name}`, name, `mcp__conn__${name}`]) {
    is(
      chatActivity([user(), snapshot(), done(spelling, {}, 'ok'), tool('mcp__preview__browser_click', { target: 'e13' })], true, true),
      { state: 'working', line: 'Clicking in the page', target: 'browser' },
      `a click after ${spelling} does not read a snapshot from before it`,
    );
  }
  is(
    chatActivity([user(), snapshot(), tool(`mcp__preview__${name}`, {}), tool('mcp__preview__browser_hover', { target: 'e14' })], true, true),
    { state: 'working', line: 'Hovering in the page', target: 'browser' },
    `a hover after ${name} still in flight does not read a snapshot from before it`,
  );
  is(
    chatActivity([user(), snapshot(), done(`mcp__preview__${name}`, {}, 'ok'), perm('mcp__preview__browser_click', { target: 'e13' })], true, true),
    { state: 'waiting', line: 'Wants to click in the page' },
    `a permission after ${name} does not read a snapshot from before it`,
  );
  is(
    chatActivity([user(), done(`mcp__preview__${name}`, {}, 'ok'), snapshot(), tool('mcp__preview__browser_click', { target: 'e13' })], true, true),
    { state: 'working', line: 'Clicking Apply', target: 'browser' },
    `a snapshot taken after ${name} names the ref again`,
  );
}
is(
  chatActivity([user(), snapshot(), done('mcp__preview__browser_text', {}, 'x'), done('mcp__preview__browser_console', {}, 'x'), tool('mcp__preview__browser_click', { target: 'e13' })], true, true),
  { state: 'working', line: 'Clicking Apply', target: 'browser' },
  'reading the page does not change it',
);
is(
  chatActivity([user(), snapshot('- button "Reset" [ref=e13]'), snapshot(), tool('browser_click', { target: 'e13' })], true, true),
  { state: 'working', line: 'Clicking Apply', target: 'browser' },
  'the newest snapshot names the ref, under the bare tool name too',
);
is(
  chatActivity([user(), done('mcp__conn__browser_snapshot', {}, SNAPSHOT), tool('mcp__conn__browser_click', { target: 'e13' })], true, true),
  { state: 'working', line: 'Clicking Apply', target: 'browser' },
  'a snapshot and a click under the codex prefix pair up as well',
);
is(
  chatActivity([user(), snapshot('- button "Say \\"hi\\"" [ref=e13]'), tool('mcp__preview__browser_click', { target: 'e13' })], true, true),
  { state: 'working', line: 'Clicking Say "hi"', target: 'browser' },
  'an escaped quote in a name comes back as the quote',
);
is(
  chatActivity([user(), done('mcp__preview__browser_snapshot', {}, SNAPSHOT), tool('mcp__preview__browser_hover', { target: 'e14' })], true, true),
  { state: 'working', line: 'Hovering Checkout', target: 'browser' },
  'a hover reads the element name from a plain-string result',
);
is(
  chatActivity([user(), tool('mcp__preview__browser_navigate', { url: 'http://localhost:5173/cart' })], true, true),
  { state: 'working', line: 'Opening localhost:5173/cart', target: 'browser' },
  'a navigation names the page',
);
is(
  chatActivity([user(), tool('mcp__preview__browser_snapshot', {})], true, true),
  { state: 'working', line: 'Reading the page', target: 'browser' },
  'a snapshot in flight reads the page',
);
is(
  chatActivity([user(), tool('mcp__preview__browser_screenshot', {})], true, true),
  { state: 'working', line: 'Screenshotting', target: 'browser' },
  'a screenshot in flight reads as one',
);

const filler = (count) => Array.from({ length: count }, (_, i) => (i % 3
  ? done('Read', { file_path: `/repo/src/f${i}.js` }, 'x'.repeat(200))
  : said(`step ${i}`)));
const bigSnapshot = snapshot(Array.from({ length: 600 }, (_, i) => `- button "Item ${i}" [ref=e${i + 20}]`).join('\n'));
const click = (target) => tool('mcp__preview__browser_click', { target });

const LONG = {
  thinking: { items: [user(), ...filler(1999)], busy: true, seen: true, want: { state: 'working', line: 'Thinking', target: null } },
  click: { items: [user(), bigSnapshot, ...filler(1997), click('e21')], busy: true, seen: true, want: { state: 'working', line: 'Clicking Item 1', target: 'browser' } },
  waiting: { items: [user(), ...filler(1998), perm('Edit', { file_path: '/repo/src/cart.js' })], busy: true, seen: true, want: { state: 'waiting', line: 'Wants to edit src/cart.js' } },
  finished: { items: [user(), ...filler(1998), ended()], busy: false, seen: false, want: { state: 'finished', line: 'Finished' } },
};

const median = (run) => {
  for (let i = 0; i < 50; i++) run();
  const times = [];
  for (let i = 0; i < 200; i++) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[times.length >> 1];
};

const BUDGET_MS = 0.5;
for (const [name, { items, busy, seen, want }] of Object.entries(LONG)) {
  assert.ok(items.length >= 2000, `the ${name} transcript has ${items.length} items`);
  is(chatActivity(items, busy, seen), want, `a ${items.length}-item transcript reads its ${name} state`);
  const ms = median(() => chatActivity(items, busy, seen));
  console.log(`chatActivity ${name} on ${items.length} items: ${(ms * 1000).toFixed(0)} us at the median, budget ${BUDGET_MS * 1000} us`);
  assert.ok(ms < BUDGET_MS, `chatActivity took ${ms.toFixed(3)} ms on the ${name} transcript`);
}

for (const t of browserTools(z)) {
  const got = chatActivity([user(), tool(`mcp__preview__${t.name}`, {})], true, true);
  assert.equal(got.state, 'working', `${t.name} in flight is working`);
  assert.equal(got.target, 'browser', `${t.name} touches the browser pane`);
  assert.doesNotMatch(got.line, /browser_|mcp__/, `${t.name} reads as ${JSON.stringify(got.line)}, not its plumbing name`);
}

const frozen = Object.freeze([user(), Object.freeze(tool('Bash', Object.freeze({ command: 'ls' })))]);
is(chatActivity(frozen, true, true), { state: 'working', line: 'Running ls', target: null }, 'a frozen transcript reads the same, so chatActivity reads and never writes');

// Home's Needs you strip: every card still open, in order, in the rail's words.
{
  const asks = pendingAsks([
    user(),
    perm('Bash', { command: 'npm test' }, { decided: 'allow' }),
    perm('Bash', { command: 'npm run build' }),
    perm('AskUserQuestion', { questions: [{ question: 'Which colour?', options: [] }] }),
    { id: 'tp', kind: 'teampause', title: 'Ada and Dex paused' },
  ]);
  is(asks.map((a) => [a.kind, a.line]), [
    ['permission', 'Wants to run npm run build'],
    ['question', 'Which colour?'],
    ['pause', 'Ada and Dex paused'],
  ], 'pendingAsks lists the open cards, skips decided ones and words them as the rail does');
  is(pendingAsks([]), [], 'a chat with nothing open asks nothing');
}

console.log('activity-check: all passed');
