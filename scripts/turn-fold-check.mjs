/* How a turn's working folds, under plain node: which rows go into the one
   line and which never do, what the line says, where the agent's name and the
   line stand, and when a day line goes between two turns. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const {
  activityLine, blockedIn, deniedIn, foldable, turnFolds, daySeparators, dayLabel, doingNow, failedIn, lastReply, plain, sentTo,
} = await import('../src/renderer/ui/lib/turn-fold.js');

const tool = (id, name, extra) => ({ id, kind: 'tool', name, input: { file_path: `/src/${id}.js` }, state: 'output-available', ...extra });
const user = (id, extra) => ({ id, kind: 'user', text: 'do it', ...extra });
const reply = (id, text = 'ok') => ({ id, kind: 'assistant', text });

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`PASS ${name}`); };

check('the line counts the kinds of work in order', () => {
  const line = activityLine([
    tool('a', 'Bash', { input: { command: 'npm test' } }),
    tool('b', 'Read'), tool('c', 'Read'),
    tool('d', 'mcp__preview__browser_click'), tool('e', 'mcp__preview__browser_snapshot'), tool('f', 'mcp__conn__browser_navigate'),
  ]);
  assert.equal(line, 'Read 2 files · 3 browser steps · ran 1 command');
});

check('the line says singulars, edits and searches', () => {
  assert.equal(activityLine([tool('a', 'Grep'), tool('b', 'Edit')]), '1 search · edited 1 file');
  assert.equal(activityLine([tool('a', 'TodoRead'), tool('b', 'TodoRead')]), '2 other steps');
  assert.equal(activityLine([{ id: 'r', kind: 'reasoning', text: 'hm' }]), 'Thought it through');
  assert.equal(activityLine([]), '');
});

check('what never folds', () => {
  assert.equal(foldable({ id: 'p', kind: 'perm', tool: 'Bash' }), false, 'a permission card');
  assert.equal(foldable({ id: 'q', kind: 'perm', tool: 'AskUserQuestion' }), false, 'a question');
  assert.equal(foldable({ id: 'pl', kind: 'plan', entries: [] }), false, 'a checklist');
  assert.equal(foldable(tool('x', 'ExitPlanMode')), false, 'a proposed plan');
  assert.equal(foldable({ id: 'n', kind: 'note', error: true, text: 'boom' }), false, 'an error');
  assert.equal(foldable(reply('a')), false, 'a reply');
  assert.equal(foldable(user('u')), false, 'a message');
  assert.equal(foldable({ id: 'g', kind: 'agent', status: 'running' }), false, 'a subagent still running');
  assert.equal(foldable(tool('w', 'Bash', { waiting: true })), false, 'a call a subagent is stuck on');
  assert.equal(foldable(tool('bg', 'Bash', { taskId: 't1', status: 'running' })), false, 'a background command still running');
  assert.equal(foldable(tool('k', 'Read', { parent: 'agent1' })), false, 'a subagent\'s own row');
});

check('what folds', () => {
  assert.equal(foldable(tool('r', 'Read')), true);
  assert.equal(foldable(tool('f', 'Read', { state: 'output-error' })), true, 'a failed call folds, counted beside the line');
  assert.equal(foldable({ id: 'th', kind: 'reasoning', text: 'hm' }), true);
  assert.equal(foldable({ id: 'g', kind: 'agent', status: 'done' }), true, 'a subagent that finished');
  assert.equal(foldable(tool('bg', 'Bash', { taskId: 't1', status: 'completed' })), true);
});

check('turns, their fold and who speaks first', () => {
  const items = [
    user('u1'), reply('a1'), tool('t1', 'Read'), { id: 'p1', kind: 'perm', tool: 'Edit' }, tool('t2', 'Edit'), reply('a2'),
    user('u2'), tool('t3', 'Bash'), reply('a3'),
    user('u3'), reply('a4'),
  ];
  const { turns, byItem } = turnFolds(items, { busy: true });
  assert.deepEqual([...turns.keys()], ['start', 'u1', 'u2', 'u3']);
  const t1 = turns.get('u1');
  assert.deepEqual([...t1.ids], ['t1', 't2']);
  assert.equal(t1.first, 't1', 'the line stands where the working started');
  assert.equal(t1.head, 'a1', 'the name stands over the first thing the agent did');
  assert.equal(turns.get('u2').head, 't3', 'a turn that opens with working puts the name over the line');
  assert.equal(turns.get('u3').first, null, 'a turn with no working has no line');
  assert.equal(byItem.get('p1'), 'u1');
  assert.equal(turns.get('u3').live, true, 'only the last turn is live');
  assert.equal(t1.live, false);
});

check('a call a card is still asking about is never folded', () => {
  const input = { file_path: '/src/a.js', old_string: 'a', new_string: 'b' };
  const items = [
    user('u1'), tool('t0', 'Read'), tool('t1', 'Edit', { input, state: 'input-available' }),
    { id: 'p1', kind: 'perm', tool: 'Edit', forId: 't1', input },
    tool('t2', 'Bash'), { id: 'p2', kind: 'perm', tool: 'Bash', forId: 't2', decided: 'allow' },
  ];
  const t = turnFolds(items, { busy: true }).turns.get('u1');
  assert.deepEqual([...t.ids], ['t0', 't2'], 'the asked-about edit stays a row; an answered one folds');
});

check('a live turn says what it is doing', () => {
  const items = [tool('a', 'Read'), tool('b', 'Bash', { state: 'input-available', input: { command: 'npm test' } })];
  assert.match(doingNow(items), /npm test/);
  assert.equal(doingNow([tool('a', 'Read')]), '');
  assert.equal(failedIn([tool('a', 'Read', { state: 'output-error' }), tool('b', 'Read')]), 1);
});

check('day lines go between turns more than an hour apart', () => {
  const at = (h, m = 0) => new Date(2026, 11, 5, h, m).getTime();
  const now = at(20);
  const items = [
    user('u1', { sentAt: at(9, 40) }), reply('a1'),
    user('u2', { sentAt: at(10, 10) }), reply('a2'),
    user('u3', { sentAt: at(11, 30) }),
    user('u4'),
    user('u5', { sentAt: at(11, 31) }),
  ];
  const seps = daySeparators(items, { now });
  assert.deepEqual([...seps.entries()], [['u3', 'Today 11:30']], 'none over the first message, one where an hour passed');
  assert.equal(dayLabel(at(18, 5) - 86400000, now), 'Yesterday 18:05');
  assert.match(dayLabel(new Date(2026, 2, 3, 11, 20).getTime(), now), /^Tue 3 Mar 11:20$/);
  assert.match(dayLabel(new Date(2025, 2, 3, 11, 20).getTime(), now), /2025 11:20$/);
});

check('the rail preview is the last reply, flattened', () => {
  const items = [reply('a1', 'old'), user('u'), reply('a2', '## Done\n\nAll **green**. See [the log](http://x).\n\n```js\nx()\n```'), { id: 's', kind: 'assistant', text: 'half', streaming: true }];
  assert.equal(lastReply(items), 'Done All green. See the log.');
  assert.equal(lastReply([]), '');
  assert.equal(plain('use_agent and snake_case stay'), 'use_agent and snake_case stay');
  assert.equal(lastReply([reply('a', 'x'.repeat(500))], 50).length, 50);
});

check('each message knows the agent it went to, subagent steps counted', () => {
  // A Claude turn that ran a subagent, then a switch to an ACP agent. The
  // segment starts count the raw items, the subagent's two steps among them,
  // so counting only the top-level rows would put the ACP message under Claude.
  const items = [
    user('u1'), { id: 'g1', kind: 'agent', status: 'done' },
    tool('k1', 'Read', { parent: 'g1' }), tool('k2', 'Grep', { parent: 'g1' }), reply('a1'),
    { id: 'h', kind: 'handoff' }, user('u2'), reply('a2'),
  ];
  const segments = [{ provider: 'claude', session: 's1', from: 0 }, { provider: 'copilot', session: 's2', from: 5 }];
  const map = sentTo(items, segments);
  assert.equal(map.get('u1'), 'claude');
  assert.equal(map.get('u2'), 'copilot', 'the first ACP message is the ACP agent\'s, so its instructions block folds');
  const top = items.filter((it) => !it.parent);
  assert.notEqual(segments.findLast((x) => x.from <= top.findIndex((it) => it.id === 'u2')).provider, 'copilot', 'the old top-level count got this wrong');
  assert.equal(sentTo(items, []), null, 'a chat that never switched needs no map');
});

check('a denied call folds and the line says so; a waiting card never folds', () => {
  const denied = { id: 'd', kind: 'perm', tool: 'Bash', forId: 'x', decided: 'deny', input: { command: 'rm -rf /' } };
  const waiting = { id: 'w', kind: 'perm', tool: 'Bash', forId: 'y' };
  assert.equal(foldable(denied), true, 'a refused call folds with the turn');
  assert.equal(foldable(waiting), false, 'a card waiting on the person');
  assert.equal(foldable({ ...denied, decided: 'allow' }), false, 'an allowed answer is a mark, not a row');
  const items = [user('u1'), tool('a', 'Bash', { input: { command: 'ls' } }), denied, tool('y', 'Bash', { state: 'input-available' }), waiting];
  const { turns } = turnFolds(items, { busy: true });
  const t = turns.get('u1');
  assert.deepEqual([...t.ids], ['a', 'd'], 'the denied call is in the fold; the asked call and its card are not');
  assert.equal(deniedIn(t.items), 1);
  assert.equal(activityLine(t.items), 'Ran 1 command', 'a refused call did not run, so it is not counted');
  assert.equal(blockedIn(items), true);
  assert.equal(blockedIn(t.items), false);
});

console.log(`\n${passed} passed, 0 failed`);
