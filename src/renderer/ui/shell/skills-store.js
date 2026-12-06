/* Conn's skill library as the window shows it (teammates phase 6): the
   Conn tab in Customize › Skills, the skill editor, the import review, the
   Profile's Skills section, a teammate's "Skill saved" line and the
   suggestion cards. Main keeps the library (main/skills/) and says when
   something changed (skills:changed, skills:proposal), and the window asks
   again for the whole list, so every view reads the same.

   Same shape as the other stores here: a version counter for
   useSyncExternalStore, and changed() to bump it. Where Customize opens
   (tab, skill in the editor) lives here too, so the Profile, the palette
   and a suggestion card can all open the editor the same way. */
'use strict';
import { toast } from './toast';

const state = {
  // Every skill in the library, as skills:list answers, or null before the
  // first answer.
  skills: null,
  // Every suggestion, open and decided in the last 30 days.
  proposals: [],
  // `${name}@${version}` -> when a "Skill saved" line's Undo was used.
  undone: {},
  // teammate -> { given, owned }
  counts: {},
  settings: { on: true, teammatesSave: true },
  // Customize › Skills: which tab, and what the editor has open:
  // null, { name }, { create: true, teammate?, from? } or { proposal }.
  tab: 'conn',
  editing: null,
  // The import review: { source, skills, error } while it is open.
  importing: null,
  // Body search, done in main: { query, names } for the last query asked.
  search: { query: '', names: null },
  error: '',
};

const listeners = new Set();
let version = 0;

export const getSkillsVersion = () => version;
export const skillsState = () => state;

export function subscribeSkills(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

const conn = () => window.conn;
const api = () => conn()?.skills;

let loading = null;
let again = false;
export function loadSkills() {
  if (!api()) return Promise.resolve();
  // A change while a list is on its way asks once more after it, not again
  // for every event.
  if (loading) { again = true; return loading; }
  loading = api().list().then((res) => {
    if (res?.error) { state.error = res.error; return; }
    state.error = '';
    state.skills = Array.isArray(res?.skills) ? res.skills : [];
    state.proposals = Array.isArray(res?.proposals) ? res.proposals : [];
    state.undone = res?.undone || {};
    state.counts = res?.counts || {};
    if (res?.settings) state.settings = res.settings;
  }).catch(() => {}).finally(() => {
    loading = null;
    changed();
    if (again) { again = false; loadSkills(); }
  });
  return loading;
}

let started = false;
// Once per window: follow main's changes from then on.
export function startSkills() {
  if (started || !api()) return;
  started = true;
  api().onChanged(() => loadSkills());
  api().onProposal(() => loadSkills());
  loadSkills();
}

// ------------------------------------------------------------ reads

export const allSkills = () => state.skills;
export const skillByName = (name) => (state.skills || []).find((s) => s.name === name) || null;
export const skillsSettings = () => state.settings;
export const countsOf = (teammate) => state.counts[teammate] || { given: 0, owned: 0 };
// The skills a teammate is given now (on, assigned, nothing wrong with it).
export const givenTo = (teammate) => (state.skills || []).filter((s) => (s.given || []).includes(teammate));
// The skills it owns (made with save_skill), given or not.
export const ownedBy = (teammate) => (state.skills || []).filter((s) => s.source === 'teammate' && s.owner === teammate);
// Whether its assignment alone names the teammate, on or off: what the
// picker ticks.
export function assignedTo(skill, teammate) {
  const a = skill?.assign || {};
  return a.all ? !(a.except || []).includes(teammate) : (a.only || []).includes(teammate);
}

export function proposalsOf({ chat = null, teammate = null, open = false } = {}) {
  return state.proposals.filter((p) => (!chat || p.chat === chat) && (!teammate || p.teammate === teammate) && (!open || p.state === 'open'));
}
export const proposalById = (id) => state.proposals.find((p) => p.id === id) || null;
export const openProposals = () => state.proposals.filter((p) => p.state === 'open');
export const wasUndone = (name, v) => !!state.undone[`${name}@${v}`];

// ------------------------------------------------------------ Customize

/* Customize › Skills at a tab, with the editor open at a skill, a new one
   (optionally given to one teammate) or a suggestion. Opening Customize
   from the rail or a teammate's chat lands on the Conn tab; a project chat's
   skills button on the CLI's. */
export function openSkills({ tab = 'conn', skill = null, create = false, teammate = null, from = null, proposal = null } = {}) {
  state.tab = tab === 'cli' ? 'cli' : 'conn';
  state.editing = proposal ? { proposal } : create ? { create: true, teammate, from } : skill ? { name: skill } : null;
  changed();
  window.connChat?.customize?.('skills');
}
export function setSkillsTab(tab) {
  state.tab = tab === 'cli' ? 'cli' : 'conn';
  changed();
}
export function editSkill(target) {
  state.editing = target || null;
  changed();
}
export const closeEditor = () => editSkill(null);

// Words searched in main against name, description and body.
let searchSeq = 0;
export async function searchSkills(query) {
  const q = String(query || '').trim();
  const seq = ++searchSeq;
  if (!q || !api()) { state.search = { query: '', names: null }; changed(); return; }
  const names = await api().search(q).catch(() => null);
  if (seq !== searchSeq) return;
  state.search = { query: q, names: Array.isArray(names) ? names : null };
  changed();
}

// ------------------------------------------------------------ actions

const failed = (title) => (res) => {
  if (res?.error) toast(title, res.error);
  return res;
};
const call = (fn, title) => Promise.resolve().then(fn).catch((e) => ({ error: e.message })).then(failed(title)).finally(() => loadSkills());

export const setEnabled = (name, on) => call(() => api().enabled(name, on), on ? 'Could not turn the skill on' : 'Could not turn the skill off');
export const assignSkill = (name, assign) => call(() => api().assign(name, assign), 'Could not change who has the skill');
export const assignTeammate = (teammate, names) => call(() => api().assignTeammate(teammate, names), 'Could not change the skills');
export const makeMine = (name) => call(() => api().makeMine(name), 'Could not take the skill over');
export const restoreVersion = (name, v) => call(() => api().restore(name, v), 'Could not restore that version');

export async function duplicateSkill(name) {
  const res = await call(() => api().duplicate(name), 'Could not duplicate the skill');
  if (res?.ok) toast(`Duplicated as ${res.name}`, 'It is off until you turn it on.');
  return res;
}

export async function exportSkill(name) {
  const res = await call(() => api().export(name), 'Could not export the skill');
  if (res?.ok) toast('Skill exported', res.path);
  return res;
}

export async function openSkillFile(name, reveal = false) {
  const res = await api().open(name, reveal).catch((e) => ({ error: e.message }));
  if (res?.error) toast(reveal ? 'Could not show it in its folder' : 'Could not open it', res.error);
}

/* A skill deleted, after the caller's confirm; the toast's Undo brings it
   back for 10 seconds (main keeps it a day). */
export async function removeSkill(name) {
  const res = await call(() => api().remove(name), 'Could not delete the skill');
  if (res?.ok) {
    if (state.editing?.name === name) closeEditor();
    toast(`Deleted ${name}`, 'Teammates stop being told about it from their next chat.', [
      { label: 'Undo', run: () => call(() => api().undo(name), 'Could not bring the skill back') },
    ], { duration: 10000 });
  }
  return res;
}

// The Undo on a teammate's "Skill saved" line.
export const undoSave = (name, v) => call(() => api().undo(name, v), 'Could not undo the save');

// Save, Edit… (with the editor's fields) or Discard on a suggestion card.
export const decide = (id, action, edits = null) => call(() => api().decide(id, action, edits), action === 'save' ? 'Could not save the suggestion' : 'Could not discard the suggestion');

// ------------------------------------------------------------ import

/* The import review: `pick` is 'folder' or 'file' to ask the person, or
   `path` a folder to bring in (Copy to Conn). Nothing is written until the
   review's Import. */
export async function startImport({ pick = 'folder', path = null } = {}) {
  const res = await api().importScan(pick, path).catch((e) => ({ error: e.message }));
  if (res?.canceled) return;
  if (res?.error && !res.skills) { toast('Could not import', res.error); return; }
  state.importing = { source: res.source, skills: res.skills || [] };
  changed();
}
export function closeImport() {
  state.importing = null;
  changed();
}
export async function applyImport(choices) {
  const res = await call(() => api().importApply(choices), 'Could not import');
  if (res?.imported?.length) {
    closeImport();
    const one = res.imported.length === 1;
    toast(one ? `Imported ${res.imported[0]}` : `Imported ${res.imported.length} skills`, 'Given to nobody yet. Choose which teammates get it in the editor.');
    if (one) openSkills({ skill: res.imported[0] });
  }
  if (res?.failed?.length) toast('Some skills did not come in', res.failed.map((f) => f.error).join(' '));
  return res;
}
