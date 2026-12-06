'use strict';
/* A skill folder on disk, read within the limits of spec section 10: 1 MB,
   40 files, 3 levels deep, no links out of it. Used for the library's own
   folders, for an import's source and for read_skill's `file`. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { LIMITS } = require('../../shared/conn-skill');

const inside = (root, p) => {
  const rel = path.relative(root, p);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
};

const realOr = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

/* The files of a folder: [{ rel (with /), abs, size, mtimeMs }], plus the
   first problem met, if any. Stops counting once a limit is passed. A link
   is followed only while it stays inside the folder. */
function walk(root, { limits = LIMITS } = {}) {
  const files = [];
  let bytes = 0;
  let problem = '';
  const realRoot = realOr(root);
  if (!realRoot) return { files, bytes, problem: 'the folder cannot be read' };
  const visit = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (problem) return;
      if (e.name === '.DS_Store' || e.name === 'Thumbs.db') continue;
      const abs = path.join(dir, e.name);
      let st;
      try { st = fs.statSync(abs); } catch { continue; }
      if (e.isSymbolicLink()) {
        const real = realOr(abs);
        if (!real || !inside(realRoot, real)) { problem = `${path.relative(root, abs)} is a link out of the skill folder`; return; }
      }
      if (st.isDirectory()) {
        if (depth + 1 > limits.depth) { problem = `files are more than ${limits.depth} folders deep`; return; }
        visit(abs, depth + 1);
        continue;
      }
      if (!st.isFile()) continue;
      files.push({ rel: path.relative(root, abs).split(path.sep).join('/'), abs, size: st.size, mtimeMs: st.mtimeMs });
      bytes += st.size;
      if (files.length > limits.files) { problem = `it has more than ${limits.files} files`; return; }
      if (bytes > limits.folderBytes) { problem = `it is larger than ${Math.round(limits.folderBytes / 1024)} KB`; return; }
    }
  };
  visit(root, 0);
  return { files, bytes, problem };
}

// A cheap signature of a folder's files, to tell when it needs hashing again.
const signature = (files) => files.map((f) => `${f.rel}:${f.size}:${Math.round(f.mtimeMs)}`).join('|');

// The folder's hash: each file's path and contents, in order.
function hashOf(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) {
    h.update(`${f.rel}\0`);
    try { h.update(fs.readFileSync(f.abs)); } catch {}
    h.update('\0');
  }
  return h.digest('hex');
}

// Whether a buffer reads as text: no NUL byte and valid UTF-8.
function isText(buf) {
  if (buf.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; }
}

/* One file of a skill, by its path relative to the folder: resolved, real
   pathed and checked to sit inside the folder, so neither `..` nor a link
   can reach out of it. Answers { abs } or { error: 'outside' | 'missing' }. */
function fileIn(root, rel) {
  const r = String(rel || '').trim().replace(/\\/g, '/');
  if (!r || r.startsWith('/') || /^[A-Za-z]:/.test(r) || r.split('/').includes('..')) return { error: 'outside' };
  const abs = path.resolve(root, r);
  if (!inside(root, abs) || abs === path.resolve(root)) return { error: 'outside' };
  const real = realOr(abs);
  const realRoot = realOr(root);
  if (!real) return { error: 'missing' };
  if (!realRoot || !inside(realRoot, real)) return { error: 'outside' };
  let st;
  try { st = fs.statSync(real); } catch { return { error: 'missing' }; }
  if (!st.isFile()) return { error: 'missing' };
  return { abs: real, size: st.size };
}

// A folder copied whole, its links as the files they point to.
function copyFolder(from, to, files = walk(from).files) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of files) {
    const dest = path.join(to, ...f.rel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f.abs, dest);
  }
}

// A rename that survives crossing devices (a temp dir on another disk).
function move(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(from, to, { recursive: true, dereference: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

module.exports = { walk, signature, hashOf, isText, fileIn, copyFolder, move, inside };
