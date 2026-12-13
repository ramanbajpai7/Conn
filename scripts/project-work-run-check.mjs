/* A teammate chooses the agent, model and mode its project work runs on: an
   installed agent, a model that agent lists, and any mode when the person
   asked in their own message. Work a routine or another teammate set going
   stays within the mode the person set for the project or teammate. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createDelegations } = require('../src/main/delegations.js');
const W = require('../src/shared/work-tool.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-work-run-'));
const failures = [];
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message}`); }
}

const MODELS = [
  { value: 'default', displayName: 'Default (Opus 5.5)', provider: 'claude' },
  { value: 'opus', displayName: 'Opus 5.5', resolved: 'claude-opus-5-5', provider: 'claude' },
  { value: 'sonnet', displayName: 'Sonnet 5.5', resolved: 'claude-sonnet-5-5', provider: 'claude' },
  { value: 'haiku', displayName: 'Haiku 5.5', resolved: 'claude-haiku-5-5', provider: 'claude' },
  { value: 'gpt-6.2', displayName: 'GPT-6.2', provider: 'codex' },
];

/* One teammate with three projects: one as the teammate runs, one the person
   set to Plan on Haiku, one the person moved to codex in Full bypass. */
const AGENTS = [
  { id: 'claude', installed: true }, { id: 'codex', installed: true }, { id: 'cursor', installed: false },
];

function setup({ chatMode = 'ask', origin = null } = {}) {
  const sent = [];
  const mate = {
    id: 'tm_ada0001', name: 'Ada', provider: 'claude', model: 'opus', mode: 'ask',
    projects: [
      { dir: '/p/shop', name: 'shop' },
      { dir: '/p/docs', name: 'docs', model: 'haiku', mode: 'plan' },
      { dir: '/p/api', name: 'api', provider: 'codex', mode: 'bypass' },
    ],
  };
  let n = 0;
  const d = createDelegations({
    file: path.join(tmp, `delegations-${Math.random().toString(16).slice(2)}.json`),
    teammates: { get: () => mate, list: () => [mate] },
    teammateOf: () => mate,
    projectsOf: (m) => m.projects,
    modeOf: () => chatMode,
    models: () => MODELS,
    labelOf: (id) => ({ claude: 'Claude', codex: 'Codex', cursor: 'Cursor' }[id] || id),
    agents: () => AGENTS,
    originOf: () => origin,
    isDir: () => true,
    relay: { forward: async (p) => { sent.push(p); n += 1; return { ok: true, chat: `chat-${n}`, session: `s-${n}` }; } },
  });
  const start = (args) => d.start({ chat: 'ada-chat', args: { task: 'Do the thing.', ...args } });
  return { d, sent, start, mate };
}

await check('left out, the work runs as the person set it up', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0].model, 'opus');
  assert.equal(sent[0].mode, 'ask');
});

await check('a model named as the agent lists it runs the work', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'Sonnet 5.5' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.model, 'sonnet', 'the bot asked for Sonnet 5.5');
  assert.match(res.text, /Sonnet 5\.5/, 'the bot is told what it runs on');
});

await check('a model is matched by the id its alias resolves to', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'claude-haiku-5-5' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.model, 'haiku');
});

await check('"default" runs the agent\'s own default', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'default' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.model, '');
});

await check('a model the agent does not list is refused with the ones it has', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', model: 'gpt-6.2' });
  assert.equal(res.isError, true);
  assert.ok(W.isRefusal(res.text), res.text);
  assert.match(res.text, /sonnet \(Sonnet 5\.5\)/);
  assert.equal(sent.length, 0);
});

await check('the model is checked against the project\'s own agent', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'api', model: 'gpt-6.2' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.provider, 'codex');
  assert.equal(sent[0]?.model, 'gpt-6.2');
});

await check('a lower mode is taken', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', mode: 'plan' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0]?.mode, 'plan', 'the bot asked for plan');
  assert.match(res.text, /plan mode/);
});

await check('the person can ask for any mode, bypass included', async () => {
  for (const [project, mode] of [['shop', 'auto'], ['shop', 'bypass'], ['docs', 'auto']]) {
    const { sent, start } = setup();
    const res = await start({ project, mode });
    assert.ok(!res.isError, res.text);
    assert.equal(sent[0]?.mode, mode);
  }
});

await check('a routine or teammate stays within the mode the person set, never bypass', async () => {
  for (const origin of [{ routine: 'r1' }, { request: 'q1', chain: 'c1', depth: 1 }]) {
    const { sent, start } = setup({ origin });
    const docs = await start({ project: 'docs', mode: 'ask' });
    assert.equal(docs.isError, true, 'docs is set to plan');
    assert.match(docs.text, /plan mode at most/);
    const shop = await start({ project: 'shop', mode: 'bypass' });
    assert.equal(shop.isError, true, 'shop and Ada are set to ask');
    assert.match(shop.text, /ask mode at most/);
    const lower = await start({ project: 'api', mode: 'auto' });
    assert.ok(!lower.isError, lower.text);
    assert.equal(sent[0]?.mode, 'auto', 'a bypass project can be lowered');
  }
});

await check('with no mode set anywhere, a routine is capped at auto', async () => {
  const { sent, start, mate } = setup({ origin: { routine: 'r1' } });
  mate.mode = '';
  assert.ok(!(await start({ project: 'shop', mode: 'auto' })).isError);
  assert.equal((await start({ project: 'shop', mode: 'bypass' })).isError, true);
  assert.equal(sent.length, 1);
});

await check('an installed agent runs the work, its model checked against that agent', async () => {
  const { sent, start } = setup();
  const res = await start({ project: 'shop', agent: 'Codex', model: 'gpt-6.2', mode: 'auto' });
  assert.ok(!res.isError, res.text);
  assert.equal(sent[0].provider, 'codex');
  assert.equal(sent[0].model, 'gpt-6.2');
  assert.match(res.text, /Codex, GPT-6\.2, auto mode/);
  const wrong = await start({ project: 'shop', agent: 'codex', model: 'sonnet' });
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /Codex has no model "sonnet"/);
  const bare = await start({ project: 'shop', agent: 'codex' });
  assert.ok(!bare.isError, bare.text);
  assert.equal(sent[1].model, '', 'another agent starts on its own default, not opus');
});

await check('an agent that is unknown or not installed is refused', async () => {
  const { sent, start } = setup();
  assert.match((await start({ project: 'shop', agent: 'nope' })).text, /no agent "nope"\. Installed: claude, codex/);
  assert.match((await start({ project: 'shop', agent: 'cursor' })).text, /Cursor is not installed/);
  assert.equal(sent.length, 0);
});

await check('a follow-up keeps the model and mode its work started with', async () => {
  const { sent, start } = setup();
  const first = await start({ project: 'shop', mode: 'plan' });
  const id = W.idOf(first.text);
  assert.ok(id, first.text);
  const res = await start({ work: id, model: 'haiku' });
  assert.equal(res.isError, true);
  assert.match(res.text, /^Not sent: /);
  const plain = await start({ work: id });
  assert.ok(!plain.isError, plain.text);
  assert.equal(sent.length, 2);
});

await check('the tool offers agent, model and every mode', () => {
  const z = require('zod');
  const shape = W.schema(W.START, z.z || z);
  assert.ok(shape.agent && shape.model && shape.mode, 'start_project_work takes agent, model and mode');
  assert.deepEqual([...shape.mode.unwrap().options], ['plan', 'ask', 'auto', 'bypass']);
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
