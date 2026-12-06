'use strict';
/* A lock file one Conn process holds for a job only one process may do: the
   routine scheduler (routines.lock) and the recall indexer (recall.lock).
   Every window is its own process, so two schedulers would run each routine
   twice and two indexers would write over each other's segments.

   `wx` makes the file's creation the test, so two processes starting
   together cannot both win. A file left by a process that is gone is taken
   over. */
const fs = require('fs');

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function readLock(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Answers whether this process holds the lock now.
function takeLock(file, info, isAlive = alive) {
  const create = () => {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeSync(fd, JSON.stringify(info)); } finally { fs.closeSync(fd); }
    return true;
  };
  try { return create(); } catch (e) { if (e.code !== 'EEXIST') return false; }
  const held = readLock(file);
  if (held?.pid === info.pid) return true;
  if (held && isAlive(held.pid)) return false;
  // Its owner is gone (or the file is unreadable): clear it and try once.
  try { fs.unlinkSync(file); } catch {}
  try { return create(); } catch { return false; }
}

// Lets go of a lock only if this process holds it.
function releaseLock(file, pid = process.pid) {
  if (readLock(file)?.pid === pid) try { fs.unlinkSync(file); } catch {}
}

module.exports = { alive, readLock, takeLock, releaseLock };
