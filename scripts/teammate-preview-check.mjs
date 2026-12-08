/* Reply order must survive reopening an old conversation and a memory review
   touching its transcript. Run against a disposable HOME, without Electron. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import './renderer-esm.mjs';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-preview-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const require = createRequire(import.meta.url);
try {
  const tags = require('../src/main/chat-teammates.js');
  const record = tags.record || ((session, input) => tags.set(session, { ...input, at: input.at || Date.now() }));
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
  tags.set('legacy_chat1', { teammate, reply: 'Old answer', at: 999999 });
  record('legacy_chat1', { teammate, reply: 'Old answer', at: 100 });
  assert.equal(tags.get('legacy_chat1').at, 100, 'a transcript time repairs a legacy tag-write time');
  assert.equal(tags.get('legacy_chat1').replyAt, 100);
  console.log('PASS reply timestamps survive retagging, legacy migration and stale history');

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
  const { replay } = require('../src/shared/replay.js');
  const timestamp = '2026-12-08T08:00:00.000Z';
  assert.equal(lastReplyAt(replay([{ type: 'assistant', at: timestamp,
    message: { content: [{ type: 'text', text: 'Saved answer' }] } }])), Date.parse(timestamp));

  globalThis.window = { conn: { agent: { history: async () => ({
    projects: [{ dir: '/old', sessions: [{ ...old, teammate }] }],
    teammateLatest: { [teammate]: newest },
  }) } } };
  registerHooks({ load(url, context, next) {
    const loaded = next(url, context);
    return url.endsWith('/shell/chat-attention.js') ? { ...loaded, format: 'commonjs' } : loaded;
  } });
  const rail = await import('../src/renderer/ui/shell/rail-store.js');
  await rail.refreshRail();
  assert.equal(rail.latestTeammateChat(teammate).id, 'new');
  assert.equal(rail.latestTeammateChat(teammate).teammate, teammate, 'closed-folder chats keep their teammate when opened');
  window.connRail.sync({ chats: [{ key: 'pane', session: 'old', project: '/old', teammate,
    reply: 'New live turn', replyAt: 300 }] });
  assert.equal(rail.latestTeammateChat(teammate).reply, 'New live turn');
  window.connRail.sync({ chats: [{ key: 'pane', session: 'old', project: '/old', teammate,
    reply: 'Stale replay', replyAt: 50 }] });
  assert.equal(rail.teammateChats(teammate)[0].reply, 'First reply', 'stale live snapshots cannot replace the saved reply');
  console.log('PASS real rail merges live and stored replies by reply time');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
