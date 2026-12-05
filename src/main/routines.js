'use strict';
/* Routines and the schedule (teammates phase 4): keeping the routines,
   working out when each is due, starting the runs and keeping a record of
   them.

   Main decides and the window does: as with teammates' messages
   (team-messages.js), the window owns the chats and their queues, so a run is
   handed to it through `start(run)`, a relay today. Phase 7's headless Conn
   swaps that one function and keeps the rest. Main owns the end of a run,
   though: every agent's session ends a turn with a `result` message that
   main already sees, so a hidden window that paints slowly cannot hold a run
   open. The window only adds the reply's text when it has it.

   One process runs the schedule: the one holding routines.lock. Every window
   is its own process (openInNewWindow), and two schedulers would run each
   routine twice. The others read the files, edit routines and run Run now in
   their own window, but never start a scheduled run.

   The scheduler looks every 30 seconds rather than sleeping until the next
   due time: a long timer drifts across sleep and clock changes, and a look
   at fifty routines costs nothing. Whatever fell between the last look and
   now is handled by one rule (`due` in shared/routine.js): the newest due
   time runs if it is at most ten minutes old, the rest are missed, and
   missed runs are reported, never replayed (the owner's decision).

   Both files are kept like teammates.json: reads never throw, a corrupt file
   is set aside before the first save, writes go to a temporary file and are
   renamed. Any window may write them, so a save reads the file first and
   merges by id. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const R = require('../shared/routine');
const T = require('../shared/routine-tool');

const { LIMITS, OPEN_STATES } = R;
const KEEP = 2000;
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const TICK_MS = 30 * 1000;
// How long main waits for the window to send a finished run's reply text.
const REPLY_WAIT_MS = 30 * 1000;
const LEDGER_STATES = new Set(R.STATES);
const STALE = 'Conn closed during the run';
const MISSED_MAX = 100;

const newId = () => `rt_${crypto.randomBytes(6).toString('hex')}`;
const newRunId = () => `rr_${crypto.randomBytes(5).toString('hex')}`;
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// ----------------------------------------------------------------- files

/* A JSON file's contents, or null; `corrupt` when something is there that
   does not parse, so the first save can set it aside instead of losing it. */
function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { data: null, corrupt: false }; }
  try { return { data: JSON.parse(text), corrupt: false }; } catch { return { data: null, corrupt: true }; }
}

function writeAtomic(file, value, mode) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1), mode ? { mode } : undefined);
    fs.renameSync(tmp, file);
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}

function setAside(file) {
  try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
}

function readRoutines(file) {
  const { data, corrupt } = readJson(file);
  const list = Array.isArray(data?.routines) ? data.routines : [];
  const out = list.filter((r) => r && typeof r.id === 'string' && R.ID.test(r.id)).map((r) => (r.deleted
    ? { id: r.id, deleted: true, updatedAt: Number(r.updatedAt) || 0 }
    : R.normalize(r)));
  return { list: out, corrupt };
}

/* The ledger's entries, each checked, the newest KEEP and none older than
   KEEP_MS. An entry still queued, running or waiting whose process is gone
   ran in a window that is gone, so it is failed here. */
function readLedger(file, now = Date.now(), isAlive = alive) {
  const { data, corrupt } = readJson(file);
  const list = Array.isArray(data?.runs) ? data.runs : [];
  const out = list.filter((e) => e && typeof e.id === 'string' && R.RUN_ID.test(e.id) && LEDGER_STATES.has(e.state) && Number(e.at) > 0);
  for (const e of out) {
    if (OPEN_STATES.has(e.state) && e.pid !== process.pid && !isAlive(e.pid)) {
      Object.assign(e, { state: 'failed', why: STALE, endedAt: e.endedAt || e.at });
    }
  }
  return { list: prune(out, now), corrupt };
}

function prune(list, now = Date.now()) {
  return list.filter((e) => e.at > now - KEEP_MS).sort((a, b) => a.at - b.at).slice(-KEEP);
}

/* Taking the scheduler (spec section 7.2). `wx` makes the file's creation
   the test, so two processes starting together cannot both win. A file left
   by a process that is gone is taken over. Answers whether this process
   holds it now. */
function takeLock(file, info, isAlive = alive) {
  const create = () => {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeSync(fd, JSON.stringify(info)); } finally { fs.closeSync(fd); }
    return true;
  };
  try { return create(); } catch (e) { if (e.code !== 'EEXIST') return false; }
  const held = readJson(file).data;
  if (held?.pid === info.pid) return true;
  if (held && isAlive(held.pid)) return false;
  // Its owner is gone (or the file is unreadable): clear it and try once.
  try { fs.unlinkSync(file); } catch {}
  try { return create(); } catch { return false; }
}

const readLock = (file) => readJson(file).data;

// ------------------------------------------------------------ the module

function createRoutines({
  teammates,
  settings = () => ({}),
  setSettings = () => {},
  file,
  ledgerFile,
  lockFile,
  now: realNow = Date.now,
  start = async () => ({ error: 'no window' }),
  notify = () => {},
  emit = () => {},
  owed = () => false,
  sessionOf = () => null,
  lockInfo = () => ({}),
  isAlive = alive,
} = {}) {
  let offset = 0;
  const now = () => realNow() + offset;

  let { list: routines, corrupt: routinesCorrupt } = readRoutines(file);
  let { list: ledger, corrupt: ledgerCorrupt } = readLedger(ledgerFile, now(), isAlive);
  const touched = new Set();

  let owner = false;
  let timer = null;
  const waitQ = [];               // run ids waiting for one of the three places
  const sent = new Set();         // run ids handed to the window, not ended
  const chatRun = new Map();      // chat -> run id of the routine turn in it
  const replyTimers = new Map();  // run id -> timer
  const sleeps = [];              // [{ from, to }] the computer was asleep
  let asleepSince = null;

  const live = () => routines.filter((r) => !r.deleted);
  const byId = (id) => live().find((r) => r.id === id) || null;
  const runById = (id) => (id ? ledger.find((e) => e.id === id) || null : null);
  const mateOf = (r) => teammates.get(r?.teammate) || null;
  const openRunOf = (routineId) => ledger.find((e) => e.routine === routineId && OPEN_STATES.has(e.state) && (e.pid === process.pid ? (sent.has(e.id) || waitQ.includes(e.id)) : isAlive(e.pid))) || null;

  // ------------------------------------------------------------ saving

  function saveRoutines() {
    if (routinesCorrupt) { setAside(file); routinesCorrupt = false; }
    routines = R.mergeRoutines(readRoutines(file).list, routines, now());
    writeAtomic(file, { routines }, 0o600);
  }

  /* A change to the routines: what another window wrote is read in first, so
     this save does not undo it. */
  function mutate(fn) {
    routines = R.mergeRoutines(readRoutines(file).list, routines, now());
    const out = fn();
    saveRoutines();
    emit('changed', { routines: true });
    return out;
  }

  function saveLedger() {
    if (ledgerCorrupt) { setAside(ledgerFile); ledgerCorrupt = false; }
    const theirs = readLedger(ledgerFile, now(), isAlive).list.filter((e) => !touched.has(e.id) && !ledger.some((x) => x.id === e.id));
    ledger = prune([...ledger, ...theirs], now());
    writeAtomic(ledgerFile, { runs: ledger }, 0o600);
  }

  function changedRuns(...entries) {
    for (const e of entries) if (e) touched.add(e.id);
    saveLedger();
    emit('changed', { runs: entries.filter(Boolean).map((e) => ({ ...e })) });
  }

  // Read what other windows wrote, for a page that is looking.
  function reload() {
    routines = R.mergeRoutines(readRoutines(file).list, routines, now());
    const theirs = readLedger(ledgerFile, now(), isAlive).list;
    const mine = new Map(ledger.filter((e) => touched.has(e.id)).map((e) => [e.id, e]));
    ledger = prune([...theirs.filter((e) => !mine.has(e.id)), ...mine.values()], now());
  }

  // ------------------------------------------------------------ the lock

  const info = () => ({ pid: process.pid, at: now(), ...lockInfo() });

  function holdLock() {
    if (owner) {
      // Another process that raced the same dead owner may have won; it
      // holds the file, so this one stands down.
      const held = readLock(lockFile);
      if (held?.pid === process.pid) return true;
      if (held && isAlive(held.pid)) { owner = false; return false; }
    }
    owner = takeLock(lockFile, info(), isAlive);
    return owner;
  }

  // The lock says whether its owner is in background mode, for a relaunch.
  function refreshLock() {
    if (!owner) return;
    const held = readLock(lockFile);
    if (held?.pid !== process.pid) return;
    writeAtomic(lockFile, info(), 0o600);
  }

  function release() {
    if (!owner) return;
    owner = false;
    const held = readLock(lockFile);
    if (held?.pid === process.pid) try { fs.unlinkSync(lockFile); } catch {}
  }

  // ------------------------------------------------------------ the record

  function record(r, fields) {
    const e = {
      id: newRunId(),
      at: now(),
      routine: r.id,
      teammate: r.teammate,
      name: r.name,
      due: null,
      manual: false,
      late: 0,
      state: 'queued',
      why: '',
      chat: null,
      session: null,
      startedAt: null,
      endedAt: null,
      reply: '',
      pid: process.pid,
      ...fields,
    };
    ledger.push(e);
    return e;
  }

  const sleepAt = (ms) => sleeps.some((s) => ms >= s.from && ms <= s.to);
  const missedWhy = (ms) => (sleepAt(ms) ? 'the computer was asleep' : 'Conn was not running');

  // ------------------------------------------------------------ starting

  function lastRunWords(r, except) {
    const prev = ledger.filter((e) => e.routine === r.id && e.id !== except && e.startedAt).sort((a, b) => b.startedAt - a.startedAt)[0];
    if (!prev) return '';
    const zone = R.zoneOf(r.schedule.timezone);
    return `${R.when(prev.due ? Date.parse(prev.due) : prev.startedAt, { zone })} (${T.STATE_WORDS[prev.state] || prev.state})`;
  }

  function queue(e) {
    waitQ.push(e.id);
    pump();
  }

  // Start what fits in the three places, oldest first; a run that waited 30
  // minutes for one is skipped.
  function pump() {
    while (waitQ.length) {
      const e = runById(waitQ[0]);
      if (!e || e.state !== 'queued') { waitQ.shift(); continue; }
      if (now() - e.at > LIMITS.waitMs) {
        waitQ.shift();
        Object.assign(e, { state: 'skipped', why: 'too many runs at once', endedAt: now() });
        changedRuns(e);
        continue;
      }
      if (sent.size >= LIMITS.atOnce) return;
      waitQ.shift();
      dispatch(e);
    }
  }

  async function dispatch(e) {
    const r = byId(e.routine);
    const mate = mateOf(r);
    if (!r || !mate) {
      end(e, 'failed', r ? 'its teammate is no longer on the team' : 'the routine was deleted');
      return;
    }
    sent.add(e.id);
    const zone = R.zoneOf(r.schedule.timezone);
    const keep = r.chat.kind === 'keep';
    const dueMs = e.due ? Date.parse(e.due) : null;
    const text = R.wrapRoutine({
      id: e.id,
      name: r.name,
      due: dueMs ? R.isoIn(dueMs, zone) : '',
      at: R.isoIn(now(), zone),
      schedule: R.sentence(r.schedule),
      manual: e.manual,
      keep,
      last: keep ? lastRunWords(r, e.id) : '',
      text: r.prompt,
    });
    const block = R.splitRoutine(text).routine;
    let res;
    try {
      res = await start({
        run: e.id,
        teammate: mate.id,
        routine: { id: r.id, name: r.name, chat: { ...r.chat }, mode: R.runMode(r, mate.mode) },
        title: R.routineTitle(block),
        text,
      });
    } catch (err) {
      res = { error: err?.message || String(err) };
    }
    if (res?.error) {
      end(e, 'failed', res.error);
      return;
    }
    e.chat = typeof res.chat === 'string' ? res.chat : e.chat;
    e.session = typeof res.session === 'string' ? res.session : e.session;
    if (res.replaced) e.why = 'Its chat was gone, so a new one was started';
    // Not tied to the chat's turns yet: a turn of the person's ahead of it in
    // the queue must not end it. started() ties it when its message goes.
    changedRuns(e);
  }

  /* A routine is due: run it, or say why not. */
  function startDue(r, dueMs) {
    const going = openRunOf(r.id);
    if (going) {
      return record(r, {
        due: iso(dueMs), state: 'skipped', endedAt: now(),
        why: going.state === 'waiting' ? 'the last run was still waiting on you' : 'the last run was still going',
      });
    }
    const e = record(r, { due: iso(dueMs) });
    queue(e);
    return e;
  }

  // ------------------------------------------------------------ ending

  function end(e, state, why = '') {
    if (!e || !OPEN_STATES.has(e.state)) return;
    sent.delete(e.id);
    const at = waitQ.indexOf(e.id);
    if (at >= 0) waitQ.splice(at, 1);
    for (const [chat, id] of chatRun) if (id === e.id) chatRun.delete(chat);
    Object.assign(e, { state, endedAt: now(), ...(why && { why }) });
    if (!e.session && e.chat) e.session = sessionOf(e.chat) || null;
    const r = byId(e.routine);
    if (r && state !== 'stopped') {
      mutate(() => {
        const cur = byId(r.id);
        if (!cur) return;
        if (state === 'done') cur.failStreak = 0;
        if (state === 'failed') cur.failStreak = (cur.failStreak || 0) + 1;
        // The one chat every run keeps, saved by its first run.
        if (cur.chat.kind === 'keep' && e.session && cur.chat.session !== e.session) {
          cur.chat = { kind: 'keep', session: e.session, ...(e.chat && { chat: e.chat }) };
        }
        if (cur.failStreak >= LIMITS.fails && cur.on) {
          cur.on = false;
          cur.updatedAt = now();
          notify(`${cur.name} is off after failing ${LIMITS.fails} times in a row`, 'Turn it back on from the Schedule page once it is fixed.', { page: 'schedule' });
        }
      });
    }
    changedRuns(e);
    if (state === 'failed') notify(`${e.name} failed`, why || 'The run ended with an error.', { chat: e.chat });
    else if (state === 'done' && settings()?.notifyDone) notify(`${e.name} finished`, e.reply ? e.reply.slice(0, 140) : 'The run is done.', { chat: e.chat });
    if (state === 'done' && !e.reply) {
      clearTimeout(replyTimers.get(e.id));
      replyTimers.set(e.id, setTimeout(() => {
        replyTimers.delete(e.id);
        const x = runById(e.id);
        if (x && !x.reply && !x.why) { x.why = 'No reply text was recorded'; changedRuns(x); }
      }, REPLY_WAIT_MS));
      replyTimers.get(e.id).unref?.();
    }
    emit('ended', { run: e.id, chat: e.chat, state });
    pump();
  }

  // ------------------------------------------------------------ the tick

  function tick() {
    const out = { started: [], missed: [] };
    if (!holdLock()) return out;
    reload();
    const t = now();
    const paused = !!settings()?.paused;
    const missedBy = new Map();
    const fresh = [];
    for (const r of live()) {
      if (!r.on) continue;
      const d = R.due(r, r.lastDue || t, t, LIMITS.graceMs);
      if (d.last === (r.lastDue || t)) continue;
      // A machine off for weeks would owe a row for every due time; the
      // newest MISSED_MAX are kept, which History folds into one row anyway.
      for (const ms of d.missed.slice(-MISSED_MAX)) {
        const e = record(r, { due: iso(ms), state: 'missed', why: missedWhy(ms), endedAt: t });
        fresh.push(e);
        out.missed.push(e.id);
        missedBy.set(r.id, (missedBy.get(r.id) || 0) + 1);
      }
      if (d.run !== null) {
        const skipped = r.skips.includes(iso(d.run));
        if (skipped || paused) {
          fresh.push(record(r, { due: iso(d.run), state: 'skipped', why: skipped ? 'you skipped it' : 'routines were paused', endedAt: t }));
        } else {
          const e = startDue(r, d.run);
          if (e.state === 'queued') out.started.push(e.id);
          fresh.push(e);
        }
      }
      // Due times handled move lastDue on; skips in the past are let go.
      r.lastDue = d.last;
      r.skips = r.skips.filter((s) => Date.parse(s) > t);
    }
    if (fresh.length) {
      saveRoutines();
      changedRuns(...fresh);
      emit('changed', { routines: true });
    }
    const runs = [...missedBy.values()].reduce((a, b) => a + b, 0);
    if (runs) {
      const n = missedBy.size;
      const first = runById(out.missed[0]);
      const why = first?.why === 'the computer was asleep' ? 'while the computer was asleep' : 'while Conn was not running';
      notify(`${n === 1 ? byId([...missedBy.keys()][0])?.name || '1 routine' : `${n} routines`} missed ${runs} ${runs === 1 ? 'run' : 'runs'} ${why}`, 'Open the Schedule page to see them and run one now.', { page: 'schedule', filter: 'missed' });
      emit('missed', { runs, routines: n });
    }
    pump();
    return out;
  }

  function begin() {
    if (timer) return;
    tick();
    timer = setInterval(tick, TICK_MS);
    timer.unref?.();
  }

  function stopTimer() {
    clearInterval(timer);
    timer = null;
  }

  // ------------------------------------------------------------ views

  function view(r, t) {
    const nextRuns = R.next(r.schedule, t, 3);
    const last = ledger.filter((e) => e.routine === r.id && e.state !== 'skipped').sort((a, b) => (b.startedAt || b.at) - (a.startedAt || a.at))[0] || null;
    const going = openRunOf(r.id);
    return {
      ...r,
      sentence: R.sentence(r.schedule),
      next: nextRuns,
      last: last && { id: last.id, state: last.state, due: last.due, startedAt: last.startedAt, at: last.at },
      going: going && { id: going.id, state: going.state, chat: going.chat },
    };
  }

  /* What the Schedule page draws: the routines, the next ten runs across the
     ones that are on, the occurrences and runs in the week asked for, and
     the scheduler's own clock, which the page draws against. */
  function list({ from, to } = {}) {
    reload();
    const t = now();
    const all = live();
    const upcoming = all.filter((r) => r.on)
      .flatMap((r) => R.next(r.schedule, t, 10).map((at) => ({ routine: r.id, at, skipped: r.skips.includes(iso(at)) })))
      .sort((a, b) => a.at - b.at)
      .slice(0, 10);
    const lo = Number.isFinite(from) ? from : t - 7 * 24 * 3600 * 1000;
    const hi = Number.isFinite(to) ? to : t + 7 * 24 * 3600 * 1000;
    // A time from before the routine existed was never going to run, so the
    // week leaves it out rather than drawing it as if it had been skipped.
    const week = all.flatMap((r) => R.occurrences(r.schedule, Math.max(lo - 1, (r.createdAt || 0) - 1), hi).map((at) => ({ routine: r.id, at, on: r.on })));
    const runs = ledger.filter((e) => {
      const at = e.due ? Date.parse(e.due) : e.startedAt || e.at;
      return at >= lo && at <= hi;
    }).map((e) => ({ ...e }));
    return {
      now: t,
      owner,
      settings: { ...settings() },
      routines: all.map((r) => view(r, t)),
      upcoming,
      week,
      runs,
      // Every run still going, wherever its due time falls: the Board's
      // Routine chip and the list's preview read these.
      open: ledger.filter((e) => OPEN_STATES.has(e.state) && (e.pid === process.pid || isAlive(e.pid))).map((e) => ({ ...e })),
      counts: counts(),
    };
  }

  // What the rail's Schedule button shows.
  function counts() {
    const open = ledger.filter((e) => OPEN_STATES.has(e.state) && (e.pid === process.pid || isAlive(e.pid)));
    return {
      waiting: open.filter((e) => e.state === 'waiting').length,
      going: open.filter((e) => e.state === 'running' || e.state === 'queued').length,
      lastMissed: Math.max(0, ...ledger.filter((e) => e.state === 'missed').map((e) => e.at)),
    };
  }

  const WHEN = (e) => (e.due ? Date.parse(e.due) : e.startedAt || e.at);
  function history({ before, filter = 'all', limit = 50 } = {}) {
    reload();
    const match = {
      all: () => true,
      needs: (e) => e.state === 'waiting',
      failed: (e) => e.state === 'failed',
      missed: (e) => e.state === 'missed',
    }[filter] || (() => true);
    const sorted = ledger.filter(match).sort((a, b) => WHEN(b) - WHEN(a) || b.at - a.at);
    const from = before ? sorted.findIndex((e) => WHEN(e) < before) : 0;
    const page = from < 0 ? [] : sorted.slice(from, from + limit);
    return { runs: page.map((e) => ({ ...e })), more: from >= 0 && sorted.length > from + limit };
  }

  // ------------------------------------------------------------ editing

  function input(raw, base) {
    const r = R.normalize({ ...base, ...raw, schedule: raw.schedule ?? base?.schedule, chat: raw.chat ?? base?.chat });
    // An empty mode is the teammate's own, at run time.
    if (raw.mode === '' || raw.mode === null) delete r.mode;
    return r;
  }

  function create(raw = {}, origin = { by: 'person' }) {
    const mate = teammates.get(raw.teammate);
    if (!mate) return { error: 'That teammate is no longer on your team.', problems: ['that teammate is no longer on your team.'] };
    const r = input({ ...raw, id: newId() }, null);
    const wrong = R.problems({ ...raw, ...r, mode: raw.mode || undefined }, live(), { ...origin, mate });
    if (wrong.length) return { error: wrong[0], problems: wrong };
    const t = now();
    Object.assign(r, { teammate: mate.id, on: raw.on !== false, lastDue: t, failStreak: 0, skips: [], createdAt: t, updatedAt: t, createdBy: origin.by === 'teammate' ? 'teammate' : 'person' });
    if (r.chat.kind === 'keep') r.chat = { kind: 'keep' };
    mutate(() => { routines.push(r); });
    return { routine: view(r, t) };
  }

  function update(id, patch = {}, origin = { by: 'person' }) {
    const base = byId(id);
    if (!base) return { error: 'That routine is no longer there.', problems: ['that routine is no longer there.'] };
    const mate = mateOf(base);
    const next = input(patch, base);
    next.id = base.id;
    next.teammate = base.teammate;
    const wrong = R.problems(next, live(), { ...origin, mate: mate || { name: 'This teammate' }, setsMode: patch.mode });
    if (wrong.length) return { error: wrong[0], problems: wrong };
    const t = now();
    const scheduleMoved = patch.schedule && JSON.stringify(R.normalizeSchedule(patch.schedule)) !== JSON.stringify(base.schedule);
    const turnedOn = patch.on === true && !base.on;
    // Counting starts again from now: no missed runs from before the change.
    if (scheduleMoved || turnedOn) next.lastDue = t;
    if (turnedOn) next.failStreak = 0;
    // Keep one chat switched off and on again starts a fresh one.
    if (patch.chat && (patch.chat.kind || patch.chat) !== base.chat.kind) next.chat = { kind: next.chat.kind };
    else next.chat = base.chat;
    next.updatedAt = t;
    mutate(() => { routines = routines.map((r) => (r.id === id ? next : r)); });
    return { routine: view(next, t), before: base };
  }

  function remove(id) {
    const r = byId(id);
    if (!r) return { error: 'That routine is no longer there.' };
    mutate(() => { routines = routines.map((x) => (x.id === id ? { id, deleted: true, updatedAt: now() } : x)); });
    return { ok: true, routine: r };
  }

  // A teammate deleted: its routines go with it.
  function removeTeammate(teammateId) {
    const gone = live().filter((r) => r.teammate === teammateId);
    if (!gone.length) return 0;
    mutate(() => { routines = routines.map((x) => (x.teammate === teammateId && !x.deleted ? { id: x.id, deleted: true, updatedAt: now() } : x)); });
    return gone.length;
  }

  function skip(id, at, undo = false) {
    const r = byId(id);
    if (!r || !Number.isFinite(at)) return { error: 'That run is no longer coming up.' };
    const key = iso(at);
    mutate(() => {
      const cur = byId(id);
      cur.skips = undo ? cur.skips.filter((s) => s !== key) : [...new Set([...cur.skips, key])];
      cur.updatedAt = now();
    });
    return { ok: true };
  }

  function runNow(id) {
    const r = byId(id);
    if (!r) return { error: 'That routine is no longer there.' };
    if (!mateOf(r)) return { error: 'Its teammate is no longer on the team.' };
    if (openRunOf(r.id)) return { error: `A run of ${r.name} is still going. Wait for it to end, or stop it in its chat.` };
    const e = record(r, { manual: true });
    changedRuns(e);
    queue(e);
    return { ok: true, run: e.id };
  }

  function pause(on) {
    setSettings({ paused: !!on });
    emit('changed', { settings: true });
    return { ok: true, paused: !!on };
  }

  // ------------------------------------------------------------ the turn

  /* The window sent a run's message in `chat` (deliverTurn). */
  function started({ chat, run } = {}) {
    const e = runById(run);
    if (!e || !chat || !OPEN_STATES.has(e.state)) return;
    chatRun.set(chat, e.id);
    const t = now();
    Object.assign(e, { chat, state: 'running', startedAt: e.startedAt || t, session: e.session || sessionOf(chat) || null });
    if (e.due) e.late = Math.max(0, t - Date.parse(e.due));
    changedRuns(e);
  }

  /* A turn ended in `chat`. If it was a run's, the run ends with it, unless
     work it handed to teammates has not come back yet: then the run ends with
     the turn that handles the last reply (phase 3's delegation rule). */
  function turnEnded({ chat, failed = false, stopped = false, error = '' } = {}) {
    const e = runById(chatRun.get(chat));
    if (!e || (e.state !== 'running' && e.state !== 'waiting')) return;
    if (!failed && !stopped && owed(chat)) {
      if (e.state !== 'running') { e.state = 'running'; changedRuns(e); }
      return;
    }
    if (stopped) end(e, 'stopped', 'You stopped it');
    else if (failed) end(e, 'failed', String(error || 'The turn ended with an error.').slice(0, 500));
    else end(e, 'done');
  }

  /* A card or a question in `chat` (on), or the last of them answered (off). */
  function waiting(chat, on) {
    const e = runById(chatRun.get(chat));
    if (!e || (e.state !== 'running' && e.state !== 'waiting')) return;
    const state = on ? 'waiting' : 'running';
    if (e.state === state) return;
    e.state = state;
    changedRuns(e);
  }

  // The run's reply, from the window, which has the text.
  function replied(run, text) {
    const e = runById(run);
    if (!e || typeof text !== 'string') return;
    clearTimeout(replyTimers.get(run));
    replyTimers.delete(run);
    e.reply = text.slice(0, LIMITS.replyKept);
    if (e.why === 'No reply text was recorded') e.why = '';
    changedRuns(e);
  }

  // The person took a run's message out of the chat's queue, or (with
  // `why`) the window could not send it.
  function unqueued(run, why = '') {
    const e = runById(run);
    if (!e || !OPEN_STATES.has(e.state)) return false;
    if (why) end(e, 'failed', String(why).slice(0, 500));
    else end(e, 'stopped', 'Taken out of the queue');
    return true;
  }

  // The chat a run is in went away (closed, deleted, the window reloaded).
  function chatGone(chat, why = 'its chat was closed') {
    const e = runById(chatRun.get(chat));
    if (e) end(e, 'failed', why);
  }

  function failAll(why) {
    for (const id of [...sent, ...waitQ]) end(runById(id), 'failed', why);
  }

  // ------------------------------------------------------------ the tools

  /* The three tools, as the calling chat's teammate: nothing in the
     arguments can reach another teammate's routines. `origin` is { mate,
     mode, routine, message } (see problems in shared/routine.js). */
  function tool({ name, args = {}, origin = {} } = {}) {
    const which = T.routineTool(name);
    const fail = (why) => ({ text: T.notSaved(why), isError: true });
    const mate = origin.mate;
    if (!mate) return fail(T.REFUSE.notTeammate());
    const t = now();
    const zoneOfR = (r) => R.zoneOf(r.schedule.timezone);
    if (which === T.LIST) {
      const mine = live().filter((r) => r.teammate === mate.id);
      if (!mine.length) return { text: 'No routines yet.' };
      return {
        text: mine.map((r) => {
          const v = view(r, t);
          const last = v.last && { when: R.when(v.last.due ? Date.parse(v.last.due) : v.last.startedAt || v.last.at, { zone: zoneOfR(r), short: true }), state: v.last.state };
          return T.listLine({ routine: r, sentence: v.sentence, next: v.next[0] ? R.soon(v.next[0], t, { zone: zoneOfR(r) }) : '', last });
        }).join('\n'),
      };
    }
    const from = { by: 'teammate', mate, mode: origin.mode, routine: origin.routine, message: origin.message };
    if (which === T.CREATE) {
      const raw = {
        teammate: mate.id,
        name: args.name,
        prompt: args.prompt,
        schedule: args.schedule,
        chat: { kind: args.chat === 'keep' ? 'keep' : 'new' },
        ...(args.mode !== undefined && { mode: args.mode }),
      };
      const res = create(raw, from);
      if (res.error) return fail(res.problems[0]);
      const r = res.routine;
      return {
        text: T.createdText({
          routine: r,
          sentence: r.sentence,
          zone: R.zoneWords(r.schedule),
          nextRuns: r.next.map((ms) => R.when(ms, { zone: zoneOfR(r) })),
          keep: r.chat.kind === 'keep',
        }),
      };
    }
    if (which === T.UPDATE) {
      const base = byId(args.id);
      if (!base || base.teammate !== mate.id) return fail(T.REFUSE.unknown(args.id));
      const wrongOrigin = R.problems(base, live(), { ...from, setsMode: undefined }).find((p) => p.startsWith('only the person') || p.startsWith('plan mode'));
      if (wrongOrigin) return fail(wrongOrigin);
      if (args.delete === true) {
        remove(base.id);
        return { text: `Deleted "${base.name}".` };
      }
      const patch = {};
      for (const k of ['name', 'prompt', 'schedule', 'on']) if (args[k] !== undefined) patch[k] = args[k];
      if (args.chat !== undefined) patch.chat = { kind: args.chat === 'keep' ? 'keep' : 'new' };
      if (args.mode !== undefined) patch.mode = args.mode;
      if (!Object.keys(patch).length) return fail(T.REFUSE.nothing());
      const res = update(base.id, patch, from);
      if (res.error) return fail(res.problems[0]);
      const r = res.routine;
      const said = [];
      if (patch.schedule) said.push(`now ${T.lower(r.sentence)}`);
      if (patch.name !== undefined && r.name !== base.name) said.push(`renamed from "${base.name}"`);
      if (patch.prompt !== undefined) said.push('new prompt');
      if (patch.chat) said.push(r.chat.kind === 'keep' ? 'runs keep one chat' : 'each run starts a new chat');
      if (patch.mode !== undefined) said.push(`runs in ${patch.mode} mode`);
      if (patch.on !== undefined) said.push(r.on ? 'on' : 'off');
      return { text: `Updated "${r.name}": ${said.join(', ') || 'saved'}. [${r.id}]` };
    }
    return fail(`there is no routine tool called ${name}.`);
  }

  // ------------------------------------------------------------ the clock

  /* The debug clock (unpackaged builds only, behind the debug token): moves
     the scheduler's own idea of now and looks at once. Nothing else in Conn
     reads it. */
  function clock({ set, advance, real } = {}) {
    if (real) offset = 0;
    else if (set !== undefined && set !== null && set !== '') {
      const ms = Date.parse(set);
      if (Number.isNaN(ms)) return { error: `"${set}" is not a time` };
      offset = ms - realNow();
    } else if (advance !== undefined && advance !== null && advance !== '') {
      const min = Number(advance);
      if (!Number.isFinite(min)) return { error: `"${advance}" is not a number of minutes` };
      offset += min * 60 * 1000;
    }
    const out = tick();
    emit('changed', { clock: true });
    return { now: new Date(now()).toISOString(), owner, ...out };
  }

  function suspend() { asleepSince = now(); }
  function resume() {
    if (asleepSince !== null) {
      sleeps.push({ from: asleepSince, to: now() });
      if (sleeps.length > 20) sleeps.shift();
    }
    asleepSince = null;
    tick();
  }

  return {
    list, history, counts, create, update, remove, removeTeammate, skip, runNow, pause,
    tick, begin, stop: stopTimer, started, turnEnded, waiting, replied, unqueued, chatGone, failAll,
    tool, clock, suspend, resume, release, refreshLock,
    ownsLock: () => owner,
    now,
    runOfChat: (chat) => chatRun.get(chat) || null,
    nextRun: () => {
      const t = now();
      const n = live().filter((r) => r.on).map((r) => ({ r, at: R.next(r.schedule, t, 1)[0] })).filter((x) => x.at).sort((a, b) => a.at - b.at)[0];
      return n ? { name: n.r.name, at: n.at, words: R.soon(n.at, t, { zone: R.zoneOf(n.r.schedule.timezone) }) } : null;
    },
    get: (id) => byId(id),
    routines: () => live().map((r) => ({ ...r })),
    ledger: () => ledger.map((e) => ({ ...e })),
  };
}

module.exports = {
  createRoutines, readRoutines, readLedger, takeLock, readLock,
  FILE_NAME: 'routines.json', LEDGER_NAME: 'routine-runs.json', LOCK_NAME: 'routines.lock', STALE,
};
