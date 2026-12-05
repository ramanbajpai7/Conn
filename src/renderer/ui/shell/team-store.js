/* Teammates' messages as the window sees them: main's ledger
   (main/team-messages.js), by id, kept fresh by the entries main sends on
   every change. The lines in both chats read their state and where they jump
   to from here, and the list rows read who is waiting on whom, so all of it
   holds after a restart too. */
'use strict';

const state = { byId: new Map(), loaded: false };
const listeners = new Set();
let version = 0;

export const getTeamVersion = () => version;

export function subscribeTeam(fn) {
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
export function loadTeam() {
  if (started || !window.conn?.team) return;
  started = true;
  window.conn.team.onChanged((list) => merge(list));
  window.conn.team.ledger().then((list) => { state.loaded = true; merge(list); }).catch(() => {});
}

export const teamEntry = (id) => (id ? state.byId.get(id) || null : null);

const OPEN = new Set(['queued', 'working']);

/* Who a teammate is waiting on: the receivers of the requests it sent that
   have not been answered yet, newest first, by name. */
export function waitingOn(teammateId) {
  if (!teammateId) return [];
  const names = [];
  const list = [...state.byId.values()].filter((e) => e.kind === 'request' && e.from?.teammate === teammateId && OPEN.has(e.state))
    .sort((a, b) => b.at - a.at);
  for (const e of list) if (!names.includes(e.to?.label)) names.push(e.to?.label);
  return names.filter(Boolean);
}

/* The newest message waiting for a teammate that has not started yet, for
   its row's "Message from Milo". */
export function waitingFor(teammateId) {
  if (!teammateId) return null;
  return [...state.byId.values()].filter((e) => e.to?.teammate === teammateId && e.state === 'queued')
    .sort((a, b) => b.at - a.at)[0] || null;
}
