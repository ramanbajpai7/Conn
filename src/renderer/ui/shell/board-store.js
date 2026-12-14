/* The Board's state: which page is up in the chat's place, which card is open
   in the sheet beside the lanes, which outside cards you hid, and what the
   other windows and the CLI last said.

   This window's own cards are not kept here. They are the rail's rows, read
   fresh on every render, so the Board and the rail cannot disagree about a
   chat. What this store adds is the reach past the window, which is only
   polled while the Board is on screen, and the publishing of this window's
   cards to main, which goes on all the time so another window's Board can read
   them whenever it asks.

   Same shape as the other stores here: a version counter for
   useSyncExternalStore, and changed() to bump it. */
'use strict';
import { board, cardsFromRail, externalCards, hiddenKey, laneOf, needsCount } from '../lib/board.js';
import { activeKey, canMarkDone, getRailVersion, grouped, isDone, liveChat, liveKeys, markDone, subscribeRail } from './rail-store';
import { toast } from './toast';
import { gatedChats, loadRuns, stageOfChat, subscribeRuns } from './pipeline-store';
import { runOfChat, subscribeRoutines } from './routines-store';

// How often an open Board asks the other windows and the CLI again.
export const POLL_MS = 4000;
// How long the rail has to sit still before this window's cards go to main.
const PUBLISH_AFTER_MS = 300;

// The pages that take the chat's place with the rail left up. One value, so
// Home and the Board can never both be up.
const PAGES = ['home', 'board'];

const state = {
  // null, or one of PAGES.
  page: null,
  // Read by everything that only cares about the Board.
  get open() { return this.page === 'board'; },
  /* The card open in the sheet beside the lanes, by what finds it again in
     the next picture, so a card that moves lanes keeps its sheet:
     null, { where: 'here', key, session } or { where: 'outside', session, short }.
     A chat here just picked also has `from`, the key the rail called active
     when it was picked, until the rail catches up with the open. */
  selected: null,
  peers: [],
  // { ok, list } or { ok: false, unsupported, error }, null before the first answer.
  outside: null,
  // When the last round came back, so the page can say how fresh it is.
  at: 0,
};

const listeners = new Set();
let version = 0;

export const getBoardVersion = () => version;
export const boardState = () => state;

export function subscribeBoard(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

const conn = () => window.conn;

/* This window's cards, as the rail has them now, each marked with the
   pipeline it belongs to and whether a run is waiting on you in it. */
export function localCards() {
  const gates = gatedChats();
  return cardsFromRail(grouped(), { isDone }).map((c) => {
    if (!c.key) return c;
    // A routine run's chat carries a Routine chip and "Morning report ·
    // started 9:00".
    const run = runOfChat(c.key);
    const withRun = run ? { ...c, routine: { name: run.name, startedAt: run.startedAt || run.at } } : c;
    const pipeline = stageOfChat(c.key);
    if (!pipeline) return withRun;
    return { ...withRun, pipeline: { name: pipeline.name, stage: pipeline.stage }, gate: gates.has(c.key) };
  });
}

// The Board's lanes from everything known right now.
export function lanesNow(now = Date.now()) {
  const outside = state.outside?.ok ? externalCards(state.outside.list, now) : [];
  return board({ local: localCards(), peers: state.peers, external: outside, hidden, now });
}

// What the rail's Board row counts. Only this window's chats: the others are
// not asked while the Board is closed, and a badge that only moves when the
// Board is open would be wrong the rest of the time.
export const needsHere = () => needsCount(board({ local: localCards() }));

// ------------------------------------------------------------ publishing

let publishTimer = 0;
let lastPublished = '';

function publishSoon() {
  if (publishTimer) return;
  publishTimer = setTimeout(() => {
    publishTimer = 0;
    // Only cards that are on a lane. Old history is this window's business,
    // and every other window would otherwise fetch all of it every few seconds.
    const now = Date.now();
    const cards = localCards().filter((c) => laneOf(c, now));
    const body = JSON.stringify(cards);
    if (body === lastPublished) return;
    lastPublished = body;
    conn()?.board?.publish(cards).catch(() => { lastPublished = ''; });
  }, PUBLISH_AFTER_MS);
}

// ------------------------------------------------------------ polling

let pollTimer = 0;
let askingPeers = false;
// The CLI read in flight, and how many stops this window has made: a list
// asked for before a stop still has the stopped session running.
let askingCli = null;
let stops = 0;

/* The other windows and the CLI are asked apart, each with its own one
   request in flight, and each answer is drawn when it lands. A CLI that hangs
   for its whole timeout must not hold up what the other windows say. */
function askPeers() {
  if (askingPeers || !state.open) return Promise.resolve();
  askingPeers = true;
  return conn().board.peers().catch(() => []).then((peers) => {
    if (!state.open) return;
    state.peers = Array.isArray(peers) ? peers : [];
    state.at = Date.now();
    changed();
  }).finally(() => { askingPeers = false; });
}

// Resolves once a list asked for after every stop so far is drawn. One that
// was in flight across a stop is dropped and asked again.
function askCli() {
  if (!state.open) return Promise.resolve();
  if (askingCli) return askingCli;
  const asked = stops;
  askingCli = conn().board.outside().catch((e) => ({ ok: false, error: e.message })).then((outside) => {
    askingCli = null;
    if (!state.open) return undefined;
    if (asked !== stops) return askCli();
    state.outside = outside || null;
    if (outside?.ok) forgetHidden(outside.list);
    changed();
    return undefined;
  });
  return askingCli;
}

function poll() {
  askCli();
  return askPeers();
}

function schedule() {
  clearTimeout(pollTimer);
  if (!state.open) return;
  pollTimer = setTimeout(async () => {
    await poll();
    schedule();
  }, POLL_MS);
}

// Asks again now, on top of the timer. The page's refresh button.
export async function refreshBoard() {
  await poll();
  schedule();
}

// Puts a page up, or none with null. Opening one closes the other.
export function setPage(next) {
  const page = PAGES.includes(next) ? next : null;
  if (state.page === page) return;
  state.page = page;
  if (page !== 'board') state.selected = null;
  clearTimeout(pollTimer);
  changed();
  if (page === 'board') refreshBoard();
  // A run another window let go of since this one started is picked up here.
  if (page) loadRuns();
}

/* The space the window was last on, 'home' or 'chats', kept across launches
   so Conn opens where it was left. null before anything was remembered,
   which App reads as a first launch. */
const SPACE_KEY = 'conn.space';
export function lastSpace() {
  try { return localStorage.getItem(SPACE_KEY); } catch { return null; }
}
export function rememberSpace(space) {
  try { localStorage.setItem(SPACE_KEY, space); } catch {}
}

// What a command or a chord asks of one page: true opens it, false closes it
// if it is the one up, anything else toggles it.
export function showPage(page, show) {
  if (show === true) return setPage(page);
  if (show === false) return state.page === page ? setPage(null) : undefined;
  return setPage(state.page === page ? null : page);
}

// Whether the chat column is off screen behind a page. A chat behind it is
// not being read, whichever one is active. In the Board's sheet it is on
// screen.
export const chatCovered = () => state.page !== null && !(state.page === 'board' && state.selected?.where === 'here');

// ------------------------------------------------------------ the sheet

/* A card picked on the Board. Here, its chat becomes the active one and
   opens in the sheet beside the lanes, with the Board left up. In another
   window, that window is asked to open it, since a chat is only ever driven
   from the window that holds it. Outside Conn, the sheet shows what the CLI
   says about the session. */
export async function selectCard(card) {
  if (!card) return { error: 'no card' };
  if (card.where === 'peer') {
    return conn().board.openPeer(card.pid, card).catch((e) => ({ error: e.message }));
  }
  if (card.where === 'outside') {
    state.selected = { where: 'outside', session: card.session, short: card.short };
    changed();
    return { ok: true };
  }
  const from = activeKey();
  picking += 1;
  let res;
  try {
    res = await openHere(card, { keepPage: true });
  } finally {
    picking -= 1;
  }
  if (!res?.error && state.page === 'board') {
    // A saved chat opened from disk has no key yet; the rail's next active one is it.
    state.selected = { where: 'here', key: card.key, session: card.session, from };
    changed();
  }
  followActive();
  return res;
}

/* The sheet over a chat here draws the active chat, so it is only up while
   the active chat is the one picked. A delete, a click in the rail, a chord,
   closing its folder (which closes its chats) or putting it away all close
   it. Its card leaving the lanes does not: reading an old chat in the sheet
   is enough to take its card off the Board.
   A pick is held until the rail moves off the chat that was active when it
   was made, because right after connChat.open the rail still names that one,
   and is left alone while one is opening, since the open moves the rail. */
let picking = 0;
function followActive() {
  const sel = state.selected;
  if (sel?.where !== 'here' || picking) return;
  const key = activeKey();
  if (sel.from !== undefined) {
    if (key === sel.from && key !== sel.key) return;
    state.selected = { where: 'here', key, session: liveChat(key)?.session || sel.session };
    changed();
    return;
  }
  if (key !== sel.key || isDone({ id: liveChat(sel.key)?.session })) clearSelection();
}

export function clearSelection() {
  if (!state.selected) return;
  state.selected = null;
  changed();
}

// "Open as chat": the Board goes, and the chat in the sheet is the one left on screen.
export const openAsChat = () => setPage(null);

// ------------------------------------------------------------ putting cards away

// The rail's row behind a card here. Two rows can share a session id for a
// moment while one is forked from the other, so the key is matched too. The
// rows are read once per rail change, not once per card drawn.
let rows = { at: -1, list: [] };
function rowOf(card) {
  if (rows.at !== getRailVersion()) rows = { at: getRailVersion(), list: grouped().flatMap((g) => g.rows) };
  return rows.list.find((r) => r.id === card.id && (r.key || null) === card.key) || null;
}

// A chat here goes in its folder's completed fold, as the rail's tick does.
// One still working or waiting stays: those are answered or stopped instead.
export const canPutAway = (card) => card?.where === 'here' && !!rowOf(card) && canMarkDone(rowOf(card));

export async function putAway(card) {
  const row = rowOf(card);
  if (!row || !canMarkDone(row)) return { error: 'That chat cannot be put away now.' };
  const res = await markDone(row);
  return res?.error ? res : { ok: true, undo: () => markDone(row, false) };
}

// Stops a background session; its conversation stays for claude attach.
// Main drops its own cached list on a stop; this drops the one in flight
// here, and the card is redrawn from a list read after the stop.
export async function stopOutside(card) {
  const res = await conn().board.stop(card.short).catch((e) => ({ error: e.message }));
  stops += 1;
  await Promise.all([askCli(), refreshBoard()]);
  return res;
}

// Takes a background session off claude's list; its conversation stays.
export async function removeOutside(card) {
  const res = await conn().board.remove(card.short).catch((e) => ({ error: e.message }));
  stops += 1;
  await Promise.all([askCli(), refreshBoard()]);
  return res;
}

// A background session's recent terminal output.
export const logsOf = (card) => conn().board.logs(card.short).catch((e) => ({ error: e.message }));

/* Outside cards you hid, by hiddenKey, kept across launches. Only sessions
   the CLI still lists are kept: one it has forgotten will not come back to
   be hidden. */
const HIDDEN_KEY = 'conn.board.hidden';
const hidden = new Set((() => {
  try {
    const list = JSON.parse(localStorage.getItem(HIDDEN_KEY));
    return Array.isArray(list) ? list.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
})());
const saveHidden = () => { try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])); } catch {} };

function forgetHidden(list) {
  const listed = new Set((Array.isArray(list) ? list : []).map((s) => s?.sessionId));
  const before = hidden.size;
  for (const k of hidden) if (!listed.has(k.split(':')[0])) hidden.delete(k);
  if (hidden.size !== before) saveHidden();
}

export function hideCard(card) {
  hidden.add(hiddenKey(card));
  saveHidden();
  if (state.selected?.where === 'outside' && state.selected.session === card.session) state.selected = null;
  changed();
  return { ok: true, undo: () => { hidden.delete(hiddenKey(card)); saveHidden(); changed(); } };
}

/* The rail opens a live chat by its key and a stored one by its session id.
   A key this window no longer holds, from a card a moment old, falls back to
   the session; a chat with neither has nothing left to open. */
// `vetted` is for a chat another window's Board asked this one to open: main
// has checked its folder is open here, and a switched chat comes with its
// sessions, so it opens whole even before this rail has listed it.
// `keepPage` opens it without giving the window back, for the Board's sheet.
async function openHere({ key, session, project, title, provider, segments, vetted = false }, { keepPage = false } = {}) {
  const live = key && liveKeys().includes(key);
  // A saved chat has to be one the rail can see: in a folder this window has
  // open, on disk. Anything else would open as an empty chat with an error.
  const row = !live && session ? grouped().flatMap((g) => g.rows.concat(g.done || [])).find((r) => r.id === session) : null;
  if (!live && !row && !(vetted && session)) return { error: 'That chat is not open in this window any more.' };
  // A chat that changed agent opens whole, as the rail opens it, on the agent
  // it was last on. The rail's row knows its sessions even when the card,
  // from another window, does not.
  const segs = row?.segments?.length > 1 ? row.segments : segments?.length > 1 ? segments : null;
  await window.connChat?.open({
    ...(live ? { key } : { id: session }),
    project: project || undefined,
    title: title || 'Chat',
    ...((row?.provider || provider) && { provider: row?.provider || provider }),
    ...(segs && { segments: segs }),
  }, { keepPage });
  return { ok: true };
}

// ------------------------------------------------------------ wiring

if (typeof window !== 'undefined' && window.conn?.board) {
  subscribeRail(publishSoon);
  subscribeRail(followActive);
  // A gate opening or closing moves a card without the rail moving.
  subscribeRuns(() => { publishSoon(); changed(); });
  subscribeRoutines(() => changed());
  // Another window's Board picked a chat this window holds.
  window.conn.board.onOpen(async ({ key, session, project, title, segments } = {}) => {
    const res = await openHere({ key, session, project, title, segments, vetted: true });
    if (res?.error) toast('Could not open that chat', res.error);
    else setPage(null);
  });
  // Once now, so a window that never changes still tells the others it is empty.
  publishSoon();
}
