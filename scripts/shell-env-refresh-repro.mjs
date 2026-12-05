/* Issue #101: a failed focus-time shell refresh must retain the last good
   PATH and adopted variables. Uses real child processes and the real 5s
   timeout, with a disposable shell and Claude executable. No dependencies. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

if (process.platform === 'win32') {
  console.log('SKIP: Windows does not capture a login-shell environment.');
  process.exit(0);
}
const require = createRequire(import.meta.url);
const root = process.env.CONN_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-env-refresh-'));
const original = { ...process.env };
const shell = path.join(tmp, 'shell');
const modeFile = path.join(tmp, 'mode');
const bin = path.join(tmp, 'bin');
const nextBin = path.join(tmp, 'next-bin');
const failures = [];
const check = (name, fn) => {
  try { fn(); console.log(`PASS ${name}`); }
  catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message}`); }
};
try {
  for (const dir of [bin, nextBin]) {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  fs.writeFileSync(shell, `#!${process.execPath}
const fs = require('fs');
const mode = fs.readFileSync(${JSON.stringify(modeFile)}, 'utf8');
if (mode === 'timeout') setInterval(() => {}, 1000);
else if (mode === 'empty') console.log('profile output without markers');
else if (mode === 'no-path') console.log('__conn_env__\\nANTHROPIC_BASE_URL=https://incomplete.invalid\\n__conn_env__');
else {
  const dir = mode === 'next' ? ${JSON.stringify(nextBin)} : ${JSON.stringify(bin)};
  console.log('__conn_env__');
  console.log('PATH=' + dir);
  if (mode !== 'next') {
    console.log('ANTHROPIC_BASE_URL=https://fixture.invalid');
    console.log('CLAUDE_CONFIG_DIR=/fixture/config');
    console.log('HTTPS_PROXY=http://fixture.invalid:8080');
    console.log('ANTHROPIC_AUTH_TOKEN=fixture-only');
  }
  console.log('UNUSED=last');
  console.log('__conn_env__');
}
`, { mode: 0o755 });
  // Keep this process's own variables from overriding the disposable shell.
  for (const name of Object.keys(process.env)) {
    if (/^(ANTHROPIC_|CLAUDE_|HTTPS_PROXY$)/.test(name)) delete process.env[name];
  }
  process.env.PATH = path.join(tmp, 'launcher-bin');
  process.env.SHELL = shell;
  const env = require(path.join(root, 'src/main/shell-env.js'));
  const { claudeBinary } = require(path.join(root, 'src/main/driver.js'));

  fs.writeFileSync(modeFile, 'empty');
  await env.ready();
  check('first failed capture falls back to the launcher PATH', () => assert.equal(env.cached(), process.env.PATH));
  fs.writeFileSync(modeFile, 'good');
  await env.reask();
  const goodPath = env.cached();
  const good = env.env();
  check('successful capture finds Claude and adopts shell variables', () => {
    assert.equal(claudeBinary(), path.join(bin, 'claude'));
    assert.equal(good.ANTHROPIC_AUTH_TOKEN, 'fixture-only');
    assert.equal(good.CLAUDE_CONFIG_DIR, '/fixture/config');
    assert.equal(good.HTTPS_PROXY, 'http://fixture.invalid:8080');
  });
  for (const mode of ['timeout', 'empty', 'spawn-error', 'no-path']) {
    fs.writeFileSync(modeFile, mode);
    process.env.SHELL = mode === 'spawn-error' ? path.join(tmp, 'missing-shell') : shell;
    const refresh = env.reask();
    check(`${mode}: concurrent rechecks share one capture`, () => assert.equal(env.reask(), refresh));
    await refresh;
    check(`${mode}: keeps the good PATH, Claude and adopted variables`, () => {
      assert.equal(env.cached(), goodPath);
      assert.equal(claudeBinary(), path.join(bin, 'claude'));
      for (const key of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'HTTPS_PROXY']) {
        assert.equal(env.env()[key], good[key], key);
      }
    });
    // Restore a successful capture to isolate the next failure on old code.
    process.env.SHELL = shell;
    fs.writeFileSync(modeFile, 'good');
    await env.reask();
  }
  fs.writeFileSync(modeFile, 'next');
  await env.reask();
  check('a later successful capture replaces PATH and removes old shell variables', () => {
    assert.equal(claudeBinary(), path.join(nextBin, 'claude'));
    assert.equal(env.env().ANTHROPIC_AUTH_TOKEN, undefined);
    assert.equal(env.env().HTTPS_PROXY, undefined);
  });
} finally {
  for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
  Object.assign(process.env, original);
  fs.rmSync(tmp, { recursive: true, force: true });
}
assert.equal(failures.length, 0, failures.join(', '));
