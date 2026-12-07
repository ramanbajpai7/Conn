'use strict';
/* create_teammate: the lead adds a teammate to the team. Shaped like
   routine-tool.js: one definition read by Claude's in-process server
   (main/agent.js), Conn's MCP server for codex and the ACP agents
   (mcp/server.js), the policy code (main/modes.js,
   providers/acp-session.js), main, which judges and saves (main/hire.js),
   and the window's tool lines. Results are plain text; a refusal starts
   "Not added:".

   Only the lead is offered it, and only a turn the person started may use
   it: a teammate's message or a routine run cannot grow the team. Without
   it a lead asked for "a bot for reviewing" reaches for its own CLI's
   agent files (.opencode/agents, .claude/agents), which Conn never shows. */

const NAME = 'create_teammate';
const ROUTE = NAME;

// The levels a teammate's effort may be set to: main's EFFORT list.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Bypass is the person's to give, never the lead's.
const MODES = ['plan', 'ask', 'auto'];
// New teammates one lead may add in an hour. A team is built in one go, so
// this is a brake on a loop, not on a person asking for a few.
const PER_HOUR = 8;

const DESCRIPTION = 'Add a new teammate to the person\'s team in Conn: an agent with its own name, role, instructions, agent and model, '
  + 'which the person can then talk to by name and you can hand work to. Use it whenever the person asks for a new bot, agent, '
  + 'assistant or teammate. Leave agent and model out to use your own; a model or agent this computer does not have is refused with the ones it has.';

function schema(z) {
  return {
    name: z.string().describe('A short name the person will call them by, such as "Builder" or "Ada".'),
    role: z.string().optional().describe('A word or two shown beside the name, such as "Code reviewer". At most 32 characters.'),
    instructions: z.string().optional().describe('Their standing instructions: what they do, how, and what they never do. Written to them, as "You ...".'),
    agent: z.string().optional().describe('The agent they run on: claude, codex, opencode, cursor, grok or copilot. Default: the agent you run on.'),
    model: z.string().optional().describe('The model, by id or name as the agent lists it, such as "opus" or "claude-opus-5-5". Default: the agent\'s own default.'),
    effort: z.enum(EFFORTS).optional().describe('How hard the model thinks, where the agent supports it. Default: the agent\'s own.'),
    mode: z.enum(MODES).optional().describe('Their permission mode: plan (only reads), ask (the default: asks before changes) or auto.'),
    folder: z.string().optional().describe('The folder their chats run in, by full path. Default: a folder of their own, ~/Conn/<name>.'),
  };
}

/* The names the tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). */
const HIRE_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?create_teammate$/;
const hireTool = (name) => (typeof name === 'string' && HIRE_NAME.test(name) ? NAME : null);

const NOT_ADDED = 'Not added: ';
const notAdded = (why) => `${NOT_ADDED}${why}`;
const isRefusal = (text) => String(text || '').startsWith(NOT_ADDED);

// The id at the end of a result, in brackets: how the chat's line finds it.
const idOf = (text) => {
  const m = /\[(tm_[a-z0-9]{6,32})\]\s*$/.exec(String(text || ''));
  return m ? m[1] : null;
};

const list = (items) => items.join(', ');

const REFUSE = {
  notTeammate: () => 'only a teammate\'s chat can add teammates.',
  notLead: () => 'only the team\'s lead, or a teammate allowed to add teammates, adds them. Tell the person to add one with the + beside Teammates.',
  notPerson: () => 'only a turn the person started can add a teammate. Suggest it to the person instead.',
  hour: (n) => `you have added ${n} teammates this hour. Tell the person what you have set up so far.`,
  agent: (want, installed) => `there is no agent "${want}" on this computer. Installed: ${list(installed) || 'none'}.`,
  notInstalled: (want, installed) => `${want} is not installed on this computer. Installed: ${list(installed) || 'none'}.`,
  model: (want, agent, models) => `${agent} has no model "${want}". Its models: ${list(models)}. Leave model out for its default.`,
  effort: (want) => `effort is one of ${list(EFFORTS)}, not "${want}".`,
  mode: (want) => `mode is one of ${list(MODES)}, not "${want}".`,
};

/* What the lead is told once one is saved. */
function addedText({ teammate, agentLabel, modelLabel, folder }) {
  const parts = [agentLabel, modelLabel, teammate.effort && `${teammate.effort} effort`, `${teammate.mode} mode`].filter(Boolean);
  const role = teammate.role ? `, ${teammate.role},` : '';
  return `Added ${teammate.name}${role} to the team (${parts.join(' · ')}), working in ${folder}. `
    + `The person can open them from Teammates in Conn${teammate.instructions ? '' : '; they have no instructions yet'}. [${teammate.id}]`;
}

/* The one sentence the lead is told, on the same channels as its other notes
   (the Claude system-prompt append, codex's developer instructions, the ACP
   preamble, the MCP server's instructions). */
const hireNote = (prefix = '', lead = true) => `${lead ? 'As the lead, w' : 'W'}hen the person asks for a new bot, agent, assistant or teammate, add it with ${prefix}${NAME}: `
  + 'that makes a Conn teammate they can talk to by name. Do not write agent or subagent files for your own CLI (such as .opencode/agents or .claude/agents) unless the person asks for exactly that.';

module.exports = {
  NAME, ROUTE, EFFORTS, MODES, PER_HOUR, DESCRIPTION, schema, hireTool,
  NOT_ADDED, notAdded, isRefusal, idOf, REFUSE, addedText, hireNote,
};
