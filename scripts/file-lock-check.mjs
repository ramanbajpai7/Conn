/* #248: another contender must never observe an empty published lock and
   mistake a live owner for an unreadable/stale claim. No Electron needed. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { takeLock, readLock, releaseLock } = require('../src/main/file-lock.js');

if (process.argv[2] === '--worker') {
  const file = process.argv[3];
  process.once('message', () => {
    const won = takeLock(file, { pid: process.pid });
    process.once('message', () => { releaseLock(file); process.disconnect(); });
    process.send({ stage: 'claim', won, pid: process.pid });
  });
  process.send({ stage: 'ready' });
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-lock-check-'));
  const file = path.join(dir, 'test.lock');
  try {
    const open = fs.openSync;
    let interleaved = false;
    let secondWon = false;
    let firstWon;
    try {
      fs.openSync = (...args) => {
        const fd = open(...args);
        if (!interleaved && args[1] === 'wx') {
          interleaved = true;
          secondWon = takeLock(file, { pid: 222 }, () => true);
        }
        return fd;
      };
      firstWon = takeLock(file, { pid: 111 }, () => true);
    } finally { fs.openSync = open; }
    assert.ok(interleaved);
    assert.equal(Number(firstWon) + Number(secondWon), 1, 'exactly one live contender may win during lock initialization');
    const owner = firstWon ? 111 : 222;
    assert.equal(readLock(file).pid, owner);
    releaseLock(file, owner);
    assert.deepEqual(fs.readdirSync(dir), []);
    console.log('PASS an initialization interleaving cannot produce two successful claimants');

    assert.equal(takeLock(file, { pid: 111 }, () => true), true);
    assert.equal(takeLock(file, { pid: 111 }, () => true), true, 'the same owner may recheck its claim');
    assert.equal(takeLock(file, { pid: 222 }, () => true), false);
    releaseLock(file, 222);
    assert.equal(readLock(file).pid, 111, 'a non-owner cannot release it');
    assert.equal(takeLock(file, { pid: 222 }, () => false), true, 'a dead owner can be replaced');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    releaseLock(file, 222);
    console.log('PASS existing owner, dead-owner recovery, release and permissions');

    const link = fs.linkSync;
    try {
      fs.linkSync = (from, to) => { if (to === file) throw Object.assign(new Error('injected publication failure'), { code: 'EIO' }); return link(from, to); };
      assert.equal(takeLock(file, { pid: 111 }), false);
    } finally { fs.linkSync = link; }
    assert.deepEqual(fs.readdirSync(dir), [], 'failed publication leaves neither a lock nor a private staging file');
    const write = fs.writeFileSync;
    try {
      fs.writeFileSync = (to, ...args) => { if (typeof to === 'number') throw new Error('injected metadata write failure'); return write(to, ...args); };
      assert.equal(takeLock(file, { pid: 111 }), false);
    } finally { fs.writeFileSync = write; }
    assert.deepEqual(fs.readdirSync(dir), []);
    console.log('PASS failed metadata writes and publication clean up their staging files');

    const message = (worker, stage) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error(`worker did not reach ${stage}`)), 10000);
      const onMessage = (value) => { if (value.stage === stage) finish(null, value); };
      const onError = (error) => finish(error);
      const onExit = (code) => finish(new Error(`worker exited ${code} before ${stage}`));
      function finish(error, value) {
        clearTimeout(timer);
        worker.off('message', onMessage); worker.off('error', onError); worker.off('exit', onExit);
        if (error) reject(error); else resolve(value);
      }
      worker.on('message', onMessage); worker.once('error', onError); worker.once('exit', onExit);
    });
    for (let round = 0; round < 10; round++) {
      const workers = [0, 1].map(() => fork(fileURLToPath(import.meta.url), ['--worker', file], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
      try {
        await Promise.all(workers.map((worker) => message(worker, 'ready')));
        const claims = workers.map((worker) => message(worker, 'claim'));
        for (const worker of workers) worker.send('claim');
        const results = await Promise.all(claims);
        assert.equal(results.filter((r) => r.won).length, 1);
        assert.equal(readLock(file).pid, results.find((r) => r.won).pid);
        const exits = workers.map((worker) => once(worker, 'exit'));
        for (const worker of workers) worker.send('finish');
        assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
        assert.deepEqual(fs.readdirSync(dir), []);
      } finally {
        for (const worker of workers) if (worker.exitCode === null) worker.kill();
      }
    }
    console.log('PASS 10 real-process races elect one live owner each');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
