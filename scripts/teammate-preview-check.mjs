/* Reply order must survive reopening an old conversation and a memory review
   touching its transcript. Run against a disposable HOME, without Electron. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import './renderer-esm.mjs';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-preview-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const require = createRequire(import.meta.url);
try {
  const tags = require('../src/main/chat-teammates.js');
  const record = tags.record || tags.set;
  const teammate = 'tm_abcdef12';
  record('old_chat_123', { teammate, reply: 'The shop is one cart', at: 100 });
  record('routine_1234', { teammate, reply: 'Morning check done', at: 200 });
  record('old_chat_123', { teammate, reply: 'The shop is one cart' });
  assert.equal(tags.get('old_chat_123').at, 100, 'opening an old chat must not redate its reply');
  record('routine_1234', { teammate, reply: 'Stale history', at: 150 });
  assert.equal(tags.get('routine_1234').reply, 'Morning check done', 'late history cannot replace a newer reply');
  record('routine_1234', { teammate, reply: 'Morning check done', at: 300 });
  assert.equal(tags.get('routine_1234').at, 300, 'identical words in a later turn still count as newer');
  record('old_chat_123', { teammate, reply: 'A new answer' });
  assert.ok(tags.get('old_chat_123').at > 300, 'legacy callers can save a new reply');
  console.log('PASS reply timestamps survive retagging and stale history');

  const { latestPreview, previewAt } = await import('../src/renderer/ui/lib/teammate-preview.js');
  const old = { id: 'old', reply: 'First reply', at: 999, replyAt: 100, key: 'pane', project: '/old' };
  const newest = { id: 'new', reply: 'Morning check done', at: 200, dir: '/closed' };
  assert.equal(latestPreview([old], newest).id, 'new', 'a touched transcript cannot beat a newer reply in a closed folder');
  assert.equal(latestPreview([old], newest).project, '/closed');
  const live = { ...old, reply: 'New turn in the first chat', replyAt: 300 };
  assert.equal(latestPreview([old, live], newest).reply, live.reply);
  assert.equal(previewAt(live), 300);
  assert.equal(previewAt({ at: 10 }), 10, 'legacy rows retain a fallback');
  assert.equal(latestPreview([], null), null);
  assert.equal(latestPreview([{ ...old, replyAt: 200 }], { ...newest, id: 'old' }).key, 'pane', 'ties retain live pane metadata');
  console.log('PASS latest preview spans open, closed and live chats');

  const { lastReplyAt } = await import('../src/renderer/ui/lib/turn-fold.js');
  const items = [{ kind: 'user', sentAt: 100 }, { kind: 'assistant', text: 'Done' },
    { kind: 'user', sentAt: 200 }, { kind: 'assistant', text: 'Partial', streaming: true },
    { kind: 'assistant', text: 'Subagent', parent: 'tool', sentAt: 999 }];
  assert.equal(lastReplyAt(items), 100, 'a streaming turn or subagent cannot redate the last completed reply');
  assert.equal(lastReplyAt([...items, { kind: 'assistant', text: 'Done again', sentAt: 250 }]), 250);
  assert.equal(lastReplyAt([]), 0);
  console.log('PASS reply time follows the completed top-level answer');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
