/* Recall's sizes and latencies (spec 05b, sections 2.9 and 3.8), measured on
   synthetic history at the spec's heavy volume: one teammate, two years,
   40 turns a day, an average mirrored turn of about 2.5 KB (1 KB of
   dialogue, 1.5 KB of trimmed tool output). Uses the fake embedder, so the
   query-embedding time is not the real model's; everything else (the
   mirror, chunking, the segments, BM25, cosine over int8 vectors, snippets)
   is the real code.

   node scripts/recall-bench.mjs [--turns 29200] */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const src = (mod) => require(path.join(ROOT, 'src', mod));
const R = src('shared/recall-record.js');
const S = src('main/recall/segments.js');
const F = src('main/recall/files.js');
const { createMirror } = src('main/recall/mirror.js');

const arg = (name, d) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};
const TURNS = arg('--turns', 29200);
const PER_CHAT = 40;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-recall-bench-'));
const root = path.join(home, 'teammates');
const mate = { id: 'tm_bench0001', name: 'Ada', provider: 'claude', history: true };
const teammates = { list: () => [mate], get: () => mate };

// A deterministic generator, so two runs measure the same history.
let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const WORDS = [];
for (let i = 0; i < 6000; i++) {
  let w = '';
  const n = 3 + Math.floor(rnd() * 7);
  for (let k = 0; k < n; k++) w += 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rnd() * 26)];
  WORDS.push(w);
}
const IDENTS = Array.from({ length: 800 }, () => `src/${pick(WORDS)}/${pick(WORDS)}${pick(['Store', 'View', 'Agent', 'Check'])}.js`);
const sentence = (n) => Array.from({ length: n }, () => (rnd() < 0.08 ? pick(IDENTS) : pick(WORDS))).join(' ');
const text = (chars) => {
  let s = '';
  while (s.length < chars) s += `${sentence(8 + Math.floor(rnd() * 10))}. `;
  return s.slice(0, chars);
};

const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;
const now = () => process.hrtime.bigint();
const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
const dirBytes = (d) => {
  let n = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    n += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return n;
};

// ------------------------------------------------------------ the mirror

const mirror = createMirror({ root, teammates, on: () => true });
const start = Date.UTC(2024, 11, 6);
let t0 = now();
let made = 0;
for (let c = 0; made < TURNS; c++) {
  const head = `sess-bench-${String(c).padStart(6, '0')}`;
  const turns = [];
  for (let k = 0; k < PER_CHAT && made < TURNS; k++, made++) {
    const at = start + made * 30 * 60 * 1000 * (730 * 48 / TURNS);
    const recs = [
      { v: 1, chat: head, session: head, provider: 'claude', teammate: mate.id, at, role: 'person', text: text(250 + Math.floor(rnd() * 200)) },
      { v: 1, chat: head, session: head, provider: 'claude', teammate: mate.id, at, role: 'assistant', text: text(450 + Math.floor(rnd() * 300)) },
    ];
    // About 1.5 KB of trimmed tool output a turn, in one to three calls.
    const calls = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < calls; j++) {
      recs.push({
        v: 1, chat: head, session: head, provider: 'claude', teammate: mate.id, at, role: 'tool', text: '',
        tool: { name: pick(['Bash', 'Read', 'Edit', 'Grep']), input: JSON.stringify({ file_path: pick(IDENTS) }), output: text(Math.floor(1350 / calls)), status: 'done' },
      });
    }
    turns.push(recs);
  }
  mirror.append(mate.id, head, turns, { provider: 'claude', dir: '/tmp/bench' });
}
const writeMs = ms(t0);
const hist = F.historyDir(root, mate.id);
const mirrorBytes = dirBytes(F.chatsDir(root, mate.id));
let gzBytes = 0;
for (const f of fs.readdirSync(F.chatsDir(root, mate.id))) gzBytes += zlib.gzipSync(fs.readFileSync(path.join(F.chatsDir(root, mate.id), f))).length;
const heads = mirror.chats(mate.id).map((c) => c.head);

// ------------------------------------------------------------ the index

const ix = S.openIndex({ root, teammate: mate.id, model: 'fake' });
t0 = now();
let chunks = 0;
for (;;) {
  const r = await ix.indexTail(heads, { maxDocs: 2000 });
  if (!r.added) break;
  chunks += r.added;
}
const keywordMs = ms(t0);
t0 = now();
let embedMs = 0;
const embed = async (texts) => { const e0 = now(); const v = S.fakeEmbed(texts); embedMs += ms(e0); return v; };
while (await ix.fillVectors({ embed, batch: 16 }));
const vectorMs = ms(t0);
t0 = now();
while (ix.merge());
const mergeMs = ms(t0);
const st = ix.stats();
const idxDir = F.indexDir(root, mate.id);
let vecBytes = 0;
let binBytes = 0;
for (const f of fs.readdirSync(idxDir)) {
  const size = fs.statSync(path.join(idxDir, f)).size;
  if (f.endsWith('.vec')) vecBytes += size;
  if (f.endsWith('.bin')) binBytes += size;
}

// ------------------------------------------------------------ search

const queries = Array.from({ length: 20 }, () => `${pick(WORDS)} ${pick(WORDS)} ${pick(IDENTS).split('/').pop()}`);
t0 = now();
const cold = S.openIndex({ root, teammate: mate.id, model: 'fake' });
cold.search({ query: queries[0], qvec: S.fakeEmbed([queries[0]])[0], heads, limit: 8 });
const coldMs = ms(t0);

const time = (fn) => {
  const out = [];
  for (const q of queries) { const t = now(); fn(q); out.push(ms(t)); }
  out.sort((a, b) => a - b);
  return { median: out[Math.floor(out.length / 2)], p95: out[Math.floor(out.length * 0.95)] };
};
const qEmbed = time((q) => S.fakeEmbed([q]));
const bm25Only = time((q) => cold.search({ query: q, heads, limit: 8 }));
const both = time((q) => cold.search({ query: q, qvec: S.fakeEmbed([q])[0], heads, limit: 8 }));
// Cosine alone, over every vector file.
const vecFiles = fs.readdirSync(idxDir).filter((f) => f.endsWith('.vec')).map((f) => fs.readFileSync(path.join(idxDir, f)));
const cosine = time((q) => { const v = S.fakeEmbed([q])[0]; for (const b of vecFiles) S.cosineAll(b, v, b.length / S.VEC_BYTES); });
// Snippets: eight hits' chunk text read back from the mirror by offset.
const hits = cold.search({ query: queries[1], heads, limit: 8 }).hits;
const snip = time(() => { for (const h of hits) cold.docText(h); });

const totalBytes = dirBytes(hist);
const out = {
  turns: TURNS,
  chats: heads.length,
  chunks: st.chunks,
  chunksPerTurn: +(st.chunks / TURNS).toFixed(2),
  mirror: mb(mirrorBytes),
  mirrorGzipped: mb(gzBytes),
  avgTurnBytes: Math.round(mirrorBytes / TURNS),
  vectors: mb(vecBytes),
  keywordIndex: mb(binBytes),
  totalOnDisk: mb(totalBytes),
  totalWithMirrorGzipped: mb(totalBytes - mirrorBytes + gzBytes),
  writeMirrorMs: Math.round(writeMs),
  indexKeywordsMs: Math.round(keywordMs),
  fillVectorsMs: Math.round(vectorMs),
  ofWhichFakeEmbeddingMs: Math.round(embedMs),
  mergeMs: Math.round(mergeMs),
  segmentsAfterMerge: ix.stats().segments,
  coldFirstSearchMs: Math.round(coldMs),
  warm: {
    queryEmbedFakeMs: +qEmbed.median.toFixed(2),
    cosineMs: +cosine.median.toFixed(1),
    bm25SearchMs: +bm25Only.median.toFixed(1),
    snippetsMs: +snip.median.toFixed(1),
    fullSearchMedianMs: +both.median.toFixed(1),
    fullSearchP95Ms: +both.p95.toFixed(1),
  },
  node: process.version,
};
console.log(JSON.stringify(out, null, 2));
fs.rmSync(home, { recursive: true, force: true });
