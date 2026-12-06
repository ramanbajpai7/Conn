'use strict';
/* Recall's text rules (teammates phase 5b): how a passage is split into
   words, how a search ranks what it finds, and how a hit is shown. Pure and
   shared by the search worker, main and scripts/recall-check.mjs.

   The tokenizer knows code: an identifier is kept whole and also split into
   its parts, so `useAgent.js` is found by "useAgent", "use agent" and
   "agent.js". There is no stemming beyond a folded plural `s`; a short
   English stopword list keeps "the" from ranking. Scripts written without
   spaces (Chinese, Japanese, Thai) are indexed as character pairs. */

const { looksSecret, SECRET_SHAPES } = require('./memory');

const K1 = 1.2;
const B = 0.75;
const RRF_K = 60;
const HALF_LIFE_DAYS = 90;
const MAX_TOKEN = 64;
const DAY = 24 * 60 * 60 * 1000;

const STOP = new Set(('a an and are as at be but by for from has have he her his i if in into is it its me my no not '
  + 'of on or our she so that the their them then there these they this to was we were what when which who will with '
  + 'you your do does did can could would should just about also than too very').split(' '));

// Han, Hiragana, Katakana, Thai, Lao, Khmer, Myanmar: written without spaces.
const UNSPACED = /[぀-ヿ㐀-䶿一-鿿豈-﫿฀-໿က-႟ក-៿]/u;

const plural = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && /^\p{L}+$/u.test(w) ? w.slice(0, -1) : w);

// camelCase and PascalCase parts: useAgentJS -> use, agent, js.
const camelParts = (w) => w.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' ');

/* The words of a text, in order, repeats kept (BM25 counts them). Each run of
   letters, digits and the joiners code uses (. _ - / :) is one identifier:
   it goes in whole, lower-cased, and so does every part of it. */
function tokenize(text) {
  const s = String(text || '').normalize('NFKC');
  const out = [];
  const push = (w) => {
    const t = plural(w.toLowerCase());
    if (!t || t.length > MAX_TOKEN || STOP.has(t)) return;
    out.push(t);
  };
  for (const m of s.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}._/:-]*[\p{L}\p{N}\p{M}]|[\p{L}\p{N}]/gu)) {
    const run = m[0];
    if (UNSPACED.test(run)) {
      // Pairs of characters for the unspaced scripts, words for the rest.
      for (const seg of run.split(/([^\p{L}\p{N}]+)/u)) {
        const chars = Array.from(seg).filter((c) => /[\p{L}\p{N}]/u.test(c));
        if (!chars.length) continue;
        if (!UNSPACED.test(seg)) { push(seg); continue; }
        if (chars.length === 1) out.push(chars[0]);
        for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
      }
      continue;
    }
    const parts = run.split(/[._/:-]+/).filter(Boolean);
    const sub = parts.flatMap(camelParts).filter(Boolean);
    if (parts.length > 1 || sub.length > 1) {
      push(run);
      if (parts.length > 1) for (const p of parts) if (camelParts(p).length > 1) push(p);
      // useagent.js keeps "useagent" too: the identifier without its extension.
      if (parts.length > 1 && /^[a-z0-9]{1,6}$/i.test(parts[parts.length - 1])) push(parts.slice(0, -1).join('.'));
      for (const p of sub) push(p);
    } else push(run);
  }
  return out;
}

// term -> count, for one document.
function termCounts(tokens) {
  const m = new Map();
  for (const t of tokens) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

/* BM25 for one term in one document. `n` documents in all, `df` of them hold
   the term, `tf` times in this one of length `dl` (tokens) against the
   average `avgdl`. */
function bm25(tf, df, n, dl, avgdl, k1 = K1, b = B) {
  if (!tf || !df || !n) return 0;
  const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
  return idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / (avgdl || 1))));
}

/* A small in-memory BM25 over a list of documents ({ id, text }), for the
   notes and for the few records past the index. `search` answers ids and
   scores, best first. */
function memoryIndex(docs) {
  const rows = docs.map((d) => {
    const toks = tokenize(d.text);
    return { id: d.id, tf: termCounts(toks), len: toks.length };
  });
  const df = new Map();
  for (const r of rows) for (const t of r.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = rows.reduce((n, r) => n + r.len, 0) / (rows.length || 1);
  return {
    size: rows.length,
    search(query, limit = 50) {
      const q = [...new Set(tokenize(query))];
      if (!q.length) return [];
      const out = [];
      for (const r of rows) {
        let s = 0;
        for (const t of q) s += bm25(r.tf.get(t) || 0, df.get(t) || 0, rows.length, r.len, avg);
        if (s > 0) out.push({ id: r.id, score: s });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, limit);
    },
  };
}

/* Reciprocal rank fusion of ranked lists of ids: score = Σ 1 / (60 + rank),
   rank from 1. Lists that agree lift a hit; one list alone still ranks. */
function rrf(lists, k = RRF_K) {
  const score = new Map();
  for (const list of lists) {
    list.forEach((id, i) => score.set(id, (score.get(id) || 0) + 1 / (k + i + 1)));
  }
  return [...score.entries()].map(([id, s]) => ({ id, score: s })).sort((a, b) => b.score - a.score);
}

// Old turns are still found; between two equal hits the newer wins.
const recency = (score, at, now = Date.now()) => {
  const age = Math.max(0, (now - (at || now)) / DAY);
  return score * (0.6 + 0.4 * 2 ** (-age / HALF_LIFE_DAYS));
};

/* At most two hits per chat turn, and neighbouring chunks of one turn merged
   into one hit. `hits` are { chat, turn, first, last, score, ... }, best
   first; the merged hit keeps the better score and the wider record range. */
function spread(hits, { perTurn = 2 } = {}) {
  const byTurn = new Map();
  const out = [];
  for (const h of hits) {
    const key = `${h.chat}/${h.turn}`;
    const mine = byTurn.get(key) || [];
    const near = mine.find((m) => h.first <= m.last + 1 && h.last >= m.first - 1);
    if (near) {
      near.first = Math.min(near.first, h.first);
      near.last = Math.max(near.last, h.last);
      continue;
    }
    if (mine.length >= perTurn) continue;
    const hit = { ...h };
    mine.push(hit);
    byTurn.set(key, mine);
    out.push(hit);
  }
  return out;
}

/* Up to `max` characters of `text` around the densest run of the query's
   words, on word boundaries, with … where it was cut. */
function snippet(text, query, max = 320) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const terms = [...new Set(tokenize(query))].filter((t) => t.length > 1);
  const lower = s.toLowerCase();
  let best = 0;
  let bestScore = -1;
  if (terms.length) {
    const pos = [];
    for (const t of terms) {
      for (let i = lower.indexOf(t); i >= 0 && pos.length < 400; i = lower.indexOf(t, i + 1)) pos.push(i);
    }
    pos.sort((a, b) => a - b);
    for (const p of pos) {
      const start = Math.max(0, p - Math.floor(max / 4));
      const win = lower.slice(start, start + max);
      const sc = terms.reduce((n, t) => n + (win.includes(t) ? 1 : 0), 0);
      if (sc > bestScore) { bestScore = sc; best = start; }
    }
  }
  let start = best;
  if (start > 0) {
    const sp = s.indexOf(' ', start);
    start = sp >= 0 && sp - start < 20 ? sp + 1 : start;
  }
  let end = Math.min(s.length, start + max - 2);
  if (end < s.length) {
    const sp = s.lastIndexOf(' ', end);
    if (sp > start + max / 2) end = sp;
  }
  return `${start > 0 ? '…' : ''}${s.slice(start, end)}${end < s.length ? '…' : ''}`;
}

/* Secret-shaped strings in text going out to an agent (a search result, a
   passage, a rollover packet), masked. The mirror itself keeps what was said:
   it is the person's own data on this machine. A key pasted to Claude once
   should not be re-sent to another agent by a search. */
function mask(text) {
  let s = String(text ?? '');
  if (!looksSecret(s)) return s;
  for (const [re, kind] of SECRET_SHAPES) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    s = s.replace(g, `[masked: looks like ${kind}]`);
  }
  s = s.replace(/[A-Za-z0-9+/_=-]{32,}/g, (run) => {
    // A path is short names joined by slashes, and a teammate looking back
    // needs it whole; a key is one long run, slashes or not.
    const parts = run.split('/').filter(Boolean);
    if (parts.length > 1 && parts.every((p) => p.length < 32)) return run;
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((re) => re.test(run)).length;
    return classes >= 2 && /[0-9]/.test(run) ? '[masked: looks like an API key]' : run;
  });
  return s;
}

module.exports = {
  K1, B, RRF_K, STOP, tokenize, termCounts, bm25, memoryIndex, rrf, recency, spread, snippet, mask,
};
