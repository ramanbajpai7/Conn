'use strict';
/* ask_person: a teammate shows the person a card with buttons (teammates
   phase 6c, spec section 4). Shaped like team-message.js: one definition read
   by Claude's in-process server (main/agent.js), Conn's MCP server for codex,
   the ACP agents and a terminal (mcp/server.js), the policy code
   (main/modes.js, providers/acp-session.js), main's store (main/actions.js)
   and the window, which draws the card and the answer.

   The call returns at once. The person's answer comes back to the teammate as
   a new message, a <conn-answer> block, so a card never holds a turn open
   (phase 6's lesson: codex and the MCP clients give a call about a minute, and
   a routine run at 3 a.m. would freeze until morning). */
const { wrapBlock, splitBlock } = require('./conn-block');

const NAME = 'ask_person';
const ROUTE = NAME;
const KINDS = ['confirm', 'choice', 'multi'];
const LIMITS = Object.freeze({
  title: 100,
  text: 600,
  label: 40,
  detail: 120,
  options: 6,
  open: 5,
  other: 2000,
  expireMs: 7 * 24 * 60 * 60 * 1000,
});
const ID = /^act_[0-9a-f]{6}$/;

const DESCRIPTION = 'Show the person a card with buttons and end your turn. Use it for a decision (confirm), a pick from a few options (choice) '
  + 'or several (multi). It returns at once; the person\'s answer comes back to you as a new message, maybe much later. '
  + 'Don\'t ask the same thing in prose as well.';

function schema(z) {
  return {
    title: z.string().describe('The question, in one line.'),
    text: z.string().optional().describe('One or two lines of context.'),
    kind: z.enum(['confirm', 'choice', 'multi']).describe('confirm: two buttons (Approve / Reject unless you name two options). choice: pick one. multi: pick several.'),
    options: z.array(z.object({
      label: z.string().describe('What the button says, up to 40 characters.'),
      detail: z.string().optional().describe('One short line under it.'),
    })).optional().describe('confirm: none or exactly 2. choice and multi: 2 to 6.'),
    other: z.boolean().optional().describe('Also let the person write their own answer.'),
    work: z.string().optional().describe('The dlg_ id of project work this card is about, if any.'),
  };
}

/* The names the tool arrives under: bare, or joined to Conn's server by
   Claude (mcp__preview__), codex and a terminal Claude (mcp__conn__),
   Copilot (conn-) or OpenCode (conn_). Nothing else counts as Conn's. */
const ACTION_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?ask_person$/;
const actionTool = (name) => (typeof name === 'string' && ACTION_NAME.test(name) ? NAME : null);

const length = (s) => Array.from(String(s ?? '')).length;
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/* The card as it will be stored, or { problem } in the words the agent reads. */
function problems(args) {
  const a = args && typeof args === 'object' ? args : {};
  const title = str(a.title);
  if (!title) return { problem: 'give the card a title: the question.' };
  if (length(title) > LIMITS.title) return { problem: `keep the title under ${LIMITS.title} characters.` };
  const text = str(a.text);
  if (length(text) > LIMITS.text) return { problem: `keep the text under ${LIMITS.text} characters.` };
  const kind = KINDS.includes(a.kind) ? a.kind : null;
  if (!kind) return { problem: 'kind is confirm, choice or multi.' };
  const raw = Array.isArray(a.options) ? a.options : [];
  const options = [];
  for (const o of raw) {
    const label = str(typeof o === 'string' ? o : o?.label);
    if (!label) return { problem: 'every option needs a label.' };
    if (length(label) > LIMITS.label) return { problem: `keep each option's label under ${LIMITS.label} characters.` };
    const detail = str(o?.detail);
    if (length(detail) > LIMITS.detail) return { problem: `keep each option's detail under ${LIMITS.detail} characters.` };
    options.push({ label, ...(detail && { detail }) });
  }
  const labels = options.map((o) => o.label.toLowerCase());
  if (new Set(labels).size !== labels.length) return { problem: 'two options have the same label.' };
  if (kind === 'confirm' && options.length && options.length !== 2) return { problem: 'a confirm card has no options or exactly 2.' };
  if (kind !== 'confirm' && (options.length < 2 || options.length > LIMITS.options)) {
    return { problem: `a ${kind} needs 2 to ${LIMITS.options} options.` };
  }
  const work = str(a.work);
  return {
    card: {
      title,
      text,
      kind,
      options: kind === 'confirm' && !options.length ? [{ label: 'Approve' }, { label: 'Reject' }] : options,
      other: a.other === true,
      ...(work && { work }),
    },
  };
}

// ------------------------------------------------------------- results

const NOT_SHOWN = 'Not shown: ';
const notShown = (why) => `${NOT_SHOWN}${why}`;
const isRefusal = (text) => String(text || '').startsWith(NOT_SHOWN);

const REFUSE = {
  notTeammate: () => 'only a teammate\'s chat can ask the person with a card.',
  terminal: () => 'a terminal has no chat for the card to show in.',
  open: (n) => `you already have ${n} cards waiting for the person. Wait for their answers.`,
  duplicate: (id) => `the same card is already waiting for the person (${id}).`,
  off: () => 'cards are off while the messenger view is off in Conn\'s settings. Ask in your reply instead.',
};

const shownText = (id) => `Shown to the person as a card [${id}]. Their answer comes back as a new message, maybe much later; end your turn unless you have more to say now.`;

// The id at the end of a result, in brackets: how the window's card finds its entry.
const idOf = (text) => {
  const m = /\[(act_[0-9a-f]{6})\]/.exec(String(text || ''));
  return m ? m[1] : null;
};

// ------------------------------------------------------------- the answer

const TAG = 'conn-answer';

/* What the answer says, in the words the agent reads and the bubble shows. */
function answerBody({ labels = [], other = '', dismissed = false } = {}, kind = 'choice') {
  if (dismissed) return 'Dismissed without choosing.';
  const picked = (labels || []).filter(Boolean);
  const wrote = String(other || '').trim();
  const lines = [];
  if (picked.length) lines.push(kind === 'multi' ? `Chose: ${picked.join(', ')}` : picked[0]);
  if (wrote) lines.push(`Wrote: ${wrote}`);
  return lines.join('\n') || 'Dismissed without choosing.';
}

function wrapAnswer({ id, title, body }) {
  return wrapBlock(TAG, { id, title }, 'The person answered your card.', body);
}

/* { answer: { id, title }, text, rest } or { answer: null, text }. */
function splitAnswer(message) {
  const b = splitBlock(TAG, message);
  if (!b || !ID.test(b.attrs.id || '')) return { answer: null, text: typeof message === 'string' ? message : '', rest: '' };
  return { answer: { id: b.attrs.id, title: b.attrs.title || '' }, text: b.text, rest: b.rest };
}

// ------------------------------------------------------------- the note

/* What a teammate in the messenger is told, the same words on every channel
   (spec section 8). `prefix` names the tool the way this agent sees it. */
function messengerNote(prefix = '') {
  return 'You talk with the person in a messenger. Write short, plain messages: what you found, what you did, what you need from them. '
    + 'Don\'t narrate your steps or paste tool output, file contents or long code unless they ask; they can\'t see your tool calls. '
    + `When you need a decision, use ${prefix}${NAME} (confirm, choice or multi) rather than asking in prose; `
    + 'it returns at once and their answer comes back as a new message, so end your turn after asking.';
}

module.exports = {
  NAME, ROUTE, KINDS, LIMITS, ID, DESCRIPTION, schema, actionTool, problems,
  NOT_SHOWN, notShown, isRefusal, REFUSE, shownText, idOf,
  answerBody, wrapAnswer, splitAnswer, messengerNote, ANSWER_TAG: TAG,
};
