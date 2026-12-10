/* #194: Run now belongs on the calendar independently of recurrence times. */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';
const { calendarEntries } = await import('../src/renderer/ui/lib/schedule-calendar.js');
const at = Date.parse('2026-12-10T09:00:00Z');
const scheduled = { routine: 'rt_1', at, on: true };
const due = { id: 'scheduled', routine: 'rt_1', due: new Date(at).toISOString(), state: 'done' };
const manual = { id: 'manual', routine: 'rt_1', manual: true, at: at + 5000, startedAt: at + 60000, state: 'done', reply: 'Morning check done' };
const entries = calendarEntries({ week: [scheduled], runs: [due, manual] });
assert.equal(entries.length, 2, 'the calendar must include a Run now entry as well as its scheduled occurrence');
assert.equal(entries[0].run, due, 'scheduled runs still attach at their due time');
const block = entries.find((e) => e.run?.id === manual.id);
assert.equal(block.at, manual.startedAt, 'a manual run goes at its actual start time');
assert.equal(block.run.reply, manual.reply);
assert.equal(block.on, true, 'an actual manual run is not dimmed by a paused routine');

const waiting = { ...manual, id: 'queued', state: 'queued', startedAt: null };
assert.equal(calendarEntries({ runs: [waiting] })[0].at, waiting.at, 'queued runs use their request time until they start');
const collision = calendarEntries({ week: [scheduled], runs: [due, { ...manual, at, startedAt: at }, { ...manual, id: 'another', at, startedAt: at }] });
assert.equal(collision.length, 3);
assert.equal(new Set(collision.map((e) => e.key)).size, 3, 'manual and scheduled runs at the same instant remain independently selectable');
assert.equal(collision.filter((e) => e.run?.manual).length, 2);
assert.deepEqual(calendarEntries({}), []);
assert.deepEqual(calendarEntries({ runs: [{ ...manual, startedAt: NaN, at: NaN }] }), [], 'bad timestamps do not create calendar blocks');
assert.equal(calendarEntries({ week: [scheduled], runs: [due] }).length, 1, 'scheduled ledger entries are not duplicated');
assert.equal(manual.startedAt, at + 60000, 'projection does not mutate ledger data');
console.log('PASS scheduled, manual, queued and simultaneous calendar entries');
