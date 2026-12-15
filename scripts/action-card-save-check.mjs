/* ask_person may only claim a card was shown after its ledger was saved. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createActions, readCards } = require('../src/main/actions.js');
const A = require('../src/shared/action-tool.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-card-save-check-'));
const mate = { id: 'tm_abcdef123456', name: 'Ada' };
try {
  const file = path.join(root, 'actions.json');
  const events = [];
  const store = createActions({ file, teammateOf: () => mate, emit: (...args) => events.push(args) });
  const ask = (title) => store.open({ chat: 'chat1', args: { title, kind: 'confirm' } });
  const existing = ask('Keep this card');
  assert.ok(existing.card);
  events.length = 0;
  const before = fs.readFileSync(file, 'utf8');
  for (const operation of ['mkdirSync', 'writeFileSync', 'renameSync']) {
    const original = fs[operation];
    try {
      fs[operation] = () => { throw Object.assign(new Error(`injected ${operation} failure`), { code: 'EACCES' }); };
      for (let i = 0; i < A.LIMITS.open + 1; i++) {
        const failed = ask('Retry this question');
        assert.equal(failed.isError, true, 'ask_person must refuse an unsaved card');
        assert.equal(failed.card, undefined);
        assert.match(failed.text, /^Not shown: .*save/i);
        assert.ok(!/already waiting|already have/.test(failed.text), 'failed attempts consume neither duplicate detection nor the open-card limit');
      }
    } finally { fs[operation] = original; }
    assert.equal(store.openCount(mate.id), 1);
    assert.equal(store.get(existing.card.id).title, 'Keep this card');
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.deepEqual(events, [], 'no successful card event on failed persistence');
    assert.deepEqual(fs.readdirSync(root), ['actions.json'], 'temporary files are cleaned up');
  }
  const retried = ask('Retry this question');
  assert.ok(retried.card && !retried.isError);
  assert.equal(events.length, 1);
  assert.equal(store.openCount(mate.id), 2);
  const disk = readCards(file);
  assert.deepEqual(disk.map((c) => c.id).sort(), [existing.card.id, retried.card.id].sort(), 'later saves must not resurrect failed cards');
  assert.equal(ask('Retry this question').isError, true, 'a successfully saved card still prevents duplicates');
  console.log('PASS mkdir, write and rename failures refuse the card without ghost cards, events, duplicate or limit usage');
  console.log('PASS storage recovery saves exactly one retried card and preserves the existing card');

  const invalid = path.join(root, 'directory-as-ledger.json');
  fs.mkdirSync(invalid);
  const blocked = createActions({ file: invalid, teammateOf: () => mate });
  const result = blocked.open({ chat: 'chat1', args: { title: 'Unwritable ledger', kind: 'confirm' } });
  assert.equal(result.isError, true);
  assert.equal(blocked.openCount(mate.id), 0);
  assert.deepEqual(blocked.list(), []);
  fs.rmdirSync(invalid);
  assert.ok(blocked.open({ chat: 'chat1', args: { title: 'Unwritable ledger', kind: 'confirm' } }).card);
  console.log('PASS a real failing rename target is refused and can be retried after repair');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
