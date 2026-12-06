/* Project work teammates handed to project sessions (teammates phase 6c), as
   the window sees it: main's ledger (main/delegations.js), by id, kept fresh
   by the entries main sends on every change, and which project chats a
   teammate started (chat-delegations.json), by first session. */
'use strict';

const state = { byId: new Map(), tags: {}, loaded: false };
const listeners = new Set();
let version = 0;

export const getWorkVersion = () => version;

export function subscribeWork(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

function merge(list) {
  if (!Array.isArray(list)) return;
  for (const e of list) if (e?.id) state.byId.set(e.id, e);
  changed();
}

let started = false;
export function loadWork() {
  if (started || !window.conn?.work) return;
  started = true;
  window.conn.work.onChanged((list) => merge(list));
  window.conn.work.onTagged?.(({ session, teammate, work } = {}) => {
    if (session) state.tags = { ...state.tags, [session]: { teammate, work } };
    changed();
  });
  window.conn.work.list().then((list) => { state.loaded = true; merge(list); }).catch(() => {});
  window.conn.work.tags?.().then((tags) => { state.tags = tags || {}; changed(); }).catch(() => {});
}

export const workEntry = (id) => (id ? state.byId.get(id) || null : null);

export const LIVE = new Set(['queued', 'starting', 'working', 'waiting']);

/* A teammate's work still out, oldest first. */
export const openWork = (teammate) => [...state.byId.values()]
  .filter((e) => e.teammate === teammate && LIVE.has(e.state)).sort((a, b) => a.at - b.at);

/* All of a teammate's work, newest first. */
export const workOf = (teammate) => [...state.byId.values()]
  .filter((e) => e.teammate === teammate).sort((a, b) => b.at - a.at);

/* The project chat a teammate started: by its key while this window ran the
   work, else by its first session's tag. */
export function delegatedBy({ key = null, head = null } = {}) {
  if (key) {
    const e = [...state.byId.values()].reverse().find((x) => x.chat === key);
    if (e) return { teammate: e.teammate, work: e.id };
  }
  return head && state.tags[head] ? { ...state.tags[head] } : null;
}

export const stopWork = (id) => window.conn.work?.stop(id);
