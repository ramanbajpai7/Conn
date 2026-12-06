/* Home's logic in plain node: the countdown words, the next runs across the
   team, and what the team finished lately. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { countdown, comingUp, recentlyDone } = await import('../src/renderer/ui/lib/home.js');

const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;
const H = 60 * MIN;

assert.equal(countdown(NOW - 1, NOW), 'now', 'a time gone by is now');
assert.equal(countdown(NOW + 30 * 1000, NOW), 'in under a minute');
assert.equal(countdown(NOW + 12 * MIN, NOW), 'in 12 min');
assert.equal(countdown(NOW + 80 * MIN, NOW), 'in 1 h 20 min');
assert.equal(countdown(NOW + 2 * H, NOW), 'in 2 h');
assert.equal(countdown(NOW + 5 * H + 10 * MIN, NOW), 'in 5 h');
assert.equal(countdown(NOW + 26 * H, NOW), 'in 1 day');
assert.equal(countdown(NOW + 70 * H, NOW), 'in 3 days');
assert.equal(countdown(Number.NaN, NOW), '', 'no time, no words');

const data = {
  routines: [
    { id: 'r1', name: 'Morning sweep', teammate: 'ada', on: true },
    { id: 'r2', name: 'Weekly notes', teammate: 'dex', on: false },
    { id: 'r3', name: 'Lunch check', teammate: 'sana', on: true },
  ],
  upcoming: [
    { routine: 'r1', at: NOW + H },
    { routine: 'r2', at: NOW + 2 * H },
    { routine: 'r3', at: NOW + 3 * H, skipped: true },
    { routine: 'r1', at: NOW + 25 * H },
    { routine: 'r3', at: NOW + 27 * H },
    { routine: 'r1', at: NOW + 49 * H },
    { routine: 'r3', at: NOW + 51 * H },
  ],
};
const next = comingUp(data, 5);
assert.deepEqual(next.map((u) => [u.routine, u.at - NOW]), [
  ['r1', H], ['r3', 3 * H],
], 'each routine that is on, once, at its next run, soonest first');
assert.equal(next[0].name, 'Morning sweep');
assert.equal(next[0].teammate, 'ada');
assert.equal(next[1].skipped, true, 'a skipped run says so');
const later = comingUp({ routines: [{ id: 'w', name: 'Weekly', teammate: 'sana', on: true, next: [new Date(NOW + 100 * H).toISOString()] }], upcoming: [] });
assert.deepEqual(later.map((u) => [u.routine, u.at - NOW]), [['w', 100 * H]], 'a routine past the list falls back to its own next time');
assert.deepEqual(comingUp(null), [], 'nothing loaded, nothing coming up');

const done = recentlyDone({
  chats: [
    { teammate: 'ada', key: 'c1', id: 's1', at: NOW - 5 * MIN, reply: 'Cart page is fixed.', title: 'Fix cart' },
    { teammate: 'dex', key: 'c2', id: 's2', at: NOW - MIN, reply: 'Still going', busy: true },
    { teammate: 'sana', key: 'c3', id: 's3', at: NOW - 10 * MIN, reply: 'Morning notes written.' },
    { teammate: null, key: 'c4', id: 's4', at: NOW, reply: 'A plain chat' },
    { teammate: 'ada', key: 'c5', id: 's5', at: NOW - 2 * MIN, reply: 'Waiting', waiting: true },
  ],
  runs: [
    { id: 'run1', teammate: 'sana', name: 'Morning notes', state: 'done', endedAt: NOW - 10 * MIN, chat: 'c3', reply: 'Morning notes written.' },
    { id: 'run2', teammate: 'dex', name: 'Weekly notes', state: 'running', startedAt: NOW - MIN },
    { id: 'run3', teammate: 'ada', name: 'Sweep', state: 'failed', endedAt: NOW - 20 * MIN },
  ],
});
assert.deepEqual(done.map((d) => d.id), ['chat:c1', 'run:run1', 'run:run3'],
  'finished chats and ended runs, newest first; a run stands for its own chat, running and waiting ones and plain chats stay out');
assert.equal(done[2].state, 'failed', 'a failed run says so');
assert.equal(recentlyDone({ chats: Array.from({ length: 20 }, (_, i) => ({ teammate: 'ada', key: `k${i}`, id: `s${i}`, at: NOW - i, reply: 'x' })) }).length, 8, 'eight at most');

console.log('home-check: all passed');
