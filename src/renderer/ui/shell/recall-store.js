/* Each teammate's history as the window shows it (phase 5b): where Conn's
   copy stands (the model, its download, the indexing and the backfill), the
   kept chats a teammate has, and what it spent. Main keeps all of it
   (main/recall/) and says when the status moves; the window asks again for
   the rest when it needs it.

   Same shape as memory-store.js: a version counter for useSyncExternalStore,
   and changed() to bump it. */
'use strict';
import { toast } from './toast';

const state = {
  status: null,
  // teammate -> { chats, total, bytes, since }, the first pages read
  chats: new Map(),
  // { [teammate]: { cost, tokens, reviewCost, reviewTokens, priced } }, 30 days
  usage: null,
  // The same, since midnight: the small number on Home's teammate cards.
  today: null,
  // The kept chat open read only: { teammate, head, title, turn? }.
  kept: null,
};

const listeners = new Set();
let version = 0;

export const getRecallVersion = () => version;
export const recallState = () => state;

export function subscribeRecall(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

const conn = () => window.conn;

export async function loadStatus() {
  if (!conn()?.recall) return;
  const s = await conn().recall.status().catch(() => null);
  if (s) { state.status = s; changed(); }
}

/* The search model's download is not announced. It starts on its own the
   first time there is something to index, which is usually mid-way through a
   first turn, and a toast then sat over the chat column (and the person's own
   bubble) to say something nobody had to act on. It is said quietly where
   history is: the History line in a teammate's Profile and Settings ›
   Teammates › Recall, which has the progress and the choice of model. */
export function downloading() {
  const s = state.status;
  const d = s?.download;
  if (!d || d.done || !d.total || d.error) return null;
  return { mb: s.models?.[d.model]?.mb || Math.round(d.total / 1e6), pct: Math.min(99, Math.round(((d.received || 0) / d.total) * 100)) };
}

let started = false;
// Once per window: follow main's status from then on.
export function startRecall() {
  if (started || !conn()?.recall) return;
  started = true;
  conn().recall.onStatus((s) => {
    if (!s) return;
    state.status = s;
    changed();
  });
  conn().recall.onProgress((p) => {
    if (!p || !state.status) return;
    state.status = { ...state.status, download: { ...(state.status.download || {}), ...p } };
    changed();
  });
  loadStatus();
}

// ------------------------------------------------------------ reads

export const statusOf = (teammate) => state.status?.teammates?.[teammate] || null;
export const chatsOf = (teammate) => state.chats.get(teammate) || null;

/* A teammate's kept chats, newest first, `limit` at a time. `more` reads the
   next page onto what is already there. */
export async function loadChats(teammate, { more = false, limit = 20 } = {}) {
  if (!teammate || !conn()?.recall) return;
  const had = more ? state.chats.get(teammate) : null;
  const offset = had ? had.chats.length : 0;
  const res = await conn().recall.chats(teammate, { offset, limit }).catch(() => null);
  if (!res) return;
  state.chats.set(teammate, { ...res, chats: [...(had?.chats || []), ...(res.chats || [])] });
  changed();
}

export async function loadUsage(days = 30) {
  if (!conn()?.recall) return;
  const u = await conn().recall.usage(days).catch(() => null);
  if (u) { state.usage = u; changed(); }
}
export const usageOf = (teammate) => state.usage?.[teammate] || null;

// One day in main's ledger is today, from midnight.
export async function loadToday() {
  if (!conn()?.recall) return;
  const u = await conn().recall.usage(1).catch(() => null);
  if (u) { state.today = u; changed(); }
}
export const todayOf = (teammate) => state.today?.[teammate] || null;

export const search = (teammate, query, opts) => conn().recall.search(teammate, query, opts).catch((e) => ({ error: e.message, hits: [], notes: [] }));
export const keptChat = (teammate, head) => conn().recall.kept(teammate, head).catch((e) => ({ error: e.message }));
export const packetOf = (teammate, head) => conn().recall.packet(teammate, head).catch((e) => ({ error: e.message }));

// ------------------------------------------------------------ the kept chat

export const keptOpen = () => state.kept;
export function openKept(teammate, head, { title = '', turn = null } = {}) {
  state.kept = { teammate, head, title, turn };
  changed();
}
export function closeKept() { state.kept = null; changed(); }

// ------------------------------------------------------------ actions

export async function wipeHistory(teammate, name) {
  const res = await conn().recall.wipe(teammate).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not delete the history', res.error);
  else toast(`Deleted ${name}'s history`, `${res.chats === 1 ? '1 chat' : `${res.chats || 0} chats`}. ${name}'s memories are untouched.`);
  state.chats.delete(teammate);
  loadChats(teammate);
  loadStatus();
}

export async function rebuildIndex(teammate) {
  const res = await conn().recall.rebuild(teammate).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not rebuild the index', res.error);
  else toast('Rebuilding the index', 'Keyword search keeps working while it runs.');
  loadStatus();
}

export const reviewAllEstimate = (teammate) => conn().recall.reviewAll(teammate, { dry: true }).catch((e) => ({ error: e.message }));
export async function reviewAll(teammate, name) {
  const res = await conn().recall.reviewAll(teammate).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not start the review', res.error);
  else toast(`Reviewing all of ${name}'s past chats`, 'One pass a minute; the Memory section says how far it got.');
}

export const download = () => conn().recall.download().catch(() => {});
export const pauseIndexing = (paused) => conn().recall.pause(paused).then(loadStatus).catch(() => {});

// ------------------------------------------------------------ words

export function bytesLabel(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(b / 1024 ** 3).toFixed(1)} GB`;
}

export const shortDay = (ms) => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function tokensLabel(n) {
  const t = Number(n) || 0;
  if (t >= 1e6) return `${(t / 1e6).toFixed(1).replace(/\.0$/, '')}M tokens`;
  if (t >= 1e3) return `${Math.round(t / 1e3)}k tokens`;
  return `${t} tokens`;
}

export const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;

/* "$0.42 today", or the tokens unpriced; null with nothing spent yet. */
export function todayLine(u) {
  if (!u || (!u.tokens && !u.reviewTokens)) return null;
  if (!u.priced) return `${tokensLabel((u.tokens || 0) + (u.reviewTokens || 0))} today`;
  return `${money((u.cost || 0) + (u.reviewCost || 0))} today`;
}

/* "Last 30 days: $4.10 · reviews $0.22", or the tokens when nothing could
   be priced (an ACP agent that reports no cost). Null with nothing spent. */
export function costLine(u) {
  if (!u || (!u.tokens && !u.reviewTokens)) return null;
  if (!u.priced) return `Last 30 days: ${tokensLabel((u.tokens || 0) + (u.reviewTokens || 0))}`;
  const total = (u.cost || 0) + (u.reviewCost || 0);
  return `Last 30 days: ${money(total)}${u.reviewCost ? ` · reviews ${money(u.reviewCost)}` : ''}`;
}
