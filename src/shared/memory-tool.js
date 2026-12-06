'use strict';
/* The memory tools (teammates phase 5): remember, update_memory and
   list_memories. Shaped like routine-tool.js: one
   definition read by Claude's in-process server (main/agent.js), Conn's MCP
   server for codex and the ACP agents (mcp/server.js), the policy code
   (main/modes.js, providers/acp-session.js), main's memory module and the
   window's Memory line. Results are plain text; a refusal starts "Not
   saved:", so a replayed chat can tell the two apart.

   The skill tools phase 5 kept here (save_skill, read_skill) moved to
   skill-tool.js with Conn's skill library (phase 6). */

const { LIMITS: MEMORY_LIMITS, REFUSE, shortDate, tidy, length } = require('./memory');

const REMEMBER = 'remember';
const UPDATE = 'update_memory';
const LIST = 'list_memories';
const NAMES = [REMEMBER, UPDATE, LIST];
// The bridge routes are the same words: the calling chat says whose memory.
const ROUTES = new Set(NAMES);
// The calls the Memory line under a turn stands for, never drawn as rows.
const LINE_TOOLS = new Set([REMEMBER, UPDATE]);
// The calls that change nothing, allowed in every mode.
const READS = new Set([LIST]);

const DESCRIPTIONS = {
  [REMEMBER]: 'Save one short note for your future chats with the person: a preference, a decision, a name, where something lives. '
    + 'One sentence, in your own words. Never a password, key or token. '
    + 'Set essential only for the few facts you need in every chat (how the person likes work, standing decisions); everything else is found by search. '
    + 'Set until for something true only for a while.',
  [UPDATE]: 'Change one of your saved notes by id, or forget it with delete: true. Use it when a note is wrong or out of date, rather than saving a second one. '
    + 'essential moves it in or out of the notes you see in every chat; until sets the last day it holds.',
  [LIST]: 'List your saved notes with their ids: essential first, then the newest searchable. Pass query to search them.',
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
  return {};
}

/* The names a tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). Nothing else counts as Conn's. */
const MEMORY_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(remember|update_memory|list_memories)$/;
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

module.exports = {
  REMEMBER, UPDATE, LIST, NAMES, ROUTES, LINE_TOOLS, READS, DESCRIPTIONS, schema, memoryTool,
  notSaved, isRefusal, idsOf, RESULT, REFUSE, listText, memoryNote,
};
