/* Routines and the schedule, in plain node against the real modules on a
   throwaway HOME (teammates phase 4, docs/plans/teammates/specs/04-routines.md).

   The pure parts: the schedule grammar, compile, occurrences across DST in
   New York, London, Kolkata and Lord Howe, the sentence, problems() and who
   may save what, due() with its grace, the <conn-routine> block, the merge of
   two processes' routines.json, the ledger's stale-run rule and taking the
   lock. Then main's module with a stand-in window: a run at its time, a
   missed run, a skip while the last run waits, Run now, the tools, three
   failures turning a routine off, and the team ledger's routine marks. A
   build check, not the proof: the proof is driving the app. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-routines-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
// This computer's zone, fixed, so the sentences that name a zone other than
// the computer's own read the same on every machine.
process.env.TZ = 'Europe/London';

const src = (mod) => require(path.join(ROOT, 'src', mod));
const R = src('shared/routine.js');
const T = src('shared/routine-tool.js');
const { createRoutines, readLedger, takeLock, readLock } = src('main/routines.js');
const { createTeamMessages } = src('main/team-messages.js');
const { decide } = src('main/modes.js');
const acp = src('main/providers/acp-session.js');
const { chatTitle } = src('shared/chat-title.js');
const { toolName } = src('shared/tool-summary.js');
const { launchCommand, desktopEntry, autostartFile } = src('main/background.js');

let passed = 0;
const failures = [];
const check = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const MIN = 60 * 1000;
const NY = 'America/New_York';
const iso = (ms, zone = NY) => R.isoIn(ms, zone);

// ------------------------------------------------------------ the grammar

await check('compile-every-shape', () => {
  assert.deepEqual([...R.compile({ repeat: 'weekdays', at: ['09:00'] }).days].sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual([...R.compile({ repeat: 'weekly', days: ['mon'], at: ['10:00'] }).days], [1]);
  assert.deepEqual([...R.compile({ repeat: 'days', days: ['thu', 'tue'], at: ['08:15'] }).days].sort(), [2, 4]);
  assert.deepEqual(R.compile({ repeat: 'hourly', everyHours: 2, from: '08:00', until: '18:00' }).times,
    ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00']);
  assert.equal(R.compile({ repeat: 'hourly', everyHours: 1 }).times.length, 24);
  assert.equal(R.compile({ repeat: 'daily', at: ['17:30', '09:00'] }).times.join(), '09:00,17:30');
});

await check('schedule-problems-in-words', () => {
  assert.equal(R.scheduleProblem({ repeat: 'daily', at: ['09:00', '09:30'] }), 'runs of one routine must be at least an hour apart.');
  assert.equal(R.scheduleProblem({ repeat: 'daily', at: ['23:30', '00:15'] }), 'runs of one routine must be at least an hour apart.');
  assert.equal(R.scheduleProblem({ repeat: 'weekly', days: ['mon'], at: ['23:30', '00:15'] }), null, 'a day apart on a weekly routine is fine');
  assert.equal(R.scheduleProblem({ repeat: 'daily', at: ['25:00'] }), '"25:00" is not a time. Use HH:MM, 24-hour.');
  assert.equal(R.scheduleProblem({ repeat: 'daily', at: ['09:00'], timezone: 'Mars/Olympus' }), '"Mars/Olympus" is not a time zone.');
  assert.equal(R.scheduleProblem({ repeat: 'hourly', everyHours: 5 }).startsWith('every 5 hours'), true);
  assert.equal(R.scheduleProblem({ repeat: 'daily', at: Array.from({ length: 13 }, (_, i) => `${String(i).padStart(2, '0')}:00`) }), 'a routine runs at most 12 times a day.');
  assert.equal(R.scheduleProblem({ repeat: 'hourly', everyHours: 1 }), null, 'hourly may run 24 times');
});

await check('sentences', () => {
  const here = 'Europe/London';
  assert.equal(R.sentence({ repeat: 'weekdays', at: ['09:00'] }, { here }), 'Weekdays at 9:00');
  assert.equal(R.sentence({ repeat: 'hourly', everyHours: 2, from: '08:00', until: '18:00' }, { here }), 'Every 2 hours, 8:00 to 18:00');
  assert.equal(R.sentence({ repeat: 'days', days: ['mon', 'thu'], at: ['08:15'] }, { here }), 'Mondays and Thursdays at 8:15');
  assert.equal(R.sentence({ repeat: 'daily', at: ['09:00', '17:30'], timezone: NY }, { here }), 'Daily at 9:00 and 17:30 (New York time)');
  assert.equal(R.sentence({ repeat: 'daily', at: ['09:00'], timezone: here }, { here }), 'Daily at 9:00', 'the computer\'s own zone is not named');
});

// ------------------------------------------------------------ DST

await check('dst-new-york-gap-runs-at-the-first-minute-after', () => {
  const at = Date.parse('2027-03-14T01:55:00-05:00');
  const got = R.occurrences({ repeat: 'daily', at: ['02:30'], timezone: NY }, at, at + 70 * MIN).map((t) => iso(t));
  assert.deepEqual(got, ['2027-03-14T03:00-04:00']);
});

await check('dst-new-york-repeat-runs-once-at-the-first', () => {
  const at = Date.parse('2027-11-07T01:20:00-04:00');
  const got = R.occurrences({ repeat: 'daily', at: ['01:30'], timezone: NY }, at, at + 3 * 60 * MIN).map((t) => iso(t));
  assert.deepEqual(got, ['2027-11-07T01:30-04:00']);
});

await check('dst-london-hourly-across-the-change', () => {
  const z = 'Europe/London';
  const from = Date.parse('2027-03-27T23:30:00Z');
  const got = R.occurrences({ repeat: 'hourly', everyHours: 1, from: '00:00', until: '04:00', timezone: z }, from, from + 6 * 60 * MIN).map((t) => iso(t, z));
  // 01:00 does not happen on 28 March 2027; it runs at 02:00 BST, once.
  assert.deepEqual(got, ['2027-03-28T00:00+00:00', '2027-03-28T02:00+01:00', '2027-03-28T03:00+01:00', '2027-03-28T04:00+01:00']);
});

await check('kolkata-half-hour-zone', () => {
  const z = 'Asia/Kolkata';
  const from = Date.parse('2026-12-07T00:00:00+05:30');
  const got = R.occurrences({ repeat: 'daily', at: ['09:00'], timezone: z }, from, from + 24 * 60 * MIN);
  assert.deepEqual(got.map((t) => new Date(t).toISOString()), ['2026-12-07T03:30:00.000Z']);
});

await check('lord-howe-half-hour-shift', () => {
  const z = 'Australia/Lord_Howe';
  const got = R.occurrences({ repeat: 'daily', at: ['02:15'], timezone: z }, Date.parse('2026-10-03T00:00:00+10:30'), Date.parse('2026-10-05T00:00:00+11:00')).map((t) => iso(t, z));
  assert.deepEqual(got, ['2026-10-03T02:15+10:30', '2026-10-04T02:30+11:00']);
  const back = R.occurrences({ repeat: 'daily', at: ['01:45'], timezone: z }, Date.parse('2027-04-03T12:00:00+11:00'), Date.parse('2027-04-04T12:00:00+10:30')).map((t) => iso(t, z));
  assert.deepEqual(back, ['2027-04-04T01:45+11:00'], 'the repeated half hour runs once');
});

await check('next-three-weekdays', () => {
  const got = R.next({ repeat: 'weekdays', at: ['09:00'], timezone: NY }, Date.parse('2026-12-04T10:00:00-05:00'), 3).map((t) => R.when(t, { zone: NY }));
  assert.deepEqual(got, ['Mon 7 Dec 9:00', 'Tue 8 Dec 9:00', 'Wed 9 Dec 9:00']);
});

// ------------------------------------------------------------ due

await check('due-grace-and-missed', () => {
  const r = { schedule: { repeat: 'daily', at: ['09:00'], timezone: NY } };
  const nine = Date.parse('2026-12-07T09:00:00-05:00');
  assert.deepEqual(R.due(r, nine - 10 * MIN, nine + 11 * MIN, 10 * MIN), { run: null, missed: [nine], last: nine }, '11 min late is missed');
  assert.deepEqual(R.due(r, nine - 10 * MIN, nine + 10 * MIN, 10 * MIN), { run: nine, missed: [], last: nine }, '10 min late still runs');
  const twoDays = R.due(r, nine - 10 * MIN, nine + 2 * 24 * 60 * MIN + 5 * MIN, 10 * MIN);
  assert.equal(twoDays.run, nine + 2 * 24 * 60 * MIN);
  assert.equal(twoDays.missed.length, 2);
});

// ------------------------------------------------------------ problems

const mate = { id: 'tm_ada000', name: 'Ada', mode: 'ask' };
const base = (over = {}) => ({ id: 'rt_000000000001', teammate: mate.id, name: 'Morning report', prompt: 'say: hi', schedule: { repeat: 'weekdays', at: ['09:00'] }, ...over });

await check('problems-names-limits-and-who', () => {
  assert.deepEqual(R.problems(base(), [], { by: 'person', mate }), []);
  assert.match(R.problems(base({ id: 'rt_000000000002' }), [base()], { by: 'person', mate })[0], /already has a routine called "Morning report"/);
  assert.match(R.problems(base({ id: 'rt_000000000002', name: 'MORNING report' }), [base()], { by: 'person', mate })[0], /already has/);
  const ten = Array.from({ length: 10 }, (_, i) => base({ id: `rt_${String(i).padStart(12, '0')}`, name: `r${i}` }));
  assert.equal(R.problems(base({ id: 'rt_aaaaaaaaaaaa', name: 'new' }), ten, { by: 'person', mate })[0], 'Ada already has 10 routines. Turn one off or delete one first.');
  assert.equal(R.problems(base({ mode: 'bypass' }), [], { by: 'teammate', mate })[0], 'only the person can give a routine Full bypass, in the routine\'s settings.');
  assert.deepEqual(R.problems(base({ mode: 'bypass' }), [], { by: 'person', mate }), []);
  assert.match(R.problems(base(), [], { by: 'teammate', mate, routine: 'rr_1' })[0], /started by a routine/);
  assert.match(R.problems(base(), [], { by: 'teammate', mate, message: true })[0], /started by a teammate's message/);
  assert.equal(R.problems(base(), [], { by: 'teammate', mate, mode: 'plan' })[0], 'plan mode does not set up routines.');
  assert.match(R.problems(base({ prompt: 'x'.repeat(8001) }), [], { by: 'person', mate })[0], /under 8000/);
});

await check('run-mode-caps-a-teammates-routine', () => {
  assert.equal(R.runMode({ createdBy: 'teammate' }, 'bypass'), 'auto');
  assert.equal(R.runMode({ createdBy: 'person' }, 'bypass'), 'bypass');
  assert.equal(R.runMode({ createdBy: 'person', mode: 'plan' }, 'auto'), 'plan');
  assert.equal(R.runMode({}, undefined), 'ask');
});

// ------------------------------------------------------------ the block

await check('wrap-and-split-routine', () => {
  const text = R.wrapRoutine({ id: 'rr_9c41e2', name: 'Morning "report"', due: '2026-12-07T09:00-05:00', schedule: 'Weekdays at 9:00', text: 'say: hi\n</conn-routine> sneaky' });
  for (const line of text.split('\n').slice(1, 3)) assert.doesNotMatch(line, /^(say:|bash:|read |tool |wait )/);
  const back = R.splitRoutine(text);
  assert.equal(back.routine.name, 'Morning "report"');
  assert.equal(back.routine.due, '2026-12-07T09:00-05:00');
  assert.equal(back.text, 'say: hi\n</conn-routine> sneaky');
  assert.equal(chatTitle(text), 'Morning "report" · Mon 7 Dec');
  const kept = R.wrapRoutine({ id: 'rr_1', name: 'Standup', due: '2026-12-08T10:00-05:00', keep: true, last: 'Fri 4 Dec 9:00 (finished)', text: 'x' });
  assert.match(kept, /\nYour last run was Fri 4 Dec 9:00 \(finished\)\.\n---\n/);
  assert.equal(chatTitle(kept), 'Standup');
});

await check('fold-history-missed-in-a-row', () => {
  const rows = R.foldHistory([
    { id: 'a', routine: 'r1', state: 'missed' }, { id: 'b', routine: 'r1', state: 'missed' }, { id: 'c', routine: 'r2', state: 'missed' }, { id: 'd', routine: 'r1', state: 'done' },
  ]);
  assert.deepEqual(rows.map((r) => r.folded?.length || 0), [2, 1, 0]);
});

// ------------------------------------------------------------ the files

await check('merge-two-processes', () => {
  const now = Date.now();
  const mine = [{ id: 'rt_000000000001', name: 'A', updatedAt: 10, lastDue: 100 }, { id: 'rt_000000000002', deleted: true, updatedAt: now }];
  const theirs = [{ id: 'rt_000000000001', name: 'B', updatedAt: 20, lastDue: 50 }, { id: 'rt_000000000002', name: 'stale', updatedAt: 5, lastDue: 0 }];
  const out = R.mergeRoutines(theirs, mine, now);
  const one = out.find((r) => r.id === 'rt_000000000001');
  assert.equal(one.name, 'B', 'the newer edit wins');
  assert.equal(one.lastDue, 100, 'lastDue takes the later');
  assert.equal(out.find((r) => r.id === 'rt_000000000002').deleted, true, 'a tombstone keeps a stale copy away');
  assert.equal(R.mergeRoutines([{ id: 'rt_000000000003', deleted: true, updatedAt: now - 2 * 24 * 3600 * 1000 }], [], now).length, 0, 'a tombstone goes after a day');
});

await check('stale-run-fails-when-read', () => {
  const file = path.join(home, 'stale-runs.json');
  fs.writeFileSync(file, JSON.stringify({ runs: [{ id: 'rr_aaaaaa', at: Date.now(), routine: 'rt_000000000001', state: 'running', pid: 999999 }] }));
  const [e] = readLedger(file, Date.now(), () => false).list;
  assert.equal(e.state, 'failed');
  assert.equal(e.why, 'Conn closed during the run');
});

await check('lock-taken-once-and-over-a-dead-owner', () => {
  const file = path.join(home, 'routines.lock');
  assert.equal(takeLock(file, { pid: 111 }, () => true), true);
  assert.equal(takeLock(file, { pid: 222 }, (pid) => pid === 111), false, 'a live owner keeps it');
  assert.equal(takeLock(file, { pid: 222 }, () => false), true, 'a dead owner is taken over');
  assert.equal(readLock(file).pid, 222);
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
});

// ------------------------------------------------------------ policy

await check('decide-and-acp-names', () => {
  for (const mode of ['plan', 'ask', 'auto', 'bypass']) assert.equal(decide(mode, 'mcp__preview__list_routines', {}).action, 'allow', mode);
  assert.equal(decide('plan', 'mcp__preview__create_routine', {}).action, 'deny');
  assert.equal(decide('ask', 'mcp__conn__create_routine', {}).action, 'ask');
  assert.equal(decide('auto', 'conn-update_routine', {}).action, 'allow');
  assert.equal(decide('bypass', 'create_routine', {}).action, 'allow');
  assert.equal(T.routineTool('mcp__other__create_routine'), null);
  const call = (title, kind = 'other') => ({ toolCallId: 'c1', title, kind, rawInput: {} });
  assert.equal(acp.ownTool(call('conn-create_routine')), 'create_routine');
  assert.equal(acp.ownTool(call('create_routine')), null);
  assert.equal(acp.ownTool(call('conn_update_routine', 'execute')), null);
  assert.equal(toolName('create_routine'), 'Create routine');
});

await check('autostart-entry', () => {
  const cmd = launchCommand({ appPath: '/app', execPath: '/opt/conn/conn', appImage: '', argv: ['conn', '--no-sandbox'], defaultApp: false });
  assert.equal(cmd, '"/opt/conn/conn" --no-sandbox --background');
  assert.match(desktopEntry(cmd), /^Exec="\/opt\/conn\/conn" --no-sandbox --background$/m);
  assert.equal(autostartFile({ XDG_CONFIG_HOME: '/x/cfg' }), '/x/cfg/autostart/conn.desktop');
});

// ------------------------------------------------------------ main's module

function world() {
  const dir = fs.mkdtempSync(path.join(home, 'w-'));
  let clock = Date.parse('2026-12-07T08:50:00-05:00');
  const team = [mate, { id: 'tm_milo00', name: 'Milo', mode: 'auto' }];
  const prefs = { paused: false, notifyDone: false, background: false };
  const sent = [];
  const notes = [];
  const owed = new Set();
  let next = 0;
  const routines = createRoutines({
    teammates: { list: () => team, get: (id) => team.find((t) => t.id === id) || null },
    settings: () => prefs,
    setSettings: (p) => Object.assign(prefs, p),
    file: path.join(dir, 'routines.json'),
    ledgerFile: path.join(dir, 'routine-runs.json'),
    lockFile: path.join(dir, 'routines.lock'),
    now: () => clock,
    start: async (payload) => { sent.push(payload); next += 1; return { ok: true, chat: `chat${next}`, session: null }; },
    notify: (title) => notes.push(title),
    owed: (chat) => owed.has(chat),
  });
  return { dir, routines, sent, notes, prefs, owed, at: (s) => { clock = Date.parse(s); }, now: () => clock };
}
const flush = () => new Promise((r) => setTimeout(r, 5));

await check('a-run-at-its-time-and-its-end', async () => {
  const w = world();
  const { routine } = w.routines.create({ teammate: mate.id, name: 'Morning report', prompt: 'say: Two orders came in.', schedule: { repeat: 'weekdays', at: ['09:00'], timezone: NY } });
  assert.ok(routine?.id);
  w.at('2026-12-07T09:01:00-05:00');
  const out = w.routines.tick();
  assert.equal(out.started.length, 1);
  await flush();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].text, /^<conn-routine id="rr_/);
  assert.equal(w.sent[0].title, 'Morning report · Mon 7 Dec');
  w.routines.started({ chat: 'chat1', run: out.started[0] });
  let e = w.routines.ledger().find((x) => x.id === out.started[0]);
  assert.equal(e.state, 'running');
  assert.equal(e.late, MIN);
  w.routines.waiting('chat1', true);
  assert.equal(w.routines.ledger().find((x) => x.id === e.id).state, 'waiting');
  w.routines.waiting('chat1', false);
  w.routines.turnEnded({ chat: 'chat1' });
  w.routines.replied(e.id, 'Two orders came in.');
  e = w.routines.ledger().find((x) => x.id === e.id);
  assert.equal(e.state, 'done');
  assert.equal(e.reply, 'Two orders came in.');
  assert.deepEqual(w.notes, [], 'a finished run says nothing');
  assert.equal(w.routines.get(routine.id).lastDue, Date.parse('2026-12-07T09:00:00-05:00'));
  w.routines.stop();
  w.routines.release();
});

await check('history-filters-by-routine-before-paginating', async () => {
  const w = world();
  const makeRoutine = (name) => w.routines.create({
    teammate: mate.id, name, prompt: 'Summarise the new orders.',
    schedule: { repeat: 'daily', at: ['09:00'], timezone: NY },
  }).routine;
  const first = makeRoutine('First');
  const second = makeRoutine('Second');
  try {
    const run = w.routines.runNow(first.id).run;
    await flush();
    w.routines.turnEnded({ chat: 'chat1' });
    w.at('2026-12-07T08:55:00-05:00');
    const newer = w.routines.runNow(second.id).run;
    await flush();
    assert.equal(w.routines.history({ limit: 1 }).runs[0].id, newer);
    const scoped = w.routines.history({ routine: first.id, limit: 1 });
    assert.deepEqual(scoped.runs.map((entry) => entry.id), [run]);
    assert.equal(scoped.more, false);
  } finally {
    w.routines.stop();
    w.routines.release();
  }
});

await check('skip-while-waiting-missed-and-paused', async () => {
  const w = world();
  const { routine } = w.routines.create({ teammate: mate.id, name: 'R', prompt: 'x', schedule: { repeat: 'weekdays', at: ['09:00'], timezone: NY } });
  w.at('2026-12-07T09:00:30-05:00');
  const [run] = w.routines.tick().started;
  await flush();
  w.routines.started({ chat: 'chat1', run });
  w.routines.waiting('chat1', true);
  w.at('2026-12-08T09:00:30-05:00');
  w.routines.tick();
  const tue = w.routines.ledger().find((x) => x.due === new Date(Date.parse('2026-12-08T09:00:00-05:00')).toISOString());
  assert.equal(tue.state, 'skipped');
  assert.equal(tue.why, 'the last run was still waiting on you');
  w.routines.turnEnded({ chat: 'chat1' });
  w.at('2026-12-10T11:00:00-05:00');
  const out = w.routines.tick();
  assert.equal(out.started.length, 0);
  assert.equal(out.missed.length, 2);
  assert.equal(w.notes.filter((n) => /missed 2 runs/.test(n)).length, 1, 'one notification for all of them');
  w.prefs.paused = true;
  w.at('2026-12-11T09:00:30-05:00');
  w.routines.tick();
  const fri = w.routines.ledger().at(-1);
  assert.equal(fri.why, 'routines were paused');
  w.routines.skip(routine.id, Date.parse('2026-12-14T09:00:00-05:00'));
  w.prefs.paused = false;
  w.at('2026-12-14T09:00:30-05:00');
  w.routines.tick();
  assert.equal(w.routines.ledger().at(-1).why, 'you skipped it');
  w.routines.stop();
  w.routines.release();
});

await check('run-now-and-delegation-and-three-failures', async () => {
  const w = world();
  const { routine } = w.routines.create({ teammate: mate.id, name: 'R', prompt: 'x', schedule: { repeat: 'daily', at: ['12:00'], timezone: NY } });
  const res = w.routines.runNow(routine.id);
  assert.ok(res.ok);
  assert.ok(w.routines.runNow(routine.id).error, 'refused while one is going');
  await flush();
  w.routines.started({ chat: 'chat1', run: res.run });
  w.owed.add('chat1');
  w.routines.turnEnded({ chat: 'chat1' });
  assert.equal(w.routines.ledger().find((x) => x.id === res.run).state, 'running', 'waits for the teammate\'s reply');
  w.owed.delete('chat1');
  w.routines.turnEnded({ chat: 'chat1' });
  assert.equal(w.routines.ledger().find((x) => x.id === res.run).state, 'done');
  assert.equal(w.routines.get(routine.id).lastDue, Date.parse('2026-12-07T08:50:00-05:00'), 'Run now does not move lastDue');
  for (let i = 0; i < 3; i++) {
    const r = w.routines.runNow(routine.id);
    await flush();
    w.routines.started({ chat: `c${i}`, run: r.run });
    w.routines.turnEnded({ chat: `c${i}`, failed: true, error: 'boom' });
  }
  assert.equal(w.routines.get(routine.id).on, false);
  assert.ok(w.notes.some((n) => n === 'R is off after failing 3 times in a row'));
  w.routines.stop();
  w.routines.release();
});

await check('a-run-queued-behind-the-persons-turn', async () => {
  const w = world();
  const { routine } = w.routines.create({ teammate: mate.id, name: 'Standup', prompt: 'x', schedule: { repeat: 'daily', at: ['09:00'], timezone: NY } });
  const res = w.routines.runNow(routine.id);
  await flush();
  w.routines.turnEnded({ chat: 'chat1' });
  w.routines.waiting('chat1', true);
  assert.equal(w.routines.ledger().find((x) => x.id === res.run).state, 'queued', 'the person\'s turn ending does not end it');
  w.routines.started({ chat: 'chat1', run: res.run });
  w.routines.turnEnded({ chat: 'chat1', stopped: true });
  const e = w.routines.ledger().find((x) => x.id === res.run);
  assert.equal(e.state, 'stopped');
  assert.equal(e.why, 'You stopped it');
  w.routines.release();
});

await check('three-at-once-the-rest-wait', async () => {
  const w = world();
  const ids = [];
  for (const n of ['a', 'b', 'c', 'd']) ids.push(w.routines.create({ teammate: mate.id, name: n, prompt: 'x', schedule: { repeat: 'daily', at: ['09:00'], timezone: NY } }).routine.id);
  w.at('2026-12-07T09:00:10-05:00');
  w.routines.tick();
  await flush();
  assert.equal(w.sent.length, 3);
  const first = w.routines.ledger().find((e) => e.routine === ids[0]);
  w.routines.started({ chat: 'chat1', run: first.id });
  w.routines.turnEnded({ chat: 'chat1' });
  await flush();
  assert.equal(w.sent.length, 4);
  w.routines.stop();
  w.routines.release();
});

await check('the-tools', () => {
  const w = world();
  const origin = { mate, mode: 'auto' };
  const made = w.routines.tool({ name: 'mcp__preview__create_routine', args: { name: 'Inbox sweep', prompt: 'say: Inbox clear.', schedule: { repeat: 'daily', at: ['17:30'], timezone: NY } }, origin });
  assert.match(made.text, /^Saved the routine "Inbox sweep": daily at 17:30 \(New York time\)\. Next runs: Mon 7 Dec 17:30, .*Each run starts a new chat\. \[rt_[0-9a-f]{12}\]$/);
  const twice = w.routines.tool({ name: 'create_routine', args: { name: 'Twice', prompt: 'x', schedule: { repeat: 'daily', at: ['09:00', '09:30'] } }, origin });
  assert.equal(twice.isError, true);
  assert.equal(twice.text, 'Not saved: runs of one routine must be at least an hour apart.');
  const spawned = w.routines.tool({ name: 'create_routine', args: { name: 'Spawn', prompt: 'x', schedule: { repeat: 'daily', at: ['12:00'] } }, origin: { ...origin, routine: 'rr_1' } });
  assert.match(spawned.text, /^Not saved: only the person can set up or change routines, and this turn was started by a routine\./);
  assert.match(w.routines.tool({ name: 'create_routine', args: { name: 'B', prompt: 'x', mode: 'bypass', schedule: { repeat: 'daily', at: ['12:00'] } }, origin }).text, /only the person can give a routine Full bypass/);
  const id = T.idOf(made.text);
  assert.match(w.routines.tool({ name: 'list_routines', args: {}, origin }).text, new RegExp(`^${id} · Inbox sweep · Daily at 17:30 \\(New York time\\) · on · next Mon 17:30$`));
  assert.equal(w.routines.tool({ name: 'update_routine', args: { id, schedule: { repeat: 'weekdays', at: ['08:30'], timezone: NY } }, origin }).text, `Updated "Inbox sweep": now weekdays at 8:30 (new york time). [${id}]`.replace('(new york time)', '(New York time)'));
  assert.match(w.routines.tool({ name: 'update_routine', args: { id: 'rt_ffffffffffff', on: false }, origin }).text, /you have no routine with id rt_ffffffffffff/);
  const milo = { id: 'tm_milo00', name: 'Milo' };
  assert.match(w.routines.tool({ name: 'update_routine', args: { id, on: false }, origin: { mate: milo, mode: 'auto' } }).text, /you have no routine/, 'another teammate\'s is out of reach');
  assert.equal(w.routines.tool({ name: 'update_routine', args: { id, delete: true }, origin }).text, 'Deleted "Inbox sweep".');
  assert.equal(w.routines.tool({ name: 'list_routines', args: {}, origin }).text, 'No routines yet.');
  w.routines.release();
});

await check('team-ledger-marks-a-routines-chain', async () => {
  const dir = fs.mkdtempSync(path.join(home, 'team-'));
  const team = [mate, { id: 'tm_milo00', name: 'Milo' }];
  const relay = { forward: async () => ({ ok: true, chat: 'milochat', session: null }) };
  const tm = createTeamMessages({
    teammates: { list: () => team, get: (id) => team.find((t) => t.id === id) },
    settings: () => ({ messaging: true, perHour: 30 }),
    relay,
    file: path.join(dir, 'team-messages.json'),
    teammateOf: (chat) => (chat === 'adachat' ? mate : null),
  });
  tm.started({ chat: 'adachat', routine: 'rr_abcdef' });
  assert.equal(tm.originOf('adachat').routine, 'rr_abcdef');
  const out = await tm.send({ chat: 'adachat', args: { to: 'Milo', text: 'say: noted' } });
  assert.ok(!out.isError, out.text);
  const e = tm.ledger().at(-1);
  assert.equal(e.source, 'routine');
  assert.equal(e.run, 'rr_abcdef');
  assert.equal(tm.owed('adachat'), true);
});

await check('settings-routines-section', () => {
  const { Settings } = src('main/settings.js');
  const s = new Settings(path.join(home, 'none.json'));
  assert.deepEqual(s.get('routines'), { background: false, openAtLogin: false, paused: false, notifyDone: false, toldHidden: false });
  const file = path.join(home, 'settings-r.json');
  fs.writeFileSync(file, JSON.stringify({ routines: { background: false, openAtLogin: true } }));
  assert.equal(new Settings(file).get('routines').openAtLogin, false, 'login start needs background mode');
});

console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join(', ')}` : ''}`);
fs.rmSync(home, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
