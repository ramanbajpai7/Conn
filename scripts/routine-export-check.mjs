/* Routine prompts are synthetic provider user messages, not things the
   person typed. Exercise both their Markdown and the real file export. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { toMarkdown, exportChat } = require('../src/main/chat-export.js');
const { wrapRoutine } = require('../src/shared/routine.js');
const { withInstructions } = require('../src/shared/teammate.js');
const user = (content) => ({ type: 'user', message: { content } });
const render = (text, extra = {}) => toMarkdown({ title: 'Routine', messages: [user(text)], ...extra });
const fields = { id: 'rr_abcdef1234', name: 'Morning "report"', due: '2026-12-19T09:00:00+05:30', at: '2026-12-19T09:00:02+05:30', schedule: 'Daily at 9:00', text: '# Task\nSummarize the shop.' };
const block = wrapRoutine(fields);
const md = render(block);
assert.ok(md.includes('## Routine: Morning "report"'), 'a scheduled prompt must be attributed to its routine');
assert.ok(md.includes('Scheduled run') && md.includes(fields.due) && md.includes(fields.schedule));
assert.ok(md.includes('### Task\nSummarize the shop.'));
assert.ok(!md.includes('## You') && !md.includes('<conn-routine') && !md.includes(fields.id) && !md.includes('probably not watching'));
console.log('PASS scheduled routine export keeps its name, timing, schedule and prompt without the transport wrapper');

const manual = wrapRoutine({ ...fields, due: '', manual: true, keep: true, last: 'yesterday', text: 'Check again.' });
const manualMd = render(manual);
assert.ok(manualMd.includes('Run now') && manualMd.includes(fields.at) && manualMd.includes('Check again.'));
assert.ok(!manualMd.includes('Your last run was') && !manualMd.includes('<conn-routine'));
assert.match(render(block + '\n\nMy follow-up'), /## You\n\nMy follow-up/);
assert.equal(render(block), render([{ type: 'text', text: block }]));
const acp = render(withInstructions(block, 'PRIVATE INSTRUCTIONS'), { instructionsIn: () => true });
assert.ok(acp.includes('## Routine:') && !acp.includes('PRIVATE INSTRUCTIONS') && !acp.includes('<conn-'));
const emptyName = render(wrapRoutine({ id: fields.id, text: 'Do the task.' }));
assert.ok(emptyName.includes('## Routine\n') && emptyName.includes('Do the task.'));
const fenced = render(wrapRoutine({ ...fields, text: '```md\n# Literal heading\n```\n## Notes\nLiteral </conn-routine> in the prompt.' }));
assert.ok(fenced.includes('```md\n# Literal heading\n```\n#### Notes'));
assert.ok(fenced.includes('Literal </conn-routine> in the prompt.'));
const plainBlock = wrapRoutine({ ...fields, text: 'Plain task text.' });
for (const text of ['Ordinary prompt', 'Quoted ' + plainBlock, plainBlock.replace('</conn-routine>', ''), '<conn-routine>not a valid envelope</conn-routine>']) {
  assert.ok(render(text).includes(text), 'ordinary and malformed text must remain intact');
}
console.log('PASS manual/kept runs, appended user text, content arrays, ACP instructions, code fences and malformed prompts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-routine-export-'));
try {
  const file = path.join(dir, 'routine.md');
  const messages = [user(block), { type: 'assistant', message: { content: [{ type: 'text', text: 'All green.' }] } }];
  const result = await exportChat({ title: 'Morning report', read: async () => ({ messages }), pick: async () => file });
  assert.equal(result.path, file);
  const saved = fs.readFileSync(file, 'utf8');
  assert.ok(saved.includes('## Routine:') && saved.includes('## Assistant\n\nAll green.'));
  assert.ok(!saved.includes('<conn-routine'));
  console.log('PASS real Markdown export keeps the routine and its assistant result');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
