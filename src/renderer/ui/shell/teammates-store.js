/* The team as the window sees it: the list main keeps, which teammate the chat
   on screen belongs to, and whether the editor is open and on whom.

   Main owns the list and sends it whole on every change, so this only holds
   the latest copy. The editor is opened from the rail, the chat header and
   the palette alike, and mounted once in the shell, so which teammate it is
   editing lives here rather than in any one of them. */
'use strict';

const state = {
  list: [],
  loaded: false,
  // The teammate of the chat on screen, or null for a plain chat.
  active: null,
  // null when shut; { teammate } to edit one, { teammate: null } to make one.
  editor: null,
  // The models every agent lists, for the "Claude · Opus 5.5" line a teammate
  // with no chats yet shows in the rail.
  models: [],
};

const listeners = new Set();
let version = 0;

export const getTeammatesVersion = () => version;
export const teammatesState = () => state;

export function subscribeTeammates(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

export const teammateById = (id) => (id ? state.list.find((t) => t.id === id) || null : null);

export function setActiveTeammate(id) {
  const next = id || null;
  if (state.active === next) return;
  state.active = next;
  changed();
}

export function openEditor(teammate = null) {
  state.editor = { teammate };
  changed();
}

export function closeEditor() {
  state.editor = null;
  changed();
}

let started = false;
export function loadTeammates() {
  if (started || !window.conn?.teammates) return;
  started = true;
  const apply = (list) => {
    state.list = Array.isArray(list) ? list : [];
    state.loaded = true;
    changed();
    // The rail sorts chats under teammates, so a teammate that came or went
    // moves rows between its sections.
    window.connRail?.refresh?.();
  };
  window.conn.teammates.list().then(apply).catch(() => apply([]));
  window.conn.teammates.onChange(apply);
  const models = (d) => {
    if (!d?.models?.length) return;
    state.models = d.models;
    changed();
  };
  window.conn.agent.models().then(models).catch(() => {});
  window.conn.agent.onDriver?.(models);
}

const LABELS = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', grok: 'Grok', opencode: 'OpenCode', copilot: 'Copilot' };
export const providerLabel = (id) => LABELS[id] || id || 'Agent';

// "Claude · Opus 5.5": who a teammate runs on, for a row with nothing else
// to say yet. A model the list does not know is named as stored.
export function runsOn(t) {
  if (!t) return '';
  const m = t.model && state.models.find((x) => x.value === t.model && (x.provider || 'claude') === t.provider);
  return [providerLabel(t.provider), t.model ? (m?.displayName || t.model) : 'default model'].join(' · ');
}
