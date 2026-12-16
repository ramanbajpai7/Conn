/* Failed checksum generation must never replace a usable release manifest. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-release-sums-'));
const script = fileURLToPath(new URL('../scripts/release-checksums.sh', import.meta.url));
const executable = (name) => {
  for (const dir of process.env.PATH.split(path.delimiter)) {
    const file = path.join(dir, name);
    try { fs.accessSync(file, fs.constants.X_OK); return file; } catch {}
  }
  throw new Error(`missing test utility: ${name}`);
};
const sh = executable('sh');
const old = 'previous known-good checksum manifest\n';
try {
  for (const command of ['sha256sum', 'shasum']) {
    const dir = path.join(root, command, 'dist with spaces');
    const bin = path.join(root, command, 'bin');
    fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(bin);
    for (const tool of ['mktemp', 'mv', 'rm']) fs.symlinkSync(executable(tool), path.join(bin, tool));
    const hash = path.join(bin, command);
    const manifest = path.join(dir, 'SHA256SUMS');
    const artifacts = ['conn-test.deb', 'conn-test.exe', 'conn-test.AppImage', 'conn-test arm64.dmg'];
    for (const name of artifacts) fs.writeFileSync(path.join(dir, name), `fixture ${name}\n`);
    fs.writeFileSync(path.join(dir, 'ignored.txt'), 'not an installer');
    const run = () => spawnSync(sh, [script, dir], { encoding: 'utf8', env: { ...process.env, PATH: bin } });
    for (const output of ['', 'partial hash output']) {
      fs.writeFileSync(hash, `#!/bin/sh\nprintf '%s' '${output}'\nexit 1\n`, { mode: 0o755 });
      fs.writeFileSync(manifest, old);
      const failed = run();
      assert.equal(failed.status, 1);
      assert.equal(fs.readFileSync(manifest, 'utf8'), old, `${command} failure must preserve the previous manifest`);
      assert.ok(!failed.stdout.includes('wrote '));
      assert.deepEqual(fs.readdirSync(dir).sort(), [...artifacts, 'ignored.txt', 'SHA256SUMS'].sort(), 'failed hashes leave no staging files');
      fs.unlinkSync(manifest);
      assert.equal(run().status, 1);
      assert.equal(fs.existsSync(manifest), false, 'a fresh failed run must not publish a partial manifest');
    }
    fs.unlinkSync(hash); fs.symlinkSync(executable(command), hash);
    fs.writeFileSync(manifest, old);
    const success = run();
    assert.equal(success.status, 0, success.stderr);
    const expected = artifacts.map((name) => `${createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex')}  ${name}`).sort();
    assert.deepEqual(fs.readFileSync(manifest, 'utf8').trim().split('\n').sort(), expected);
    assert.deepEqual(fs.readdirSync(dir).sort(), [...artifacts, 'ignored.txt', 'SHA256SUMS'].sort());
    console.log(`PASS ${command}: empty/partial failures preserve old manifests, fresh failures publish nothing, success hashes all installer types`);
    for (const tool of ['mktemp', 'mv']) {
      const utility = path.join(bin, tool);
      fs.unlinkSync(utility);
      fs.writeFileSync(utility, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      fs.writeFileSync(manifest, old);
      assert.equal(run().status, 1);
      assert.equal(fs.readFileSync(manifest, 'utf8'), old, `${tool} failure preserves the previous manifest`);
      assert.deepEqual(fs.readdirSync(dir).sort(), [...artifacts, 'ignored.txt', 'SHA256SUMS'].sort());
      fs.unlinkSync(utility); fs.symlinkSync(executable(tool), utility);
    }

    for (const name of artifacts) fs.unlinkSync(path.join(dir, name));
    const good = fs.readFileSync(manifest, 'utf8');
    assert.equal(run().status, 1);
    assert.equal(fs.readFileSync(manifest, 'utf8'), good, 'no-artifact runs preserve the existing manifest');
  }
  console.log('PASS staging/publication failures, no-artifact runs, ignored files, spaced paths and cleanup');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
