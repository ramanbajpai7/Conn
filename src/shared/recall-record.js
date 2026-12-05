'use strict';
/* Recall (teammates phase 5b): the record Conn keeps of every teammate turn,
   in ~/.conn/teammates/<id>/history/chats/<head>.jsonl, one JSON object per
   line. Said once here for main, which writes and reads the mirror, the
   worker, which indexes it, and scripts/recall-check.mjs, which holds every
   rule without an app behind it.

   What is kept is what was said, word for word, with Conn's own wrappers
   taken off. Tool output is trimmed: it is ten to a hundred times the size of
   the dialogue and mostly re-derivable (a file can be read again, a command
   run again), while the person's and the teammate's words cannot be. The
   CLI's own transcript keeps the whole output for as long as the CLI keeps
   it. Thinking, permission cards and what a subagent said between its prompt
   and its report are not kept at all. */

const { splitInstructions } = require('./teammate');
const { splitTeamMessage } = require('./team-message');
const { splitRoutine } = require('./routine');
const { unwrapHandoff } = require('./handoff');
const { recallTool } = require('./recall-tool');
const { memoryTool, LIST: MEMORY_LIST } = require('./memory-tool');

const V = 1;
const ROLES = new Set(['person', 'teammate', 'routine', 'assistant', 'tool', 'note']);

const LIMITS = {
  input: 1000,      // characters of a tool call's input, as compact JSON
  head: 1500,       // characters kept from the start of a tool's output
  tail: 500,        // ...and from its end
  turnOutput: 30000, // tool output kept per turn; later calls keep no output
  chunk: 1400,      // characters a chunk aims for (about 350 tokens)
  chunkMax: 1920,   // and never passes (480 tokens; the model reads 512)
  overlap: 200,     // characters a split chunk repeats from the one before
  lead: 200,        // characters of the turn's prompt every piece starts with
  chunkTool: 400,   // characters of a tool's input and output in a chunk
};

const MEMORY_UPDATE_OPEN = '<conn-memory-update>';
const MEMORY_UPDATE_CLOSE = '</conn-memory-update>';

const strip = (t) => String(t || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');

/* A <conn-memory-update> block at the head of a message (section 6.2): what
   changed in the teammate's notes since its session started. Never drawn and
   never mirrored: the notes are kept in memories.json. */
function splitMemoryUpdate(text) {
  const s = typeof text === 'string' ? text : '';
  const lead = s.trimStart();
  if (!lead.startsWith(MEMORY_UPDATE_OPEN)) return { update: '', text: s };
  const end = lead.indexOf(MEMORY_UPDATE_CLOSE);
  if (end < 0) return { update: '', text: s };
  return {
    update: lead.slice(MEMORY_UPDATE_OPEN.length, end).trim(),
    text: lead.slice(end + MEMORY_UPDATE_CLOSE.length).replace(/^\s+/, ''),
  };
}

/* A prompt as it is kept: Conn's wrappers off, and who it came from. The
   handoff's carried history is dropped (it is already mirrored, from the
   chat it was carried out of); only what was typed under it is kept. */
function normalizeTurn(raw, origin = 'person') {
  let text = strip(raw);
  text = splitInstructions(text).text;
  const u = unwrapHandoff(text.trimStart());
  // A handoff goes in front of the whole message, an ACP agent's preamble
  // included, so the preamble is looked for again under it.
  if (u.handoff) text = splitInstructions(u.text).text;
  text = splitMemoryUpdate(text).text;
  let role = 'person';
  let from = null;
  const team = splitTeamMessage(text);
  if (team.team) {
    role = 'teammate';
    from = team.team.from || null;
    text = team.text;
  } else {
    const run = splitRoutine(text);
    if (run.routine) {
      role = 'routine';
      from = run.routine.name || null;
      text = run.text;
    }
  }
  if (origin === 'routine' && role === 'person') role = 'routine';
  return { role, from, text: text.trim() };
}

// ------------------------------------------------------------ trimming

function compactInput(input) {
  let s;
  try { s = typeof input === 'string' ? input : JSON.stringify(input ?? {}); } catch { s = String(input); }
  if (s.length <= LIMITS.input) return s;
  return `${s.slice(0, LIMITS.input - 1)}…`;
}

const notKept = (n) => `\n… ${n} characters not kept …\n`;

// The first 1,500 and the last 500 characters, with what fell between counted.
function trimOutput(text, head = LIMITS.head, tail = LIMITS.tail) {
  const s = String(text ?? '');
  if (s.length <= head + tail) return s;
  return `${s.slice(0, head)}${notKept(s.length - head - tail)}${s.slice(s.length - tail)}`;
}

// A tool result's content as text: a string, or blocks of text and images.
function outputText(out) {
  if (out == null) return '';
  if (typeof out === 'string') return out;
  if (Array.isArray(out)) {
    return out.map((b) => {
      if (typeof b === 'string') return b;
      if (b?.type === 'text') return b.text || '';
      if (b?.type === 'image') return '[image]';
      return '';
    }).filter(Boolean).join('\n');
  }
  if (typeof out === 'object' && typeof out.text === 'string') return out.text;
  try { return JSON.stringify(out); } catch { return String(out); }
}

// ------------------------------------------------------------ files touched

const EDITS = /^(?:Edit|Write|MultiEdit|NotebookEdit|Delete|Move|apply_patch|edit|write|delete|move)$/;

/* The paths a tool call wrote: Claude's file_path and notebook_path, codex's
   fileChange as codex.js turns it into Edit { files }, and an ACP edit's
   locations. Paths inside the chat's folder are made relative, so "the file
   we changed for the coupon" finds src/cart.js. */
function filesOf(name, input, { cwd = '' } = {}) {
  const bare = String(name || '').replace(/^mcp__[^_]+__/, '');
  if (!EDITS.test(bare) || !input || typeof input !== 'object') return [];
  const out = [];
  const add = (p) => { if (typeof p === 'string' && p.trim()) out.push(p.trim()); };
  add(input.file_path);
  add(input.notebook_path);
  add(input.filePath);
  if (bare !== 'apply_patch') add(input.path);
  for (const f of Array.isArray(input.files) ? input.files : []) add(typeof f === 'string' ? f : f?.path);
  for (const l of Array.isArray(input.locations) ? input.locations : []) add(typeof l === 'string' ? l : l?.path);
  const root = String(cwd || '').replace(/[\\/]+$/, '');
  const rel = (p) => (root && (p.startsWith(`${root}/`) || p.startsWith(`${root}\\`)) ? p.slice(root.length + 1) : p);
  return [...new Set(out.map(rel))];
}

// ------------------------------------------------------------ a live turn

/* One turn assembled from what main sees: the prompt (deliverTurn) and the
   SDK-shaped messages every provider emits (agent.on('message')). Claude's
   SDK sends whole text blocks, so its stream events are ignored; codex and
   the ACP agents stream text, so their deltas are joined per block and the
   block flushed at its stop, the next block or the result. A tool call is
   joined to its result by id. Records come out unnumbered; the mirror gives
   them their turn when it writes them. */
function createTurn({ chat = null, session = null, provider = 'claude', teammate = null, cwd = '', now = Date.now } = {}) {
  const records = [];
  const calls = new Map(); // tool_use id -> record
  const files = new Set();
  let kept = 0;
  let skipped = 0;
  let text = null; // the streamed text block being joined
  let model = null;
  const started = now();
  const streams = provider !== 'claude';

  const base = () => ({ v: V, chat, session, provider, teammate, at: now() });

  function flush() {
    if (text !== null && text.trim()) records.push({ ...base(), role: 'assistant', text: text.trim() });
    text = null;
  }

  function prompt(raw, { origin = 'person', at = null } = {}) {
    flush();
    const n = normalizeTurn(raw, origin);
    if (!n.text && !/\[image\]/.test(raw || '')) return;
    records.push({ ...base(), role: n.role, ...(n.from && { from: n.from }), text: n.text, ...(at && { at }) });
  }

  function toolResult(b) {
    const r = calls.get(b.tool_use_id);
    if (!r) return;
    const out = strip(outputText(b.content)).trim();
    r.tool.status = b.is_error ? 'failed' : 'done';
    if (kept >= LIMITS.turnOutput) { skipped += 1; return; }
    const trimmed = trimOutput(out);
    kept += trimmed.length;
    r.tool.output = trimmed;
  }

  function message(m) {
    if (!m || typeof m !== 'object') return;
    if (m.parent_tool_use_id) return; // a subagent's own words are not kept
    if (m.session_id && !session) session = m.session_id;
    if (m.type === 'stream_event') {
      if (!streams) return;
      const e = m.event || {};
      if (e.type === 'content_block_start') {
        flush();
        if (e.content_block?.type === 'text') text = e.content_block.text || '';
      } else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
        text = (text ?? '') + (e.delta.text || '');
      } else if (e.type === 'content_block_stop') flush();
      return;
    }
    if (m.type === 'assistant') {
      if (m.message?.model) model = m.message.model;
      for (const b of m.message?.content || []) {
        if (b.type === 'text' && strip(b.text).trim()) {
          flush();
          records.push({ ...base(), role: 'assistant', text: strip(b.text).trim() });
        } else if (b.type === 'tool_use') {
          flush();
          const r = { ...base(), role: 'tool', text: '', tool: { id: b.id, name: b.name, input: compactInput(b.input), output: '', status: 'running' } };
          for (const f of filesOf(b.name, b.input, { cwd })) files.add(f);
          calls.set(b.id, r);
          records.push(r);
        }
      }
      return;
    }
    if (m.type === 'tool_input') {
      const r = calls.get(m.tool_use_id);
      if (r && m.input && typeof m.input === 'object') {
        let had = {};
        try { had = JSON.parse(r.tool.input); } catch {}
        const merged = { ...had, ...m.input };
        r.tool.input = compactInput(merged);
        for (const f of filesOf(r.tool.name, merged, { cwd })) files.add(f);
      }
      return;
    }
    if (m.type === 'user') {
      const c = m.message?.content;
      if (Array.isArray(c)) for (const b of c) if (b?.type === 'tool_result') toolResult(b);
    }
  }

  /* The turn's records, ready to write. `ok` false for a turn the person
     stopped or that failed; a session that closed mid-turn finishes with
     what it has. */
  function finish({ ok = true, ms = null } = {}) {
    flush();
    for (const r of records) if (r.role === 'tool' && r.tool.status === 'running') r.tool.status = ok ? 'done' : 'failed';
    if (skipped) records.push({ ...base(), role: 'note', text: `${skipped} more tool calls; their output was not kept.` });
    if (!records.length) return [];
    const last = records[records.length - 1];
    if (files.size) last.files = [...files];
    last.end = { ok: !!ok, model, ms: ms ?? now() - started };
    for (const r of records) {
      if (r.tool) delete r.tool.id;
      // The prompt is recorded before the session says its id.
      if (!r.session && session) r.session = session;
    }
    return records;
  }

  return {
    prompt, message, finish,
    get empty() { return records.length === 0 && text === null; },
    get hasPrompt() { return records.some((r) => r.role === 'person' || r.role === 'teammate' || r.role === 'routine'); },
    get session() { return session; },
  };
}

// Turn numbers and ids, from 1, in place.
function numberTurn(records, turn) {
  records.forEach((r, seq) => { r.turn = turn; r.seq = seq; r.id = `${turn}.${seq}`; });
  return records;
}

// ------------------------------------------------------------ replay items

const HOUSEKEEPING = /^\s*(?:<command-name>|<local-command-stdout>|\/compact\b|This session is being continued from a previous conversation)/;

/* Replay items (what the window draws, shared/replay.js) back into records,
   for the backfill of chats from before mirroring and for a gap repair. A
   turn starts at each message the person sent. Handoff rows, thinking and
   notes are not kept; an Agent row keeps its prompt and its report. */
function recordsFromItems(items, { chat = null, session = null, provider = 'claude', teammate = null, cwd = '', providerAt = null } = {}) {
  const turns = [];
  let cur = null;
  let kept = 0;
  let lastAt = 0;
  (items || []).forEach((it, i) => {
    if (!it || it.parent || it.carried) return;
    const at = it.sentAt || lastAt || 0;
    if (it.sentAt) lastAt = it.sentAt;
    const prov = providerAt ? providerAt(i) || provider : provider;
    const base = { v: V, chat, session, provider: prov, teammate, at, item: it.id };
    if (it.kind === 'user') {
      // A slash command Conn or the person sent (Conn's /compact) and the
      // summary a compaction left are the CLI's housekeeping, not a turn.
      if (HOUSEKEEPING.test(it.text || '')) { cur = null; return; }
      const n = normalizeTurn(it.text);
      if (!n.text && !(it.images || []).length) return;
      cur = { records: [], files: new Set() };
      turns.push(cur);
      kept = 0;
      cur.records.push({ ...base, role: n.role, ...(n.from && { from: n.from }), text: n.text || '[image]' });
      return;
    }
    if (!cur) return; // nothing said before the first prompt is a turn
    if (it.kind === 'assistant' && it.text?.trim()) {
      cur.records.push({ ...base, role: 'assistant', text: it.text.trim() });
    } else if (it.kind === 'tool' || it.kind === 'agent') {
      const name = it.kind === 'agent' ? 'Agent' : it.name;
      const input = it.kind === 'agent' ? { description: it.description || it.input?.description || '', prompt: it.input?.prompt || '' } : it.input;
      const out = strip(outputText(it.output)).trim();
      let output = '';
      if (kept < LIMITS.turnOutput) { output = trimOutput(out); kept += output.length; }
      for (const f of filesOf(name, input, { cwd })) cur.files.add(f);
      cur.records.push({
        ...base, role: 'tool', text: '',
        tool: { name, input: compactInput(input), output, status: it.state === 'output-error' ? 'failed' : 'done' },
      });
    }
  });
  return turns.map((t) => {
    const last = t.records[t.records.length - 1];
    if (t.files.size) last.files = [...t.files];
    last.end = { ok: true, model: null, ms: null };
    return t.records;
  });
}

/* Records back into replay items, for a chat only Conn still has (the read
   only transcript). Ids are the records' own, so a search hit can open the
   chat at its turn. */
function recordsToItems(records) {
  const out = [];
  for (const r of records || []) {
    const sentAt = r.at || 0;
    if (r.role === 'person' || r.role === 'teammate' || r.role === 'routine') {
      out.push({ id: `k${r.id}`, kind: 'user', text: r.role === 'person' ? r.text : `${r.from ? `${r.from}: ` : ''}${r.text}`, sentAt });
    } else if (r.role === 'assistant') {
      out.push({ id: `k${r.id}`, kind: 'assistant', text: r.text, sentAt });
    } else if (r.role === 'tool' && r.tool) {
      let input = r.tool.input;
      try { input = JSON.parse(r.tool.input); } catch {}
      out.push({
        id: `k${r.id}`, kind: 'tool', name: r.tool.name, input, output: r.tool.output,
        state: r.tool.status === 'failed' ? 'output-error' : 'output-available',
      });
    } else if (r.role === 'note' && r.text) {
      out.push({ id: `k${r.id}`, kind: 'note', text: r.text });
    }
  }
  return out;
}

// ------------------------------------------------------------ dates

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (ms) => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

// ------------------------------------------------------------ chunks

const isPrompt = (r) => r.role === 'person' || r.role === 'teammate' || r.role === 'routine';
const speaker = (r) => (r.role === 'teammate' || r.role === 'routine' ? `${r.role} ${r.from || ''}`.trim() : r.role);

// One record as a chunk reads it.
function renderRecord(r, { tool = LIMITS.chunkTool, dated = false } = {}) {
  if (r.role === 'tool' && r.tool) {
    const t = r.tool;
    let target = '';
    try {
      const i = JSON.parse(t.input);
      target = i.file_path || i.path || i.command || i.query || i.url || i.description || '';
    } catch {}
    const io = `${t.input || ''} ${t.output ? `→ ${t.output}` : ''}`.trim();
    const cut = io.length > tool ? `${io.slice(0, tool)}…` : io;
    return `[tool ${t.name}${target ? ` ${String(target).slice(0, 80)}` : ''} · ${t.status}] ${cut}`;
  }
  const who = speaker(r);
  return `${who}${dated && r.at ? ` (${longDate(r.at)})` : ''}: ${r.text}`;
}

/* A text longer than `max`, cut at sentences where it can, each piece
   repeating `overlap` characters of the one before. */
function splitText(text, max, overlap) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = max;
    const window = rest.slice(Math.floor(max * 0.6), max);
    const m = /[.!?。！？]\s(?![\s\S]*[.!?。！？]\s)/u.exec(window);
    if (m) cut = Math.floor(max * 0.6) + m.index + 1;
    out.push(rest.slice(0, cut));
    rest = rest.slice(Math.max(1, cut - overlap));
  }
  if (rest) out.push(rest);
  return out;
}

/* A chat's records as the chunks the index holds. The unit is the turn: a
   turn that fits is one chunk; a longer one is split at record boundaries, a
   long text inside at a sentence, with overlap, and every piece after the
   first starts with the turn's first 200 characters of prompt so it can be
   matched to the question. `kind` is talk when the chunk holds dialogue,
   tools when it is only tool calls. */
/* A record as the index sees it. The history and memory tools' own calls
   echo what they found (a search's hits, a read's passage, the notes
   listed), so indexed they would outrank the turns they quote, and in time
   every search would mostly find old searches. Their calls stay in the
   mirror and in read_history; the index leaves them out, and keeps an Open
   work call's input (what was saved) without the list it answers with.
   Null for a record left out. */
function indexedRecord(r) {
  if (r?.role !== 'tool' || !r.tool) return r;
  const recall = recallTool(r.tool.name);
  if (recall === 'search_history' || recall === 'read_history') return null;
  if (memoryTool(r.tool.name) === MEMORY_LIST) return null;
  if (recall === 'work') return { ...r, tool: { ...r.tool, output: '' } };
  return r;
}

function chunksOf(records, { target = LIMITS.chunk, max = LIMITS.chunkMax, overlap = LIMITS.overlap, lead = LIMITS.lead } = {}) {
  const byTurn = new Map();
  for (const raw of records || []) {
    const r = raw && indexedRecord(raw);
    if (!r || !Number.isFinite(r.turn)) continue;
    if (!byTurn.has(r.turn)) byTurn.set(r.turn, []);
    byTurn.get(r.turn).push(r);
  }
  const chunks = [];
  for (const [turn, rs] of byTurn) {
    const p = rs.find(isPrompt);
    const head = p ? renderRecord(p, { dated: true }).slice(0, lead) : '';
    const files = rs.flatMap((r) => r.files || []);
    const lines = rs.map((r, i) => ({ text: renderRecord(r, { dated: r === p }), seq: r.seq ?? i, talk: r.role !== 'tool' && r.role !== 'note' }));
    if (files.length) lines.push({ text: `files: ${[...new Set(files)].join(', ')}`, seq: rs[rs.length - 1].seq ?? rs.length - 1, talk: false });
    const at = p?.at || rs[0].at || 0;
    let cur = null;
    const close = () => {
      if (!cur) return;
      chunks.push({ chat: rs[0].chat, turn, first: cur.first, last: cur.last, at, kind: cur.talk ? 'talk' : 'tools', text: cur.parts.join('\n') });
      cur = null;
    };
    const open = (seq, withHead) => {
      cur = { parts: withHead && head ? [head] : [], len: withHead ? head.length : 0, first: seq, last: seq, talk: false };
    };
    for (const l of lines) {
      const pieces = l.text.length > max - lead - 1 ? splitText(l.text, max - lead - 1, overlap) : [l.text];
      for (const piece of pieces) {
        if (cur && cur.len + piece.length + 1 > target && cur.parts.length > (cur.parts[0] === head ? 1 : 0)) close();
        if (!cur) open(l.seq, chunks.length > 0 && chunks[chunks.length - 1].turn === turn);
        if (cur.parts.length === 1 && cur.parts[0] === head && piece.startsWith(head)) cur.parts = [];
        cur.parts.push(piece);
        cur.len += piece.length + 1;
        cur.last = l.seq;
        if (l.talk) cur.talk = true;
      }
    }
    close();
  }
  return chunks;
}

// A record as read_history gives it: whole, tool output as mirrored.
function readLine(r, { output = 2000 } = {}) {
  if (r.role === 'tool' && r.tool) {
    const out = r.tool.output ? `\n${r.tool.output.length > output ? `${r.tool.output.slice(0, output)}…` : r.tool.output}` : '';
    return `${r.id} tool ${r.tool.name} · ${r.tool.status} ${r.tool.input || ''}${out}`;
  }
  return `${r.id} ${speaker(r)} ${r.text}`;
}

function isRecord(r) {
  return !!r && typeof r === 'object' && r.v === V && ROLES.has(r.role);
}

module.exports = {
  V, LIMITS, ROLES, MEMORY_UPDATE_OPEN, MEMORY_UPDATE_CLOSE, splitMemoryUpdate, normalizeTurn,
  compactInput, trimOutput, outputText, filesOf, createTurn, numberTurn, recordsFromItems, recordsToItems,
  renderRecord, indexedRecord, chunksOf, splitText, readLine, longDate, isPrompt, isRecord, speaker,
};
