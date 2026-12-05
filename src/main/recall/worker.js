'use strict';
/* Recall's worker (phase 5b, section 3.7): the embedding model, the indexer
   and the search, in a Node process of its own, forked from main exactly as
   speech-worker.js is. onnxruntime can crash Electron's main process, and a
   busy model or a long index pass must never stall the window.

   Every Conn process has one and searches with it; only the process holding
   recall.lock asks it to index. Indexing goes in batches of sixteen with a
   yield between them, so a search that arrives meanwhile is answered between
   two batches. The worker leaves after five idle minutes; main starts a new
   one when it next needs it.

   Messages in:  { id, type: 'embed', model, texts, query }
                 { id, type: 'search', root, teammate, model, query, heads, keepFrom, since, until, limit, notes, noteQuery }
                 { id, type: 'index', root, teammates: [{ id, heads }], model, embed: bool }
                 { id, type: 'stats', root, teammate, model }
                 { id, type: 'wipe', root, teammate }
                 { id, type: 'merge', root, teammate, model, force }
   Messages out: { id, ok: true, ... } | { id, ok: false, reason }
                 { type: 'progress', repo, file, loaded, total }
                 { type: 'indexing', teammate, done, total } */
const os = require('os');
const crypto = require('crypto');

const S = require('./segments');
const X = require('../../shared/recall-text');

const IDLE_MS = 5 * 60 * 1000;
const BATCH = 16;

const { MODELS } = require('./models');

const pipes = new Map();
let cacheDir = null;

function load(model) {
  const spec = MODELS[model];
  if (!spec?.repo) return Promise.resolve(null);
  if (!pipes.has(model)) {
    const pending = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      if (cacheDir) env.cacheDir = cacheDir;
      return pipeline('feature-extraction', spec.repo, {
        dtype: 'q8',
        session_options: { intraOpNumThreads: 1 },
        progress_callback: (p) => {
          if (p?.status === 'progress' && p.file && p.total) {
            process.send({ type: 'progress', repo: spec.repo, file: p.file, loaded: p.loaded || 0, total: p.total });
          }
        },
      });
    })();
    pipes.set(model, pending);
    pending.catch(() => pipes.delete(model));
  }
  return pipes.get(model);
}

const tick = () => new Promise((r) => setImmediate(r));

/* Unit vectors for texts, with the model's passage or query prefix, sixteen
   at a time with a yield between, so nothing else waits long. */
async function embed(model, texts, { query = false } = {}) {
  if (model === 'fake') return S.fakeEmbed(texts);
  const spec = MODELS[model];
  const pipe = await load(model);
  if (!pipe) throw new Error(`no model ${model}`);
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const part = texts.slice(i, i + BATCH).map((t) => `${query ? spec.query : spec.passage}${t}`);
    const res = await pipe(part, { pooling: spec.pooling, normalize: true });
    const rows = res.tolist();
    for (const r of rows) out.push(Float32Array.from(r));
    await tick();
  }
  return out;
}

// ------------------------------------------------------------ indexes

const indexes = new Map();
function indexOf(root, teammate, model) {
  const key = `${root}\0${teammate}\0${model || ''}`;
  if (!indexes.has(key)) indexes.set(key, S.openIndex({ root, teammate, model: model || null }));
  return indexes.get(key);
}

// Note vectors by a hash of their text, so a note is embedded once.
const noteVecs = new Map();
const hash = (t) => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16);

async function searchNotes(model, notes, query, qvec, limit) {
  if (!notes?.length || !query) return [];
  const idx = X.memoryIndex(notes.map((n) => ({ id: n.id, text: n.text })));
  const bm = idx.search(query, 50).map((h) => h.id);
  let lists = [bm];
  if (qvec && model) {
    const need = notes.filter((n) => !noteVecs.has(`${model}:${hash(n.text)}`));
    if (need.length) {
      const vs = await embed(model, need.map((n) => n.text));
      need.forEach((n, i) => noteVecs.set(`${model}:${hash(n.text)}`, vs[i]));
    }
    const scored = notes.map((n) => {
      const v = noteVecs.get(`${model}:${hash(n.text)}`);
      let s = 0;
      for (let i = 0; i < v.length; i++) s += v[i] * qvec[i];
      return [n.id, s];
    }).sort((a, b) => b[1] - a[1]);
    const floor = scored.length ? Math.max(0.05, scored[0][1] * 0.8) : 0;
    lists = [bm, scored.filter(([, s]) => s >= floor).slice(0, 50).map(([id]) => id)];
  }
  const byId = new Map(notes.map((n) => [n.id, n]));
  return X.rrf(lists).slice(0, limit).map(({ id, score }) => ({ ...byId.get(id), score }));
}

async function search(msg) {
  const { root, teammate, model, query = '', heads = [], keepFrom = null, since = null, until = null, limit = 8, notes = [], noteLimit = 3, chatsOnly = false, notesOnly = false } = msg;
  // `embedWith` is the model to embed the query with, or null for keyword
  // only: a model not loaded yet is never downloaded for a search.
  const embedWith = msg.embedWith === undefined ? model : msg.embedWith;
  const qvec = query && embedWith ? (await embed(embedWith, [query], { query: true }))[0] : null;
  const sinceMs = since ? Date.parse(`${since}T00:00:00`) : 0;
  const untilMs = until ? Date.parse(`${until}T23:59:59`) : Infinity;
  const keep = (head, turn, at) => {
    if (keepFrom && keepFrom.head === head && turn >= keepFrom.turn) return false;
    if (at && (at < sinceMs || at > untilMs)) return false;
    return true;
  };
  let hits = { hits: [], total: 0, complete: true };
  if (!notesOnly && query) {
    hits = indexOf(root, teammate, model).search({ query, qvec, heads, keep, limit });
  }
  const noteHits = chatsOnly ? [] : await searchNotes(embedWith, notes, query, qvec, noteLimit);
  return { hits: hits.hits, total: hits.total, complete: hits.complete, notes: noteHits };
}

// ------------------------------------------------------------ indexing

let indexing = null;

/* One pass of the holder's indexer over every teammate it is handed: the
   tail of each mirror into a new segment (keywords at once, vectors with
   them when the model is ready), then vectors for older segments, then a
   merge when small segments have piled up. */
async function index({ root, teammates = [], model = null, embed: withVectors = true }) {
  if (indexing) return indexing;
  indexing = (async () => {
    const out = {};
    for (const t of teammates) {
      const ix = indexOf(root, t.id, model);
      const vec = withVectors && model ? (texts) => embed(model, texts) : null;
      let added = 0;
      for (let round = 0; round < 50; round++) {
        // Keywords first, so a backfilled chat is searchable within seconds.
        const res = await ix.indexTail(t.heads, { embed: null, maxDocs: 2000 });
        added += res.added || 0;
        process.send({ type: 'indexing', teammate: t.id, ...ix.stats() });
        if (!res.added) break;
        await tick();
      }
      if (vec) {
        for (let round = 0; round < 1000; round++) {
          let more;
          try { more = await ix.fillVectors({ embed: vec, batch: BATCH, pause: tick }); } catch (e) {
            process.send({ type: 'indexing', teammate: t.id, error: e?.message || String(e), ...ix.stats() });
            break;
          }
          process.send({ type: 'indexing', teammate: t.id, ...ix.stats() });
          if (!more) break;
        }
      }
      ix.merge();
      out[t.id] = { added, ...ix.stats() };
    }
    return out;
  })().finally(() => { indexing = null; });
  return indexing;
}

// ------------------------------------------------------------ messages

let idle = null;
function stillHere() {
  clearTimeout(idle);
  idle = setTimeout(() => { if (!indexing) process.exit(0); else stillHere(); }, IDLE_MS);
}
stillHere();

process.on('message', async (msg) => {
  const { id, type } = msg || {};
  stillHere();
  if (msg?.cacheDir) cacheDir = msg.cacheDir;
  try {
    if (type === 'embed') {
      const vectors = await embed(msg.model, msg.texts || [], { query: !!msg.query });
      process.send({ id, ok: true, vectors });
    } else if (type === 'warm') {
      await load(msg.model);
      process.send({ id, ok: true });
    } else if (type === 'search') {
      process.send({ id, ok: true, ...(await search(msg)) });
    } else if (type === 'index') {
      process.send({ id, ok: true, result: await index(msg) });
    } else if (type === 'stats') {
      const ix = indexOf(msg.root, msg.teammate, msg.model);
      process.send({ id, ok: true, stats: ix.stats(), indexedTo: msg.head ? ix.indexedTo(msg.head) : null });
    } else if (type === 'merge') {
      process.send({ id, ok: true, merged: indexOf(msg.root, msg.teammate, msg.model).merge({ force: !!msg.force }) });
    } else if (type === 'wipe') {
      for (const [k, ix] of indexes) if (k.startsWith(`${msg.root}\0${msg.teammate}\0`)) { ix.wipe(); indexes.delete(k); }
      process.send({ id, ok: true });
    } else {
      process.send({ id, ok: false, reason: `unknown message ${type}` });
    }
  } catch (e) {
    process.send({ id, ok: false, reason: e?.message || String(e) });
  }
});

// Main went away: nothing is left to answer.
process.on('disconnect', () => process.exit(0));

// Below normal, so typing and streaming never compete with it.
try { os.setPriority(0, os.constants.priority.PRIORITY_LOW ?? 19); } catch {}

