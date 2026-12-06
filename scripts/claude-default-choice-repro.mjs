/* Issue #73: an unpicked Claude model must not become the first cached
   model, and an ambiguous old Opus choice must not be silently cleared. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = process.env.CONN_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { Driver } = require(path.join(root, 'src/main/driver.js'));
const source = fs.readFileSync(path.join(root, 'src/main/index.js'), 'utf8');
const body = (name) => source.match(new RegExp(`function ${name}\\([^]*?\\n}`))?.[0];
const models = [{ value: 'opus', displayName: 'Opus 5.5' }, { value: 'sonnet', displayName: 'Sonnet 5.5' }];
const settings = { model: 'opus' };
const ctx = vm.createContext({
  chosenModels: {}, driverFor: () => ({ current: () => ({ models }) }),
  rowOf: () => ({ driver: { current: () => ({ models }) } }),
  settings: { get: () => settings, patch: (p) => Object.assign(settings, p.agent) },
  isLong: (value) => String(value || '').endsWith('[1m]'),
});
vm.runInContext(body('modelFor'), ctx);
const failures = [];
function check(name, fn) {
  try { fn(); console.log(`PASS ${name}`); }
  catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message}`); }
}
check('cold cached Opus is not an implicit Claude choice', () => assert.equal(ctx.modelFor('claude'), null));
check('other providers keep their first-model fallback', () => assert.equal(ctx.modelFor('codex'), 'opus'));
check('an explicit Claude pick is kept', () => {
  ctx.chosenModels.claude = 'sonnet';
  assert.equal(ctx.modelFor('claude'), 'sonnet');
});
check('an old unflagged Opus setting is not silently cleared', () => {
  ctx.chosenModels.claude = 'opus';
  if (body('clearAutoModel')) vm.runInContext(body('clearAutoModel') + '\nclearAutoModel();', ctx);
  assert.equal(ctx.chosenModels.claude, 'opus');
  assert.equal(settings.model, 'opus');
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-default-choice-'));
try {
  check('the CLI default survives the driver cache and a restart', () => {
    const driver = new Driver({ cacheDir: tmp });
    driver.learn([{ value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-sonnet-5-5', description: 'Sonnet 5.5 · Recommended' }, ...models]);
    const restarted = new Driver({ cacheDir: tmp });
    const row = restarted.current({ refresh: false }).models.find((m) => m.value === 'default');
    assert.ok(row, 'the cache retains the default row');
    assert.equal(row.displayName, 'Default (Sonnet 5.5)');
  });
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
if (body('defaultModelNotice')) {
  vm.runInContext(body('defaultModelNotice'), ctx);
  const alias = { value: 'default', defaultName: 'Sonnet 5.5', defaultValue: 'sonnet' };
  models.push(alias);
  delete settings.modelPicked;
  ctx.chosenModels.claude = 'opus';
  check('an unflagged Opus pick offers the known different default', () => {
    assert.equal(ctx.defaultModelNotice().name, 'Opus 5.5');
    assert.equal(ctx.defaultModelNotice().defaultName, 'Sonnet 5.5');
  });
  check('an unknown default does not guess a migration', () => {
    delete alias.defaultValue;
    assert.equal(ctx.defaultModelNotice(), null);
    alias.defaultValue = 'sonnet';
  });
  check('a matching Opus default needs no notice', () => {
    alias.defaultValue = 'opus';
    assert.equal(ctx.defaultModelNotice(), null);
    alias.defaultValue = 'sonnet';
  });
  check('a real pick needs no notice', () => {
    settings.modelPicked = true;
    assert.equal(ctx.defaultModelNotice(), null);
    settings.modelPicked = false;
  });
  const handlers = new Map();
  ctx.ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
  const start = source.indexOf("ipcMain.handle('agent:resolveDefaultModel'");
  vm.runInContext(source.slice(start, source.indexOf('\n  });', start) + 6), ctx);
  check('Keep Opus saves an explicit pick and does not switch it', () => {
    handlers.get('agent:resolveDefaultModel')({}, { keep: true });
    assert.equal(ctx.chosenModels.claude, 'opus');
    assert.equal(settings.modelPicked, true);
    assert.equal(ctx.defaultModelNotice(), null);
  });
  check('Use default clears the old choice and acknowledges once', () => {
    settings.modelPicked = false;
    settings.defaultModelAcknowledged = false;
    handlers.get('agent:resolveDefaultModel')({}, { keep: false });
    assert.equal(ctx.modelFor('claude'), null);
    assert.equal(settings.defaultModelAcknowledged, true);
    assert.equal(ctx.defaultModelNotice(), null);
    assert.equal(handlers.get('agent:resolveDefaultModel')({}, { keep: true }).stale, true);
  });
}
assert.equal(failures.length, 0, failures.join(', '));
