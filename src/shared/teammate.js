'use strict';
/* What a teammate is, said once for main and the window both.

   A teammate is a saved way of starting a chat: which agent, which model,
   which mode, which folder, and what it should always be told. Main keeps the
   list (main/teammates.js); the window draws it and starts chats from it.
   Both check a teammate the same way, so the editor can say what is wrong
   before anything is sent and main can still refuse a hand-edited file. */

/* A teammate's face is a little bot in one of twelve colours whose body is one
   of twelve marks, or a tile carrying its initials: shape times colour is who
   it is. The hexes are the redesign's (docs/plans/redesign), shared with the
   renderer, which draws the bots. The colour also tints the teammate's own chat.

   No orange: it sat next to the brand, so an orange teammate looked like a
   primary button (Dex beside "New routine" on the Schedule). Its slot is
   olive, a muted hue between amber and lime: plum sat too close to violet. */
const COLORS = [
  { id: 'blue', name: 'Blue', hex: '#4f8cff' },
  { id: 'olive', name: 'Olive', hex: '#a3a03a' },
  { id: 'violet', name: 'Violet', hex: '#9b7bff' },
  { id: 'green', name: 'Green', hex: '#34c779' },
  { id: 'pink', name: 'Pink', hex: '#f0629c' },
  { id: 'red', name: 'Red', hex: '#f2555a' },
  { id: 'amber', name: 'Amber', hex: '#f2b33d' },
  { id: 'teal', name: 'Teal', hex: '#22b8b0' },
  { id: 'sky', name: 'Sky', hex: '#38b2f0' },
  { id: 'indigo', name: 'Indigo', hex: '#6f72ff' },
  { id: 'lime', name: 'Lime', hex: '#86c93a' },
  { id: 'graphite', name: 'Graphite', hex: '#8a8a96' },
];
const COLOR_IDS = new Set(COLORS.map((c) => c.id));
// The eight round-avatar hues before the redesign, to the nearest of the twelve,
// so a saved teammate keeps roughly the colour it had. A teammate saved as
// orange takes olive, the colour now in orange's slot: one for one, so two
// teammates that differed before still differ (amber, the nearer hue, may
// already be someone else's).
const OLD_COLORS = { rose: 'red', emerald: 'green', cyan: 'teal', fuchsia: 'pink', slate: 'graphite', orange: 'olive' };
const hexOf = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).hex;

const MARKS = ['ring', 'halfdisc', 'bars', 'dots', 'wave', 'chevron', 'cross', 'diamond', 'arcs', 'slash', 'sun', 'stack'];
const MARK_IDS = new Set([...MARKS, 'initials']);

// FNV-1a, so a teammate saved without a colour or mark gets the same one on
// every read and on every machine, with no write needed.
function hash(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}
const defaultColor = (seed) => COLORS[hash(seed) % COLORS.length].id;
const defaultMark = (seed) => MARKS[(hash(seed) >>> 8) % MARKS.length];
const colorOf = (v, seed) => (COLOR_IDS.has(v) ? v : OLD_COLORS[v] || defaultColor(seed));
const markOf = (v, seed) => (MARK_IDS.has(v) ? v : defaultMark(seed));

// Long enough for a full name with a double-barrelled surname. A longer one is
// refused with a reason rather than cut, so what is saved is what was typed.
const NAME_MAX = 64;
const INSTRUCTIONS_MAX = 8000;
// A role is a chip beside the name in the list, so a word or two.
const ROLE_MAX = 32;
const ID = /^tm_[a-z0-9]{6,32}$/;
const MODES = new Set(['plan', 'ask', 'auto', 'bypass']);
// The agents a teammate can run on: main/providers/index.js's PROVIDER_IDS,
// said again here because the window reads this file too and cannot load
// main's. scripts/teammates-check.mjs holds the two lists to each other.
const AGENTS = ['claude', 'cursor', 'grok', 'opencode', 'codex', 'copilot'];
// A folder is named by its full path, on either kind of system.
const isAbsolute = (p) => typeof p === 'string' && (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\'));

/* The agents that take standing instructions on a channel of their own: Claude
   appends them to its system prompt, codex to its developer instructions. The
   rest (the ACP agents) have no such channel, so the window puts them ahead of
   the first message of a new session instead, wrapped so it can draw them
   folded rather than as something the person typed. */
const NATIVE_INSTRUCTIONS = new Set(['claude', 'codex']);
const takesInstructions = (provider) => NATIVE_INSTRUCTIONS.has(provider);

// One letter for one word, two for two or more. Counted in graphemes, so an
// accented letter written as a letter and a mark stays whole, and a word that
// starts with an emoji or a flag is skipped: on a coloured circle in the
// avatar's font those draw as an empty box.
const PICTURE = /^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const firstGrapheme = (w) => (segmenter ? segmenter.segment(w)[Symbol.iterator]().next().value?.segment : Array.from(w)[0]) || '';

function initials(name) {
  const words = String(name || '').trim().split(/\s+/).map(firstGrapheme).filter((g) => g && !PICTURE.test(g));
  if (!words.length) return '?';
  const out = words.length > 1 ? words[0] + words[words.length - 1] : words[0];
  return out.toUpperCase().normalize('NFC');
}

/* Lengths are counted in characters (code points), everywhere: here, in
   main and in the editor. Counting UTF-16 units instead let a name of fifty
   emoji pass the check and then be cut to half of one. `clip` never cuts a
   character in two. */
const length = (s) => Array.from(s).length;
const clip = (s, max) => (s.length <= max ? s : Array.from(s).slice(0, max).join(''));
const clean = (v, max) => (typeof v === 'string' ? clip(v.trim(), max) : '');

/* What is wrong with a teammate about to be saved, by field, or null. `others`
   is every teammate already saved except the one being edited, because a name
   is only taken if someone else has it. */
function problems(input, others = []) {
  const out = {};
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const dir = typeof input?.dir === 'string' ? input.dir.trim() : '';
  if (!name) out.name = 'Give your teammate a name.';
  else if (length(name) > NAME_MAX) out.name = `Keep the name to ${NAME_MAX} characters.`;
  else if (others.some((t) => t.name.trim().toLowerCase() === name.toLowerCase())) out.name = `${name} is already on your team.`;
  if (typeof input?.role === 'string' && length(input.role.trim()) > ROLE_MAX) out.role = `Keep the role to ${ROLE_MAX} characters.`;
  if (!dir) out.dir = 'Pick the folder its chats run in.';
  else if (!isAbsolute(dir)) out.dir = 'Pick the folder by its full path.';
  if (input?.provider !== undefined && !AGENTS.includes(input.provider)) out.provider = 'Pick an agent Conn can run.';
  // Its projects (phase 6c): names unique within the list, folders by full path.
  const projectsIn = Array.isArray(input?.projects) ? input.projects : [];
  const seen = new Set();
  for (const p of projectsIn) {
    const pname = projectName(p).toLowerCase();
    if (!isAbsolute(String(p?.dir || '').trim())) { out.projects = 'Pick each project folder by its full path.'; break; }
    if (seen.has(pname)) { out.projects = `Two projects are called ${projectName(p)}.`; break; }
    seen.add(pname);
  }
  if (!out.projects && projectsIn.length > PROJECTS_MAX) out.projects = `A teammate has at most ${PROJECTS_MAX} projects.`;
  return Object.keys(out).length ? out : null;
}

/* Project work (phase 6c): the folders a teammate may hand work to, each
   with its name and, optionally, the agent, model, mode and effort its
   sessions run on (else the teammate's own). */
const PROJECTS_MAX = 12;
const folderName = (dir) => String(dir || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
const projectName = (p) => clip(String(p?.name || '').trim(), NAME_MAX) || folderName(p?.dir);
function normalizeProjects(raw) {
  const out = [];
  const seen = new Set();
  for (const p of Array.isArray(raw) ? raw : []) {
    if (!p || typeof p !== 'object') continue;
    const dir = clean(p.dir, 4096);
    if (!isAbsolute(dir) || out.some((x) => x.dir === dir)) continue;
    let name = projectName({ ...p, dir });
    // A second project with the same name gets the folder's own, then a number.
    for (let n = 2; seen.has(name.toLowerCase()); n += 1) name = `${projectName({ dir })} ${n}`;
    seen.add(name.toLowerCase());
    out.push({
      dir,
      name,
      ...(AGENTS.includes(p.provider) && { provider: p.provider }),
      ...(typeof p.model === 'string' && p.model.trim() && { model: clean(p.model, 200) }),
      ...(MODES.has(p.mode) && { mode: p.mode }),
      ...(typeof p.effort === 'string' && p.effort.trim() && { effort: clean(p.effort, 40) }),
    });
    if (out.length >= PROJECTS_MAX) break;
  }
  return out;
}

/* A teammate as it may be stored: every field present, every value of the
   right kind, nothing the file did not mean. Null when the entry cannot be a
   teammate at all, so a hand-edited file loses that entry and not the list. */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!ID.test(String(raw.id || ''))) return null;
  const name = clean(raw.name, NAME_MAX);
  const dir = clean(raw.dir, 4096);
  if (!name || !isAbsolute(dir)) return null;
  // An agent this build does not know cannot run its chats, so the entry goes
  // rather than quietly turning into a Claude teammate.
  if (raw.provider !== undefined && !AGENTS.includes(raw.provider)) return null;
  return {
    id: raw.id,
    name,
    role: clean(raw.role, ROLE_MAX),
    color: colorOf(raw.color, raw.id),
    mark: markOf(raw.mark, raw.id),
    // Held in the list's pinned strip.
    pinned: raw.pinned === true,
    provider: raw.provider || 'claude',
    model: clean(raw.model, 200),
    mode: MODES.has(raw.mode) ? raw.mode : 'ask',
    effort: clean(raw.effort, 40),
    dir,
    instructions: typeof raw.instructions === 'string' ? clip(raw.instructions, INSTRUCTIONS_MAX) : '',
    // A Linux desktop of its own in a local container (main/computers.js).
    // Only a teammate that was given one has one: a file from before the
    // switch existed says nothing, and nothing means off.
    computer: raw.computer === true,
    // Plans the work and hands it out (phase 3). A file from before the
    // switch says nothing, and nothing means not the lead. teammates.js keeps
    // it to one teammate at a time.
    lead: raw.lead === true,
    // May add teammates with create_teammate, as the lead can: a bot
    // designer. Off unless switched on.
    hires: raw.hires === true,
    // Memory (phase 5): notes it keeps across chats, on unless turned off for
    // this teammate alone, and Learn from chats, the review pass, on by
    // default on every agent (the owner's decision).
    memory: raw.memory !== false,
    review: raw.review !== false,
    // Recall (phase 5b): Conn keeps its own copy of the teammate's chats,
    // on unless turned off for this teammate alone.
    history: raw.history !== false,
    // Full Claude setup: the person's own CLAUDE.md, plugins, skills, MCP
    // servers, connectors and every built-in tool. Off by default, so a chat
    // about anything carries only Conn's notes and a few reading tools.
    fullSetup: raw.fullSetup === true,
    // Project work (phase 6c): none until the person adds one.
    projects: normalizeProjects(raw.projects),
    createdAt: Number(raw.createdAt) || 0,
  };
}

/* The instructions an ACP agent is handed, ahead of what was typed. The tags
   are what lets every reader tell the two apart again: the transcript draws
   the preamble folded, and the rail's title skips it. */
const OPEN = '<conn-instructions>';
const CLOSE = '</conn-instructions>';

/* Instructions that themselves say </conn-instructions> would end the block
   early and spill the rest into what reads as typed. So a closing tag inside
   them is written &lt;/conn-, and one already written that way gains an amp;
   so it comes back as written. Each form maps to exactly one other, which is
   what makes the split give back the instructions as they were. */
const ESCAPED = /&(?:amp;)*lt;\/conn-|<\/conn-/g;
const escapeClose = (t) => t.replace(ESCAPED, (m) => (m === '</conn-' ? '&lt;/conn-' : `&amp;${m.slice(1)}`));
const unescapeClose = (t) => t.replace(/&(?:amp;)*lt;\/conn-/g, (m) => (m === '&lt;/conn-' ? '</conn-' : `&${m.slice(5)}`));

function withInstructions(text, instructions) {
  const said = String(instructions || '').trim();
  if (!said) return text;
  return `${OPEN}\n${escapeClose(said)}\n${CLOSE}\n\n${text}`;
}

function splitInstructions(text) {
  const s = typeof text === 'string' ? text : '';
  const lead = s.trimStart();
  if (!lead.startsWith(OPEN)) return { instructions: '', text: s };
  const end = lead.indexOf(CLOSE);
  if (end < 0) return { instructions: '', text: s };
  return {
    instructions: unescapeClose(lead.slice(OPEN.length, end).trim()),
    text: lead.slice(end + CLOSE.length).replace(/^\s+/, ''),
  };
}

module.exports = {
  PROJECTS_MAX, normalizeProjects, projectName, folderName,
  COLORS, MARKS, hexOf, colorOf, markOf, NAME_MAX, ROLE_MAX, INSTRUCTIONS_MAX, ID, AGENTS, isAbsolute, initials, problems, normalize, clip,
  NATIVE_INSTRUCTIONS, takesInstructions, withInstructions, splitInstructions,
  INSTRUCTIONS_OPEN: OPEN, INSTRUCTIONS_CLOSE: CLOSE, escapeClose, unescapeClose,
};
