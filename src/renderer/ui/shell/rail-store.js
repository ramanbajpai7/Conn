/* The chats in every project the window has open.

   Two sources, merged on every read. `projects` is what claude has written to
   ~/.claude/projects, folder by folder; `live` is every chat open in the chat
   pane, including the ones claude has not written yet. A chat is on screen the
   moment you type in it and on disk a beat later, so a list built on either
   half alone drops rows for a second or two and puts them back.

   Both halves name the folder a chat belongs to, so the merge runs once per
   folder and the rail draws one section each.

   A folder's chats come back in two lists rather than one. Anything the person
   has marked completed is finished work nobody is going back to, and leaving it
   in the rail at the same weight as what is being worked on now is what makes
   the rail useless after a fortnight. Marked chats go in a fold at the bottom
   of their folder, whole and one click away. */
'use strict';

import { latestPreview, previewAt } from '../lib/teammate-preview.js';
import { keepRailOpen, railBadge } from './chat-attention.js';
import { teammateById, teammatesState } from './teammates-store.js';

const state = {
  projects: [],
  live: [],
  activeKey: null,
  activeProject: null,
  // session id -> when it was marked. Main owns this and it survives restarts,
  // so a chat you finished with last week is still put away today.
  completed: {},
  // session id, or a live chat's own key before it has one -> when it was pinned.
  pinned: {},
  // folder path -> when it was pinned to the top of the rail. Main owns it.
  pinnedProjects: {},
  // teammate id -> its newest chat as main has it written down, folder open or
  // not: { id, at, reply, title, dir }.
  teammateLatest: {},
  // Session ids with an agent running in main right now, as of the last refresh.
  running: [],
};

const listeners = new Set();
let version = 0;

export const getRailVersion = () => version;

export function subscribeRail(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

// ------------------------------------------------------------ folded folders

const FOLDED_KEY = 'conn.rail.folded';

/* Which sections are shut. Open is the default, so what gets written down is
   the exceptions, and a folder nobody has folded is simply absent. Folders you
   have since closed keep their entry: pruning them would throw away the answer
   for the folder you are most likely to open again. */
const folded = new Set(loadFolded());

function loadFolded() {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLDED_KEY));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function saveFolded() {
  // A storage that refuses to write only costs us the folds after a restart,
  // which is not worth failing a click over.
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded]));
  } catch {
    /* not worth reporting */
  }
}

export const projectOpen = (dir) => !folded.has(dir);

/* The Completed fold keeps its own set, and the sense is the other way round:
   what is written down is the folders whose fold you opened. Shut is the
   default because the fold exists to get finished work out of the way, and one
   that came back open on every launch would not be doing that. */
const OPENED_KEY = 'conn.rail.doneOpen';
const doneOpened = new Set(loadOpened());

function loadOpened() {
  try {
    const saved = JSON.parse(localStorage.getItem(OPENED_KEY));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export const doneOpen = (dir) => doneOpened.has(dir);

export function setDoneOpen(dir, open) {
  if (open) doneOpened.add(dir);
  else doneOpened.delete(dir);
  try { localStorage.setItem(OPENED_KEY, JSON.stringify([...doneOpened])); } catch { /* not worth reporting */ }
  changed();
}

export function setProjectOpen(dir, open) {
  if (open) folded.delete(dir);
  else folded.add(dir);
  saveFolded();
  changed();
}

// The two tabs over the list, teammates or projects, kept with the folds so
// the docked list and the peek show the same thing and a restart keeps it.
// Teammates is where the list opens; a saved All or Needs you from before the
// split opens there too.
const FILTER_KEY = 'conn.rail.filter';
export const FILTERS = ['teammates', 'projects'];
let filter = (() => {
  try {
    const saved = localStorage.getItem(FILTER_KEY);
    return FILTERS.includes(saved) ? saved : 'teammates';
  } catch {
    return 'teammates';
  }
})();

export const railFilter = () => filter;

export function setRailFilter(next) {
  if (!FILTERS.includes(next) || next === filter) return;
  filter = next;
  try { localStorage.setItem(FILTER_KEY, next); } catch { /* not worth reporting */ }
  changed();
}

// -------------------------------------------------------------------- rows

// A live chat has no mtime until it lands on disk, and reading the clock at
// render time would keep it pinned at 'now' and shuffle the folders under it.
// First sight wins, and the disk row takes over once there is one.
const firstSeen = new Map();
const seenAt = (key) => {
  if (!firstSeen.has(key)) firstSeen.set(key, Date.now());
  return firstSeen.get(key);
};

export const relative = (ms) => {
  const s = (Date.now() - ms) / 1000;
  if (s < 90) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return new Date(ms).toISOString().slice(5, 10);
};

export const activeKey = () => state.activeKey;
export const liveKeys = () => state.live.map((c) => c.key);
export const liveChat = (key) => state.live.find((c) => c.key === key) || null;
// Every chat this window has, as the window published it (phase 6c reads
// a delegated project chat's asks from here).
export const liveChats = () => state.live;
export const activeProject = () => state.activeProject;

const folderName = (dir) => dir.split(/[/\\]/).filter(Boolean).pop() || dir;

/* One row per chat in one folder. A live chat claude has already written keeps
   its place in the stored list and only picks up the live half's badges; one it
   has not is pushed on top, which is where a chat you just started belongs
   anyway. */
function rows(dir, sessions) {
  const stored = sessions.map((s) => ({ ...s, project: dir }));
  const bySession = new Map(stored.map((s) => [s.id, s]));
  const fresh = [];

  for (const c of state.live) {
    if (c.project !== dir) continue;
    const row = (c.session && bySession.get(c.session)) || null;
    if (row) {
      row.key = c.key;
      row.busy = c.busy;
      row.waiting = c.waiting;
      row.agents = c.agents;
      row.shells = c.shells;
      row.failed = c.failed;
      row.activity = c.activity;
      // The agent it is on now. A chat that changed agent is stored under its
      // first session, whose provider is the first agent's.
      row.agent = c.provider;
      // A name typed in the rail beats the first message, including for the
      // moment before that name has been written down.
      if (c.renamed && c.title) row.title = c.title;
      // The window knows a chat is a teammate's before main has it written
      // down, and its newest reply before the turn has been saved.
      if (c.teammate) row.teammate = c.teammate;
      if (c.reply && (!row.replyAt || c.replyAt >= row.replyAt)) {
        row.reply = c.reply;
        if (c.replyAt) row.replyAt = c.replyAt;
      }
      row.asks = c.asks;
      row.forWho = c.forWho;
      row.delegatedBy = c.delegatedBy || null;
      row.startedAt = c.startedAt;
      continue;
    }
    fresh.push({
      id: c.session || c.key,
      key: c.key,
      project: dir,
      title: c.title,
      at: seenAt(c.key),
      busy: c.busy,
      waiting: c.waiting,
      agents: c.agents,
      shells: c.shells,
      failed: c.failed,
      provider: c.provider,
      agent: c.provider,
      activity: c.activity,
      teammate: c.teammate || null,
      reply: c.reply || '',
      replyAt: c.replyAt || 0,
      asks: c.asks,
      forWho: c.forWho,
      startedAt: c.startedAt,
      delegatedBy: c.delegatedBy || null,
    });
  }

  fresh.sort((a, b) => b.at - a.at);
  return [...fresh, ...stored];
}

/* Every folder worth a section, whether or not claude has written anything in
   it yet: open a folder, type once, and it has a live chat and no history. */
function folders() {
  const out = state.projects.map((p) => ({ dir: p.dir, name: p.name, folderless: !!p.folderless, own: !!p.own, sessions: p.sessions || [] }));
  const byDir = new Map(out.map((p) => [p.dir, p]));

  for (const c of state.live) {
    if (!c.project || byDir.has(c.project)) continue;
    // The live half carries the path and no name, so the last segment stands in
    // until history catches up with the real one.
    const entry = { dir: c.project, name: folderName(c.project), sessions: [] };
    byDir.set(entry.dir, entry);
    out.push(entry);
  }

  return out;
}

const newest = (list) => list.reduce((max, s) => (s.at > max ? s.at : max), 0);

/* The folders in the order they are drawn, each with its chats, newest first.
   Search runs across all of them at once. Every chat is in it, a teammate's
   included, because the Board, the palette and the pipelines all read it;
   the rail alone asks for the folders without them, since it draws those
   under the teammate. */
export function grouped(filter = '', { teammates = true } = {}) {
  const q = String(filter || '').trim().toLowerCase();
  const out = [];

  for (const folder of folders()) {
    // A chat whose teammate has been removed is a plain chat again.
    let list = rows(folder.dir, folder.sessions);
    if (!teammates) list = list.filter((r) => !withTeammate(r));
    if (q) list = list.filter((s) => String(s.title || '').toLowerCase().includes(q));

    /* Marked chats come out of the folder's list and go in its fold. A chat
       still working stays out in the open whatever it is marked: something
       mid-turn is by definition not finished, and hiding a running turn is how
       you lose track of one. A pin does the same: the chat was held at the
       top on purpose, so the completed fold does not swallow it.

       Searching puts them back. Typing a name is asking where something is, and
       answering by tucking the match inside a fold that is shut by default is
       the same as not answering. A matched chat that has been put away still
       reads as put away: it keeps its tick. */
    const open = [];
    const done = [];
    for (const row of list) {
      const tucked = !q && isDone(row) && !keepRailOpen(row) && !isPinned(row);
      (tucked ? done : open).push(row);
    }
    // A pin holds the chat at the top. Among pins, the one pinned last is first.
    // Everything else keeps the newest-first order it already has.
    open.sort((a, b) => (state.pinned[b.id] || 0) - (state.pinned[a.id] || 0));

    // A folder the search missed leaves altogether. A header sitting over
    // nothing reads as a bug, and there is already an empty state for a search
    // that found nothing anywhere. Unfiltered, a folder with no chats yet does
    // keep its header, because it is open and the rail should say so.
    if (q && !list.length) continue;
    // Newest put away first, which is the order you filed them in and not the
    // order the transcripts were last written to.
    done.sort((a, b) => (state.completed[b.id] || 0) - (state.completed[a.id] || 0));

    out.push({
      dir: folder.dir,
      name: folder.name,
      folderless: folder.folderless,
      // A teammate's own folder: its chats are here for the Board, the
      // palette and the pipelines, but the rail does not draw it as a project.
      own: folder.own,
      rows: open,
      done,
      at: newest(list),
    });
  }

  // Folders stay in the order they were added. Sorting by the newest chat made
  // them jump around every time an agent wrote to one. A pinned folder goes
  // above them, the one pinned last first, the same way a pinned chat does.
  // The sort is stable, so the unpinned ones keep their order.
  const pinAt = (f) => state.pinnedProjects[f.dir] || 0;
  return out.sort((a, b) => pinAt(b) - pinAt(a));
}

/* Until the team has loaded, any tagged chat is taken to be a teammate's.
   Otherwise every one of them would flash up under its folder at startup and
   jump to the teammate a beat later. Once loaded, a tag naming a teammate
   that has gone is a plain chat again. */
const withTeammate = (row) => !!row?.teammate && (!teammatesState().loaded || !!teammateById(row.teammate));

export const teammateLatest = (id) => state.teammateLatest[id] || null;
export function latestTeammateChat(id) {
  const latest = latestPreview(teammateChats(id), teammateLatest(id));
  return latest ? { ...latest, teammate: id } : null;
}

/* Every chat one teammate has had, in whichever open folder it ran, newest
   first. The rail's row for the teammate draws the first; the chat header's
   Conversations menu lists them all. */
export function teammateChats(id) {
  const out = [];
  for (const folder of folders()) {
    for (const row of rows(folder.dir, folder.sessions)) if (row.teammate === id) out.push(row);
  }
  return out.sort((a, b) => previewAt(b) - previewAt(a));
}

/* A teammate's chats only Conn still has (phase 5b): those in its kept
   history (`kept`, recall-store's chats) whose folder is open here and that
   no CLI lists any more, so no row stands for them. A chat whose folder is
   not open is not called kept: its CLI may well still have it. Kept apart
   from teammateChats, which also picks where a teammate's message lands,
   and a kept chat can never take one. */
export function keptChats(id, kept = []) {
  const open = new Map(folders().map((f) => [f.dir, f]));
  const listed = new Set();
  for (const f of open.values()) {
    for (const r of f.sessions || []) {
      listed.add(r.id);
      for (const seg of r.segments || []) if (seg.session) listed.add(seg.session);
    }
  }
  for (const c of state.live) if (c.session) listed.add(c.session);
  return (kept || [])
    .filter((c) => c.dir && open.has(c.dir) && !listed.has(c.head))
    .map((c) => ({ id: c.head, kept: true, teammate: id, title: c.title || 'Chat', at: c.lastAt || 0, provider: c.provider || c.providers?.[0], project: c.dir, turns: c.turns, tag: c.tag }));
}

/* What a teammate is doing, from its chats: waiting on you beats working,
   which beats a failed run, which beats finished while you were away. The
   same states a chat row shows. */
export function teammateState(chats) {
  const waiting = chats.find((c) => c.activity?.state === 'waiting' || c.waiting);
  if (waiting) return { state: 'waiting', chat: waiting };
  const busy = chats.find((c) => railBadge(c)?.tone === 'busy');
  if (busy) return { state: 'working', chat: busy };
  const failed = chats.find((c) => c.failed);
  if (failed) return { state: 'failed', chat: failed };
  const finished = chats.find((c) => c.activity?.state === 'finished');
  if (finished) return { state: 'finished', chat: finished };
  return { state: 'idle', chat: null };
}

// Whether a row is one the person has put away. Keyed on the session id, which
// is the only name a chat keeps across restarts.
export const isDone = (row) => !!row?.id && Object.hasOwn(state.completed, row.id);
export const isPinned = (row) => !!row?.id && Object.hasOwn(state.pinned, row.id);
export const isProjectPinned = (dir) => !!dir && Object.hasOwn(state.pinnedProjects, dir);

// Moves at once and puts it back if main could not save it.
export async function pinProject(dir, on = true) {
  if (!dir) return { error: 'no folder' };
  const prev = state.pinnedProjects[dir];
  if (on) state.pinnedProjects[dir] = Date.now();
  else delete state.pinnedProjects[dir];
  changed();
  const res = await window.conn.agent.pinProject(dir, on).catch((e) => ({ error: e.message }));
  if (res?.error) {
    if (prev) state.pinnedProjects[dir] = prev;
    else delete state.pinnedProjects[dir];
    changed();
  }
  return res || {};
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PIN_KEY = 'conn.rail.pins';

// A chat with no session id yet is pinned by the pane's own key, which only
// this window knows. Session ids are the ones main writes down.
function localPins() {
  try {
    const saved = JSON.parse(localStorage.getItem(PIN_KEY));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    const out = {};
    for (const [id, at] of Object.entries(saved)) {
      if (!SESSION_ID.test(id)) out[id] = Number(at) || 0;
    }
    return out;
  } catch {
    return {};
  }
}

function saveLocalPins() {
  const local = {};
  for (const [id, at] of Object.entries(state.pinned)) {
    if (!SESSION_ID.test(id)) local[id] = at;
  }
  try { localStorage.setItem(PIN_KEY, JSON.stringify(local)); } catch { /* not worth reporting */ }
}

// A pin made before the transcript existed was stored under the pane key.
// Once the session id arrives, the mark follows it.
function adoptPins() {
  for (const c of state.live) {
    if (!c.session || !state.pinned[c.key] || state.pinned[c.session]) continue;
    const at = state.pinned[c.key];
    delete state.pinned[c.key];
    state.pinned[c.session] = at;
    saveLocalPins();
    window.conn?.agent.pin(c.session, true).catch(() => {});
  }
}

export async function pinChat(row, on = true) {
  const id = row?.id;
  if (!id) return { error: 'that chat has not been saved yet' };
  const prev = state.pinned[id];
  if (on) state.pinned[id] = Date.now();
  else delete state.pinned[id];
  saveLocalPins();
  changed();
  if (!SESSION_ID.test(id)) return {};
  const res = await window.conn.agent.pin(id, on).catch((e) => ({ error: e.message }));
  if (res?.error) {
    if (prev) state.pinned[id] = prev;
    else delete state.pinned[id];
    saveLocalPins();
    changed();
  }
  return res || {};
}

export function forgetPin(row) {
  for (const id of [row?.id, row?.key]) {
    if (!id || !state.pinned[id]) continue;
    delete state.pinned[id];
    if (SESSION_ID.test(id)) window.conn?.agent.pin(id, false).catch(() => {});
  }
  saveLocalPins();
  changed();
}

// A live chat claude has not written yet is named by our own key, and there is
// no session id to write down against it.
export const isSaved = (row) => !!row?.id && row.id !== row.key;
/* What "mark all completed" on a folder takes. A running chat is left out for
   the same reason the fold will not hide one, and one already put away keeps
   the time it was filed. Searching puts those back in the folder's list. */
export const canMarkDone = (row) => isSaved(row) && !keepRailOpen(row) && !isDone(row);

/* Marking one, or putting it back. The answer is written down by main, and the
   row moves here straight away rather than waiting for the round trip, because
   a click that takes a beat to do anything reads as a click that missed. */
export async function markDone(row, done = true) {
  if (!row?.id) return { error: 'that chat has not been saved yet' };
  if (done) state.completed[row.id] = Date.now();
  else delete state.completed[row.id];
  changed();

  const res = await window.conn.agent.complete(row.id, done).catch((e) => ({ error: e.message }));
  if (res?.error) {
    // Put it back where it was. The rail and the file on disk disagreeing is
    // worse than the mark not taking.
    if (done) delete state.completed[row.id];
    else state.completed[row.id] = Date.now();
    changed();
  }
  return res || {};
}

// Answers with how many did not take.
export async function markAllDone(rows) {
  const results = await Promise.all(rows.map((row) => markDone(row)));
  return results.filter((r) => r.error).length;
}

export const doneCount = () => Object.keys(state.completed).length;

export async function refreshRail() {
  try {
    const data = await window.conn.agent.history();
    state.projects = data.projects || [];
    state.completed = data.completed || {};
    state.pinned = { ...localPins(), ...(data.pinned || {}) };
    state.pinnedProjects = data.pinnedProjects || {};
    state.teammateLatest = data.teammateLatest || {};
    state.running = data.running || [];
    adoptPins();
  } catch {
    state.projects = [];
  }
  changed();
}

/* When the last refresh says a saved session was written, and whether an agent
   is running on it in main, for a chat open here that may have been carried
   on elsewhere (useAgent's focus check). */
export function listedAt(id) {
  for (const p of state.projects) {
    const row = p.sessions?.find((r) => r.id === id);
    if (row) return row.at || 0;
  }
  return 0;
}
export const sessionRunning = (id) => state.running.includes(id);

window.connRail = {
  refresh: refreshRail,
  // The whole set of open chats, sent by the chat pane whenever it changes. It
  // owns which chats exist, which folder each belongs to, which one is on
  // screen and which are mid-turn; this only draws them next to what is on disk.
  sync: ({ chats, active, activeProject } = {}) => {
    state.live = chats || [];
    state.activeKey = active || null;
    state.activeProject = activeProject || null;
    adoptPins();
    changed();
  },
};
