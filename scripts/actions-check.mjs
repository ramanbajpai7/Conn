/* #238: claiming an action card must be once across stale windows and
   separate processes. Uses real temporary ledger files and a fake relay. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { createActions } = require('../src/main/actions.js');
const { takeLock, releaseLock } = require('../src/main/file-lock.js');
const mate = { id: 'tm_abcdef123456', name: 'Ada' };
const options = (file, forward) => ({ file, teammateOf: () => mate, relay: { forward } });
const open = (store, title = 'Ship it?') => store.open({ chat: 'chat1', args: { title, kind: 'confirm' } }).card.id;

if (process.argv[2] === '--worker') {
  const [, , , file, id, label] = process.argv;
  const store = createActions(options(file, async () => { process.send({ delivered: true }); return { chat: 'chat1' }; }));
  process.once('message', async () => {
    try { process.send({ result: await store.answer(id, { labels: [label] }) }); }
    catch (error) { process.send({ failure: error.message }); }
    process.disconnect();
  });
  process.send({ ready: true });
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-actions-check-'));
  const file = path.join(dir, 'actions.json');
  let deliveries = 0;
  const forward = async () => { deliveries++; return { chat: 'chat1' }; };
  try {
    const first = createActions(options(file, forward));
    const id = open(first);
    const stale = createActions(options(file, forward));
    assert.equal((await first.answer(id, { labels: ['Approve'] })).delivered, true);
    const again = await stale.answer(id, { labels: ['Reject'] });
    assert.ok(again.error && !again.delivered, 'a stale second window must refuse a card already answered on disk');
    assert.equal(deliveries, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).actions.find((c) => c.id === id).answer.labels, ['Approve']);
    console.log('PASS stale windows cannot overwrite or relay a second answer');

    const dismissed = open(first, 'Dismiss this?');
    const staleDismissal = createActions(options(file, forward));
    await first.answer(dismissed, { dismissed: true, by: 'home' });
    assert.ok((await staleDismissal.answer(dismissed, { labels: ['Approve'], by: 'phone' })).error);
    const expired = open(first, 'Expired card');
    const staleExpiry = createActions(options(file, forward));
    first.forgetChat('chat1');
    assert.match((await staleExpiry.answer(expired, { labels: ['Approve'] })).error, /expired/);
    console.log('PASS dismissals and externally expired cards remain terminal');

    const busyId = open(first, 'Another process is claiming');
    assert.ok(takeLock(`${file}.lock`, { pid: process.ppid }));
    const beforeBusy = deliveries;
    try {
      const busy = await first.answer(busyId, { labels: ['Approve'] });
      assert.ok(busy.error && !busy.delivered);
      assert.equal(deliveries, beforeBusy);
    } finally { releaseLock(`${file}.lock`, process.ppid); }
    assert.equal((await first.answer(busyId, { labels: ['Approve'] })).delivered, true);
    console.log('PASS a busy claim can be retried without delivering an answer');

    const failedId = open(first, 'Save failure');
    const rename = fs.renameSync;
    const beforeFailure = deliveries;
    let failed;
    try {
      fs.renameSync = (from, to) => { if (to === file) throw new Error('injected disk failure'); return rename(from, to); };
      failed = await first.answer(failedId, { labels: ['Approve'] });
    } finally { fs.renameSync = rename; }
    assert.ok(failed.error && !failed.delivered);
    assert.equal(deliveries, beforeFailure);
    assert.equal(first.get(failedId).state, 'open');
    assert.equal(fs.existsSync(`${file}.lock`), false);
    assert.equal((await first.answer(failedId, { labels: ['Reject'] })).delivered, true);
    console.log('PASS failed persistence does not relay an answer and permits retry');

    let finish;
    const delayed = createActions(options(file, () => new Promise((resolve) => { finish = resolve; })));
    const delayedId = open(delayed, 'Slow delivery');
    const pending = delayed.answer(delayedId, { labels: ['Approve'] });
    assert.equal(fs.existsSync(`${file}.lock`), false, 'release the claim before awaiting the relay');
    const otherId = open(first, 'Independent decision');
    assert.equal((await first.answer(otherId, { labels: ['Approve'] })).delivered, true);
    finish({ error: 'delivery unavailable' });
    assert.equal((await pending).delivered, false);
    assert.ok((await delayed.answer(delayedId, { labels: ['Approve'] })).error);
    console.log('PASS slow or failed relay delivery cannot hold a claim or permit a second decision');

    const concurrentId = open(first, 'Two processes');
    const workers = ['Approve', 'Reject'].map((label) => fork(fileURLToPath(import.meta.url), ['--worker', file, concurrentId, label], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
    const messages = [];
    const ready = workers.map((worker) => new Promise((resolve, reject) => {
      worker.on('message', (message) => { messages.push(message); if (message.ready) resolve(); });
      worker.once('error', reject);
      worker.once('exit', (code) => { if (code) reject(new Error(`worker exited ${code}`)); });
    }));
    try {
      await Promise.all(ready);
      const exits = workers.map((worker) => once(worker, 'exit'));
      for (const worker of workers) worker.send('answer');
      assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
      assert.equal(messages.filter((m) => m.delivered).length, 1);
      assert.equal(messages.filter((m) => m.result?.delivered).length, 1);
      assert.equal(messages.filter((m) => m.result?.error).length, 1);
      assert.ok(!messages.some((m) => m.failure));
      assert.equal(fs.existsSync(`${file}.lock`), false);
      console.log('PASS two simultaneous processes relay exactly one answer');
    } finally {
      for (const worker of workers) if (worker.exitCode === null) worker.kill();
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
