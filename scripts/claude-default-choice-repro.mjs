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
assert.equal(failures.length, 0, failures.join(', '));
