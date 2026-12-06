'use strict';
/* The search index of one teammate's history (phase 5b, section 3): a small
   inverted index of our own in immutable segments, plus flat int8 vector
   files, all in history/index/. Pure Node and synchronous file access, so
   the worker runs it and scripts/recall-check.mjs holds it without an app.

   Why our own and not SQLite: Electron 33's Node has no node:sqlite, and
   better-sqlite3 is not N-API, so it would have to be rebuilt for every
   Electron ABI and cross-built for the Windows installer. minisearch keeps
   the whole index in memory and rewrites it as one blob. This is about 400
   lines, appends as new segments and merges in the background. It is
   derived from the mirror and can be rebuilt at any time, so moving to
   SQLite's FTS5 later costs one rebuild and no migration.

   manifest.json   version, model and dims, the segments in order, per chat
                   the bytes of each mirror file already indexed, tombstones.
                   Swapped by write-temp-and-rename.
   seg-<n>.bin     header, a doc table, a sorted term dictionary with
                   offsets into varint postings (doc delta, term frequency).
   seg-<n>.vec     per doc 384 int8 values and one float32 scale.

   Brute-force cosine over flat vectors is enough at this scale: 52,600
   chunks × 384 dimensions is about 20 million multiply-adds. */
const fs = require('fs');
const path = require('path');

const R = require('../../shared/recall-record');
const X = require('../../shared/recall-text');
const F = require('./files');

// 2: the history and memory tools' own calls left out of chunk text
// (recall-record indexedRecord), so an index built before is built again.
const VERSION = 2;
const DIMS = 384;
const VEC_BYTES = DIMS + 4;
const MAGIC = 0x31535243; // 'CRS1'
const SMALL = 5000;       // docs in a segment that counts as small
const MERGE_AT = 8;       // small segments that make a merge
const TOP = 50;

// ------------------------------------------------------------ varints

function putVar(arr, n) {
  while (n >= 0x80) { arr.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  arr.push(n);
}

function getVar(buf, pos) {
  let n = 0;
  let mul = 1;
  for (;;) {
    const b = buf[pos.i++];
    n += (b & 0x7f) * mul;
    if (b < 0x80) return n;
    mul *= 128;
  }
}

// ------------------------------------------------------------ writing a segment

const KIND = { talk: 0, tools: 1 };
const FILE = { pre: 0, live: 1 };

/* A segment from docs: { chat (head), turn, first, last, at, kind, file,
   off, tokens }. Answers the bytes of seg-<n>.bin. */
function encodeSegment(docs) {
  const chats = [...new Set(docs.map((d) => d.chat))];
  const chatIdx = new Map(chats.map((c, i) => [c, i]));
  const n = docs.length;
  const table = {
    chat: new Uint32Array(n), turn: new Uint32Array(n), first: new Uint16Array(n), last: new Uint16Array(n),
    at: new Uint32Array(n), len: new Uint16Array(n), kind: new Uint8Array(n), file: new Uint8Array(n), off: new Float64Array(n),
  };
  const postings = new Map();
  let total = 0;
  docs.forEach((d, i) => {
    table.chat[i] = chatIdx.get(d.chat);
    table.turn[i] = d.turn;
    table.first[i] = Math.min(65535, d.first);
    table.last[i] = Math.min(65535, d.last);
    table.at[i] = Math.floor((d.at || 0) / 1000);
    const toks = d.tokens || X.tokenize(d.text || '');
    table.len[i] = Math.min(65535, toks.length);
    total += toks.length;
    table.kind[i] = KIND[d.kind] ?? 0;
    table.file[i] = FILE[d.file] ?? 1;
    table.off[i] = d.off || 0;
    for (const [t, tf] of X.termCounts(toks)) {
      if (!postings.has(t)) postings.set(t, []);
      postings.get(t).push(i, tf);
    }
  });
  const terms = [...postings.keys()].sort();
  const offsets = new Uint32Array(terms.length + 1);
  const df = new Uint32Array(terms.length);
  const bytes = [];
  terms.forEach((t, k) => {
    offsets[k] = bytes.length;
    const p = postings.get(t);
    df[k] = p.length / 2;
    let prev = 0;
    for (let j = 0; j < p.length; j += 2) {
      putVar(bytes, p[j] - prev);
      putVar(bytes, p[j + 1]);
      prev = p[j];
    }
  });
  offsets[terms.length] = bytes.length;
  const header = Buffer.from(JSON.stringify({ v: VERSION, docs: n, terms: terms.length, total, chats }), 'utf8');
  const termBlob = Buffer.from(terms.join('\n'), 'utf8');
  const parts = [
    Buffer.from(table.chat.buffer), Buffer.from(table.turn.buffer), Buffer.from(table.first.buffer), Buffer.from(table.last.buffer),
    Buffer.from(table.at.buffer), Buffer.from(table.len.buffer), Buffer.from(table.kind.buffer), Buffer.from(table.file.buffer),
    Buffer.from(table.off.buffer), Buffer.from(df.buffer), Buffer.from(offsets.buffer), termBlob, Buffer.from(bytes),
  ];
  const lens = parts.map((p) => p.length);
  const head = Buffer.alloc(12 + 4 * lens.length);
  head.writeUInt32LE(MAGIC, 0);
  head.writeUInt32LE(header.length, 4);
  head.writeUInt32LE(lens.length, 8);
  lens.forEach((l, i) => head.writeUInt32LE(l, 12 + 4 * i));
  // Typed arrays need their own alignment when read back, so each part is
  // copied out on read rather than viewed in place.
  return Buffer.concat([head, header, ...parts]);
}

function decodeSegment(buf) {
  if (!buf || buf.length < 12 || buf.readUInt32LE(0) !== MAGIC) return null;
  const hlen = buf.readUInt32LE(4);
  const count = buf.readUInt32LE(8);
  const lens = Array.from({ length: count }, (_, i) => buf.readUInt32LE(12 + 4 * i));
  let pos = 12 + 4 * count;
  const header = JSON.parse(buf.subarray(pos, pos + hlen).toString('utf8'));
  pos += hlen;
  const part = (i) => {
    const start = pos + lens.slice(0, i).reduce((a, b) => a + b, 0);
    return buf.subarray(start, start + lens[i]);
  };
  const typed = (i, T) => { const b = Buffer.from(part(i)); return new T(b.buffer, b.byteOffset, b.length / T.BYTES_PER_ELEMENT); };
  const termBlob = part(11).toString('utf8');
  const terms = header.terms ? termBlob.split('\n') : [];
  return {
    header,
    chats: header.chats,
    n: header.docs,
    total: header.total,
    chat: typed(0, Uint32Array), turn: typed(1, Uint32Array), first: typed(2, Uint16Array), last: typed(3, Uint16Array),
    at: typed(4, Uint32Array), len: typed(5, Uint16Array), kind: typed(6, Uint8Array), file: typed(7, Uint8Array),
    off: typed(8, Float64Array), df: typed(9, Uint32Array), offsets: typed(10, Uint32Array),
    terms,
    termIndex: null,
    postings: Buffer.from(part(12)),
  };
}

// The postings of one term in a decoded segment, as [doc, tf, doc, tf, ...].
function postingsOf(seg, term) {
  if (seg.memory) return seg.map.get(term) || null;
  if (!seg.termIndex) seg.termIndex = new Map(seg.terms.map((t, k) => [t, k]));
  const k = seg.termIndex.get(term);
  if (k === undefined) return null;
  const out = [];
  const pos = { i: seg.offsets[k] };
  const end = seg.offsets[k + 1];
  let doc = 0;
  while (pos.i < end) {
    doc += getVar(seg.postings, pos);
    out.push(doc, getVar(seg.postings, pos));
  }
  return out;
}

// ------------------------------------------------------------ vectors

/* A unit vector as 384 int8 values and the float32 scale that brings them
   back: a quarter of the size, and cosine stays within a percent or so. */
function quantize(vec, into, at) {
  let max = 0;
  for (let i = 0; i < DIMS; i++) max = Math.max(max, Math.abs(vec[i] || 0));
  const scale = max / 127 || 1e-9;
  for (let i = 0; i < DIMS; i++) into.writeInt8(Math.max(-127, Math.min(127, Math.round((vec[i] || 0) / scale))), at + i);
  into.writeFloatLE(scale, at + DIMS);
}

function encodeVectors(vecs) {
  const buf = Buffer.alloc(vecs.length * VEC_BYTES);
  vecs.forEach((v, i) => quantize(v, buf, i * VEC_BYTES));
  return buf;
}

// Cosine of a unit query against every doc of a vector file: one pass.
function cosineAll(buf, q, n) {
  const out = new Float32Array(n);
  const view = new Int8Array(buf.buffer, buf.byteOffset, buf.length);
  for (let d = 0; d < n; d++) {
    const base = d * VEC_BYTES;
    let s = 0;
    for (let i = 0; i < DIMS; i++) s += q[i] * view[base + i];
    out[d] = s * buf.readFloatLE(base + DIMS);
  }
  return out;
}

// ------------------------------------------------------------ the fake embedder

/* CONN_RECALL_EMBED=fake: a deterministic hashing embedder, 384 dimensions,
   no download, so tests drive the whole pipeline offline. Words that share a
   token land on the same dimensions, so a keyword query is near its passage;
   a paraphrase is not, which is the real model's job. */
function fakeEmbed(texts) {
  return texts.map((t) => {
    const v = new Float32Array(DIMS);
    for (const tok of X.tokenize(t)) {
      let h = 2166136261;
      for (let i = 0; i < tok.length; i++) { h ^= tok.charCodeAt(i); h = Math.imul(h, 16777619); }
      v[(h >>> 0) % DIMS] += (h & 0x100) ? 1 : -1;
    }
    let norm = 0;
    for (let i = 0; i < DIMS; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < DIMS; i++) v[i] /= norm;
    return v;
  });
}

// ------------------------------------------------------------ one teammate's index

function emptyManifest(model) {
  return { v: VERSION, model: model || null, dims: DIMS, segments: [], offsets: {}, tombstones: [], next: 1 };
}

/* One teammate's index, for reading (every process) and, in the process
   holding recall.lock, writing. `model` is the embedding model's id or null
   for keyword only. Nothing is cached across a manifest change: a reader
   reloads when the manifest's mtime moves. */
function openIndex({ root, teammate, model = null }) {
  const dir = F.indexDir(root, teammate);
  const manifestFile = path.join(dir, 'manifest.json');
  let manifest = null;
  let mtime = 0;
  const segs = new Map(); // n -> decoded segment
  const vecs = new Map(); // `${n}:${model}` -> Buffer
  const files = new Map(); // `${head}:${kind}` -> { size, buf }

  function load() {
    let st = null;
    try { st = fs.statSync(manifestFile); } catch {}
    if (!st) { manifest = emptyManifest(model); mtime = 0; return manifest; }
    if (manifest && st.mtimeMs === mtime) return manifest;
    const m = F.readJson(manifestFile);
    manifest = m && m.v === VERSION ? m : emptyManifest(model);
    mtime = st.mtimeMs;
    const live = new Set(manifest.segments.map((s) => s.n));
    for (const n of segs.keys()) if (!live.has(n)) segs.delete(n);
    return manifest;
  }

  function segment(n) {
    if (!segs.has(n)) {
      let buf = null;
      try { buf = fs.readFileSync(path.join(dir, `seg-${n}.bin`)); } catch {}
      const s = decodeSegment(buf);
      if (!s) return null;
      segs.set(n, s);
    }
    return segs.get(n);
  }

  function vectors(entry) {
    if (!entry.vec || entry.vec !== manifest.model) return null;
    const key = `${entry.n}:${entry.vec}`;
    if (!vecs.has(key)) {
      try { vecs.set(key, fs.readFileSync(path.join(dir, `seg-${entry.n}.vec`))); } catch { return null; }
    }
    return vecs.get(key);
  }

  function saveManifest() {
    if (!F.ensurePrivate(F.historyDir(root, teammate)) || !F.ensurePrivate(dir)) return false;
    const ok = F.writeAtomic(manifestFile, JSON.stringify(manifest));
    try { mtime = fs.statSync(manifestFile).mtimeMs; } catch {}
    return ok;
  }

  // ---------------------------------------------------------- reading the mirror

  function fileBuf(head, kind) {
    const file = kind === 'pre' ? F.preFile(root, teammate, head) : F.liveFile(root, teammate, head);
    let size = -1;
    try { size = fs.statSync(file).size; } catch {
      try { size = -fs.statSync(`${file}.gz`).size - 1; } catch {}
    }
    const key = `${head}:${kind}`;
    const had = files.get(key);
    if (had && had.size === size) return had.buf;
    const buf = F.readBytes(file);
    files.set(key, { size, buf });
    if (files.size > 64) files.delete(files.keys().next().value);
    return buf;
  }

  // The records of one turn, read from the byte offset of its first record.
  function turnAt(head, kind, off, turn) {
    const buf = fileBuf(head, kind);
    if (!buf) return [];
    const out = [];
    let start = off;
    while (start < buf.length) {
      const nl = buf.indexOf(10, start);
      if (nl < 0) break;
      try {
        const r = JSON.parse(buf.subarray(start, nl).toString('utf8'));
        if (r.turn !== turn) break;
        out.push(r);
      } catch { break; }
      start = nl + 1;
    }
    return out;
  }

  // A doc's chunk text, derived again from its turn: chunks are a pure
  // function of the records, so nothing but the offset needs keeping.
  function docText(d) {
    const recs = turnAt(d.chat, d.file, d.off, d.turn);
    const chunk = R.chunksOf(recs).find((c) => c.first === d.first && c.last === d.last) || R.chunksOf(recs)[0];
    return chunk?.text || '';
  }

  // ---------------------------------------------------------- the tail

  /* Chunks of whatever the mirror has past the manifest's offsets: the last
     minute or two, scored in place so a turn is findable as soon as it is
     mirrored. `heads` limits it to chats in chats.json. */
  function tail(heads) {
    load();
    const docs = [];
    const ends = {};
    for (const head of heads) {
      if (manifest.tombstones.includes(head)) continue;
      const done = manifest.offsets[head] || { pre: 0, live: 0 };
      for (const kind of ['pre', 'live']) {
        const from = done[kind] || 0;
        // Only the size is looked at for a file read to its end, which is
        // nearly every one: reading them all on every search would cost more
        // than the search. A gzipped chat was indexed whole before it was
        // packed, and unpacked again before anything is appended.
        let size = -1;
        try { size = fs.statSync(kind === 'pre' ? F.preFile(root, teammate, head) : F.liveFile(root, teammate, head)).size; } catch {}
        if (size < 0) continue;
        if (from >= size) { (ends[head] ||= { ...done })[kind] = from; continue; }
        const buf = fileBuf(head, kind);
        if (!buf) continue;
        const { records, end } = F.parseRecords(buf, from);
        (ends[head] ||= { ...done })[kind] = end;
        const firstOff = new Map();
        for (const r of records) if (!firstOff.has(r.turn)) firstOff.set(r.turn, r._off);
        for (const c of R.chunksOf(records)) {
          docs.push({ chat: head, turn: c.turn, first: c.first, last: c.last, at: c.at, kind: c.kind, file: kind, off: firstOff.get(c.turn) || 0, text: c.text });
        }
      }
    }
    return { docs, ends };
  }

  // ---------------------------------------------------------- writing (holder only)

  /* What the mirror has past the manifest, written as a new segment, with
     vectors when `embed` is given and they could all be made. Answers the
     docs it added. */
  async function indexTail(heads, { embed = null, maxDocs = 2000 } = {}) {
    load();
    const known = new Set(heads);
    // Chats gone from chats.json are tombstoned; a merge drops their docs.
    const indexed = new Set(Object.keys(manifest.offsets));
    let changed = false;
    for (const h of indexed) {
      if (!known.has(h) && !manifest.tombstones.includes(h)) { manifest.tombstones.push(h); delete manifest.offsets[h]; changed = true; }
    }
    // A chat deleted and then mirrored again under the same head starts over.
    for (const h of heads) {
      const i = manifest.tombstones.indexOf(h);
      if (i >= 0 && !manifest.offsets[h]) { /* stays tombstoned until a merge drops old docs */ }
    }
    const { docs, ends } = tail(heads.filter((h) => !manifest.tombstones.includes(h)));
    let take = docs;
    let endsKept = ends;
    if (docs.length > maxDocs) {
      // Whole chats only, so an offset never falls inside a chat's docs.
      take = [];
      endsKept = {};
      for (const head of Object.keys(ends)) {
        const mine = docs.filter((d) => d.chat === head);
        if (take.length && take.length + mine.length > maxDocs) break;
        take.push(...mine);
        endsKept[head] = ends[head];
      }
    }
    if (!take.length) {
      for (const [h, e] of Object.entries(endsKept)) manifest.offsets[h] = e;
      if (changed || Object.keys(endsKept).length) saveManifest();
      return { added: 0 };
    }
    const n = manifest.next++;
    F.ensurePrivate(F.historyDir(root, teammate));
    F.ensurePrivate(dir);
    fs.writeFileSync(path.join(dir, `seg-${n}.bin`), encodeSegment(take), { mode: 0o600 });
    let vec = null;
    if (embed && model) {
      try {
        const out = await embed(take.map((d) => d.text));
        if (out && out.length === take.length) {
          fs.writeFileSync(path.join(dir, `seg-${n}.vec`), encodeVectors(out), { mode: 0o600 });
          vec = model;
        }
      } catch {}
    }
    manifest.segments.push({ n, docs: take.length, vec });
    // Keyword only leaves the model the vectors were made with in place, so
    // turning meaning back on finds them still good.
    if (model) manifest.model = model;
    for (const [h, e] of Object.entries(endsKept)) manifest.offsets[h] = e;
    saveManifest();
    return { added: take.length, segment: n };
  }

  /* Vectors for segments that lack them for the current model (the model
     arrived after the keywords, or changed), one segment per call, in
     batches through `embed`. Answers whether any were made. */
  async function fillVectors({ embed, batch = 16, pause = async () => {} } = {}) {
    load();
    if (!model || !embed) return false;
    manifest.model = model;
    const entry = manifest.segments.find((s) => s.vec !== model);
    if (!entry) return false;
    const seg = segment(entry.n);
    if (!seg) return false;
    const out = [];
    for (let i = 0; i < seg.n; i += batch) {
      const texts = [];
      for (let d = i; d < Math.min(seg.n, i + batch); d++) {
        texts.push(docText({ chat: seg.chats[seg.chat[d]], turn: seg.turn[d], first: seg.first[d], last: seg.last[d], file: seg.file[d] === 0 ? 'pre' : 'live', off: seg.off[d] }));
      }
      out.push(...await embed(texts));
      await pause();
    }
    fs.writeFileSync(path.join(dir, `seg-${entry.n}.vec`), encodeVectors(out), { mode: 0o600 });
    load();
    const now = manifest.segments.find((s) => s.n === entry.n);
    if (now) { now.vec = model; saveManifest(); }
    return true;
  }

  /* More than eight small segments become one, tiered: only small ones are
     merged, and tombstoned chats' docs are dropped on the way. */
  function merge({ force = false } = {}) {
    load();
    const small = manifest.segments.filter((s) => s.docs < SMALL);
    if (!force && small.length <= MERGE_AT) return false;
    const pick = force ? manifest.segments : small;
    if (pick.length < 2 && !(force && manifest.tombstones.length)) return false;
    const dead = new Set(manifest.tombstones);
    const docs = [];
    const vecParts = [];
    let allVec = true;
    for (const entry of pick) {
      const seg = segment(entry.n);
      if (!seg) continue;
      const vbuf = vectors(entry);
      if (!vbuf) allVec = false;
      const remap = new Int32Array(seg.n).fill(-1);
      for (let d = 0; d < seg.n; d++) {
        const chat = seg.chats[seg.chat[d]];
        if (dead.has(chat)) continue;
        remap[d] = docs.length;
        docs.push({ chat, turn: seg.turn[d], first: seg.first[d], last: seg.last[d], at: seg.at[d] * 1000, kind: seg.kind[d] ? 'tools' : 'talk', file: seg.file[d] ? 'live' : 'pre', off: seg.off[d], tokens: [] });
        if (vbuf) vecParts.push(vbuf.subarray(d * VEC_BYTES, (d + 1) * VEC_BYTES));
      }
      // Term counts back out of the postings, so nothing is re-read.
      for (const term of seg.terms) {
        const p = postingsOf(seg, term);
        for (let j = 0; j < p.length; j += 2) {
          const to = remap[p[j]];
          if (to < 0) continue;
          for (let k = 0; k < p[j + 1]; k++) docs[to].tokens.push(term);
        }
      }
    }
    const n = manifest.next++;
    fs.writeFileSync(path.join(dir, `seg-${n}.bin`), encodeSegment(docs), { mode: 0o600 });
    let vec = null;
    if (allVec && vecParts.length === docs.length && docs.length) {
      fs.writeFileSync(path.join(dir, `seg-${n}.vec`), Buffer.concat(vecParts), { mode: 0o600 });
      vec = manifest.model;
    }
    const gone = new Set(pick.map((s) => s.n));
    const at = manifest.segments.findIndex((s) => gone.has(s.n));
    manifest.segments = manifest.segments.filter((s) => !gone.has(s.n));
    if (docs.length) manifest.segments.splice(Math.max(0, at), 0, { n, docs: docs.length, vec });
    else try { fs.unlinkSync(path.join(dir, `seg-${n}.bin`)); } catch {}
    // Tombstones whose docs are all gone now can go too.
    if (force || pick.length === manifest.segments.length + (docs.length ? 0 : 1)) manifest.tombstones = [];
    else {
      const still = new Set();
      for (const entry of manifest.segments) {
        const seg = segment(entry.n);
        if (seg) for (const c of seg.chats) still.add(c);
      }
      manifest.tombstones = manifest.tombstones.filter((h) => still.has(h));
    }
    saveManifest();
    for (const g of gone) {
      try { fs.unlinkSync(path.join(dir, `seg-${g}.bin`)); } catch {}
      try { fs.unlinkSync(path.join(dir, `seg-${g}.vec`)); } catch {}
      segs.delete(g);
    }
    return true;
  }

  function wipe() {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    manifest = emptyManifest(model);
    mtime = 0;
    segs.clear();
    vecs.clear();
  }

  // ---------------------------------------------------------- searching

  /* The best chunks for a query: BM25 over every segment and the tail, and,
     when `qvec` is given, cosine over every vector file, merged by
     reciprocal rank fusion, then recency and spread. `keep(head, turn)`
     filters (a deleted chat, the calling chat's current stretch, dates). */
  function search({ query = '', qvec = null, heads = [], keep = () => true, limit = TOP, now = Date.now() } = {}) {
    load();
    const dead = new Set(manifest.tombstones);
    const known = new Set(heads);
    const all = [];
    for (const entry of manifest.segments) {
      const seg = segment(entry.n);
      if (seg) all.push({ seg, vbuf: qvec ? vectors(entry) : null, entry });
    }
    const { docs: tailDocs } = tail(heads);
    const tailSeg = tailDocs.length ? memorySegment(tailDocs) : null;
    const segsAll = tailSeg ? [...all, { seg: tailSeg, vbuf: null, tail: true }] : all;
    const docOf = (s, d) => ({
      chat: s.seg.chats[s.seg.chat[d]], turn: s.seg.turn[d], first: s.seg.first[d], last: s.seg.last[d], at: s.seg.at[d] * 1000,
      kind: s.seg.kind[d] ? 'tools' : 'talk', file: s.seg.file[d] ? 'live' : 'pre', off: s.seg.off[d],
    });
    const ok = (s, d) => {
      const chat = s.seg.chats[s.seg.chat[d]];
      return known.has(chat) && !dead.has(chat) && keep(chat, s.seg.turn[d], s.seg.at[d] * 1000);
    };
    // BM25: corpus statistics across every segment.
    const q = [...new Set(X.tokenize(query))];
    let n = 0;
    let total = 0;
    for (const s of segsAll) { n += s.seg.n; total += s.seg.total; }
    const avg = total / (n || 1);
    // Scores per segment in a typed array, the touched docs listed, and the
    // filter asked once per doc rather than once per term.
    const bmTop = [];
    if (q.length) {
      const lists = q.map((t) => segsAll.map((s) => postingsOf(s.seg, t)));
      const scores = segsAll.map((s) => new Float32Array(s.seg.n));
      const touched = segsAll.map(() => []);
      q.forEach((t, ti) => {
        const df = lists[ti].reduce((sum, p) => sum + (p ? p.length / 2 : 0), 0);
        if (!df) return;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        segsAll.forEach((s, si) => {
          const p = lists[ti][si];
          if (!p) return;
          const sc = scores[si];
          const lens = s.seg.len;
          for (let j = 0; j < p.length; j += 2) {
            const d = p[j];
            const tf = p[j + 1];
            if (!sc[d]) touched[si].push(d);
            sc[d] += idf * ((tf * (X.K1 + 1)) / (tf + X.K1 * (1 - X.B + (X.B * lens[d]) / (avg || 1))));
          }
        });
      });
      const best = [];
      segsAll.forEach((s, si) => {
        const sc = scores[si];
        for (const d of touched[si]) {
          const v = sc[d];
          if (best.length >= TOP && v <= best[best.length - 1][1]) continue;
          if (!ok(s, d)) continue;
          best.push([`${si}:${d}`, v]);
          if (best.length > TOP * 2) { best.sort((a, b) => b[1] - a[1]); best.length = TOP; }
        }
      });
      best.sort((a, b) => b[1] - a[1]);
      for (const [k] of best.slice(0, TOP)) bmTop.push(k);
    }
    // Cosine over every vector file, top 50 kept as it goes.
    let vecTop = [];
    let vectorsUsed = 0;
    if (qvec) {
      const best = [];
      segsAll.forEach((s, si) => {
        if (!s.vbuf) return;
        vectorsUsed += s.seg.n;
        const scores = cosineAll(s.vbuf, qvec, s.seg.n);
        for (let d = 0; d < s.seg.n; d++) {
          const sc = scores[d];
          if (best.length >= TOP && sc <= best[best.length - 1][1]) continue;
          if (!ok(s, d)) continue;
          best.push([`${si}:${d}`, sc]);
          if (best.length > TOP * 2) { best.sort((a, b) => b[1] - a[1]); best.length = TOP; }
        }
      });
      best.sort((a, b) => b[1] - a[1]);
      best.length = Math.min(best.length, TOP);
      // The vector list always has fifty entries, relevant or not; only
      // those near the best one count, so an unrelated turn is not "found".
      const floor = best.length ? Math.max(0.05, best[0][1] * 0.8) : 0;
      vecTop = best.filter(([, sc]) => sc >= floor).map(([k]) => k);
    }
    const fused = X.rrf(qvec && vecTop.length ? [bmTop, vecTop] : [bmTop]);
    const hits = fused.map(({ id, score }) => {
      const [si, d] = id.split(':').map(Number);
      const s = segsAll[si];
      const doc = docOf(s, d);
      return { ...doc, score: X.recency(score, doc.at, now), seg: si, doc: d, tail: !!s.tail, text: s.tail ? s.seg.texts[d] : null };
    }).sort((a, b) => b.score - a.score);
    const spread = X.spread(hits);
    const total2 = spread.length;
    const top = spread.slice(0, limit).map((h) => ({ ...h, text: h.text ?? docText(h) }));
    return {
      hits: top,
      total: total2,
      docs: n,
      vectors: vectorsUsed,
      // Whether every doc had a vector to be compared by meaning.
      complete: !qvec || vectorsUsed >= n - (tailSeg ? tailSeg.n : 0),
    };
  }

  // Counts for the status line and /debug/recall.
  function stats() {
    load();
    let chunks = 0;
    let vectors = 0;
    for (const s of manifest.segments) {
      chunks += s.docs;
      if (s.vec && s.vec === (model || manifest.model)) vectors += s.docs;
    }
    return { chunks, vectors, segments: manifest.segments.length, model: manifest.model, tombstones: manifest.tombstones.length };
  }

  // How far a chat's live file is indexed, in bytes, for the gzip of idle chats.
  const indexedTo = (head) => (load().offsets[head]?.live || 0);

  return { load, tail, indexTail, fillVectors, merge, search, stats, wipe, docText, turnAt, indexedTo, manifest: () => load() };
}

/* Docs held in memory in the shape of a decoded segment, for the tail. */
function memorySegment(docs) {
  const chats = [...new Set(docs.map((d) => d.chat))];
  const idx = new Map(chats.map((c, i) => [c, i]));
  const n = docs.length;
  const seg = {
    chats, n, total: 0,
    chat: new Uint32Array(n), turn: new Uint32Array(n), first: new Uint16Array(n), last: new Uint16Array(n),
    at: new Uint32Array(n), len: new Uint16Array(n), kind: new Uint8Array(n), file: new Uint8Array(n), off: new Float64Array(n),
    texts: docs.map((d) => d.text),
    map: new Map(),
  };
  docs.forEach((d, i) => {
    seg.chat[i] = idx.get(d.chat);
    seg.turn[i] = d.turn;
    seg.first[i] = d.first;
    seg.last[i] = d.last;
    seg.at[i] = Math.floor((d.at || 0) / 1000);
    seg.kind[i] = KIND[d.kind] ?? 0;
    seg.file[i] = FILE[d.file] ?? 1;
    seg.off[i] = d.off || 0;
    const toks = X.tokenize(d.text);
    seg.len[i] = toks.length;
    seg.total += toks.length;
    for (const [t, tf] of X.termCounts(toks)) {
      if (!seg.map.has(t)) seg.map.set(t, []);
      seg.map.get(t).push(i, tf);
    }
  });
  seg.terms = [];
  seg.termIndex = new Map();
  seg.memory = true;
  return seg;
}

module.exports = {
  VERSION, DIMS, VEC_BYTES, encodeSegment, decodeSegment, postingsOf, quantize, encodeVectors, cosineAll, fakeEmbed, openIndex, memorySegment,
};
