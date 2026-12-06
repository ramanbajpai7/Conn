'use strict';
/* The two JSON files Conn keeps about its skills (skills.json and
   skill-usage.json), kept like memories.json: reads never throw, a corrupt
   file is set aside, writes go through a temp file and a rename, mode 600.

   Several windows can write them, and each is its own process, so a write
   holds a short lock (skills.lock, file-lock.js's `wx` file) while it reads,
   changes and writes. A lock that cannot be had within a second and a half
   (a process hung holding it) is not waited out: the write goes ahead and
   merges with what is on disk, so at worst a count is lost, never a skill. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { takeLock, releaseLock } = require('../file-lock');

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { data: null, corrupt: false }; }
  try { return { data: JSON.parse(text), corrupt: false }; } catch { return { data: null, corrupt: true }; }
}

function writeAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch {}
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}

const pause = (ms) => {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {}
};

/* Runs `fn(locked)` holding the lock file, or without it after `waitMs`.
   Calls nest: the inner one runs under the outer's hold and leaves the
   release to it. */
const depth = new Map();
function withLock(lockFile, fn, { waitMs = 1500 } = {}) {
  if (depth.get(lockFile) > 0) {
    depth.set(lockFile, depth.get(lockFile) + 1);
    try { return fn(true); } finally { depth.set(lockFile, depth.get(lockFile) - 1); }
  }
  try { fs.mkdirSync(path.dirname(lockFile), { recursive: true }); } catch {}
  const until = Date.now() + waitMs;
  let held = false;
  for (;;) {
    held = takeLock(lockFile, { pid: process.pid, at: Date.now() });
    if (held || Date.now() > until) break;
    pause(15);
  }
  depth.set(lockFile, 1);
  try {
    return fn(held);
  } finally {
    depth.set(lockFile, 0);
    if (held) releaseLock(lockFile);
  }
}

/* A JSON file kept with `blank()` as its empty shape. `load()` reads it
   (setting a corrupt one aside once); `save(change, merge)` runs `change`
   on a fresh copy under the lock and writes the result. Under the lock no
   one else wrote in between, so the changed copy is written as it is; only
   without it is the change merged with what is on disk now. */
function jsonStore({ file, lockFile, blank, normalize = (d) => d, merge }) {
  let setAside = false;
  function load() {
    const got = readJson(file);
    if (got.corrupt && !setAside) {
      setAside = true;
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
    }
    return normalize(got.data && typeof got.data === 'object' ? got.data : blank());
  }
  function save(change) {
    return withLock(lockFile, (locked) => {
      const state = load();
      const out = change(state);
      if (out === SKIP) return undefined;
      writeAtomic(file, locked ? state : merge(load(), state));
      return out;
    });
  }
  return { load, save, file };
}
// Returned by a change that turned out to change nothing: no write.
const SKIP = Symbol('skip');

module.exports = { readJson, writeAtomic, withLock, jsonStore, SKIP };
