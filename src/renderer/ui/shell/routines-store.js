/* Routines and their runs, as the window shows them: the Schedule page, the
   Profile tab's Routines section, the routine dialog and the rail's Schedule
   button. Main keeps them (main/routines.js) and is asked again whenever it
   says something changed, so every window draws the same files.

   Same shape as the other stores here: a version counter for
   useSyncExternalStore, and changed() to bump it. */
'use strict';
import { toast } from './toast';

const SEEN_KEY = 'conn.schedule.seenMissed';
const DAY = 24 * 60 * 60 * 1000;

const state = {
  loaded: false,
  // What routines:list answered: { now, owner, settings, routines, upcoming,
  // week, runs, counts }.
  data: null,
  // The week on screen, by the time its first day starts at midnight.
  weekStart: null,
  weekDataStart: null,
  // Until the person moves to another week, the page shows the week the
  // scheduler's clock is in, and follows it across midnight on Saturday.
  weekFollows: true,
  history: { runs: [], more: false, filter: 'all', loading: false, seen: false },
  // { teammate, routine } while the routine dialog is up, else null.
  dialog: null,
  editor: null,
  // The run open in the sheet beside the calendar: { routine, at, run }.
  picked: null,
  seenMissed: Number(localStorage.getItem(SEEN_KEY)) || 0,
};

const listeners = new Set();
let version = 0;

export const getRoutinesVersion = () => version;
export const routinesState = () => state;

export function subscribeRoutines(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

const conn = () => window.conn;

// Midnight on the first day of the week holding `ms`, in the locale's order:
// Monday where weeks start on Monday, Sunday where they start on Sunday.
export function weekFirstDay() {
  try {
    const info = new Intl.Locale(navigator.language || 'en-GB');
    const first = (info.getWeekInfo?.() || info.weekInfo)?.firstDay;
    if (Number.isInteger(first)) return first % 7;
  } catch {}
  return 1;
}

export function startOfWeek(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  const back = (d.getDay() - weekFirstDay() + 7) % 7;
  d.setDate(d.getDate() - back);
  return d.getTime();
}

const weekEnd = (start) => {
  const d = new Date(start);
  d.setDate(d.getDate() + 7);
  return d.getTime();
};

let loading = null;
let again = false;
// Asks main again; one request at a time, and one more if asked meanwhile.
export async function loadRoutines() {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try {
      const from = state.weekStart ?? startOfWeek(Date.now());
      const res = await conn().routines.list({ from, to: weekEnd(from) });
      if (res && !res.error) {
        // The page follows the scheduler's clock, which a test can move. The
        // first ask goes by the window's clock, so a week that turns out
        // different is asked for again.
        const week = startOfWeek(res.now || Date.now());
        if (state.weekFollows && week !== from) { state.weekStart = week; again = true; }
        else if (state.weekStart === null) state.weekStart = week;
        state.data = res;
        state.weekDataStart = from;
        state.loaded = true;
        changed();
      }
    } catch {}
  })();
  await loading;
  loading = null;
  if (again) { again = false; return loadRoutines(); }
  return undefined;
}

export async function loadHistory({ filter = state.history.filter, older = false } = {}) {
  const runs = older ? state.history.runs : [];
  const last = runs[runs.length - 1];
  const before = older && last ? (last.due ? Date.parse(last.due) : last.startedAt || last.at) : undefined;
  state.history = { ...state.history, filter, loading: true };
  changed();
  const res = await conn().routines.history({ filter, before }).catch(() => null);
  state.history = { runs: [...runs, ...(res?.runs || [])], more: !!res?.more, filter, loading: false, seen: true };
  changed();
}

let refreshTimer = null;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    loadRoutines();
    // History is kept fresh once something has asked for it (the page).
    if (state.history.seen) loadHistory({ older: false });
  }, 120);
}

let started = false;
// Once per window: load, and follow main's changes from then on.
export function startRoutines() {
  if (started || !conn()?.routines) return;
  started = true;
  conn().routines.onChanged(() => refreshSoon());
  conn().routines.onMissed?.(() => refreshSoon());
  // The scheduler's own clock moves on; the now line and Upcoming follow.
  setInterval(() => loadRoutines(), 60 * 1000);
  loadRoutines();
}

// ------------------------------------------------------------ the week

export function moveWeek(by) {
  const base = state.weekStart ?? startOfWeek(state.data?.now || Date.now());
  const d = new Date(base);
  d.setDate(d.getDate() + by * 7);
  state.weekStart = startOfWeek(d.getTime() + DAY / 2);
  state.weekFollows = false;
  changed();
  loadRoutines();
}

export function thisWeek() {
  state.weekStart = startOfWeek(state.data?.now || Date.now());
  state.weekFollows = true;
  changed();
  loadRoutines();
}

export function pick(p) { state.picked = p; changed(); }

// ------------------------------------------------------------ counts

export function scheduleCounts() {
  const c = state.data?.counts || { waiting: 0, going: 0, lastMissed: 0 };
  return { waiting: c.waiting || 0, going: c.going || 0, missed: (c.lastMissed || 0) > state.seenMissed };
}

// The page was looked at: the info dot for missed runs goes.
export function markMissedSeen() {
  const at = state.data?.counts?.lastMissed || 0;
  if (at <= state.seenMissed) return;
  state.seenMissed = at;
  localStorage.setItem(SEEN_KEY, String(at));
  changed();
}

// ------------------------------------------------------------ the dialog

export function openRoutineDialog({ teammate = null, routine = null, duplicate = false } = {}) {
  state.dialog = { teammate: teammate || routine?.teammate || null, routine, duplicate };
  changed();
}
export function closeRoutineDialog() { state.dialog = null; changed(); }

export function editRoutine(id, surface) {
  state.editor = { id, surface };
  changed();
}

export function closeRoutineEditor(surface) {
  if (state.editor?.surface !== surface) return;
  state.editor = null;
  changed();
}

// ------------------------------------------------------------ actions

export const routineById = (id) => state.data?.routines?.find((r) => r.id === id) || null;
// The run going in a chat this window holds, if any: the Board's Routine chip.
export const runOfChat = (key) => (key ? (state.data?.open || []).find((e) => e.chat === key) || null : null);
export const teammateRoutines = (teammate) => (state.data?.routines || []).filter((r) => r.teammate === teammate);

export async function runNow(id) {
  const r = routineById(id);
  const res = await conn().routines.runNow(id).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not run it now', res.error);
  else toast(`${r?.name || 'The routine'} is running`, 'It runs in its own chat; the Schedule page keeps the record.');
  await loadRoutines();
}

export async function skipRun(id, at, undo = false) {
  const res = await conn().routines.skip(id, at, undo).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not skip that run', res.error);
  loadRoutines();
}

export async function setRoutineOn(id, on) {
  const res = await conn().routines.update(id, { on }).catch((e) => ({ error: e.message }));
  if (res?.error) toast(on ? 'Could not turn it on' : 'Could not turn it off', res.error);
  await loadRoutines();
}

export async function removeRoutine(id) {
  const res = await conn().routines.remove(id).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not delete the routine', res.error);
  loadRoutines();
}

export async function pauseRoutines(on) {
  const want = on ?? !state.data?.settings?.paused;
  await conn().routines.pause(want).catch(() => {});
  toast(want ? 'Routines are paused' : 'Routines are back on', want ? 'Due runs are skipped until you turn them back on.' : 'The next due run goes as planned.');
  loadRoutines();
}
