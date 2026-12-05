'use strict';
/* Recall (teammates phase 5b): the mirror, the index and the tools, put
   together for main. One process indexes, the one holding recall.lock in the
   data dir (taken like routines.lock, file-lock.js); every process searches
   with its own worker, which reads the immutable segments and scans the few
   records past them in place, so a turn is findable as soon as it is
   mirrored.

   The teammate always comes from the calling chat, in main. The worker is
   handed a teammate id by main, never by an agent, and a search cannot name
   another teammate's directory. Text going out to an agent (a search
   result, a passage) has secret-shaped strings masked; the mirror itself
   keeps what was said. */
const path = require('path');

const R = require('../../shared/recall-record');
const X = require('../../shared/recall-text');
const T = require('../../shared/recall-tool');
const M = require('../../shared/memory');
const { labelOf, CONTEXT } = require('../../shared/handoff');
const { takeLock, readLock, releaseLock, alive } = require('../file-lock');
const F = require('./files');

const KICK_MS = 5 * 1000;
const PASS_MS = 2 * 60 * 1000;
const LOCK_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BIG = 2 * 1024 * 1024 * 1024;

function createRecall({
  root,
  mirror,
  embedder,
  memory,
  teammates,
  settings = () => ({}),
  lockFile,
  emit = () => {},
  log = () => {},
  now = Date.now,
  onBattery = () => false,
  busy = () => false,
} = {}) {
  let holder = false;
  let kickTimer = null;
  let passTimer = null;
  let lockTimer = null;
  let running = null;
  let lastDaily = 0;
  let toldDownload = false;
  const stretch = new Map(); // chat key -> { head, turn } where the current stretch starts
  const stats = new Map();   // teammate -> { chunks, vectors, ... }
  let indexing = { done: 0, total: 0 };

  const cfg = () => ({ on: true, model: 'english', indexPaused: false, ...(settings() || {}) });
  const mateOf = (id) => (id ? teammates.get(id) : null);
  // Whether a teammate's history is kept now: recall on, and Keep history on for it.
  const isOn = (mate) => !!mate && cfg().on !== false && mate.history !== false;
  const model = () => (cfg().model === 'off' ? null : embedder.modelId(cfg().model));

  // ------------------------------------------------------------ the lock

  function holdLock() {
    if (holder) {
      const held = readLock(lockFile);
      if (held?.pid === process.pid) return true;
      if (held && alive(held.pid)) { holder = false; return false; }
    }
    holder = takeLock(lockFile, { pid: process.pid, at: now() });
    return holder;
  }

  function start() {
    holdLock();
    lockTimer = setInterval(() => { if (!holder && holdLock()) kick(); }, LOCK_MS);
    lockTimer.unref?.();
    passTimer = setInterval(() => kick(0), PASS_MS);
    passTimer.unref?.();
    embedder.watch((p) => { emit('recall:progress', p); publish(); });
    embedder.watchIndexing((m) => {
      if (m.teammate) stats.set(m.teammate, { ...(stats.get(m.teammate) || {}), chunks: m.chunks, vectors: m.vectors, error: m.error || null });
      publish();
    });
    if (holder) {
      mirror.backfill({ pause: () => busy() }).then(() => kick(0)).catch(() => {});
      kick(0);
    }
  }

  function stop() {
    clearInterval(lockTimer);
    clearInterval(passTimer);
    clearTimeout(kickTimer);
    if (holder) releaseLock(lockFile);
    holder = false;
    embedder.stop();
  }

  // ------------------------------------------------------------ indexing

  /* An index pass soon: a turn was mirrored, a chat backfilled or deleted,
     the model changed. Only the lock holder indexes. */
  function kick(delay = KICK_MS) {
    if (!holder) return;
    clearTimeout(kickTimer);
    kickTimer = setTimeout(() => { pass().catch((e) => log(`[conn] recall: ${e.message}`)); }, delay);
    kickTimer.unref?.();
  }

  async function pass() {
    if (running) return running;
    running = (async () => {
      const list = teammates.list().filter(isOn);
      const work = list.map((m) => ({ id: m.id, heads: mirror.chats(m.id).map((c) => c.head) })).filter((t) => t.heads.length);
      const m = model();
      // The model downloads by itself the first time there is something to
      // embed. Keyword search works throughout.
      let vectors = !!m && !cfg().indexPaused && !onBattery() && !busy();
      if (vectors && m !== 'fake' && work.length) {
        if (!toldDownload && !embedder.isWarm(cfg().model)) {
          toldDownload = true;
          emit('recall:download', { model: cfg().model });
        }
        try { await embedder.warm(cfg().model); } catch { vectors = false; }
      }
      if (work.length) {
        const res = await embedder.ask({ type: 'index', root, teammates: work, model: m, embed: vectors });
        for (const [id, s] of Object.entries(res.result || {})) stats.set(id, s);
      }
      daily();
      publish();
    })().finally(() => { running = null; });
    return running;
  }

  // Once a day in the lock holder: ended notes archived, idle chats gzipped.
  function daily() {
    if (now() - lastDaily < DAY_MS) return;
    lastDaily = now();
    try { memory.archiveAll?.(); } catch {}
    try {
      mirror.gzipIdle({ indexedTo: (teammate, head) => indexedTo(teammate, head) });
    } catch {}
  }

  // How far the index has read a chat's live file, off the manifest itself.
  function indexedTo(teammate, head) {
    const m = F.readJson(path.join(F.indexDir(root, teammate), 'manifest.json'));
    return m?.offsets?.[head]?.live || 0;
  }

  /* Waits for the indexer to drain, for /debug/recall?wait=1: the backfill,
     then passes until nothing is left past the manifest. */
  async function drain() {
    if (!holder) holdLock();
    await mirror.backfill({ pause: () => false });
    for (let i = 0; i < 5; i++) {
      await pass();
      const left = await pendingDocs();
      if (!left) break;
    }
    const out = { chats: 0, chunks: 0, vectors: 0, pending: await pendingDocs() };
    for (const mate of teammates.list().filter(isOn)) {
      out.chats += mirror.chats(mate.id).length;
      const s = await statsOf(mate.id);
      out.chunks += s.chunks || 0;
      out.vectors += s.vectors || 0;
    }
    return out;
  }

  async function statsOf(teammate) {
    try {
      const res = await embedder.ask({ type: 'stats', root, teammate, model: model() });
      stats.set(teammate, { ...(stats.get(teammate) || {}), ...res.stats });
      return res.stats;
    } catch {
      return stats.get(teammate) || {};
    }
  }

  async function pendingDocs() {
    let n = 0;
    for (const mate of teammates.list().filter(isOn)) {
      const heads = mirror.chats(mate.id).map((c) => c.head);
      if (!heads.length) continue;
      try {
        const res = await embedder.ask({ type: 'search', root, teammate: mate.id, model: null, query: '', heads, limit: 0 });
        n += res.total || 0;
      } catch {}
    }
    return n + mirror.pendingBackfill();
  }

  // ------------------------------------------------------------ the stretch

  /* Where the calling chat's current stretch starts: hits from it are in the
     agent's context already, so a search leaves them out. Set when a session
     starts and after a compaction or rollover. */
  function markStretch(chat, { mate, head } = {}) {
    if (!chat || !mate || !head) return;
    const e = mirror.list(mate.id).chats[head];
    stretch.set(chat, { head, turn: (e?.turns || 0) + 1 });
  }

  // ------------------------------------------------------------ search

  const chatMeta = (teammate, head) => mirror.list(teammate).chats[head] || null;

  /* One search over a teammate's history and notes. `from` is the calling
     chat's key, whose current stretch is left out. Answers the structured
     hits the Profile draws and the text the tool returns. */
  async function search(mate, args = {}, { from = null, head: fromHead = null } = {}) {
    const query = M.tidy(args.query || '');
    const where = ['all', 'chats', 'notes'].includes(args.in) ? args.in : 'all';
    const limit = Math.max(1, Math.min(T.LIMITS.limitMax, Math.round(Number(args.limit) || T.LIMITS.limit)));
    const all = mirror.chats(mate.id);
    let heads = all.map((c) => c.head);
    if (args.chat === 'this') heads = fromHead ? [fromHead] : [];
    else if (typeof args.chat === 'string' && args.chat) {
      const c = all.find((x) => x.tag === args.chat.trim());
      heads = c ? [c.head] : [];
    }
    const since = M.DATE.test(String(args.since || '')) ? args.since : null;
    const until = M.DATE.test(String(args.until || '')) ? args.until : null;
    const notes = where === 'chats' ? [] : memory.searchable(mate.id);
    const keepFrom = from ? stretch.get(from) || null : null;
    let res = { hits: [], total: 0, complete: true, notes: [] };
    // The query is embedded only with a model already loaded; one on disk but
    // not loaded starts loading for the next search. A search never downloads.
    const m = model();
    let embedWith = null;
    if (m && embedder.isWarm(cfg().model)) embedWith = m;
    else if (m && embedder.downloaded(cfg().model)) embedder.warm(cfg().model).catch(() => {});
    if (query) {
      res = await embedder.ask({
        type: 'search', root, teammate: mate.id, model: m, embedWith, query, heads, keepFrom, since, until, limit,
        notes: notes.map((n) => ({ id: n.id, text: n.text, archived: n.archived, archivedAt: n.archivedAt, updatedAt: n.updatedAt, until: n.until })),
        noteLimit: where === 'notes' ? limit : M.LIMITS.notesShown, chatsOnly: where === 'chats', notesOnly: where === 'notes',
      });
    }
    const hits = (res.hits || []).map((h) => {
      const c = chatMeta(mate.id, h.chat) || {};
      const provider = c.providers?.[c.providers.length - 1] || mate.provider;
      return {
        ref: `${c.tag}/${h.turn}`, tag: c.tag, head: h.chat, turn: h.turn, title: c.title || '', at: h.at, provider, dir: c.dir || null,
        snippet: X.mask(X.snippet(h.text.replace(/^person \([^)]*\): /, 'person: '), query, T.LIMITS.snippet)), item: null,
      };
    });
    const noteHits = (res.notes || []).map((n) => ({ id: n.id, text: X.mask(n.text), archived: !!n.archived, date: n.archived ? M.shortDate(n.archivedAt || n.updatedAt) : M.shortDate(n.updatedAt) }));
    const ready = !m || (embedWith && res.complete);
    return {
      query, hits, notes: noteHits, total: res.total || 0, indexing: !!m && !ready, keywordOnly: !m,
      text: query ? searchText({ query, hits, notes: noteHits, total: res.total || 0, ready, where }) : recentText(all, mate),
      chats: all.length,
    };
  }

  function recentText(all, mate) {
    if (!all.length) return T.RESULT.empty;
    const lines = all.slice(0, T.LIMITS.recent).map((c) => `[${c.tag}] ${R.longDate(c.lastAt)} · "${X.mask(c.title || 'Untitled')}" · ${labelOf(c.providers?.at(-1) || mate.provider)} · ${c.turns} turns`);
    return [`Your recent chats (${Math.min(all.length, T.LIMITS.recent)} of ${all.length}):`, ...lines, 'Search them with search_history {"query":"…"}, or read one with read_history {"ref":"<tag>/1"}.'].join('\n');
  }

  function searchText({ query, hits, notes, total, ready, where }) {
    if (!hits.length && !notes.length) return T.RESULT.nothing(query);
    const out = [];
    if (notes.length) {
      out.push(`Notes (${notes.length}):`);
      for (const n of notes) out.push(`- [${n.id}] ${n.text} (${n.archived ? `archived ${n.date}` : n.date})`);
    }
    if (where !== 'notes' && hits.length) {
      out.push(`Chats (${hits.length} of ${Math.max(total, hits.length)} found):`);
      for (const h of hits) {
        out.push(`[${h.ref}] ${R.longDate(h.at)} · "${X.mask(h.title || 'Untitled')}" · ${labelOf(h.provider)}`);
        out.push(`  ${h.snippet}`);
      }
      const oldest = hits.reduce((a, h) => (h.at && (!a || h.at < a) ? h.at : a), 0);
      const before = oldest ? M.dayOf(oldest - DAY_MS) : null;
      out.push(`Read a passage with read_history {"ref":"${hits[0].ref}"}.${total > hits.length && before ? ` More: search_history {"query":${JSON.stringify(query)},"until":"${before}"}.` : ''}`);
    }
    if (!ready) out.push(T.RESULT.indexing);
    let text = out.join('\n');
    if (text.length > T.LIMITS.resultChars) text = `${text.slice(0, T.LIMITS.resultChars - 1)}…`;
    return text;
  }

  // ------------------------------------------------------------ read

  /* A passage of one past chat, word for word: the named turn first, then
     the turns around it, whole, until max_tokens. */
  function read(mate, args = {}) {
    const ref = T.parseRef(args.ref);
    if (!ref) return { text: T.RESULT.badRef(args.ref), isError: true };
    const c = mirror.byTag(mate.id, ref.tag);
    if (!c) return { text: T.RESULT.gone(ref.tag), isError: true };
    const recs = mirror.records(mate.id, c.head);
    const byTurn = new Map();
    for (const r of recs) {
      if (!byTurn.has(r.turn)) byTurn.set(r.turn, []);
      byTurn.get(r.turn).push(r);
    }
    const last = c.turns || Math.max(0, ...byTurn.keys());
    if (!byTurn.has(ref.turn)) return { text: `No turn ${ref.turn} in chat ${ref.tag}; it has turns 1-${last}.`, isError: true };
    const before = Number.isFinite(Number(args.before)) ? Math.max(0, Math.min(5, Number(args.before))) : 1;
    const after = Number.isFinite(Number(args.after)) ? Math.max(0, Math.min(5, Number(args.after))) : 1;
    const maxTokens = Math.max(T.LIMITS.readMin, Math.min(T.LIMITS.readMax, Number(args.max_tokens) || T.LIMITS.readTokens));
    let room = maxTokens * 4;
    const order = [ref.turn];
    for (let k = 1; k <= Math.max(before, after); k++) {
      if (k <= after) order.push(ref.turn + k);
      if (k <= before) order.push(ref.turn - k);
    }
    const taken = new Map();
    for (const t of order) {
      const rs = byTurn.get(t);
      if (!rs) continue;
      const text = rs.map((r) => R.readLine(r)).join('\n');
      if (text.length > room && taken.size) break;
      taken.set(t, text.length > room ? `${text.slice(0, room)}…` : text);
      room -= text.length;
    }
    const turns = [...taken.keys()].sort((a, b) => a - b);
    const lo = turns[0];
    const hi = turns[turns.length - 1];
    const provider = byTurn.get(ref.turn)[0]?.provider || c.providers?.at(-1) || mate.provider;
    const head = `"${X.mask(c.title || 'Untitled')}" · ${R.longDate(byTurn.get(ref.turn)[0]?.at)} · ${labelOf(provider)} · turns ${lo === hi ? lo : `${lo}-${hi}`} of ${last}`;
    const paging = [
      lo > 1 ? `Earlier: read_history {"ref":"${c.tag}/${lo - 1}","before":1,"after":0}` : null,
      hi < last ? `Later: read_history {"ref":"${c.tag}/${hi + 1}","before":0,"after":1}` : null,
    ].filter(Boolean).join(' · ');
    const body = turns.map((t) => taken.get(t)).join('\n\n');
    return { text: X.mask([head, CONTEXT, '', body, ...(paging ? ['', paging] : [])].join('\n')) };
  }

  // ------------------------------------------------------------ the tools

  /* One recall tool call as the calling chat's teammate. `ctx` is { mate,
     chat, head }. Answers { text, isError? }. */
  async function tool({ name, args = {}, ctx = {} } = {}) {
    const which = T.recallTool(name);
    const mate = ctx.mate;
    if (!mate) return { text: `Not available: ${T.RESULT.notTeammate}`, isError: true };
    if (which === T.WORK) return memory.workTool({ args, ctx });
    if (!isOn(mate)) return { text: `Not available: ${T.RESULT.off(mate.name)}`, isError: true };
    if (which === T.SEARCH) {
      const res = await search(mate, args, { from: ctx.chat, head: ctx.head });
      return { text: res.text };
    }
    if (which === T.READ) return read(mate, args);
    return { text: `There is no recall tool called ${name}.`, isError: true };
  }

  // ------------------------------------------------------------ the person's side

  function chatsPage(teammate, { offset = 0, limit = 20 } = {}) {
    const all = mirror.chats(teammate);
    const s = mirror.summary(teammate);
    return {
      chats: all.slice(offset, offset + limit).map((c) => ({
        head: c.head, tag: c.tag, title: c.title || '', firstAt: c.firstAt, lastAt: c.lastAt, providers: c.providers,
        provider: c.providers?.at(-1) || null, turns: c.turns, dir: c.dir, lost: !!c.lost,
      })),
      total: all.length,
      bytes: s.bytes,
      since: s.since,
    };
  }

  // A chat only Conn still has, as items the window can draw read only.
  function kept(teammate, head) {
    const c = mirror.list(teammate).chats[head];
    if (!c) return { error: 'No such chat in this history.' };
    return {
      head, tag: c.tag, title: c.title || '', provider: c.providers?.at(-1) || null, dir: c.dir,
      items: R.recordsToItems(mirror.records(teammate, head)),
    };
  }

  function removeChat(head) {
    const res = mirror.removeChat(head);
    if (res.removed) kick();
    return res;
  }

  async function wipe(teammate) {
    const res = mirror.wipe(teammate);
    try { await embedder.ask({ type: 'wipe', root, teammate }); } catch {}
    stats.delete(teammate);
    publish();
    return res;
  }

  async function rebuild(teammate) {
    try { await embedder.ask({ type: 'wipe', root, teammate }); } catch {}
    try { require('fs').rmSync(F.indexDir(root, teammate), { recursive: true, force: true }); } catch {}
    stats.delete(teammate);
    kick(0);
    return { ok: true };
  }

  // ------------------------------------------------------------ status

  let publishTimer = null;
  function publish() {
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => emit('recall:status', status()), 250);
    publishTimer.unref?.();
  }

  function status() {
    const c = cfg();
    const out = {
      on: c.on !== false,
      model: c.model,
      models: Object.fromEntries(Object.entries(require('./models').MODELS).filter(([k]) => k !== 'fake').map(([k, v]) => [k, { repo: v.repo, mb: v.mb }])),
      download: embedder.status(),
      indexing: { done: 0, total: 0, paused: !!c.indexPaused, holder },
      backfill: { pending: mirror.pendingBackfill() },
      teammates: {},
      totalBytes: 0,
    };
    for (const mate of teammates.list()) {
      const s = mirror.summary(mate.id);
      const st = stats.get(mate.id) || {};
      out.teammates[mate.id] = {
        ...s, pending: mirror.pendingBackfill(mate.id), chunks: st.chunks || 0, vectors: st.vectors || 0, overLimit: s.bytes > BIG, on: isOn(mate),
      };
      out.totalBytes += s.bytes;
      out.indexing.total += st.chunks || 0;
      out.indexing.done += st.vectors || 0;
    }
    return out;
  }

  return {
    start, stop, kick, pass, drain, search, read, tool, isOn, markStretch, chatsPage, kept, removeChat, wipe, rebuild, status, publish,
    statsOf, holder: () => holder, stretchOf: (chat) => stretch.get(chat) || null,
  };
}

module.exports = { createRecall };
