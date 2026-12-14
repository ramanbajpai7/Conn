/* Every teammate's computer as the window sees it: its state, which main
   pushes on every change (computers:status), whether Docker can run one at
   all, and whether the person has taken control of it.

   The Screen tab, the teammate panel and its large viewer, the rail's
   avatars, the editor's switch, the delete dialog and Settings all read this
   one copy. Same shape as the other stores here.

   Beside the state it keeps what those views fetch and would otherwise each
   fetch again: the panel's latest thumbnail per teammate, each teammate's
   Library list, Settings' inventory, and the image build under way. */
'use strict';

const state = {
  byId: new Map(),       // teammate id -> { state, reason, fix, progress, port, control }
  available: null,       // { ok, reason, fix, url, detail } once asked
  thumbs: new Map(),     // teammate id -> { at, url }
  library: new Map(),    // teammate id -> [{ kind, name, at, size }]
  inventory: null,       // what computers.inventory() said last
  build: null,           // { line, step, total, tag } while an image builds
  viewer: null,          // teammate id the large viewer is open on, or null
};

/* The noVNC clients on screen, per teammate. Hand back has to make them view
   only before main hears of it: main stops refusing the agent's input the
   moment it lets go, and a click still landing from this window after that
   would be the person typing into the agent's work. */
const clients = new Map(); // teammate id -> Set(RFB)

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
  if (st.state === 'unavailable') state.available = { ok: false, reason: st.reason, fix: st.fix, url: st.url, detail: st.detail };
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
  api().onStatus((st) => {
    // A computer that stopped running has no picture worth keeping on show.
    if (st?.id && st.state !== 'running' && state.thumbs.delete(st.id)) version += 1;
    apply(st);
  });
  // Settings' list follows every computer's changes, a beat later, so a
  // burst of them (a mode switch stopping three) is asked for once.
  api().onComputer?.(() => { if (state.inventory) refreshInventorySoon(); });
  api().onLibrary?.(({ id } = {}) => { if (id && state.library.has(id)) loadLibrary(id); });
  api().onBuild?.((b) => {
    state.build = b && (b.line || b.step || b.total) ? b : null;
    changed();
    if (!b && state.inventory) refreshInventorySoon();
  });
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
    state.available = { ok: !!a.ok, reason: a.reason, fix: a.fix, url: a.url, detail: a.detail };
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

export function registerClient(id, client) {
  if (!id || !client) return () => {};
  if (!clients.has(id)) clients.set(id, new Set());
  clients.get(id).add(client);
  return () => {
    const set = clients.get(id);
    set?.delete(client);
    if (set && !set.size) clients.delete(id);
  };
}

/* Take control and Hand back. Taking it, main is told first: it is main that
   refuses the agent's input while the person holds the computer, and the
   screen goes interactive once main has said yes. Handing back goes the other
   way: every screen of it in this window stops taking input first, then main
   lets the agent back in. */
export async function setControl(id, on) {
  if (!on) for (const c of clients.get(id) || []) { try { c.viewOnly = true; } catch {} }
  const res = await api()?.control(id, on).catch(() => null);
  const had = state.byId.get(id);
  if (had) {
    state.byId.set(id, { ...had, control: !!res?.control });
    changed();
  }
  return !!res?.control;
}

// --------------------------------------------------------- the panel

export const thumbOf = (id) => state.thumbs.get(id) || null;

// The panel's picture. Main never wakes a computer for it and answers null
// for one that is not running, which leaves the last picture off.
export async function loadThumb(id) {
  wire();
  if (!id || !api()?.thumb) return null;
  const t = await api().thumb(id).catch(() => null);
  const had = state.thumbs.get(id);
  if (!t) {
    if (had && !isRunning(id)) { state.thumbs.delete(id); changed(); }
    return null;
  }
  if (had?.at === t.at) return had;
  state.thumbs.set(id, t);
  changed();
  return t;
}

export const viewerOn = () => state.viewer;

export function openViewer(id) {
  if (state.viewer === id) return;
  state.viewer = id || null;
  changed();
}

export const closeViewer = () => openViewer(null);

// ------------------------------------------------------------ Library

export const libraryOf = (id) => state.library.get(id) || null;

const loadingLibrary = new Map();
export function loadLibrary(id) {
  wire();
  if (!id || !api()?.library) return Promise.resolve([]);
  if (loadingLibrary.has(id)) return loadingLibrary.get(id);
  const p = api().library(id).catch(() => []).then((items) => {
    state.library.set(id, Array.isArray(items) ? items : []);
    changed();
    return items;
  }).finally(() => loadingLibrary.delete(id));
  loadingLibrary.set(id, p);
  return p;
}

/* Small pictures for the Library, kept for as long as the window is up: the
   same screenshot is never asked for twice, and a list redrawn after a new
   one arrives shows the old ones at once. Keyed by name, which main never
   reuses. */
const pictures = new Map(); // `${id}\0${name}` -> Promise<string|null>
export function libraryPicture(id, item) {
  const k = `${id}\0${item.name}`;
  if (!pictures.has(k)) pictures.set(k, api()?.libraryImage(id, { kind: item.kind, name: item.name }).catch(() => null) ?? Promise.resolve(null));
  return pictures.get(k);
}

export const libraryFull = (id, item) => api()?.libraryImage(id, { kind: item.kind, name: item.name }, 'full').catch(() => null) ?? Promise.resolve(null);
export const libraryOpen = (id, item, opts) => api()?.libraryOpen(id, { kind: item.kind, name: item.name }, opts).catch((e) => ({ error: e.message }));

export async function libraryDelete(id, item) {
  const res = await api()?.libraryDelete(id, { kind: item.kind, name: item.name }).catch((e) => ({ error: e.message }));
  if (!res?.error) {
    pictures.delete(`${id}\0${item.name}`);
    const list = state.library.get(id);
    if (list) { state.library.set(id, list.filter((x) => !(x.kind === item.kind && x.name === item.name))); changed(); }
  }
  return res;
}

// ----------------------------------------------------------- Settings

export const inventoryNow = () => state.inventory;
export const buildNow = () => state.build;

export async function loadInventory() {
  wire();
  if (!api()?.inventory) return null;
  const inv = await api().inventory().catch((e) => ({ error: e.message }));
  state.inventory = inv;
  changed();
  return inv;
}

let soon = 0;
function refreshInventorySoon() {
  clearTimeout(soon);
  soon = setTimeout(loadInventory, 400);
}

export async function setMode(mode) {
  const res = await api()?.setMode(mode).catch((e) => ({ error: e.message }));
  await loadInventory();
  return res;
}

export async function updateImage() {
  wire();
  state.build = { line: '', step: 0, total: 0 };
  changed();
  const res = await api()?.update().catch((e) => ({ error: e.message }));
  state.build = null;
  changed();
  loadInventory();
  return res;
}

export async function restartKey(key) {
  const res = await api()?.restartKey(key).catch((e) => ({ error: e.message }));
  loadInventory();
  return res;
}

export async function removeKey(key, opts) {
  const res = await api()?.removeKey(key, opts).catch((e) => ({ error: e.message }));
  loadInventory();
  return res;
}

if (typeof window !== 'undefined') wire();
