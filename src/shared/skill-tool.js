'use strict';
/* The skill tools (teammates phase 6): list_skills, read_skill and
   save_skill, on Conn's library (main/skills/library.js). Shaped like
   memory-tool.js: one definition read by Claude's in-process server
   (main/agent.js), Conn's MCP server for codex and the ACP agents
   (mcp/server.js), the policy code (main/modes.js,
   providers/acp-session.js), main's library and the window's skill line.

   Results are plain text. A refusal starts "Not saved:", so a replayed chat
   can tell the two apart; read_skill's refusals say the same, as phase 5's
   did, so a teammate's old habits read the same. */

const { LIMITS } = require('./conn-skill');

const LIST = 'list_skills';
const READ = 'read_skill';
const SAVE = 'save_skill';
const NAMES = [LIST, READ, SAVE];
// The bridge routes are the same words: the calling chat says whose skills.
const ROUTES = new Set(NAMES);
// The calls that change nothing, allowed in every mode, Plan included.
const READS = new Set([LIST, READ]);
// The terminal's own route (conn skills [teammate]), which only reads.
const SKILLS_ROUTE = 'skills';

const DESCRIPTIONS = {
  [LIST]: 'List the skills from Conn\'s library you are given. Pass query to search them.',
  [READ]: 'Read one of your skills by name, to follow its steps. Pass file to read one of the files it lists.',
  [SAVE]: 'Save a procedure you worked out as a skill, or improve one of your skills: a name, one line on when to use it, and the steps. '
    + 'Say in why what you changed and why. The person may review it first.',
};

function schema(name, z) {
  if (name === LIST) return { query: z.string().optional().describe('Only skills matching these words.') };
  if (name === READ) {
    return {
      name: z.string().describe('The skill\'s name, as your skills list it.'),
      file: z.string().optional().describe('One of the files the skill lists, such as template.md.'),
    };
  }
  if (name === SAVE) {
    return {
      name: z.string().describe('Lowercase letters, digits and hyphens, such as weekly-report.'),
      description: z.string().describe(`One line on when to use it, best begun "Use when", at most ${LIMITS.descTool} characters.`),
      body: z.string().describe('The steps, in Markdown.'),
      replace: z.boolean().optional().describe('true to change a skill of yours with the same name.'),
      why: z.string().optional().describe('What you changed and why, in a sentence.'),
    };
  }
  return {};
}

/* The names a tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). Nothing else counts as Conn's. */
const SKILL_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(list_skills|read_skill|save_skill)$/;
const skillTool = (name) => {
  const m = typeof name === 'string' ? SKILL_NAME.exec(name) : null;
  return m ? m[1] : null;
};

const NOT_SAVED = 'Not saved: ';
const notSaved = (why) => `${NOT_SAVED}${why}`;
const isRefusal = (text) => /^(?:error:\s*)?Not saved: /.test(String(text || ''));

// ------------------------------------------------------------ results

const RESULT = {
  savedNew: (name, v = 1) => `Saved the skill "${name}" (v${v}, yours). From your next chat it is listed in your skills; read it with ${READ} when you need it.`,
  savedChange: (name, v) => `Saved v${v} of "${name}".`,
  proposed: (name, id) => `Sent "${name}" to the person for review (proposal ${id}). It is saved when they approve; carry on without waiting.`,
  renamed: (from, to) => `("${from}" is now "${to}")`,
};

const REFUSE = {
  taken: (name) => `Conn's library already has a skill called "${name}". Pick another name.`,
  yours: (name) => `you already have a skill called "${name}". Pass replace: true to change it, and say why.`,
  full: () => `you own ${LIMITS.owned} skills, the most a teammate can. Ask the person to delete or take one over.`,
  library: () => `Conn's library holds ${LIMITS.library} skills, the most it can. Ask the person to delete some.`,
  proposals: () => `you have ${LIMITS.proposals} proposals waiting for the person. Wait until they look at them.`,
  plan: () => 'plan mode only reads.',
  unknown: (name) => `you have no skill called "${name || ''}". ${LIST} shows yours.`,
  off: () => 'Conn skills are off in Conn\'s settings.',
  saveOff: () => 'saving skills is off in Conn\'s settings.',
  notTeammate: () => 'only a teammate\'s chat has skills.',
  write: (why) => `Conn could not write the skill (${why}).`,
  file: (file) => `the skill has no file "${file}".`,
  binary: (file) => `"${file}" is not a text file.`,
  big: (file, size) => `"${file}" is ${Math.round(size / 1024)} KB; read_skill returns files up to ${Math.round(LIMITS.fileRead / 1024)} KB.`,
  outside: () => 'a file is named by its path inside the skill folder, such as template.md.',
  same: (name) => `"${name}" already reads like that; nothing changed.`,
};

// The proposal a result names, so the window finds its card.
const proposalOf = (text) => /\(proposal (prop_[0-9a-f]{6})\)/.exec(String(text || ''))?.[1] || null;

// { name, version } of a direct save, from its result, or null.
function savedOf(text) {
  const s = String(text || '');
  let m = /^Saved the skill "([a-z0-9-]+)" \(v(\d+), yours\)/.exec(s);
  if (m) return { name: m[1], version: Number(m[2]), created: true };
  m = /^Saved v(\d+) of "([a-z0-9-]+)"\./.exec(s);
  if (m) return { name: m[2], version: Number(m[1]), created: false };
  return null;
}

/* The tool sentence a teammate's MCP server carries in its instructions:
   only the tools, never the skills themselves, which ride the stable notes. */
const toolsNote = (prefix = '', save = true) => `Your skills come from Conn's library: ${prefix}${LIST} lists them, ${prefix}${READ} reads one before you follow it`
  + `${save ? `, and ${prefix}${SAVE} saves a procedure you worked out or improves one of yours` : ''}.`;

module.exports = {
  LIST, READ, SAVE, NAMES, ROUTES, READS, SKILLS_ROUTE, DESCRIPTIONS, schema, skillTool,
  notSaved, isRefusal, RESULT, REFUSE, proposalOf, savedOf, toolsNote,
};
