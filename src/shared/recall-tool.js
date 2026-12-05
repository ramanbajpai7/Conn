'use strict';
/* The recall tools (teammates phase 5b): search_history, read_history and
   work. Shaped like memory-tool.js: one definition read by Claude's
   in-process server (main/agent.js), Conn's MCP server for codex and the ACP
   agents (mcp/server.js), the policy code (main/modes.js,
   providers/acp-session.js), main's recall module and the window's rows.

   Three tools, not five: searching the notes is folded into search_history
   (`in`) and the open-work list is one tool. Each definition is about 600
   characters on every codex and ACP session start, so fewer tools is a
   lasting saving.

   The teammate always comes from the calling chat, in main. Nothing in the
   arguments can reach another teammate's history or notes. */

const SEARCH = 'search_history';
const READ = 'read_history';
const WORK = 'work';
const NAMES = [SEARCH, READ, WORK];
const ROUTES = new Set(NAMES);
// The calls that change nothing (work writes Conn's own list, never the
// project): all three are allowed in every mode, Plan included.
const READS = new Set(NAMES);

const LIMITS = {
  limit: 8,
  limitMax: 15,
  snippet: 320,
  resultChars: 10000,
  readTokens: 3000,
  readMin: 500,
  readMax: 8000,
  around: 5,
  recent: 15,
};

const REF = /^([a-z0-9]{5,12})\/(\d{1,6})(?:\.(\d{1,4}))?$/;
const parseRef = (ref) => {
  const m = REF.exec(String(ref || '').trim());
  return m ? { tag: m[1], turn: Number(m[2]), seq: m[3] === undefined ? null : Number(m[3]) } : null;
};

const DESCRIPTIONS = {
  [SEARCH]: 'Search everything you and the person said and did in your past chats (every chat, every agent) and your searchable notes. '
    + 'Use it when the person mentions earlier work you don\'t see, or you need a decision, name, file or number from before. '
    + 'Search before saying you don\'t know or asking them to repeat. Don\'t search speculatively. Without a query it lists your recent chats.',
  [READ]: 'Read a passage of one of your past chats, word for word: the turn a search_history ref names and the turns around it. '
    + 'Use it to quote exactly or see what was decided.',
  [WORK]: 'Your open-work list: things you are in the middle of or promised to do, kept apart from your notes. '
    + 'Add an item when you take on work you won\'t finish this turn; mark it done or drop it when it\'s over. It\'s shown in every new chat.',
};

/* The arguments, described in as few words as do the job: every definition
   rides on every codex and ACP session start. */
function schema(name, z) {
  if (name === SEARCH) {
    return {
      query: z.string().optional().describe('Words to find. Omit to list recent chats.'),
      in: z.enum(['all', 'chats', 'notes']).optional(),
      chat: z.string().optional().describe('"this" or a ref tag.'),
      since: z.string().optional().describe('YYYY-MM-DD'),
      until: z.string().optional().describe('YYYY-MM-DD'),
      limit: z.number().int().min(1).max(LIMITS.limitMax).optional(),
    };
  }
  if (name === READ) {
    return {
      ref: z.string().describe('tag/turn from search_history, such as k3f9a/17.'),
      before: z.number().int().min(0).max(LIMITS.around).optional(),
      after: z.number().int().min(0).max(LIMITS.around).optional(),
      max_tokens: z.number().int().min(LIMITS.readMin).max(LIMITS.readMax).optional(),
    };
  }
  if (name === WORK) {
    return {
      add: z.string().optional().describe('A new item, one line.'),
      done: z.string().optional().describe('wrk_ id'),
      drop: z.string().optional().describe('wrk_ id'),
      edit: z.object({ id: z.string(), text: z.string() }).optional(),
    };
  }
  return {};
}

// The same names, as plain JSON Schema for a server without zod.
function jsonSchema(name) {
  if (name === SEARCH) {
    return {
      type: 'object',
      properties: {
        query: { type: 'string' }, in: { type: 'string', enum: ['all', 'chats', 'notes'] }, chat: { type: 'string' },
        since: { type: 'string' }, until: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: LIMITS.limitMax },
      },
    };
  }
  if (name === READ) {
    return {
      type: 'object',
      required: ['ref'],
      properties: {
        ref: { type: 'string' }, before: { type: 'integer', minimum: 0, maximum: 5 }, after: { type: 'integer', minimum: 0, maximum: 5 },
        max_tokens: { type: 'integer', minimum: LIMITS.readMin, maximum: LIMITS.readMax },
      },
    };
  }
  return {
    type: 'object',
    properties: {
      add: { type: 'string' }, done: { type: 'string' }, drop: { type: 'string' },
      edit: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] },
    },
  };
}

/* The names a tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). Nothing else counts as Conn's. */
const RECALL_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(search_history|read_history|work)$/;
const recallTool = (name) => {
  const m = typeof name === 'string' ? RECALL_NAME.exec(name) : null;
  return m ? m[1] : null;
};

// Row labels, the words the transcript draws a call under.
const LABELS = { [SEARCH]: 'Searched history', [READ]: 'Read history', [WORK]: 'Open work' };

// ------------------------------------------------------------ results

const NOT_SAVED = 'Not saved: ';
const notSaved = (why) => `${NOT_SAVED}${why}`;

const RESULT = {
  added: (w, open) => `Added ${w.id} "${w.text}" (${open} open)`,
  done: (id) => `Done: ${id}`,
  dropped: (id) => `Dropped: ${id}`,
  edited: (w) => `Changed ${w.id}: "${w.text}"`,
  nothing: (q) => `No past chats or notes match "${q}". Try fewer or other words.`,
  indexing: '(Search by meaning is still indexing; these are keyword matches.)',
  keywordOnly: '(Search by meaning is off; these are keyword matches.)',
  gone: (tag) => `No chat ${tag} in your history (it may have been deleted).`,
  badRef: (ref) => `"${ref || ''}" is not a ref. Refs look like k3f9a/17, as search_history gives them.`,
  off: (name) => `history is off for ${name || 'this teammate'} in Conn's settings.`,
  notTeammate: 'only a teammate\'s chat has a history.',
  empty: 'You have no past chats kept yet.',
};

const WORK_REFUSE = {
  one: () => 'pass exactly one of add, done, drop or edit.',
  empty: () => 'the item is empty.',
  long: () => 'keep an item to one line under 200 characters.',
  full: (n) => `you have ${n} open items, the most you can keep. Mark some done or drop them first.`,
  unknown: (id) => `you have no open item with id ${id || '(none given)'}.`,
};

/* The paragraph every teammate with history on is told, with the memory
   note. About 350 characters. */
const recallNote = (prefix = '') => 'All your past chats with the person are kept. When they mention earlier work you don\'t see, '
  + `or you need a decision, name, file or number from before, call ${prefix}${SEARCH} before saying you don't know, `
  + `then ${prefix}${READ} for the exact words. Don't search speculatively. Keep your open work with ${prefix}${WORK}.`;

/* What a row's title says beside its label: the query, or the ref, or the
   item. Results are not summarised in the title. */
function rowDetail(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const which = recallTool(name);
  if (which === SEARCH) return i.query ? String(i.query) : 'recent chats';
  if (which === READ) return i.ref ? String(i.ref) : '';
  if (which === WORK) {
    if (i.add) return `added '${String(i.add).slice(0, 60)}'`;
    if (i.done) return `done ${i.done}`;
    if (i.drop) return `dropped ${i.drop}`;
    if (i.edit?.id) return `changed ${i.edit.id}`;
  }
  return '';
}

// How many a search result found, read off its text, for the row ("6 found").
function foundOf(text) {
  const m = /Chats \((\d+) of (\d+) found\)/.exec(String(text || ''));
  const n = /Notes \((\d+)\)/.exec(String(text || ''));
  if (!m && !n) return null;
  return (m ? Number(m[1]) : 0) + (n ? Number(n[1]) : 0);
}

module.exports = {
  SEARCH, READ, WORK, NAMES, ROUTES, READS, LIMITS, REF, parseRef, DESCRIPTIONS, schema, jsonSchema, recallTool, LABELS,
  notSaved, RESULT, WORK_REFUSE, recallNote, rowDetail, foundOf,
};
