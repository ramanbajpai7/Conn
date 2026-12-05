'use strict';
/* The files of a teammate's history (phase 5b), shared by the mirror in main
   and the search worker: where they are, how a chat's records are read
   (plain, or gzipped after 30 idle days), and how directories are made
   private. Nothing here is synced, exported, sent to the phone or written
   into a project. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const R = require('../../shared/recall-record');

const uid = typeof process.getuid === 'function' ? process.getuid() : null;

const historyDir = (root, teammate) => path.join(root, teammate, 'history');
const chatsDir = (root, teammate) => path.join(historyDir(root, teammate), 'chats');
const indexDir = (root, teammate) => path.join(historyDir(root, teammate), 'index');
const HEAD = /^[A-Za-z0-9_-]{4,128}$/;
const TEAMMATE = /^[A-Za-z0-9_-]{1,64}$/;

/* A directory of ours, 700, never through a symlink and never one someone
   else owns: the same rule as private-dir.js. Answers whether it is safe. */
function ensurePrivate(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || (uid != null && st.uid !== uid)) return false;
    fs.chmodSync(dir, 0o700);
    return true;
  } catch {
    return false;
  }
}

function writeAtomic(file, value, mode = 0o600) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value), { mode });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, mode); } catch {}
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// The live file of a chat, plain or gzipped, and its backfilled turns.
const liveFile = (root, teammate, head) => path.join(chatsDir(root, teammate), `${head}.jsonl`);
const gzFile = (root, teammate, head) => `${liveFile(root, teammate, head)}.gz`;
const preFile = (root, teammate, head) => path.join(chatsDir(root, teammate), `${head}.pre.jsonl`);

// The bytes of a records file, read whole, or of its .gz beside it.
function readBytes(file) {
  try { return fs.readFileSync(file); } catch {}
  try { return zlib.gunzipSync(fs.readFileSync(`${file}.gz`)); } catch {}
  return null;
}

/* Records from bytes, each with the byte offset of its line, skipping any
   line that does not parse (a write cut off by a crash loses that line, not
   the chat). `from` starts part way in. */
function parseRecords(buf, from = 0) {
  const out = [];
  if (!buf) return { records: out, end: from };
  let start = from;
  let end = from;
  while (start < buf.length) {
    const nl = buf.indexOf(10, start);
    if (nl < 0) break; // a line still being written
    const line = buf.subarray(start, nl).toString('utf8');
    try {
      const r = JSON.parse(line);
      if (R.isRecord(r)) out.push({ ...r, _off: start, _len: nl - start });
    } catch {}
    start = nl + 1;
    end = start;
  }
  return { records: out, end };
}

/* Every record of a chat, backfilled turns first, then the live ones, in
   turn order. `file` says which file a record came from ('pre' or 'live'). */
function chatRecords(root, teammate, head) {
  const pre = parseRecords(readBytes(preFile(root, teammate, head))).records.map((r) => ({ ...r, _file: 'pre' }));
  const live = parseRecords(readBytes(liveFile(root, teammate, head))).records.map((r) => ({ ...r, _file: 'live' }));
  return [...pre, ...live].sort((a, b) => (a.turn - b.turn) || (a.seq - b.seq));
}

const clean = (r) => {
  if (!r) return r;
  const { _off, _len, _file, ...rest } = r;
  return rest;
};

/* A chat's short ref tag: five base-32 characters from its head session,
   longer only when another chat of the teammate already has those five. */
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function tagFor(head, taken = new Set()) {
  const h = crypto.createHash('sha1').update(String(head)).digest();
  let s = '';
  for (let i = 0; s.length < 12; i++) s += B32[h[i % h.length] & 31];
  for (let n = 5; n <= 12; n++) if (!taken.has(s.slice(0, n))) return s.slice(0, n);
  return s;
}

module.exports = {
  historyDir, chatsDir, indexDir, liveFile, gzFile, preFile, ensurePrivate, writeAtomic, readJson, readBytes, parseRecords, chatRecords,
  clean, tagFor, HEAD, TEAMMATE,
};
