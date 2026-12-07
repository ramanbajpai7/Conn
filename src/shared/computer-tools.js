'use strict';
/* The computer_* tools: how an agent works a teammate's own Linux desktop
   (main/computers.js). One table, like browser-tools.js, read three ways: by
   the in-process server Claude gets (agent.js), by the conn MCP server codex
   and the ACP agents get (mcp/server.js), and by the policy code that decides
   whether a call runs (modes.js) and what the transcript calls it.

   Unlike the browser tools these go straight to main by name; the bridge route
   is the tool's own name. Every one but the screenshot changes something on a
   screen the person may be watching, so every one but the screenshot is put
   to the chat's permission mode. */

const SCREEN = '1280x800';

/**
 * @param {typeof import('zod').z} z
 * @returns {Array<{name: string, label: string, title: string, description: string, schema: object, format?: 'image'}>}
 */
function computerTools(z) {
  const xy = { x: z.number(), y: z.number() };
  return [
    {
      name: 'computer_screenshot', label: 'Look at the screen', title: 'Screenshot the computer',
      description: `Picture of this teammate's computer, the whole ${SCREEN} screen. Coordinates in the other computer_* tools are in this screen's pixels.`,
      schema: {},
      format: 'image',
    },
    {
      name: 'computer_click', label: 'Click', title: 'Click on the computer',
      description: 'Move the mouse to x, y on the computer\'s screen and click. button is left by default; double for a double click.',
      schema: { ...xy, button: z.enum(['left', 'right', 'middle']).optional(), double: z.boolean().optional() },
    },
    {
      name: 'computer_move', label: 'Move the mouse', title: 'Move the mouse on the computer',
      description: 'Move the mouse to x, y without clicking, for hover menus and tooltips.',
      schema: xy,
    },
    {
      name: 'computer_drag', label: 'Drag', title: 'Drag on the computer',
      description: 'Press the left button at fromX, fromY, move to toX, toY and let go.',
      schema: { fromX: z.number(), fromY: z.number(), toX: z.number(), toY: z.number() },
    },
    {
      name: 'computer_type', label: 'Type', title: 'Type on the computer',
      description: 'Type text into whatever has focus on the computer.',
      schema: { text: z.string() },
    },
    {
      name: 'computer_key', label: 'Press keys', title: 'Press keys on the computer',
      description: 'Press keys in xdotool syntax: "ctrl+l", "Return", "alt+Tab". Several, separated by spaces, are pressed in turn.',
      schema: { keys: z.string() },
    },
    {
      name: 'computer_scroll', label: 'Scroll', title: 'Scroll on the computer',
      description: 'Scroll the wheel at x, y. direction is down by default, amount is in wheel clicks (3 by default).',
      schema: { ...xy, direction: z.enum(['up', 'down', 'left', 'right']).optional(), amount: z.number().optional() },
    },
    {
      name: 'computer_exec', label: 'Run on the computer', title: 'Run a command on the computer',
      description: 'Run a bash command on the computer as its user, in /workspace, which is this teammate\'s folder. 60 s by default, 300 at most. Returns the exit code and the output.',
      schema: { command: z.string(), timeoutSec: z.number().optional() },
    },
    {
      name: 'computer_open', label: 'Open on the computer', title: 'Open a page on the computer',
      description: 'Open a URL in the computer\'s own Chromium: a new tab when it is already open, otherwise a new window.',
      schema: { url: z.string() },
    },
  ];
}

// Enough of zod to build the table without loading zod; see browser-tools.js.
const zStub = (() => {
  const any = { optional: () => any };
  return { string: () => any, number: () => any, boolean: () => any, enum: () => any };
})();

const TABLE = computerTools(zStub);
const NAMES = new Set(TABLE.map((t) => t.name));

/** computer_* name -> what the transcript calls it. */
const COMPUTER_LABEL = new Map(TABLE.map((t) => [t.name, t.label]));

/* The bare computer_* name a tool is called by, however it arrives: bare on
   the bridge route, mcp__preview__ from Claude, mcp__conn__ from codex, conn-
   from Copilot. Null for anything else. Titles are not names: an agent can
   give its own tools any title it likes, so no title maps to a tool here.
   Whether an ACP agent's call is really the conn server's is ownTool's
   question, in providers/acp-session.js. */
function computerTool(raw) {
  const name = String(raw || '').replace(/^mcp__(?:preview|conn)__/, '').replace(/^conn-(?=computer_)/, '');
  return NAMES.has(name) ? name : null;
}

/* What an Always on a computer card covers, inside the one session or chat
   it was given in: the tool, and for computer_exec the exact command, the way
   a Bash rule names its command. A click approved once never stands in for a
   command, and `ls` approved once never stands in for `rm`. */
function computerGrant(name, input) {
  return name === 'computer_exec' ? `computer_exec\0${String(input?.command ?? '').trim()}` : name;
}

/* The Always answers of the bridge's computer cards (codex and the ACP
   agents), per chat and per computerGrant, in memory only. Cleared for a chat
   when its mode changes. */
function computerGrants() {
  const byChat = new Map();
  const keyOf = (tool, input) => {
    const name = computerTool(tool);
    return name ? computerGrant(name, input) : null;
  };
  return {
    add(chat, tool, input) {
      const k = keyOf(tool, input);
      if (!k) return;
      if (!byChat.has(chat)) byChat.set(chat, new Set());
      byChat.get(chat).add(k);
    },
    has(chat, tool, input) {
      const k = keyOf(tool, input);
      return !!k && !!byChat.get(chat)?.has(k);
    },
    clear(chat) { byChat.delete(chat); },
  };
}

// Only the screenshot leaves the screen as it was.
const LOOKS = new Set(['computer_screenshot']);

/* The teammate's computer as its workplace, said to the agent when the chat's
   teammate has one: to Claude in its system prompt, to codex in its
   instructions, to the ACP agents ahead of the first message and in the conn
   MCP server's own instructions. `prefix` is how that agent sees the tools'
   names (mcp__conn__ for codex). The tools describe themselves; this says what
   the computer is for and how to behave on it. */
function computerInstructions(prefix = '') {
  const n = (name) => `${prefix}${name}`;
  return [
    'You have your own Linux computer, a desktop the person can watch: Chromium, a terminal and a file manager.',
    'Do web tasks there, in its Chromium, where sign-ins persist between sessions: signing in, filling in forms, research.',
    `Your folder is shared with it under /workspace, and ${n('computer_exec')} starts in it; keep the files you make there.`,
    `Use ${n('computer_screenshot')} to look before you click (coordinates are its screen pixels), and again after each meaningful step.`,
    'Ask the person before paying for anything or doing anything that cannot be undone.',
    'If a computer tool says the person has control, or that another teammate is using the computer, wait and try again.',
    'The browser pane beside this chat is the person\'s own, and you have no tools for it: every page you open, including a local dev server, goes in your computer\'s Chromium.',
  ].join(' ');
}
const COMPUTER_INSTRUCTIONS = computerInstructions();

module.exports = {
  computerTools, computerTool, computerGrant, computerGrants, computerInstructions, COMPUTER_LABEL, COMPUTER_INSTRUCTIONS, LOOKS, NAMES,
};

