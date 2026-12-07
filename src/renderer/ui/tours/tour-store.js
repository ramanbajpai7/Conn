/* The tour engine's one store: which tour is running, on which step, where
   that step's target is, and the tours waiting to start on their own.

   Progress lives in settings (tours: { off, done, skipped }); this keeps
   only what the window is showing. A tour that is done or skipped never
   starts on its own again, and startTour always runs one. */
import { useSyncExternalStore } from 'react';
import { TOURS } from './tours.js';

// How long a step waits for its target before it is skipped.
const FIND_FOR = 3000;

// `step` is the step being got ready, `shown` the one on screen (-1 for none
// yet): the bubble stays on the last step while the next one finds its target.
let state = { tour: null, step: 0, shown: -1, rect: null, picker: false };
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const get = () => state;
const set = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};
export const useTour = () => useSyncExternalStore(subscribe, get, get);
export const tourState = get;

// ------------------------------------------------------------ settings

const progress = () => window.conn.settings.snapshot()?.tours || { off: false, done: {}, skipped: {} };
const record = (kind, id) => {
  const was = progress()[kind] || {};
  return window.conn.settings.set({ tours: { [kind]: { ...was, [id]: new Date().toISOString() } } });
};
const eligible = (id) => {
  const p = progress();
  return !!TOURS[id] && !p.off && !p.done?.[id] && !p.skipped?.[id];
};

// ------------------------------------------------------------- signals

/* Things the app says happened, for `until` steps: App.jsx calls
   tourSignal('sent') when a message goes out. A step compares against the
   counts as they stood when it began. */
const counts = {};
let baseline = {};
export function tourSignal(name) {
  counts[name] = (counts[name] || 0) + 1;
}

/* A target is the first element with its data-tour name that is laid out:
   a hidden copy (a catalogue under an app's page) does not count. */
export function findTarget(name) {
  for (const el of document.querySelectorAll(`[data-tour="${name}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

export const stepContext = () => ({
  since: (name) => (counts[name] || 0) - (baseline[name] || 0),
  has: (name) => !!findTarget(name),
  settings: window.conn.settings.snapshot(),
});

// --------------------------------------------------------------- steps

let token = 0;
const missed = new Set();

const waitFor = (name, mine) => new Promise((resolve) => {
  const until = performance.now() + FIND_FOR;
  const look = () => {
    if (mine !== token) return resolve(null);
    const el = findTarget(name);
    if (el || performance.now() > until) return resolve(el);
    setTimeout(look, 100);
  };
  look();
});

/* Scrolls the nearest list that scrolls until the target is in it. Not
   scrollIntoView: that also scrolls boxes that clip without scrolling (a
   dialog's frame), which shoves the dialog's header and footer out of place. */
function bringIntoView(el) {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box);
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
    const outer = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < outer.top) box.scrollTop -= outer.top - r.top + 12;
    else if (r.bottom > outer.bottom) box.scrollTop += Math.min(r.top - outer.top - 12, r.bottom - outer.bottom + 12);
    return;
  }
}

export const rectOf = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

async function show(index, dir = 1) {
  const tour = TOURS[state.tour];
  if (!tour) return;
  if (index >= tour.steps.length) return finishTour();
  if (index < 0) return show(0, 1);
  const mine = ++token;
  const step = tour.steps[index];
  baseline = { ...counts };
  set({ step: index });
  try { await step.prepare?.(); } catch (e) { console.warn('tour prepare failed', step.id, e); }
  if (mine !== token) return;
  if (!step.target) return set({ rect: null, shown: index });
  const el = await waitFor(step.target, mine);
  if (mine !== token) return;
  if (!el) {
    const key = `${tour.id}/${step.id}`;
    if (import.meta.env.DEV && !missed.has(key)) console.info(`tour: no [data-tour="${step.target}"] for ${key}, skipped`);
    missed.add(key);
    // Going back past a missing first step lands on the first one that is there.
    return show(index + dir, index + dir < 0 ? 1 : dir);
  }
  bringIntoView(el);
  set({ rect: rectOf(el), shown: index });
}

export function setTourRect(rect) {
  const r = state.rect;
  if (r && rect && r.x === rect.x && r.y === rect.y && r.w === rect.w && r.h === rect.h) return;
  set({ rect });
}

export function startTour(id) {
  if (!TOURS[id]) return;
  queue = queue.filter((q) => q !== id);
  set({ tour: id, step: 0, shown: -1, rect: null, picker: false });
  show(0);
}

export const nextStep = () => state.tour && show(state.step + 1, 1);
export const backStep = () => state.tour && state.step > 0 && show(state.step - 1, -1);

function end(kind) {
  const id = state.tour;
  if (!id) return;
  token += 1;
  set({ tour: null, step: 0, shown: -1, rect: null });
  record(kind, id);
}
export const finishTour = () => end('done');
export const skipTour = () => end('skipped');

export const openTourPicker = () => set({ picker: true });
export const closeTourPicker = () => set({ picker: false });

// -------------------------------------------------- starting on their own

let queue = [];
let pump = 0;
let firstRunAsked = false;

/* Nothing starts over the boot splash, setup, a menu, a permission card or
   a dialog the tour is not about: it waits until they are gone. A tour whose
   first target is inside every open dialog (Apps, in the Marketplace) is the
   dialog's own and starts over it. */
function blocked(id) {
  if (state.tour || state.picker || document.getElementById('boot')) return true;
  const first = findTarget(TOURS[id].steps[0].target);
  return [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [data-perm-card]')]
    .some((el) => !first || !el.contains(first));
}

function tick() {
  queue = queue.filter(eligible);
  if (!queue.length) { clearInterval(pump); pump = 0; return; }
  if (!blocked(queue[0])) startTour(queue.shift());
}

function request(id) {
  if (!eligible(id) || queue.includes(id) || state.tour === id) return;
  queue.push(id);
  if (!pump) pump = setInterval(tick, 500);
}

// The first-run tours, once setup is done. Called on start and on every
// settings change; it asks once a session (and again after a reset).
export function tourFirstRun(settings) {
  if (firstRunAsked || !settings?.onboarding?.done) return;
  firstRunAsked = true;
  for (const t of Object.values(TOURS)) if (t.trigger === 'first-run-done') request(t.id);
}

/* A part of the app came on screen. Its tour starts if it has not been
   taken; while another tour is running, the arrival was the tour's doing and
   does not count. */
export function tourArea(name) {
  if (state.tour) return;
  for (const t of Object.values(TOURS)) if (t.trigger?.area === name) request(t.id);
}

// Settings › Show all tours again.
export async function resetTours() {
  await window.conn.settings.set({ tours: { done: {}, skipped: {} } });
  firstRunAsked = false;
  tourFirstRun(window.conn.settings.snapshot());
}
