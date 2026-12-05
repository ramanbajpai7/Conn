'use strict';
/* The memory and skill tools (teammates phase 5): remember, update_memory,
   list_memories, save_skill and read_skill. Shaped like routine-tool.js: one
   definition read by Claude's in-process server (main/agent.js), Conn's MCP
   server for codex and the ACP agents (mcp/server.js), the policy code
   (main/modes.js, providers/acp-session.js), main's memory module and the
   window's Memory line. Results are plain text; a refusal starts "Not
   saved:", so a replayed chat can tell the two apart.

   Skills live in a folder of the teammate's own in Conn's data dir
   (teammates/<id>/skills/<name>/SKILL.md), never in the project: an agent's
   own file tools may not reach there (an ACP agent's reads stay inside the
   project), so read_skill hands a skill's steps over on every path. */

const { LIMITS: MEMORY_LIMITS, REFUSE, shortDate, tidy, length } = require('./memory');

const REMEMBER = 'remember';
const UPDATE = 'update_memory';
const LIST = 'list_memories';
const SAVE_SKILL = 'save_skill';
const READ_SKILL = 'read_skill';
const NAMES = [REMEMBER, UPDATE, LIST, SAVE_SKILL, READ_SKILL];
// The bridge routes are the same words: the calling chat says whose memory.
const ROUTES = new Set(NAMES);
// The calls the Memory line under a turn stands for, never drawn as rows.
const LINE_TOOLS = new Set([REMEMBER, UPDATE]);
// The calls that change nothing, allowed in every mode.
const READS = new Set([LIST, READ_SKILL]);

const DESCRIPTIONS = {
  [REMEMBER]: 'Save one short note for your future chats with the person: a preference, a decision, a name, where something lives. '
    + 'One sentence, in your own words. Never a password, key or token. '
    + 'Set essential only for the few facts you need in every chat (how the person likes work, standing decisions); everything else is found by search. '
    + 'Set until for something true only for a while.',
  [UPDATE]: 'Change one of your saved notes by id, or forget it with delete: true. Use it when a note is wrong or out of date, rather than saving a second one. '
    + 'essential moves it in or out of the notes you see in every chat; until sets the last day it holds.',
  [LIST]: 'List your saved notes with their ids: essential first, then the newest searchable. Pass query to search them.',
  [SAVE_SKILL]: 'Save a procedure you worked out as a skill of your own, so you can follow it again next time: a name, one line on when to use it, and the steps. Offer it to the person first.',
  [READ_SKILL]: 'Read one of your saved skills by name, to follow its steps.',
};

function schema(name, z) {
  if (name === REMEMBER) {
    return {
      text: z.string().describe('The note: one sentence under 300 characters.'),
      essential: z.boolean().optional().describe('true to see it in every chat. Default false: found by search.'),
      until: z.string().optional().describe('The last day it holds, YYYY-MM-DD.'),
    };
  }
  if (name === UPDATE) {
    return {
      id: z.string().describe('The note\'s id, mem_ and 12 characters, as list_memories or your notes give it.'),
      text: z.string().optional().describe('The new text, one sentence.'),
      delete: z.boolean().optional().describe('true forgets the note.'),
      essential: z.boolean().optional().describe('true makes it essential, false searchable.'),
      until: z.string().optional().describe('The last day it holds, YYYY-MM-DD, or an empty string to clear it.'),
    };
  }
  if (name === LIST) return { query: z.string().optional().describe('Only notes containing these words.') };
  if (name === SAVE_SKILL) {
    return {
      name: z.string().describe('Lowercase letters, digits and hyphens, such as weekly-report.'),
      description: z.string().describe('One line on when to use it, best begun "Use when".'),
      body: z.string().describe('The steps, in Markdown.'),
      replace: z.boolean().optional().describe('true overwrites a skill of yours with the same name.'),
    };
  }
  if (name === READ_SKILL) return { name: z.string().describe('The skill\'s name, as your instructions list it.') };
  return {};
}

/* The names a tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). Nothing else counts as Conn's. */
const MEMORY_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(remember|update_memory|list_memories|save_skill|read_skill)$/;
const memoryTool = (name) => {
  const m = typeof name === 'string' ? MEMORY_NAME.exec(name) : null;
  return m ? m[1] : null;
};

const NOT_SAVED = 'Not saved: ';
const notSaved = (why) => `${NOT_SAVED}${why}`;
const isRefusal = (text) => /^(?:error:\s*)?Not saved: /.test(String(text || ''));

// ------------------------------------------------------------ results

const quote = (t) => `"${tidy(t)}"`;

const thousands = (n) => Number(n || 0).toLocaleString('en-GB');
const RESULT = {
  remembered: (m, count, used = 0) => `Remembered (${m.tier || 'searchable'}): ${quote(m.text)} [${m.id}] (${count} ${count === 1 ? 'note' : 'notes'}; essential ${thousands(used)} of ${thousands(MEMORY_LIMITS.block)} characters)`,
  // An essential note that did not fit, saved where it could go.
  demoted: (m, used) => `Saved as searchable: your essential notes are full (${thousands(used)} of ${thousands(MEMORY_LIMITS.block)} characters). `
    + `To make this essential, make another searchable with update_memory first. [${m.id}]`,
  updated: (m) => `Updated ${m.id}: ${quote(m.text)}${m.tier ? ` (${m.tier}${m.until ? `, until ${m.until}` : ''})` : ''}`,
  forgot: (id) => `Forgot ${id}.`,
};

/* The ids a result names, so the window finds the notes a call made or
   changed whatever path it came by: the bracketed id of a remember, the id
   after Updated or Forgot. */
function idsOf(text) {
  const s = String(text || '');
  if (isRefusal(s)) return [];
  const out = new Set();
  for (const m of s.matchAll(/\[(mem_[0-9a-f]{12})\]/g)) out.add(m[1]);
  const m = /^(?:Updated|Forgot) (mem_[0-9a-f]{12})\b/.exec(s);
  if (m) out.add(m[1]);
  return [...out];
}

function listText(list, { query = '', max = 50 } = {}) {
  const q = tidy(query).toLowerCase();
  const hits = q ? list.filter((m) => m.text.toLowerCase().includes(q)) : list;
  if (!hits.length) return q ? `No memories match "${tidy(query)}".` : 'No memories yet.';
  const shown = hits.slice(0, max).map((m) => `${m.id} · ${shortDate(m.updatedAt || m.createdAt)}${m.tier === 'essential' ? ' · essential' : ''}${m.until ? ` · until ${m.until}` : ''}${m.archived ? ' · archived' : ''}${m.pinned ? ' · pinned' : ''} · ${m.text}`);
  const more = hits.length - max;
  if (more > 0) shown.push(`${more} more not shown; narrow the query to see them.`);
  return shown.join('\n');
}

// ------------------------------------------------------------ the notes

/* The paragraph every teammate with memory on is told, beside its notes, on
   the same channels as its other notes. */
const memoryNote = (prefix = '') => 'You keep notes across chats with the person. When they tell you something worth knowing next time '
  + `(a preference, a decision, a name, where something lives), save it in one short sentence with ${prefix}${REMEMBER}. `
  + `Fix or drop a wrong note with ${prefix}${UPDATE}. Never save passwords, keys or tokens.`;

const SKILL_NOTE_MAX = 1500;
const SKILLS_LISTED = 20;

/* The teammate's own skills, newest first, at most 20 and 1,500 characters;
   the rest are counted. `native` is a Claude session that loaded them as a
   plugin, where the CLI's own Skill tool can run them too. */
function skillsNote({ skills = [], prefix = '', native = false } = {}) {
  const save = `When you work out a procedure the person will want done the same way again, offer to save it with ${prefix}${SAVE_SKILL}.`;
  if (!skills.length) return save;
  const sorted = [...skills].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const lines = [];
  let used = 0;
  for (const s of sorted.slice(0, SKILLS_LISTED)) {
    const line = `- ${s.name}: ${tidy(s.description)}`;
    if (used + line.length > SKILL_NOTE_MAX) break;
    lines.push(line);
    used += line.length + 1;
  }
  const left = sorted.length - lines.length;
  const how = native
    ? `Before doing one of these, load it (it is also one of your skills) or read it with ${prefix}${READ_SKILL}, and follow it:`
    : `Before doing one of these, read it with ${prefix}${READ_SKILL} and follow it:`;
  return [
    `Your skills, procedures you saved. ${how}`,
    ...lines,
    ...(left > 0 ? [`${left} more ${left === 1 ? 'is' : 'are'} not listed; ${prefix}${READ_SKILL} reads any by name.`] : []),
    save,
  ].join('\n');
}

// ------------------------------------------------------------ skills

const SKILL_LIMITS = { count: 30, body: 8000, descMin: 10, descMax: 300 };
const SKILL_NAME = /^[a-z][a-z0-9-]{1,47}$/;

const SKILL_REFUSE = {
  name: () => 'a skill name is lowercase letters, digits and hyphens, such as weekly-report.',
  description: () => `describe when to use it in one line of ${SKILL_LIMITS.descMin} to ${SKILL_LIMITS.descMax} characters, best begun "Use when".`,
  empty: () => 'the skill has no steps.',
  long: () => `keep a skill under ${SKILL_LIMITS.body} characters. Put long material in a file in the folder and name it in the steps.`,
  yours: (name) => `you already have a skill called "${name}". Pass replace: true to overwrite it.`,
  full: () => `you have ${SKILL_LIMITS.count} skills, the most you can keep. Ask the person to delete one.`,
  write: (why) => `Conn could not write the skill (${why}).`,
  plan: () => 'plan mode only reads.',
  unknown: (name) => `you have no skill called "${name || ''}".`,
};

/* What is wrong with a skill about to be saved, or null. `have` is the
   names the teammate already has; `replace` lets one of them be overwritten. */
function skillProblems({ name, description, body, replace = false } = {}, have = []) {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!SKILL_NAME.test(n)) return SKILL_REFUSE.name();
  const d = tidy(description);
  if (length(d) < SKILL_LIMITS.descMin || length(d) > SKILL_LIMITS.descMax || /[\r\n]/.test(String(description || '').trim())) return SKILL_REFUSE.description();
  const b = String(body ?? '').trim();
  if (!b) return SKILL_REFUSE.empty();
  if (length(b) > SKILL_LIMITS.body) return SKILL_REFUSE.long();
  const exists = have.includes(n);
  if (exists && replace !== true) return SKILL_REFUSE.yours(n);
  if (!exists && have.length >= SKILL_LIMITS.count) return SKILL_REFUSE.full();
  return null;
}

// YAML for one line: quoted when it holds anything a reader could misread.
const yamlLine = (s) => (/^[\w .,()'/-]+$/.test(s) && !/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) ? s : JSON.stringify(s));

/* The SKILL.md as written: the format every agent and Conn's catalog read,
   front matter with name and description, then the steps. */
function skillFile({ name, description, body }) {
  return `---\nname: ${name.trim()}\ndescription: ${yamlLine(tidy(description))}\n---\n\n${String(body).trim()}\n`;
}

const skillSaved = (name, replaced) => `${replaced ? 'Replaced' : 'Saved'} the skill "${name}". From your next chat it is listed in your instructions; read it with ${READ_SKILL} when you need it.`;

module.exports = {
  REMEMBER, UPDATE, LIST, SAVE_SKILL, READ_SKILL, NAMES, ROUTES, LINE_TOOLS, READS, DESCRIPTIONS, schema, memoryTool,
  notSaved, isRefusal, idsOf, RESULT, REFUSE, listText, memoryNote, skillsNote,
  SKILL_LIMITS, SKILL_NAME, SKILL_REFUSE, skillProblems, skillFile, skillSaved,
};
