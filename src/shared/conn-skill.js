'use strict';
/* Conn skills (teammates phase 6): one skill library of Conn's own, in its
   data dir, that teammates use whatever CLI they run on. A skill is the open
   SKILL.md format the CLIs already read: a folder with front matter (name,
   description), the steps in Markdown and optional files.

   This file is the pure part, read by main (main/skills/), the window (the
   editor's inline checks, the slug field) and scripts/skills-check.mjs: the
   limits, the name rule, the front matter Conn keeps, the checks, the index a
   teammate is told, who is given what, and the merges of skills.json and
   skill-usage.json across windows. Nothing here touches a file, and
   nothing here parses YAML (skill-file.js does), so the window can use it. */

const { looksSecret, tidy, length } = require('./memory');
const { escapeClose } = require('./teammate');

const DAY = 24 * 60 * 60 * 1000;

const LIMITS = {
  library: 300,          // skills in the library
  owned: 30,             // skills one teammate owns
  proposals: 5,          // open proposals per teammate
  nameMin: 2,
  nameMax: 64,
  descMin: 10,
  descMax: 1024,         // the open format's limit, for the person and imports
  descTool: 300,         // a teammate's save_skill: its descriptions go in an index
  body: 20000,
  folderBytes: 1 << 20,  // a skill folder, files included
  files: 40,
  depth: 3,
  fileRead: 100 * 1024,  // one file read_skill returns
  index: 2400,           // the index note, about 600 tokens
  indexLines: 30,
  indexDesc: 140,
  versions: 20,          // earlier versions kept per skill
  recent: 50,            // uses kept per skill
  usedDays: 30,          // the index puts skills used this recently first
  decidedMs: 30 * DAY,   // decided proposals kept
  deletedMs: DAY,        // a deleted skill can be brought back for a day
};

// Lowercase letters, digits and single hyphens, starting with a letter: the
// open format's rule, narrowed so that anything Conn accepts is valid there.
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const validName = (n) => typeof n === 'string' && n.length >= LIMITS.nameMin && n.length <= LIMITS.nameMax && NAME.test(n);
// Kept for skills Conn ships (built-ins), none of which ship yet.
const RESERVED = 'conn-';
const reserved = (n) => String(n || '').startsWith(RESERVED);

/* The apps a skill can say it needs, by Conn's app ids. No app connects yet
   (phase 7): the editor shows each as a chip and the index says it is not
   connected. An id not on this list is kept and shown as unknown. */
const APPS = [
  { id: 'gmail', label: 'Gmail' },
  { id: 'github', label: 'GitHub' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'slack', label: 'Slack' },
  { id: 'notion', label: 'Notion' },
  { id: 'drive', label: 'Drive' },
];
const appLabel = (id) => APPS.find((a) => a.id === id)?.label || id;
const APPS_KEY = 'conn-apps';

/* The front matter keys Conn keeps: the open format's own. Every other key
   is removed when Conn writes the file, and the person is told which.
   allowed-tools would let a skill run tools past the chat's mode on Claude;
   hooks, model, context, agent and disable-model-invocation change how only
   Claude runs a skill, which a teammate on another CLI would then lose. */
const KEPT = ['name', 'description', 'license', 'compatibility', 'argument-hint', 'metadata'];
const WHY_REMOVED = {
  'allowed-tools': 'it would let the skill run tools without the chat\'s permission cards',
  hooks: 'it runs commands only Claude Code knows about',
  model: 'it would change the teammate\'s model',
  context: 'only Claude Code reads it',
  agent: 'only Claude Code reads it',
  'disable-model-invocation': 'only Claude Code reads it',
};
const whyRemoved = (key) => WHY_REMOVED[key] || 'Conn skills keep only the open format\'s keys';

// Reading and writing SKILL.md itself is in skill-file.js, which needs a
// YAML parser the window has no use for.
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const splitApps = (v) => [...new Set(String(v || '').split(/[\s,]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))];

// ------------------------------------------------------------ checks

/* The words a refusal uses, the same in the tool's result and under the
   editor's fields. `by` is 'tool' (a teammate's save_skill) or 'person'. */
const WHY = {
  name: () => 'a skill name is 2 to 64 lowercase letters, digits and single hyphens, starting with a letter, such as weekly-report.',
  reserved: () => 'names starting conn- are kept for Conn\'s own skills.',
  description: (max = LIMITS.descMax) => `describe when to use it in one line of ${LIMITS.descMin} to ${max} characters, best begun "Use when".`,
  empty: () => 'the skill has no steps.',
  long: () => `keep a skill's steps under ${LIMITS.body.toLocaleString('en-GB')} characters. Put long material in a file of the skill and name it in the steps.`,
  secret: (kind = 'an API key') => `that looks like a secret (${kind}). Skills are sent to the model; keep secrets out of them.`,
};

/* The first line of `text` that looks like a secret: { line (1-based), kind }
   or null. Line by line, so the person is shown where. */
function secretLine(text) {
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kind = looksSecret(lines[i]);
    if (kind) return { line: i + 1, kind };
  }
  return null;
}

/* What is wrong with a skill about to be written: a list of { field, code,
   why, line? }, empty when nothing is. `by` sets the description limit.
   `files` is [{ path, text }] for the text files, checked for secrets too. */
function problems({ name, description, body, files = [] } = {}, { by = 'person', allowReserved = false } = {}) {
  const out = [];
  const n = typeof name === 'string' ? name.trim() : '';
  if (!validName(n)) out.push({ field: 'name', code: 'name', why: WHY.name() });
  else if (reserved(n) && !allowReserved) out.push({ field: 'name', code: 'reserved', why: WHY.reserved() });
  const max = by === 'tool' ? LIMITS.descTool : LIMITS.descMax;
  const d = tidy(description);
  if (length(d) < LIMITS.descMin || length(d) > max || /[\r\n]/.test(String(description || '').trim())) out.push({ field: 'description', code: 'description', why: WHY.description(max) });
  const b = String(body ?? '').trim();
  if (!b) out.push({ field: 'body', code: 'empty', why: WHY.empty() });
  else if (length(b) > LIMITS.body) out.push({ field: 'body', code: 'long', why: WHY.long() });
  const sd = looksSecret(d);
  if (sd) out.push({ field: 'description', code: 'secret', why: WHY.secret(sd), line: 1 });
  const sb = secretLine(b);
  if (sb) out.push({ field: 'body', code: 'secret', why: WHY.secret(sb.kind), line: sb.line });
  for (const f of files || []) {
    if (typeof f?.text !== 'string') continue;
    const sf = secretLine(f.text);
    if (sf) out.push({ field: 'files', file: f.path, code: 'secret', why: WHY.secret(sf.kind), line: sf.line });
  }
  return out;
}

// "Weekly report" -> "weekly-report", for the editor's name field and for
// migration's clash names.
function slugify(text, max = LIMITS.nameMax) {
  let s = String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  s = s.replace(/^[^a-z]+/, '');
  if (s.length > max) s = s.slice(0, max).replace(/-+$/, '');
  return s;
}

// "weekly-report" -> "Weekly report", as rows and lines title a skill.
const titleOf = (name) => {
  const s = String(name || '').replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// ------------------------------------------------------------ entries

const SOURCES = new Set(['builtin', 'teammate', 'person', 'imported', 'marketplace']);
const TM = /^tm_[a-z0-9]{6,32}$/;
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const ids = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && TM.test(x)))] : []);

function normalizeAssign(a) {
  if (a && a.all === false) return { all: false, only: ids(a.only) };
  if (a && a.all === true) return { all: true, except: ids(a.except) };
  return { all: false, only: [] };
}

const normalizeAlias = (a) => {
  if (typeof a === 'string' && validName(a)) return a;
  if (a && typeof a === 'object' && validName(a.name)) return TM.test(a.teammate || '') ? { name: a.name, teammate: a.teammate } : a.name;
  return null;
};

/* One skills.json entry, checked: a hand-edited file loses the field it
   broke, not the skill. */
function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const source = SOURCES.has(raw.source) ? raw.source : 'person';
  const owner = source === 'teammate' && TM.test(raw.owner || '') ? raw.owner : null;
  const by = (v) => (v === 'conn' || v === 'person' || TM.test(v || '') ? v : 'person');
  const out = {
    source: source === 'teammate' && !owner ? 'person' : source,
    owner,
    createdBy: by(raw.createdBy),
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt),
    updatedBy: by(raw.updatedBy),
    version: Math.max(1, Math.round(num(raw.version)) || 1),
    hash: typeof raw.hash === 'string' ? raw.hash.slice(0, 80) : '',
    enabled: raw.enabled !== false,
    assign: normalizeAssign(raw.assign),
    aliases: (Array.isArray(raw.aliases) ? raw.aliases : []).map(normalizeAlias).filter(Boolean).slice(0, 20),
  };
  if (raw.builtin && typeof raw.builtin === 'object') out.builtin = { shipped: str(raw.builtin.shipped).slice(0, 40), hash: str(raw.builtin.hash).slice(0, 80) };
  if (raw.imported && typeof raw.imported === 'object') out.imported = { from: str(raw.imported.from).slice(0, 1000), at: num(raw.imported.at) };
  if (raw.found === true) out.found = true;
  // Who made each version kept, newest last: { v, by, at, why?, from? }.
  if (Array.isArray(raw.log)) {
    out.log = raw.log.filter((l) => l && Number.isInteger(l.v) && l.v > 0).slice(-LIMITS.versions - 1).map((l) => ({
      v: l.v, by: by(l.by), at: num(l.at),
      ...(typeof l.why === 'string' && l.why && { why: l.why.slice(0, 500) }),
      ...(TM.test(l.from || '') && { from: l.from }),
      ...(l.undone === true && { undone: true }),
    }));
  }
  return out;
}

/* Who is given a skill: it is on, it has no problem that keeps it back, and
   it is assigned to the teammate. */
function given(entry, teammate) {
  if (!entry || entry.enabled === false || entry.problem) return false;
  const a = entry.assign || {};
  if (a.all === true) return !(a.except || []).includes(teammate);
  return (a.only || []).includes(teammate);
}

// The assignment with one teammate put in or taken out.
function withTeammate(assign, teammate, on) {
  const a = normalizeAssign(assign);
  if (a.all) {
    const except = a.except.filter((t) => t !== teammate);
    return { all: true, except: on ? except : [...except, teammate] };
  }
  const only = a.only.filter((t) => t !== teammate);
  return { all: false, only: on ? [...only, teammate] : only };
}

// Every mention of a teammate gone from an assignment.
const withoutTeammate = (assign, teammate) => {
  const a = normalizeAssign(assign);
  return a.all ? { all: true, except: a.except.filter((t) => t !== teammate) } : { all: false, only: a.only.filter((t) => t !== teammate) };
};

/* The name a teammate's word for a skill resolves to: its own name, or an
   alias (an old name from a rename or migration). An alias kept for one
   teammate resolves only for that one, and first for it: migration gave
   Dex's weekly-report a new name because Ada's took the old one, and Dex's
   habit of asking for weekly-report should still reach its own. */
function resolve(skills, name, teammate = null) {
  if (!validName(name)) return null;
  const aliased = (mine) => {
    for (const [n, e] of Object.entries(skills)) {
      for (const a of e.aliases || []) {
        if (mine ? typeof a === 'object' && a.name === name && a.teammate === teammate : a === name || (typeof a === 'object' && a.name === name && !a.teammate)) return n;
      }
    }
    return null;
  };
  return (teammate && aliased(true)) || (skills[name] ? name : null) || aliased(false);
}

// ------------------------------------------------------------ merges

/* skills.json from two writers, per skill: the newer updatedAt wins, ties to
   `b` (the writer). A tombstone in `deleted` newer than a skill drops it, so
   a stale window cannot bring a deleted skill back. Tombstones live a day;
   decided proposals 30 days. */
function mergeLibrary(a = {}, b = {}, now = Date.now()) {
  const skills = {};
  for (const src of [a.skills || {}, b.skills || {}]) {
    for (const [name, raw] of Object.entries(src)) {
      const e = normalizeEntry(raw);
      if (!e || !validName(name)) continue;
      const had = skills[name];
      if (!had || (e.updatedAt || 0) >= (had.updatedAt || 0)) skills[name] = e;
    }
  }
  const deleted = {};
  for (const src of [a.deleted || {}, b.deleted || {}]) {
    for (const [name, d] of Object.entries(src)) {
      if (!validName(name) || !d || now - num(d.at) > LIMITS.deletedMs) continue;
      if (!deleted[name] || num(d.at) >= num(deleted[name].at)) deleted[name] = d;
    }
  }
  for (const [name, d] of Object.entries(deleted)) {
    if (skills[name] && (skills[name].updatedAt || 0) <= num(d.at)) delete skills[name];
    else if (skills[name]) delete deleted[name];
  }
  const proposals = new Map();
  for (const p of [...(a.proposals || []), ...(b.proposals || [])]) {
    if (!p || !/^prop_[0-9a-f]{6}$/.test(p.id || '')) continue;
    if (p.state !== 'open' && now - num(p.decidedAt) > LIMITS.decidedMs) continue;
    const had = proposals.get(p.id);
    const stamp = (x) => Math.max(num(x.at), num(x.decidedAt));
    if (!had || stamp(p) >= stamp(had)) proposals.set(p.id, p);
  }
  const undone = {};
  for (const src of [a.undone || {}, b.undone || {}]) {
    for (const [k, at] of Object.entries(src)) if (num(at) && now - num(at) < LIMITS.decidedMs) undone[k] = Math.max(undone[k] || 0, num(at));
  }
  // Lines owed to a chat's next message, by id, until sent.
  const notices = new Map();
  for (const n of [...(a.notices || []), ...(b.notices || [])]) {
    if (!n || typeof n.id !== 'string' || typeof n.chat !== 'string' || typeof n.text !== 'string') continue;
    if (now - num(n.at) > LIMITS.decidedMs) continue;
    const had = notices.get(n.id);
    if (!had || (n.sent && !had.sent)) notices.set(n.id, n);
  }
  return {
    v: 1,
    skills,
    proposals: [...proposals.values()].sort((x, y) => num(x.at) - num(y.at)),
    deleted,
    dismissed: [...new Set([...(a.dismissed || []), ...(b.dismissed || [])].filter(validName))],
    undone,
    notices: [...notices.values()].filter((n) => !n.sent || now - num(n.at) < DAY),
  };
}

/* skill-usage.json from two writers. Under the lock only one writes at a
   time; this is the fallback when the lock could not be had, and loses at
   most a count, never a skill. */
function mergeUsage(a = {}, b = {}) {
  const uses = {};
  const names = new Set([...Object.keys(a.uses || {}), ...Object.keys(b.uses || {})]);
  for (const name of names) {
    const x = a.uses?.[name] || {};
    const y = b.uses?.[name] || {};
    const seen = new Map();
    for (const r of [...(x.recent || []), ...(y.recent || [])]) {
      if (!r || !num(r.at)) continue;
      seen.set(`${r.at}|${r.teammate}|${r.kind}|${r.chat || ''}`, r);
    }
    const byTeammate = { ...(x.byTeammate || {}) };
    for (const [t, n] of Object.entries(y.byTeammate || {})) byTeammate[t] = Math.max(byTeammate[t] || 0, num(n));
    uses[name] = {
      count: Math.max(num(x.count), num(y.count)),
      byTeammate,
      recent: [...seen.values()].sort((p, q) => p.at - q.at).slice(-LIMITS.recent),
    };
  }
  return { v: 1, uses, backfilled: !!(a.backfilled || b.backfilled) };
}

// ------------------------------------------------------------ the index

const clip = (s, n) => {
  const t = tidy(s);
  return length(t) > n ? `${Array.from(t).slice(0, n - 1).join('')}…` : t;
};
// An index line cannot close the note's block or open one of Conn's own.
const safe = (s) => escapeClose(s).replace(/<(?=conn-)/gi, '&lt;');

/* The order a teammate's index lists its skills in: the ones it used in the
   last 30 days, most used first; then the ones it owns, newest first; then
   the rest by name. Worked out once per session, so it holds still. */
function indexOrder(skills = []) {
  const used = skills.filter((s) => (s.used || 0) > 0).sort((a, b) => (b.used - a.used) || a.name.localeCompare(b.name));
  const own = skills.filter((s) => !(s.used > 0) && s.yours).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || a.name.localeCompare(b.name));
  const rest = skills.filter((s) => !(s.used > 0) && !s.yours).sort((a, b) => a.name.localeCompare(b.name));
  return [...used, ...own, ...rest];
}

/* What a teammate is told about its skills, on every CLI, read when a
   session starts. `skills` is [{ name, description, yours, apps, used,
   createdAt }] for the skills it is given. `native` is a Claude session that
   loads them as the conn-skills plugin, whose own Skill tool lists them
   already, so they are not listed twice. `save` is whether save_skill is
   offered. At most `budget` characters and 30 lines; the rest are counted,
   never dropped silently. */
function skillsIndex({ skills = [], prefix = '', native = false, save = true, budget = LIMITS.index } = {}) {
  const saveLine = save ? `When you work out a procedure the person will want done the same way again, offer to save it with ${prefix}save_skill.` : '';
  if (!skills.length) return saveLine;
  if (native) {
    const own = indexOrder(skills).filter((s) => s.yours).map((s) => s.name);
    let lead = `Your skills from Conn's library are loaded as skills named conn-skills:<name>. Use them with the Skill tool, or read one with ${prefix}read_skill.`;
    if (own.length) {
      const room = budget - lead.length - saveLine.length - 40;
      const shown = [];
      let used = 0;
      for (const n of own) {
        if (used + n.length + 2 > room) break;
        shown.push(n);
        used += n.length + 2;
      }
      lead += ` Skills you own: ${shown.join(', ')}${own.length > shown.length ? ` and ${own.length - shown.length} more` : ''}.`;
    }
    return [lead, saveLine].filter(Boolean).join('\n');
  }
  const top = `Your skills, from Conn's library. Before doing one of these, read it with ${prefix}read_skill and follow it:`;
  const ordered = indexOrder(skills);
  const lines = [];
  const reserve = top.length + saveLine.length + 80;
  let used = reserve;
  const maxLines = LIMITS.indexLines - 3;
  for (const s of ordered) {
    if (lines.length >= maxLines) break;
    const marks = [
      s.yours ? ' (yours)' : '',
      ...(s.apps || []).filter((a) => !a.connected).map((a) => ` (needs ${a.id}: not connected)`),
    ].join('');
    const line = safe(`- ${s.name}: ${clip(s.description, LIMITS.indexDesc)}${marks}`);
    if (used + line.length + 1 > budget) break;
    lines.push(line);
    used += line.length + 1;
  }
  const left = ordered.length - lines.length;
  return [
    top,
    ...lines,
    ...(left > 0 ? [`${left} more ${left === 1 ? 'is' : 'are'} not listed; ${prefix}list_skills finds them.`] : []),
    saveLine,
  ].filter(Boolean).join('\n');
}

module.exports = {
  LIMITS, NAME, RESERVED, APPS, APPS_KEY, KEPT, WHY, WHY_REMOVED, DAY,
  validName, reserved, appLabel, whyRemoved, splitApps,
  problems, secretLine, slugify, titleOf,
  normalizeEntry, normalizeAssign, given, withTeammate, withoutTeammate, resolve,
  mergeLibrary, mergeUsage, indexOrder, skillsIndex,
};
