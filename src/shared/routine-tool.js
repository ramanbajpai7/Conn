'use strict';
/* The routine tools: create_routine, list_routines and update_routine
   (teammates phase 4). Shaped like team-message.js: one definition read by
   Claude's in-process server (main/agent.js), Conn's MCP server for codex and
   the ACP agents (mcp/server.js), the policy code (main/modes.js,
   providers/acp-session.js), main's routines module, and the window's tool
   lines. Results are plain text; a refusal starts "Not saved:". */

const CREATE = 'create_routine';
const LIST = 'list_routines';
const UPDATE = 'update_routine';
const NAMES = [CREATE, LIST, UPDATE];
// The bridge routes are the same words: the calling chat says whose routines.
const ROUTES = new Set(NAMES);

const DESCRIPTIONS = {
  [CREATE]: 'Set up a routine: a prompt you will be given at set times, in your own chat, while the person may be away. '
    + 'Use it when the person asks for something done regularly. Confirm the schedule with them in your reply.',
  [LIST]: 'List your routines: id, name, schedule, whether each is on, the next runs and how the last run went.',
  [UPDATE]: 'Change one of your routines by id: its name, prompt, schedule, chat, mode or whether it is on; or delete it with delete: true.',
};

/* The schedule as the tools take it, the same grammar as the form (see
   shared/routine.js). Loose on purpose: problems() judges it and says what
   is wrong in words the agent can act on. */
function scheduleSchema(z) {
  return z.object({
    repeat: z.enum(['daily', 'weekdays', 'weekly', 'days', 'hourly']).describe('How it repeats. weekly and days take days; hourly takes everyHours, from and until.'),
    at: z.array(z.string()).optional().describe('Times of day, HH:MM, 24-hour, at least an hour apart. Not for hourly.'),
    days: z.array(z.string()).optional().describe('mon, tue, wed, thu, fri, sat, sun. For weekly and days, and optionally hourly.'),
    everyHours: z.number().optional().describe('For hourly: 1, 2, 3, 4, 6, 8 or 12.'),
    from: z.string().optional().describe('For hourly: the first time, HH:MM. Default 00:00.'),
    until: z.string().optional().describe('For hourly: the last time, HH:MM. Default 23:59.'),
    timezone: z.string().optional().describe('An IANA zone such as Europe/London, or local (the default) for this computer\'s time.'),
  });
}

function schema(name, z) {
  if (name === LIST) return {};
  const common = {
    prompt: z.string().describe('What you will be asked each time, with everything you need to do it.'),
    schedule: scheduleSchema(z),
    chat: z.enum(['new', 'keep']).optional().describe('new (the default): a new chat each run. keep: every run continues one chat.'),
    mode: z.enum(['plan', 'ask', 'auto']).optional().describe('The permission mode runs use. Default: your own mode, at most auto.'),
  };
  if (name === CREATE) {
    return {
      name: z.string().describe('A short name, such as "Morning report".'),
      prompt: common.prompt,
      schedule: common.schedule,
      chat: common.chat,
      mode: common.mode,
    };
  }
  return {
    id: z.string().describe('The routine\'s id, rt_ and 12 characters, as list_routines gives it.'),
    name: z.string().optional(),
    prompt: common.prompt.optional(),
    schedule: common.schedule.optional(),
    chat: common.chat,
    mode: common.mode,
    on: z.boolean().optional().describe('false turns it off, true back on.'),
    delete: z.boolean().optional().describe('true deletes it.'),
  };
}

/* The names a tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). Nothing else counts as Conn's. */
const ROUTINE_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(create_routine|list_routines|update_routine)$/;
const routineTool = (name) => {
  const m = typeof name === 'string' ? ROUTINE_NAME.exec(name) : null;
  return m ? m[1] : null;
};

const NOT_SAVED = 'Not saved: ';
const notSaved = (why) => `${NOT_SAVED}${why}`;
const isRefusal = (text) => String(text || '').startsWith(NOT_SAVED);

// The id at the end of a result, in brackets: how the chat's line finds it.
const idOf = (text) => {
  const m = /\[(rt_[0-9a-f]{12})\]\s*$/.exec(String(text || ''));
  return m ? m[1] : null;
};

const lower = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/* What the agent is told once one is saved. */
function createdText({ routine, sentence, zone, nextRuns, keep }) {
  const runs = nextRuns.length ? ` Next runs: ${nextRuns.join(', ')}.` : '';
  // A pinned zone is already named by the sentence; say it once.
  const where = zone && !/ time\)$/.test(sentence) ? ` (${zone})` : '';
  return `Saved the routine "${routine.name}": ${lower(sentence)}${where}.${runs} Each run ${keep ? 'continues one chat' : 'starts a new chat'}. [${routine.id}]`;
}

const STATE_WORDS = {
  done: 'finished', failed: 'failed', stopped: 'stopped', missed: 'missed', skipped: 'skipped', running: 'running', waiting: 'waiting for the person', queued: 'queued',
};

function listLine({ routine, sentence, next, last }) {
  const parts = [routine.id, routine.name, sentence, routine.on ? 'on' : 'off'];
  if (routine.on && next) parts.push(`next ${next}`);
  if (last) parts.push(`last run ${last.when} ${STATE_WORDS[last.state] || last.state}`);
  return parts.join(' · ');
}

/* The one sentence every teammate is told about routines, on the same
   channels as its team note (the Claude system-prompt append, codex's
   developer instructions, the ACP preamble, the MCP server's instructions). */
const routinesNote = (prefix = '') => `When the person wants something done regularly, set it up with ${prefix}${CREATE}.`;

const REFUSE = {
  notTeammate: () => 'only a teammate\'s chat has routines.',
  unknown: (id) => `you have no routine with id ${id || '(none given)'}. list_routines shows yours.`,
  nothing: () => 'say what to change: name, prompt, schedule, chat, mode, on or delete.',
};

module.exports = {
  CREATE, LIST, UPDATE, NAMES, ROUTES, DESCRIPTIONS, schema, routineTool,
  notSaved, isRefusal, idOf, createdText, listLine, REFUSE, STATE_WORDS, lower, routinesNote,
};
