/* Cards teammates showed the person (teammates phase 6c), as the window sees
   them: main's store (main/actions.js), by id, kept fresh by the entries main
   sends on every change. A card in a chat reads its state from here, so one
   answered on Home, after a reload or in another window reads the same. */
'use strict';

const state = { byId: new Map(), loaded: false };
const listeners = new Set();
let version = 0;

export const getActionsVersion = () => version;

export function subscribeActions(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

function merge(list) {
  if (!Array.isArray(list)) return;
  for (const c of list) if (c?.id) state.byId.set(c.id, c);
  changed();
}

function reload() {
  window.conn.actions.list({}).then((list) => { state.loaded = true; merge(list); }).catch(() => {});
}

let started = false;
export function loadActions() {
  if (started || !window.conn?.actions) return;
  started = true;
  // An empty list is main saying "read again": another window answered.
  window.conn.actions.onChanged((list) => (Array.isArray(list) && list.length ? merge(list) : reload()));
  reload();
  // Another window's answers are picked up when this one comes back.
  window.addEventListener('focus', () => window.conn.actions.refresh?.().catch(() => {}));
}

export const actionCard = (id) => (id ? state.byId.get(id) || null : null);

export const openCards = ({ teammate = null, chat = null } = {}) => [...state.byId.values()]
  .filter((c) => c.state === 'open' && (!teammate || c.teammate === teammate) && (!chat || c.chat === chat))
  .sort((a, b) => a.at - b.at);

/* Answer a card through main, from whichever surface. */
export async function answerCard(id, answer, by = 'chat') {
  const res = await window.conn.actions.answer(id, { ...answer, by }).catch((e) => ({ error: e.message }));
  const c = state.byId.get(id);
  if (!res?.error && c) {
    state.byId.set(id, { ...c, state: answer.dismissed ? 'dismissed' : 'answered', answer: answer.dismissed ? null : { labels: answer.labels || [], other: answer.other || '' }, by });
    changed();
  }
  return res;
}
