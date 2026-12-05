'use strict';
/* What a teammate is, said once for main and the window both.

   A teammate is a saved way of starting a chat: which agent, which model,
   which mode, which folder, and what it should always be told. Main keeps the
   list (main/teammates.js); the window draws it and starts chats from it.
   Both check a teammate the same way, so the editor can say what is wrong
   before anything is sent and main can still refuse a hand-edited file. */

// Eight hues for the round avatar, each dark enough that white initials on it
// read at 4.5:1 or better, which is what keeps them legible on the light rail
// and the dark one alike. scripts/teammates-check.mjs holds them to that.
const COLORS = [
  { id: 'blue', hex: '#2563eb' },
  { id: 'violet', hex: '#7c3aed' },
  { id: 'rose', hex: '#e11d48' },
  { id: 'emerald', hex: '#047857' },
  { id: 'amber', hex: '#b45309' },
  { id: 'cyan', hex: '#0e7490' },
  { id: 'fuchsia', hex: '#a21caf' },
  { id: 'slate', hex: '#475569' },
];
const COLOR_IDS = new Set(COLORS.map((c) => c.id));
const hexOf = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).hex;

const NAME_MAX = 40;
const INSTRUCTIONS_MAX = 8000;
const ID = /^tm_[a-z0-9]{6,32}$/;
const MODES = new Set(['plan', 'ask', 'auto', 'bypass']);

/* The agents that take standing instructions on a channel of their own: Claude
   appends them to its system prompt, codex to its developer instructions. The
   rest (the ACP agents) have no such channel, so the window puts them ahead of
   the first message of a new session instead, wrapped so it can draw them
   folded rather than as something the person typed. */
const NATIVE_INSTRUCTIONS = new Set(['claude', 'codex']);
const takesInstructions = (provider) => NATIVE_INSTRUCTIONS.has(provider);

// One letter for one word, two for two or more. Array.from so a name that
// starts with an emoji or an accented letter is not cut in half.
function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = (w) => Array.from(w)[0] || '';
  const out = words.length > 1 ? first(words[0]) + first(words[words.length - 1]) : first(words[0]);
  return out.toUpperCase();
}

const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/* What is wrong with a teammate about to be saved, by field, or null. `others`
   is every teammate already saved except the one being edited, because a name
   is only taken if someone else has it. */
function problems(input, others = []) {
  const out = {};
  const name = clean(input?.name, NAME_MAX);
  if (!name) out.name = 'Give your teammate a name.';
  else if (others.some((t) => t.name.trim().toLowerCase() === name.toLowerCase())) out.name = `${name} is already on your team.`;
  if (!clean(input?.dir, 4096)) out.dir = 'Pick the folder its chats run in.';
  return Object.keys(out).length ? out : null;
}

/* A teammate as it may be stored: every field present, every value of the
   right kind, nothing the file did not mean. Null when the entry cannot be a
   teammate at all, so a hand-edited file loses that entry and not the list. */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!ID.test(String(raw.id || ''))) return null;
  const name = clean(raw.name, NAME_MAX);
  const dir = clean(raw.dir, 4096);
  if (!name || !dir) return null;
  return {
    id: raw.id,
    name,
    color: COLOR_IDS.has(raw.color) ? raw.color : COLORS[0].id,
    provider: clean(raw.provider, 40) || 'claude',
    model: clean(raw.model, 200),
    mode: MODES.has(raw.mode) ? raw.mode : 'ask',
    effort: clean(raw.effort, 40),
    dir,
    instructions: typeof raw.instructions === 'string' ? raw.instructions.slice(0, INSTRUCTIONS_MAX) : '',
    createdAt: Number(raw.createdAt) || 0,
  };
}

/* The instructions an ACP agent is handed, ahead of what was typed. The tags
   are what lets every reader tell the two apart again: the transcript draws
   the preamble folded, and the rail's title skips it. */
const OPEN = '<conn-instructions>';
const CLOSE = '</conn-instructions>';

function withInstructions(text, instructions) {
  const said = String(instructions || '').trim();
  if (!said) return text;
  return `${OPEN}\n${said}\n${CLOSE}\n\n${text}`;
}

function splitInstructions(text) {
  const s = typeof text === 'string' ? text : '';
  const lead = s.trimStart();
  if (!lead.startsWith(OPEN)) return { instructions: '', text: s };
  const end = lead.indexOf(CLOSE);
  if (end < 0) return { instructions: '', text: s };
  return {
    instructions: lead.slice(OPEN.length, end).trim(),
    text: lead.slice(end + CLOSE.length).replace(/^\s+/, ''),
  };
}

module.exports = {
  COLORS, hexOf, NAME_MAX, INSTRUCTIONS_MAX, ID, initials, problems, normalize,
  NATIVE_INSTRUCTIONS, takesInstructions, withInstructions, splitInstructions,
  INSTRUCTIONS_OPEN: OPEN, INSTRUCTIONS_CLOSE: CLOSE,
};
