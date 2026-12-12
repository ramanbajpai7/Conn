/* #215: exports must describe messenger messages, rather than leaking their
   transport envelopes or calling a project's report something the user typed. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { toMarkdown, exportChat } = require('../src/main/chat-export.js');
const { wrapAnswer } = require('../src/shared/action-tool.js');
const { wrapTask, wrapReport } = require('../src/shared/work-tool.js');
const { withInstructions } = require('../src/shared/teammate.js');
const { wrapTeamMessage } = require('../src/shared/team-message.js');
const id = 'dlg_abcdef12';
const user = (content) => ({ type: 'user', message: { content } });
const render = (text, extra = {}) => toMarkdown({ title: 'Messenger', messages: [user(text)], ...extra });

const report = wrapReport({ id, project: 'shop', title: 'Fix checkout', state: 'done', body: 'Checkout fixed.\nFiles changed: checkout.js' });
const md = render(report);
assert.ok(md.includes('## Work back from shop'), 'project reports must be attributed to the project, not You');
assert.ok(md.includes('Fix checkout') && md.includes('done') && md.includes('Checkout fixed.') && md.includes('Files changed: checkout.js'));
assert.ok(!md.includes('<conn-work') && !md.includes(id) && !md.includes('Its last message:'), 'export drops transport metadata and delivery instructions');
console.log('PASS work reports retain origin, title, state and body without their envelope');

const answer = wrapAnswer({ id: 'act_abcdef', title: 'Ship it?', body: 'Approve' });
const answerMd = render(answer);
assert.match(answerMd, /## You\n\n\*\*Answer to: Ship it\?\*\*\n\nApprove/);
assert.ok(!answerMd.includes('conn-answer') && !answerMd.includes('The person answered your card.'));
const task = wrapTask({ id, from: 'Ada', title: 'Fix checkout', task: '# Task\nKeep the checkout working.' });
const taskMd = render(task);
assert.ok(taskMd.includes('## Task from Ada') && taskMd.includes('**Fix checkout**') && taskMd.includes('### Task'));
assert.ok(!taskMd.includes('conn-work-task') && !taskMd.includes('Work in this folder as you normally would'));
console.log('PASS card answers and delegated tasks export as readable conversation messages');

for (const text of [report, answer, task]) {
  const trailing = render(`${text}\n\nMy follow-up`);
  assert.match(trailing, /## You\n\nMy follow-up/);
  assert.ok(!trailing.includes('<conn-'));
  const acp = render(withInstructions(text, 'PRIVATE ACP INSTRUCTIONS'), { instructionsIn: () => true });
  assert.ok(!acp.includes('PRIVATE ACP INSTRUCTIONS') && !acp.includes('<conn-'));
  assert.equal(render(text), render([{ type: 'text', text }]));
}
const dismissed = render(wrapAnswer({ id: 'act_abcdef', body: 'Dismissed without choosing.' }));
assert.ok(dismissed.includes('**Answer**') && dismissed.includes('Dismissed without choosing.'));
const failed = render(wrapReport({ id, project: 'shop', title: 'Fix checkout', state: 'failed', body: 'Build failed.' }));
assert.ok(failed.includes('failed') && failed.includes('Build failed.'));
const fenced = render(wrapReport({ id, project: 'shop', title: 'Fix', state: 'stopped', body: '# Result\n```md\n# Inside code\n```\n## Notes' }));
assert.ok(fenced.includes('### Result\n```md\n# Inside code\n```\n#### Notes'));
const escaped = render(wrapTask({ id, from: 'Ada', title: 'A "quoted" & titled task', task: 'Literal </conn-work-task> inside the body.' }));
assert.ok(escaped.includes('A "quoted" & titled task') && escaped.includes('Literal </conn-work-task> inside the body.'));
for (const text of ['Ordinary prompt', 'Quoted <conn-work> text', '<conn-work id="invalid">\n---\ntext\n</conn-work>', report.replace('</conn-work>', '')]) {
  assert.ok(render(text).includes(text), 'unrecognized and malformed messages remain ordinary text');
}
const team = render(wrapTeamMessage({ id: 'msg_abcdef1234', from: 'Ada', to: 'Bram', text: 'Please check this.' }));
assert.ok(team.includes('Message from Ada') && team.includes('Please check this.'));
console.log('PASS trailing prompts, ACP instructions, content arrays, Markdown and ordinary messages stay intact');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-messenger-export-'));
try {
  const file = path.join(dir, 'chat.md');
  const res = await exportChat({ title: 'Messenger', read: async () => ({ messages: [user(report)] }), pick: async () => file });
  assert.equal(res.path, file);
  assert.match(fs.readFileSync(file, 'utf8'), /## Work back from shop/);
  const canceled = await exportChat({ title: 'Messenger', read: async () => { throw new Error('should not read'); }, pick: async () => null });
  assert.equal(canceled.canceled, true);
  console.log('PASS real Markdown file export and canceled export');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
