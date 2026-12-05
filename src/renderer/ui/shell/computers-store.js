/* Every teammate's computer as the window sees it: its state, which main
   pushes on every change (computers:status), whether Docker can run one at
   all, and whether the person has taken control of it.

   The Screen tab, the rail's avatars, the editor's switch and the delete
   dialog all read this one copy. Same shape as the other stores here. */
'use strict';

const state = {
  byId: new Map(),       // teammate id -> { state, reason, fix, progress, port, control }
  available: null,       // { ok, reason, fix } once asked
};

const listeners = new Set();
let version = 0;

export const getComputersVersion = () => version;

export function subscribeComputers(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

const api = () => (typeof window !== 'undefined' ? window.conn?.computers : null);

function apply(st) {
  if (!st?.id) return;
  const had = state.byId.get(st.id) || {};
  // A status without `control` says nothing about it, except that a computer
  // that stopped running cannot be held by anyone.
  const control = st.control ?? (st.state === 'running' ? !!had.control : false);
  state.byId.set(st.id, { ...st, control });
  if (st.state === 'unavailable') state.available = { ok: false, reason: st.reason, fix: st.fix };
  else if (st.state === 'running') state.available = { ok: true };
  changed();
}

export const computerOf = (id) => (id ? state.byId.get(id) || null : null);
export const dockerAvailable = () => state.available;
export const isRunning = (id) => computerOf(id)?.state === 'running';

let wired = false;
function wire() {
  if (wired || !api()) return;
  wired = true;
  api().onStatus(apply);
}

// What main says now, asked once per teammate the window shows.
export async function loadComputer(id) {
  wire();
  if (!id || !api()) return null;
  const st = await api().status(id).catch(() => null);
  if (st) apply(st);
  return st;
}

export async function checkDocker() {
  wire();
  if (!api()) return null;
  const a = await api().available().catch(() => null);
  if (a) {
    state.available = { ok: !!a.ok, reason: a.reason, fix: a.fix };
    changed();
  }
  return state.available;
}

export async function wake(id) {
  wire();
  const res = await api()?.start(id).catch((e) => ({ error: e.message }));
  if (res?.error) apply({ id, state: 'error', reason: res.error });
  return res;
}

export const sleep = (id) => api()?.stop(id).catch(() => null);
export const restart = (id) => api()?.restart(id).catch(() => null);

// Take control and Hand back. Main is told first: it is main that refuses the
// agent's input while the person holds the computer.
export async function setControl(id, on) {
  const res = await api()?.control(id, on).catch(() => null);
  const had = state.byId.get(id);
  if (had) {
    state.byId.set(id, { ...had, control: !!res?.control });
    changed();
  }
  return !!res?.control;
}

if (typeof window !== 'undefined') wire();
