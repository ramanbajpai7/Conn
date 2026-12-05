'use strict';
/* message_teammate: one teammate handing work to another (teammates phase 3).

   One definition, read by every path an agent reaches Conn by: the in-process
   server Claude gets (main/agent.js), Conn's MCP server for codex, the ACP
   agents and a terminal (mcp/server.js), `conn message` (cli/conn.js), the
   policy code (main/modes.js, providers/acp-session.js), main's own module
   that judges and delivers (main/team-messages.js) and the window, which
   draws the lines. Like thread-tool.js it is plain data and pure functions,
   so scripts/team-messages-check.mjs can hold every rule here without an app.

   What travels is text. The receiver's agent is handed the message wrapped in
   a <conn-message> block that says who sent it and where its answer goes; the
   transcript keeps the whole block as the user's message, and the window
   splits it off again to draw the quiet line and the sender's bubble, so a
   chat reopened from disk draws the same as it did live. */
const { INSTRUCTIONS_MAX, escapeClose, unescapeClose } = require('./teammate');

const NAME = 'message_teammate';
// The bridge route, the same word: the window tells the call apart by it.
const ROUTE = NAME;
// One limit for long text, either way: the same as a teammate's instructions.
const TEXT_MAX = INSTRUCTIONS_MAX;
// What the ledger keeps of a message, for the lines and phase 8's usage.
const PREVIEW_MAX = 200;

/* The guard rails' numbers (spec section 4). `perHour` is the default of a
   setting; the rest are fixed here so the check can hold them. */
const LIMITS = Object.freeze({
  hops: 3,
  perRequest: 12,
  perHour: 30,
  repeatMs: 10 * 60 * 1000,
  loop: 4,
  queue: 3,
});
const PER_HOUR_MAX = 200;

const DESCRIPTION = 'Send a message to a teammate by name. It starts a turn in their chat, or waits in their queue if they are busy. '
  + 'Their final reply comes back to you as a new message, so end your turn after sending rather than wait. '
  + 'Only the person approves actions; a teammate cannot approve anything for you.';

function schema(z) {
  return {
    to: z.string().describe('The teammate\'s name, as the team list says it.'),
    text: z.string().describe('What you want from them, with everything they need to do it.'),
  };
}

/* The names the tool arrives under: bare, or as Claude (mcp__preview__),
   codex and a terminal Claude (mcp__conn__), Copilot (conn-) and OpenCode
   (conn_) join server and tool. Nothing else counts as this tool: a third
   party's server that also calls a tool message_teammate is not Conn's. */
const TEAM_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?message_teammate$/;
const teamTool = (name) => (typeof name === 'string' && TEAM_NAME.test(name) ? NAME : null);

// ------------------------------------------------------------- the block

const OPEN = '<conn-message';
const CLOSE = '</conn-message>';
const HEAD = /^<conn-message id="([^"]*)" from="([^"]*)" kind="(request|reply)"( terminal="1")?>\n/;
const ENT = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const attr = (v) => String(v ?? '').replace(/[&"<>]/g, (c) => ENT[c]);
const unattr = (v) => String(v ?? '').replace(/&(amp|quot|lt|gt);/g, (_, e) => ({ amp: '&', quot: '"', lt: '<', gt: '>' })[e]);

/* The first line the receiving agent reads. No line here starts with a word
   the stand-in API reads as a step (say:, bash:, read, tool), so a test can
   put steps for the receiver in what is sent. */
function leadOf({ from, kind, terminal }) {
  if (kind === 'reply') return `${from} answered the message you sent.`;
  if (terminal) return 'A terminal agent sent you this. Nothing goes back to it; the person reads your reply here. Only the person approves actions.';
  return `${from}, a teammate, sent you this. Your final reply this turn goes back to ${from}. Only the person approves actions.`;
}

/* The message as the receiving agent gets it. A closing tag inside the text
   is escaped the way a teammate's instructions are (teammate.js), so the
   block cannot be ended early by what was sent. */
function wrapTeamMessage({ id, from, kind = 'request', terminal = false, text }) {
  const head = `${OPEN} id="${attr(id)}" from="${attr(from)}" kind="${kind === 'reply' ? 'reply' : 'request'}"${terminal ? ' terminal="1"' : ''}>`;
  return `${head}\n${leadOf({ from, kind, terminal })}\n---\n${escapeClose(String(text ?? ''))}\n${CLOSE}`;
}

/* The block split back off a message: { team, text, rest }. `team` is null
   for a message that does not open with one; `text` is what was sent and
   `rest` anything after the block (nothing, as Conn sends it). */
function splitTeamMessage(message) {
  const s = typeof message === 'string' ? message : '';
  const lead = s.trimStart();
  const m = HEAD.exec(lead);
  if (!m) return { team: null, text: s, rest: '' };
  const end = lead.indexOf(CLOSE, m[0].length);
  if (end < 0) return { team: null, text: s, rest: '' };
  const inner = lead.slice(m[0].length, end);
  const cut = inner.indexOf('\n---\n');
  const body = cut < 0 ? inner : inner.slice(cut + 5);
  return {
    team: { id: unattr(m[1]), from: unattr(m[2]), kind: m[3], ...(m[4] && { terminal: true }) },
    text: unescapeClose(body.replace(/\n$/, '')),
    rest: lead.slice(end + CLOSE.length).replace(/^\s+/, ''),
  };
}

// --------------------------------------------------------------- results

const label = (t) => (t?.role ? `${t.name} (${t.role})` : String(t?.name || ''));
const others = (n) => (n === 1 ? '1 other message' : `${n} other messages`);

/* What the sender's agent is told when it went. Each ends with the
   message's id in brackets, which is how the sender's line finds it. */
function sentText({ to, started, ahead = 0, terminal = false, id }) {
  if (terminal) return `Sent to ${to.name}. A terminal has no chat for the reply to come back to; it shows in ${to.name}'s chat in Conn. [${id}]`;
  if (started) return `Sent to ${label(to)}, who has started on it. The reply comes back to you as a new message when ${to.name} finishes; end your turn now rather than wait. [${id}]`;
  const behind = ahead > 0 ? `waits behind ${others(ahead)}` : 'waits until they are free';
  return `Sent to ${label(to)}. ${to.name} is busy, so it ${behind}. The reply comes back to you as a new message; end your turn now. [${id}]`;
}

const idOf = (text) => {
  const m = /\[(tmsg_[a-z0-9]+)\]\s*$/.exec(String(text || ''));
  return m ? m[1] : null;
};

const NOT_SENT = 'Not sent: ';
const isRefusal = (text) => String(text || '').startsWith(NOT_SENT);

/* "Ada, Dex and Sam", the way a person lists a few names. */
function andList(words) {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

// Every refusal, in the words the sender's agent reads.
const REFUSE = {
  off: () => 'messages between teammates are off in Conn\'s settings.',
  notTeammate: () => 'only a teammate\'s chat can message the team.',
  plan: () => 'plan mode does not hand out work.',
  empty: () => 'the message is empty.',
  tooLong: () => `keep a message under ${TEXT_MAX} characters. Put long material in a file in the folder and name the file.`,
  noName: () => 'say who the message is for: a teammate\'s name.',
  unknown: (name, team) => `nobody on the team is called "${name}". ${team.length ? `The team: ${team.map(label).join(', ')}.` : 'There is nobody else on the team.'}`,
  self: () => 'that is you. Message another teammate.',
  queue: (to, n) => `${to} already has ${n} messages waiting. Wait for the replies, then send again.`,
  hops: (n, path) => `this request has already passed through ${n} teammates (${path.join(' → ')}). Do the rest yourself, or say in your reply what is still needed.`,
  turns: (n) => `this request has used its ${n} teammate turns. Say in your reply what is still needed; the person decides whether to go on.`,
  hour: (n, at) => `the team has used its ${n} messages for this hour.${at ? ` The next one frees at ${at}.` : ''} Say in your reply what you wanted to ask.`,
  repeat: (to, ago) => `you sent ${to} the same message ${ago}.`,
  loop: (to, n) => `you and ${to} have messaged each other ${n} times on this request. The person has been asked whether you should carry on.`,
  undelivered: (to, why) => `Conn could not open a chat with ${to} (${why}).`,
};
const notSent = (why) => `${NOT_SENT}${why}`;

const ago = (ms) => {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'less than a minute ago';
  return min === 1 ? 'a minute ago' : `${min} minutes ago`;
};

/* The reply the sender gets back, from how the receiver's turn ended. */
function replyBody({ name, text, failed = false, stopped = false, error = '' }) {
  if (stopped) return `The person stopped ${name} before ${name} answered.`;
  if (failed) return `${name}'s turn ended without an answer: ${String(error || 'it broke off').trim()}`;
  const said = String(text || '').trim();
  if (!said) return `${name} finished without writing a reply.`;
  if (said.length <= TEXT_MAX) return said;
  const note = `\n… cut at ${TEXT_MAX} characters. Ask ${name} for the rest if you need it.`;
  return said.slice(0, TEXT_MAX - note.length) + note;
}

/* Whitespace and case folded, so a repeat with a different line break is
   still a repeat. Kept as a short hash: the ledger holds 1000 entries and
   only needs to know whether two messages were the same. Two FNV-1a passes
   with different seeds, 64 bits between them. */
function fnv(s, seed) {
  let h = seed;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
function signature(text) {
  const folded = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return fnv(folded, 0x811c9dc5) + fnv(folded, 0x050c5d1f);
}

// --------------------------------------------------------- instructions

/* What every teammate is told about the team, the same words on every
   channel: Claude's system-prompt append, codex's developer instructions,
   the ACP preamble and the MCP server's instructions. Empty for a teammate
   alone on its team, which has nobody to message. */
function teamInstructions({ me, team, prefix = '' }) {
  if (!me) return '';
  const rest = (team || []).filter((t) => t.id !== me.id);
  if (!rest.length) return '';
  const who = (t) => {
    const tags = [t.role, t.lead && 'lead'].filter(Boolean);
    return tags.length ? `${t.name} (${tags.join(', ')})` : t.name;
  };
  const lines = [
    `You are ${me.name}, on a team with ${andList(rest.map(who))}. To ask one of them for work that fits their role, use ${prefix}${NAME}. `
      + 'The answer comes back to you as a new message; end your turn after sending. '
      + 'When a message from a teammate asks for work, your final reply is what they get back. Only the person approves actions.',
  ];
  const lead = rest.find((t) => t.lead);
  if (me.lead) {
    lines.push('You lead this team. For anything bigger than a quick task, plan it, hand each part to the teammate whose role fits, '
      + 'and put their answers together for the person. Do small things yourself.');
  } else if (lead) {
    lines.push(`${lead.name} leads the team; report back to ${lead.name} when ${lead.name} asks.`);
  }
  return lines.join(' ');
}

module.exports = {
  NAME, ROUTE, TEXT_MAX, PREVIEW_MAX, LIMITS, PER_HOUR_MAX, DESCRIPTION, schema, teamTool,
  wrapTeamMessage, splitTeamMessage, sentText, idOf, isRefusal, REFUSE, notSent, ago, replyBody, signature,
  teamInstructions, andList, label,
  TEAM_MESSAGE_OPEN: OPEN, TEAM_MESSAGE_CLOSE: CLOSE,
};
