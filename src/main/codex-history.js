'use strict';
/* Session history when the provider is codex.
 *
 * The same names and the same return shapes as history.js, so index.js picks a
 * module per provider and every handler behind it stays as it was.
 *
 * Almost nothing here reads a file. codex writes rollouts under ~/.codex/sessions
 * and calls that path unstable in its own schema, while the app-server serves
 * the same material through thread/list and thread/read. Binding to the protocol
 * costs a process where history.js costs a readdir, and it is still the right
 * side to bind to: the format on disk is theirs to change without telling us.
 * The one exception is a handoff handed over as thread items, which thread/read
 * never shows; see injectedHandoffs.
 *
 * So the process is held open rather than spawned per question. The rail
 * refreshes on mount, every time the palette opens and when the window gets
 * focus back (the desktop app may have written meanwhile), and one refresh
 * asks once per open project, so a spawn per call would pay a cold start four
 * or five times for a single keystroke. Measured against codex 0.150.1: spawn
 * plus initialize is about 170ms, a thread/list on a live server about 20ms,
 * a thread/read about 3ms. One shared server turns that burst into a single
 * spawn, and IDLE_MS with nothing asked of it shuts the server down again so
 * an app sitting in the background is not holding a codex open all afternoon.
 *
 * Answers are not cached. They are cheap once the server is up, and a rail
 * still showing yesterday's list after a chat ends is the bug this exists to
 * fix. The one exception is the words a search reads out of a thread, which
 * are kept against the thread's updatedAt and so cannot outlive a write.
 */
const fs = require('fs');
const path = require('path');
const { cwdSpellings } = require('./cwd-spellings');
const os = require('os');
const { gitDir } = require('./git');
const projects = require('./projects');
const { AppServer } = require('./codex-rpc');
const { codexBinary, CLIENT } = require('./codex-driver');
const shellEnv = require('./shell-env');
const { chatTitle, TITLE_MAX } = require('../shared/chat-title');
const { typedText, injectedPrompt, CLOSE } = require('../shared/handoff');
const { clip } = require('./transcript-clip');
const { codexFiles } = require('../shared/unified-diff');
const { parseQuery, snippetOf, wordCache } = require('./transcript-search');

const IDLE_MS = 5 * 60 * 1000;
const CALL_MS = 20000;

let server = null;    // the live AppServer, or null when nothing is asking
let starting = null;  // in-flight start, so a burst of projects spawns one
let idleTimer = null;

function keepAlive() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(close, IDLE_MS);
  // A history query must never be the reason a process stays up.
  idleTimer.unref?.();
}

/* The server runs in the home directory. thread/list is told which cwd to
   filter on and thread/read works by id, so the directory the server itself
   sits in never reaches an answer, and home keeps it out of any project the
   person has open. */
async function connect() {
  if (server && !server.closed) return server;
  if (starting) return starting;

  starting = (async () => {
    await shellEnv.ready();
    const bin = codexBinary();
    if (!bin) return null;
    const rpc = new AppServer({ bin, cwd: os.homedir() });
    rpc.on('closed', () => { if (server === rpc) server = null; });
    await rpc.start({ clientInfo: CLIENT });
    server = rpc;
    keepAlive();
    return rpc;
  })()
    // No codex, no login, no answer: the rail draws an empty project the same
    // way it does for a claude project with no transcripts.
    .catch(() => null)
    .finally(() => { starting = null; });

  return starting;
}

async function call(method, params) {
  const rpc = await connect();
  if (!rpc) return null;
  keepAlive();
  try {
    return await rpc.request(method, params, CALL_MS);
  } catch (e) {
    if (!rpc.closed) throw e;
    // The server died between one question and the next, which is what an
    // upgrade under a running app looks like. Retry once on a fresh process
    // rather than making the first click after an upgrade the one that fails.
    server = null;
    const again = await connect();
    if (!again) return null;
    return again.request(method, params, CALL_MS);
  }
}

function close() {
  clearTimeout(idleTimer);
  idleTimer = null;
  const rpc = server;
  server = null;
  rpc?.close();
}

/* codex matches the cwd filter exactly, and a project opened through a symlink
   is recorded under whichever spelling started the thread. Asking about both
   costs nothing: the filter takes a list. */
const cwdFilter = cwdSpellings;

/* The ChatGPT desktop app keeps its coding chats in the same ~/.codex as the
   CLI, but runs them in folders of its own that no Conn project is ever
   opened on, so an exact cwd filter never finds them:

   - A chat with no project gets a folder per chat, Documents/Codex/<day>/<slug>,
     or Documents/ChatGPT/<name> for one in a ChatGPT project. Those are what
     Conn's Chats list is for, so they are listed there.
   - A thread it runs in a worktree runs under ~/.codex/worktrees. git knows
     which repository that worktree belongs to, so it is listed under the
     project open on that repository.

   Matching on the folder rather than on originator "Codex Desktop" is on
   purpose: older desktop builds left originator empty in those same folders. */
const CHATS = path.join(projects.DIR, 'chats');
const documents = () => path.join(os.homedir(), 'Documents');
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

function subdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}

// One folder per desktop chat, read off disk. A list of exact folders keeps
// the question as cheap as any project's; listing every thread to filter by
// prefix here would read the whole history on every refresh.
function desktopChatDirs() {
  return [
    ...subdirs(path.join(documents(), 'Codex')).flatMap(subdirs),
    ...subdirs(path.join(documents(), 'ChatGPT')),
  ];
}

// The desktop app's worktrees of the repository `cwd` is in, as git has them
// written down. A worktree it has since removed is gone from git's list too,
// and its threads with it.
function codexWorktrees(cwd) {
  const g = gitDir(cwd);
  if (!g) return [];
  let common = g;
  try { common = path.resolve(g, fs.readFileSync(path.join(g, 'commondir'), 'utf8').trim()); } catch {}
  const roots = cwdSpellings(path.join(codexHome(), 'worktrees')).map((r) => r + path.sep);
  const out = [];
  for (const entry of subdirs(path.join(common, 'worktrees'))) {
    let dir;
    try { dir = path.dirname(path.resolve(fs.readFileSync(path.join(entry, 'gitdir'), 'utf8').trim())); } catch { continue; }
    if (roots.some((r) => dir.startsWith(r)) && fs.existsSync(dir)) out.push(dir);
  }
  return out;
}

// Every folder a thread listed under `cwd` may have been recorded in.
function foldersFor(cwd) {
  const more = path.resolve(cwd) === CHATS ? desktopChatDirs() : codexWorktrees(cwd);
  return [...new Set([cwd, ...more].flatMap(cwdFilter))];
}

// Whether a thread's folder is one of the desktop app's own, which a resumed
// thread should go on running in. See runsIn.
function desktopFolder(dir) {
  const under = (root) => cwdSpellings(root).some((r) => dir.startsWith(r + path.sep));
  return under(path.join(documents(), 'Codex')) || under(path.join(documents(), 'ChatGPT')) || under(path.join(codexHome(), 'worktrees'));
}

// codex counts in seconds. The rail sorts and formats in milliseconds, and a
// raw number here lands every chat in January 1970.
const ms = (sec) => (typeof sec === 'number' ? sec * 1000 : 0);
const iso = (sec) => (typeof sec === 'number' ? new Date(sec * 1000).toISOString() : null);

// The rail groups by day and searches the lot, so the limit is high for the
// same reason it is in history.js.
// `stamp` is codex's own updatedAt and nothing else. `at` falls back to times
// that never change, which would make a thread look unwritten to.
/* Where codex says each thread's rollout file is, as thread/list and
   thread/read report it. Nothing here reads one; stamp() only stats it, so a
   stitched transcript the phone holds learns a write in the same second. */
const rollouts = new Map();

// The rollout's size and when it was written, or null when codex never said
// where it is or it is not there.
function stamp(cwd, id) {
  const file = rollouts.get(id);
  if (!file) return null;
  try {
    const st = fs.statSync(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

/* The folder each listed thread was recorded in, for runsIn. */
const cwds = new Map();

// codex 0.177.4 answers at most 100 threads a page whatever limit it is asked
// for, so a project with more than that has to be read page by page. A thread
// left out (a subagent's, an ephemeral one) still counts against a page, which
// is why this goes by rows kept; MAX_PAGES stops a history made mostly of
// those from paging through everything.
const MAX_PAGES = 10;

async function threads(cwd, limit) {
  const where = foldersFor(cwd);
  const rows = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    let res;
    try {
      res = await call('thread/list', { cwd: where, limit, sortKey: 'updated_at', ...(cursor && { cursor }) });
    } catch {
      // A later page that fails still leaves the ones already read.
      break;
    }
    keep(res?.data, rows);
    cursor = res?.nextCursor;
    if (!cursor || rows.length >= limit) break;
  }
  rows.sort((a, b) => b.at - a.at);
  return rows.slice(0, limit);
}

function keep(data, rows) {
  for (const t of data || []) {
    if (!t?.id) continue;
    // Never written to disk, so there is nothing to resume.
    if (t.ephemeral) continue;
    // A subagent's own thread. It belongs under the chat that spawned it, not
    // beside it in the rail.
    if (t.parentThreadId) continue;
    // `name` is a title someone set; `preview` is the first thing they typed,
    // which is the same thing history.js digs out of the transcript head.
    // chatTitle folds the whitespace itself, and needs the line breaks first
    // to find an attachment block.
    if (typeof t.path === 'string' && t.path) rollouts.set(t.id, t.path);
    if (typeof t.cwd === 'string' && t.cwd) cwds.set(t.id, t.cwd);
    const title = chatTitle(t.name || t.preview);
    if (!title) continue;
    rows.push({ id: t.id, title: title.slice(0, TITLE_MAX), at: ms(t.updatedAt ?? t.recencyAt ?? t.createdAt), stamp: t.updatedAt });
  }
}

/* Where a thread resumed from history should run. Conn resumes every thread in
   the folder of the list it was opened from, which for a desktop chat is
   Conn's own chats folder or the main checkout: codex would take that as the
   thread's folder from then on, and the desktop app would lose the chat from
   where it put it while the agent worked in the wrong tree. A thread recorded
   in one of the desktop app's folders that is still there goes on in it.
   Anything else runs where it was asked to, as before. */
async function runsIn(id, fallback) {
  let cwd = cwds.get(id);
  if (!cwd) {
    try {
      cwd = (await call('thread/read', { threadId: id, includeTurns: false }))?.thread?.cwd;
    } catch {}
    if (typeof cwd === 'string' && cwd) cwds.set(id, cwd);
  }
  if (typeof cwd !== 'string' || !cwd || cwd === fallback || !desktopFolder(cwd)) return fallback;
  try {
    return fs.statSync(cwd).isDirectory() ? cwd : fallback;
  } catch {
    return fallback;
  }
}

async function listSessions(cwd, limit = 200) {
  return (await threads(cwd, limit)).map(({ stamp, ...row }) => row);
}

const READ_BATCH = 8;
// updatedAt counts seconds, so a write in the same second as a read is not seen
// until the next write.
const said = wordCache(32 << 20);

async function sayingsOf(id, stamp) {
  const kept = said.get(id, stamp);
  if (kept) return kept;
  const res = await call('thread/read', { threadId: id, includeTurns: true });
  const texts = [];
  for (const turn of res?.thread?.turns || []) {
    for (const item of turn.items || []) {
      if (item.type === 'userMessage') {
        // What was typed, not the history a switch carried in with it.
        texts.push(typedText((item.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('\n')));
      } else if (item.type === 'agentMessage') {
        texts.push(item.text || '');
      }
    }
  }
  said.set(id, stamp, texts);
  return texts;
}

async function search(cwd, query, { limit = 20, signal } = {}) {
  const parsed = parseQuery(query);
  const none = { hits: [], searched: 0, left: 0 };
  if (!parsed) return none;
  const rows = await threads(cwd, 200);
  const hits = [];
  for (let i = 0; i < rows.length && hits.length < limit && !signal?.aborted; i += READ_BATCH) {
    const batch = rows.slice(i, i + READ_BATCH);
    const snippets = await Promise.all(batch.map(async (row) => {
      try {
        for (const text of await sayingsOf(row.id, row.stamp)) {
          const snippet = snippetOf(text, parsed.q);
          if (snippet) return snippet;
        }
      } catch {}
      return null;
    }));
    batch.forEach((row, k) => {
      if (snippets[k] && hits.length < limit) hits.push({ id: row.id, title: row.title, at: row.at, snippet: snippets[k] });
    });
  }
  return signal?.aborted ? none : { hits, searched: rows.length, left: 0 };
}

/* Deleting a chat for good. Same guard as history.js and for a better reason
   than symmetry: codex thread ids are UUIDv7, so anything that is not a uuid
   is a chat key or a stray path arriving where a thread id was meant. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function deleteSession(cwd, id) {
  if (!SESSION_ID.test(String(id || ''))) throw new Error(`not a session id: ${id}`);
  const res = await call('thread/delete', { threadId: id });
  agents.delete(id);
  said.delete(id);
  return res != null;
}

// --- codex items in, claude-shaped messages out -----------------------------

/* This table and everything under it is the second copy of the translation in
   src/main/codex.js: TOOL_NAME, #itemStarted, #itemDone and #input. It is
   deliberately the same set of decisions, because a chat read back out of
   history has to draw the rows it drew while it was running, and the tool rows
   in the transcript only know claude's names. Changing a mapping there without
   changing it here is how the two drift apart. */
const TOOL_NAME = {
  commandExecution: 'Bash',
  fileChange: 'Edit',
  webSearch: 'WebSearch',
  imageView: 'Read',
  sleep: 'Bash',
};

const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v ?? null, null, 2));

const toolUse = (id, name, input, at) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  at,
});

const toolResult = (id, content, isError, at) => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: text(content), is_error: !!isError }],
  },
  at,
});

function inputFor(item) {
  if (item.type === 'commandExecution') return { command: item.command, description: item.cwd };
  if (item.type === 'fileChange') return { files: codexFiles(item.changes) };
  if (item.type === 'webSearch') return { query: item.query };
  return {};
}

function outputFor(item) {
  if (item.type === 'commandExecution') {
    return [item.aggregatedOutput ?? '', item.exitCode !== 0 && item.exitCode != null];
  }
  if (item.type === 'fileChange') {
    const paths = codexFiles(item.changes).map((f) => f.path);
    return [paths.length ? paths.join('\n') : (item.status || 'done'), item.status === 'failed'];
  }
  if (item.type === 'mcpToolCall') {
    return [(item.error ? (item.error.message || 'the tool failed') : item.result) ?? '', !!item.error];
  }
  return [item.status || 'done', false];
}

/* The handoffs a thread was handed as items (thread/inject_items), by the turn
   each went ahead of, as the texts of those items in order. thread/read shows
   turns only, and an injected item belongs to none, so it is not there at all:
   the history it carried never turns into bubbles, and neither does the row
   that should say a handoff happened, nor the cut a switched chat's stretch
   starts at. Those come from the rollout, where codex 0.171.0 writes each
   injected item as a `response_item` message ahead of the `task_started` of
   the turn that followed. A block is the run from a header saying
   delivery="injected" to the closing tag; one with no turn after it, as when
   the turn it went with never started, goes with whichever turn comes next,
   which is the message that was sent again. A rollout that cannot be read, or
   reads some other way, gives none: the chat then draws without those rows,
   which is how it looked before. */
const INJECTED = /^\s*<conn-handoff[^>]*\bdelivery="injected"/;
function injectedHandoffs(file) {
  const out = new Map();
  let raw = '';
  try { raw = file ? fs.readFileSync(file, 'utf8') : ''; } catch { return out; }
  if (!raw.includes('conn-handoff')) return out;
  let block = null;
  let done = null;
  for (const line of raw.split('\n')) {
    if (!block && !line.includes('conn-handoff') && !line.includes('"task_started"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const p = o?.payload || {};
    if (o?.type === 'event_msg' && p.type === 'task_started') {
      const turn = p.turn_id || p.turn_attribution?.turn_id;
      if (done && turn) out.set(turn, done);
      block = null;
      done = null;
      continue;
    }
    if (o?.type !== 'response_item' || p.type !== 'message' || !Array.isArray(p.content)) continue;
    const text = p.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('');
    if (INJECTED.test(text)) {
      block = [text];
      done = null;
    } else if (block) {
      block.push(text);
      if (text.trim() === CLOSE) {
        done = block;
        block = null;
      }
    }
  }
  return out;
}

/* One stored item as the messages the panel replays. Zero of them for anything
   the live path also drops: review-mode markers and compaction notices never
   reached the transcript while the chat ran, and showing them now would make a
   replayed chat say more than it ever did. `handed` is the texts of a handoff
   injected ahead of this item's turn, which its first message is read back
   with, the way an inline one was stored. */
function messagesFor(item, at, found, handed = null) {
  if (item.type === 'reasoning') {
    const thinking = (item.summary || []).join('\n\n');
    if (!thinking.trim()) return [];
    return [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking }] }, at }];
  }

  if (item.type === 'userMessage') {
    // Images were handed to codex as data urls and the live bubble carries only
    // the text, so this replays what was on screen rather than what was sent.
    const said = (item.content || [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text || '')
      .join('\n');
    if (!said.trim()) return [];
    const text = (handed && injectedPrompt(handed, said)) || said;
    return [{ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, at }];
  }

  if (item.type === 'agentMessage') {
    if (!item.text) return [];
    return [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: item.text }] }, at }];
  }

  if (item.type === 'subAgentActivity') {
    if (item.agentThreadId) {
      found.push({
        id: item.agentThreadId,
        type: item.kind || 'agent',
        description: item.agentPath || '',
        toolUseId: item.id || null,
        depth: 1,
      });
    }
    return [];
  }

  if (item.type === 'plan') {
    if (!item.text?.trim()) return [];
    return [toolUse(item.id, 'ExitPlanMode', { plan: item.text }, at), toolResult(item.id, 'updated', false, at)];
  }

  const name = TOOL_NAME[item.type]
    || (item.type === 'mcpToolCall' ? `mcp__${item.server}__${item.tool}` : null);
  if (!name) return [];

  const [out, failed] = outputFor(item);
  const input = item.type === 'mcpToolCall' ? (item.arguments || {}) : inputFor(item);
  return [toolUse(item.id, name, input, at), toolResult(item.id, out, failed, at)];
}

/* Which subagents a chat ran, filled in by the read that found them. The
   claude side lists them off disk without opening a transcript; codex only
   mentions them inside the thread, so this is what the read left behind.
   Empty for every thread on 0.150.1, where thread/read replays messages and
   nothing else. See listSubagents. */
const agents = new Map();

// Replayable messages for one session, oldest first.
async function readSession(cwd, id, opts) {
  const res = await call('thread/read', { threadId: id, includeTurns: true });
  if (!res?.thread) throw new Error(`no transcript for session ${id}`);
  if (typeof res.thread.path === 'string' && res.thread.path) rollouts.set(id, res.thread.path);
  if (typeof res.thread.cwd === 'string' && res.thread.cwd) cwds.set(id, res.thread.cwd);

  const found = [];
  const out = [];
  const injected = injectedHandoffs(rollouts.get(id));
  // A codex that one day shows injected items as turn items shows them as
  // bubbles; the handoff row stands for them already.
  const carriedTexts = new Set([...injected.values()].flat());
  for (const turn of res.thread.turns || []) {
    // Items carry no time of their own, so a turn's messages all take the time
    // the turn started. The panel groups by message rather than by minute, so
    // the granularity costs nothing.
    const at = iso(turn.startedAt ?? turn.completedAt ?? res.thread.createdAt);
    let handed = injected.get(turn.id) || null;
    for (const item of turn.items || []) {
      const said = item.type === 'agentMessage' ? item.text
        : item.type === 'userMessage' ? (item.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('\n') : null;
      if (said && carriedTexts.has(said)) continue;
      out.push(...messagesFor(item, at, found, item.type === 'userMessage' ? handed : null));
      if (item.type === 'userMessage') handed = null;
    }
  }
  agents.set(id, found);

  return clip(id, out, opts);
}

/* Synchronous on purpose: index.js folds this into the transcript reply it
   already awaited, so a promise here would be handed to the renderer as a
   promise. The read that precedes it is what fills the map. */
function listSubagents(cwd, session) {
  return agents.get(session) || [];
}

// A codex subagent is a thread of its own, so its transcript is the same read
// as any other chat's.
async function readSubagent(cwd, session, agentId) {
  const t = await readSession(cwd, agentId);
  return { ...t, id: agentId };
}

module.exports = { stamp, listSessions, search, readSession, readSubagent, listSubagents, deleteSession, close, injectedHandoffs, runsIn };
