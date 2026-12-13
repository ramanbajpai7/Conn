/* What a run of browser calls says in its one line, and which pictures ride
   on it, under plain node. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { browserSentence, browserShots } = await import('../src/renderer/ui/lib/browser-steps.js');
const { runs } = await import('../src/renderer/ui/lib/runs.js');

const call = (tool, extra) => ({ id: `${tool}${Math.random()}`, kind: 'tool', name: `mcp__conn__browser_${tool}`, input: {}, state: 'output-available', ...extra });
const shot = (path, extra) => call('screenshot', { output: [{ type: 'text', text: 'note' }, { type: 'image', path }], ...extra });
const say = (tools, opts) => browserSentence(tools.map((t) => call(t)), opts);

assert.equal(say(['navigate', 'screenshot']), 'Opened a page, captured page');
assert.equal(say(['navigate', 'snapshot', 'screenshot', 'click', 'type', 'screenshot']),
  'Opened, read page, captured page, clicked, typed, captured page');
assert.equal(say(['click', 'screenshot', 'screenshot', 'find', 'evaluate', 'fill', 'press', 'wait']),
  'Clicked, captured page 2 times, found on page, ran page script, and 3 more actions');
assert.equal(browserSentence([call('batch', { input: { actions: [{ tool: 'click' }, { tool: 'wait' }, { tool: 'browser_screenshot' }] } })]),
  'Clicked, waited, captured page in 3 steps');
assert.equal(say(['navigate', 'click', 'click'], { running: true }), 'Opened a page, clicked, clicking');
assert.equal(say(['tabs', 'console', 'network', 'hover', 'drag']), 'Checked tabs, read console, read network, hovered, dragged');

// Thumbnails: the earlier shots; the last one drawn large when the run ends on it.
const a = shot('/a.png'); const b = shot('/b.png'); const c = shot('/c.png'); const d = shot('/d.png');
let s = browserShots([a, call('click'), b, c, d]);
assert.equal(s.shown.path, '/d.png');
assert.deepEqual(s.thumbs.map((x) => x.path), ['/a.png', '/b.png', '/c.png']);
s = browserShots([a, call('click')]);
assert.equal(s.shown, null);
assert.deepEqual(s.thumbs.map((x) => x.path), ['/a.png']);
s = browserShots([a, shot('/e.png', { state: 'input-available', output: undefined })]);
assert.equal(s.shown, null, 'a shot still being taken is not drawn large');

// The shape a live Claude turn hands the renderer: main (lighten) swaps the
// base64 for the PNG path read from Conn's own note; a replayed transcript
// still has the bytes.
const live = call('screenshot', { name: 'mcp__preview__browser_screenshot', output: [
  { type: 'text', text: '457x808 sent, 457x808 saved to /tmp/conn-shots-1000/shot-1.png' },
  { type: 'image', path: '/tmp/conn-shots-1000/shot-1.png' },
] });
const replayed = call('screenshot', { name: 'mcp__preview__browser_screenshot', output: [
  { type: 'text', text: '457x808 sent, 457x808 saved to /tmp/x.png' },
  { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/' } },
] });
s = browserShots([call('navigate', { name: 'mcp__preview__browser_navigate' }), replayed, live]);
assert.equal(s.shown.path, '/tmp/conn-shots-1000/shot-1.png');
assert.equal(s.thumbs[0].source.data, '/9j/');

// Browser calls run apart from other calls.
const shape = runs([call('click'), call('screenshot'), { id: 'r', kind: 'tool', name: 'Read', input: {}, state: 'output-available' }])
  .map((g) => ({ n: g.run.length, browser: g.browser }));
assert.deepEqual(shape, [{ n: 2, browser: true }, { n: 1, browser: false }]);

console.log('browser-steps-check: all passed');
