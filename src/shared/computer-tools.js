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
      description: 'Open a URL in the computer\'s own Chromium, in a new window.',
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

/** The title the MCP server gives a tool -> its name. Copilot asks under it. */
const COMPUTER_BY_TITLE = new Map(TABLE.map((t) => [t.title, t.name]));

/* The bare computer_* name a tool is called by, however it arrives: bare from
   an ACP agent, mcp__preview__ from Claude, mcp__conn__ from codex, conn- or
   its title from Copilot. Null for anything else. */
function computerTool(raw) {
  const s = String(raw || '');
  const name = COMPUTER_BY_TITLE.get(s) ?? s.replace(/^mcp__(?:preview|conn)__/, '').replace(/^conn-(?=computer_)/, '');
  return NAMES.has(name) ? name : null;
}

// Only the screenshot leaves the screen as it was.
const LOOKS = new Set(['computer_screenshot']);

/* Said to Claude in its system prompt and to codex in its instructions, after
   the browser's notes, when the chat's teammate has a computer. The tools
   describe themselves; this only says what the computer is and how to look. */
const COMPUTER_INSTRUCTIONS = [
  'You have a Linux computer of your own, a desktop the human can watch in the Screen tab: Chromium, a terminal and a file manager.',
  'Your folder is shared with it at /workspace.',
  'Use computer_screenshot to look before you click; coordinates are its screen pixels.',
  'computer_exec runs a command there, computer_open opens a page in its browser.',
  'If a computer tool says the person has control, stop and wait for them to hand it back.',
].join(' ');

module.exports = { computerTools, computerTool, COMPUTER_LABEL, COMPUTER_BY_TITLE, COMPUTER_INSTRUCTIONS, LOOKS, NAMES };
