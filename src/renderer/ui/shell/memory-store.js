/* Teammates' memories and their own skills, as the window shows them: the
   Memory line under a turn, the Profile's Memory and Skills sections, the
   editor's counts and Customize › Skills. Main keeps both (main/memory.js,
   main/teammate-skills.js) and says when something changed, and the window
   asks again, so a chat reopened from disk draws its lines from the store
   as it is now.

   Same shape as the other stores here: a version counter for
   useSyncExternalStore, and changed() to bump it. */
'use strict';
import { toast } from './toast';

const state = {
  // teammate -> every entry main keeps for it, tombstones included
  entries: new Map(),
  // teammate -> its skills, newest first
  skills: new Map(),
  // every teammate's skills, for Customize
  allSkills: null,
  counts: { memories: {}, skills: {} },
  // teammate -> its open-work list (phase 5b), done and dropped included
  work: new Map(),
  // teammate -> where its review stands: { behind, paused, every }
  review: new Map(),
  // A section the Profile should open at: { teammate, section, at }.
  focus: null,
};

const listeners = new Set();
let version = 0;

export const getMemoryVersion = () => version;
export const memoryState = () => state;

export function subscribeMemory(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

const conn = () => window.conn;

const inflight = new Map();
export function loadMemory(teammate) {
  if (!teammate || !conn()?.memory) return Promise.resolve();
  if (inflight.has(teammate)) return inflight.get(teammate);
  const p = conn().memory.entries(teammate).then((list) => {
    state.entries.set(teammate, Array.isArray(list) ? list : []);
    changed();
  }).catch(() => {}).finally(() => inflight.delete(teammate));
  inflight.set(teammate, p);
  return p;
}

export async function loadSkills(teammate) {
  if (!teammate || !conn()?.memory) return;
  const list = await conn().memory.skills(teammate).catch(() => []);
  state.skills.set(teammate, Array.isArray(list) ? list : []);
  changed();
}

export async function loadAllSkills() {
  if (!conn()?.memory) return;
  const list = await conn().memory.allSkills().catch(() => []);
  state.allSkills = Array.isArray(list) ? list : [];
  changed();
}

export async function loadCounts() {
  if (!conn()?.memory) return;
  const c = await conn().memory.counts().catch(() => null);
  if (c) { state.counts = c; changed(); }
}

let started = false;
// Once per window: follow main's changes from then on.
export function startMemory() {
  if (started || !conn()?.memory) return;
  started = true;
  conn().memory.onChanged((e) => {
    if (e?.teammate) loadMemory(e.teammate);
    if (e?.teammate && (e.work || state.work.has(e.teammate))) loadWork(e.teammate);
    if (e?.teammate && state.review.has(e.teammate)) loadReviewState(e.teammate);
    loadCounts();
  });
  conn().memory.onSkills((e) => {
    if (e?.teammate) loadSkills(e.teammate);
    if (state.allSkills) loadAllSkills();
    loadCounts();
  });
  loadCounts();
}

// ------------------------------------------------------------ reads

export const entriesOf = (teammate) => state.entries.get(teammate) || null;
export const liveOf = (teammate) => (state.entries.get(teammate) || []).filter((m) => !m.deleted);
export const skillsOf = (teammate) => state.skills.get(teammate) || null;
export const memoryCount = (teammate) => state.counts.memories?.[teammate] || 0;
export const skillCount = (teammate) => state.counts.skills?.[teammate] || 0;

export function entryById(id) {
  for (const list of state.entries.values()) {
    const m = list.find((x) => x.id === id);
    if (m) return m;
  }
  return null;
}

// ------------------------------------------------------------ phase 5b

export const workOf = (teammate) => state.work.get(teammate) || null;
export const reviewStateOf = (teammate) => state.review.get(teammate) || null;

export async function loadWork(teammate) {
  if (!teammate || !conn()?.memory?.work) return;
  const res = await conn().memory.work(teammate).catch(() => null);
  state.work.set(teammate, Array.isArray(res?.work) ? res.work : []);
  changed();
}

export async function loadReviewState(teammate) {
  if (!teammate || !conn()?.memory?.reviewState) return;
  const res = await conn().memory.reviewState(teammate).catch(() => null);
  if (res) { state.review.set(teammate, res); changed(); }
}

// add | done | drop | edit on one open-work item, as the person.
export async function workDo(teammate, action, args = {}) {
  const res = await conn().memory.workDo(teammate, action, args).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not change open work', res.error);
  loadWork(teammate);
  return res;
}

// Make essential / Make searchable: the person's choice, which locks it there.
export async function setTier(m, tier) {
  const res = await conn().memory.tier(m.id, tier).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not move the note', res.error);
  loadMemory(m.teammate);
  return res;
}

export async function setUntil(m, until) {
  const res = await conn().memory.until(m.id, until || '').catch((e) => ({ error: e.message }));
  if (!res?.error) loadMemory(m.teammate);
  return res;
}

export async function restoreMemory(m) {
  const res = await conn().memory.restore(m.id).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not restore the note', res.error);
  loadMemory(m.teammate);
}

// ------------------------------------------------------------ actions

export async function addMemory(teammate, text) {
  const res = await conn().memory.add(teammate, text).catch((e) => ({ error: e.message }));
  if (!res?.error) loadMemory(teammate);
  return res;
}

export async function editMemory(m, text) {
  const res = await conn().memory.update(m.id, text).catch((e) => ({ error: e.message }));
  if (!res?.error) loadMemory(m.teammate);
  return res;
}

export async function pinMemory(m, on) {
  await conn().memory.pin(m.id, on).catch(() => {});
  loadMemory(m.teammate);
}

// Delete asks nothing; the toast's Undo brings it back for 8 seconds.
export async function removeMemory(m) {
  const res = await conn().memory.remove(m.id).catch((e) => ({ error: e.message }));
  if (res?.error) { toast('Could not delete the note', res.error); return; }
  loadMemory(m.teammate);
  toast('Note deleted', m.text.length > 80 ? `${m.text.slice(0, 79)}…` : m.text, [
    { label: 'Undo', run: () => undoMemory([{ id: m.id, action: 'forgotten' }], m.teammate) },
  ], { duration: 8000 });
}

export async function undoMemory(items, teammate) {
  const res = await conn().memory.undo(items).catch(() => null);
  if (teammate) loadMemory(teammate);
  return res;
}

export async function forgetEverything(teammate) {
  const res = await conn().memory.forgetAll(teammate).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not forget the notes', res.error);
  loadMemory(teammate);
  return res;
}

const notes = (n) => (n === 1 ? '1 note' : `${n} notes`);

/* A review now, of one chat (the palette) or of a teammate's chats (the
   Profile's Review recent chats), toasting how it went. */
export async function reviewChat(chat, { name = 'The teammate', quiet = false } = {}) {
  if (!chat?.key) return { error: 'No chat to review.' };
  const res = await conn().memory.review(chat.key, chat.session || null).catch((e) => ({ error: e.message }));
  if (quiet) return res;
  if (res?.error) toast('Could not review the chat', res.error);
  else if (res?.saved) toast(`${name} saved ${notes(res.saved)}`, 'The Memory line under the last reply has Undo.');
  else toast('Nothing new to remember', `${name} already knows what mattered in this chat.`);
  return res;
}

export async function reviewChats(chats, name) {
  const list = (chats || []).filter((c) => c?.key).slice(0, 5);
  if (!list.length) { toast('No chats to review', `Open a chat with ${name} in this window first.`); return; }
  let saved = 0;
  let failed = null;
  for (const c of list) {
    const res = await reviewChat(c, { name, quiet: true });
    if (res?.error) failed = res.error;
    else saved += res?.saved || 0;
  }
  if (saved) toast(`${name} saved ${notes(saved)}`, `From ${list.length === 1 ? 'one chat' : `${list.length} chats`}.`);
  else if (failed) toast('Could not review the chats', failed);
  else toast('Nothing new to remember', `${name} already knows what mattered in these chats.`);
}

export async function removeSkill(teammate, name) {
  const res = await conn().memory.removeSkill(teammate, name).catch((e) => ({ error: e.message }));
  if (res?.error) toast('Could not delete the skill', res.error);
  loadSkills(teammate);
  if (state.allSkills) loadAllSkills();
}

export async function openSkill(teammate, name, reveal = false) {
  const res = await conn().memory.openSkill(teammate, name, reveal).catch((e) => ({ error: e.message }));
  if (res?.error) toast(reveal ? 'Could not show it in its folder' : 'Could not open it', res.error);
}

// ------------------------------------------------------------ the Profile

// Open the Profile at a section: the editor's counts link, the palette's
// Open Ada's memory.
export function focusProfile(teammate, section = 'memory') {
  state.focus = { teammate, section, at: Date.now() };
  changed();
}
export function takeFocus(teammate) {
  const f = state.focus;
  if (!f || f.teammate !== teammate) return null;
  state.focus = null;
  return f;
}

// ------------------------------------------------------------ the skill dialog

// { teammate, name } while a skill is open to read and edit, else null.
export const skillDialog = () => state.skillDialog || null;
export function openSkillDialog(teammate, name) { state.skillDialog = { teammate, name }; changed(); }
export function closeSkillDialog() { state.skillDialog = null; changed(); }
