/* Issue #73 in the real app. Seed only disposable settings and model caches,
   then use the verify skill's stand-in sessions and real notice buttons.
   Requires a built renderer and a display. No real CLI or model runs. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as drive from '../.claude/skills/verify/drive.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-default-ui-'));
const bin = path.join(tmp, 'claude');
fs.writeFileSync(bin, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
const models = (same = false) => [
  { value: 'default', displayName: 'Default', description: `${same ? 'Opus' : 'Sonnet'} 5.5 · Recommended`, resolvedModel: `claude-${same ? 'opus' : 'sonnet'}-5-5` },
  { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5' },
  { value: 'sonnet', displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5' },
];
try {
  for (const mode of ['keep', 'default', 'matching', 'picked', 'cold']) {
    let s;
    const write = fs.writeFileSync;
    let seeded = false;
    fs.writeFileSync = (file, data, ...args) => {
      if (seeded && String(file).endsWith('/home/.conn/settings.json')) {
        data = JSON.stringify({ ...JSON.parse(data),
          onboarding: { done: true }, startup: { checkUpdates: false }, claude: { binary: bin },
          agent: { model: mode === 'cold' ? '' : 'opus', modelPicked: mode === 'picked', provider: 'claude' },
        });
      }
      const result = write(file, data, ...args);
      if (!seeded && String(file).endsWith('/home/.conn/open-projects.json')) {
        seeded = true;
        const home = path.dirname(path.dirname(String(file)));
        write(path.join(home, '.conn/settings.json'), JSON.stringify({
          onboarding: { done: true }, startup: { checkUpdates: false }, claude: { binary: bin },
          agent: { model: mode === 'cold' ? '' : 'opus', modelPicked: mode === 'picked', provider: 'claude' },
        }));
        const cache = path.join(path.dirname(home), 'userdata/drivers');
        fs.mkdirSync(cache, { recursive: true });
        write(path.join(cache, 'claude.json'), JSON.stringify({
          installed: true, status: 'ready', binaryPath: bin, endpoint: 'anthropic',
          learned: true, checkedAt: Date.now(), models: mode === 'cold' ? models().slice(1) : models(mode === 'matching'),
        }));
      }
      return result;
    };
    try {
      s = await drive.boot();
      fs.writeFileSync = write;
      const page = (code) => drive.evaluate(s, code, { awaitPromise: true });
      const main = (code) => drive.evaluate(s, code, { main: true, awaitPromise: true });
      const settings = () => JSON.parse(fs.readFileSync(path.join(s.home, '.conn/settings.json'), 'utf8')).agent;
      const wait = async (check) => {
        for (let i = 0; i < 100; i++) {
          if (await check()) return;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(`timed out in ${mode}`);
      };
      await wait(() => page('!!window.connChat'));
      const hasNotice = () => page('document.body.innerText.includes("Your account default is")');
      if (mode === 'keep' || mode === 'default') {
        await wait(hasNotice);
        assert.equal(settings().model, 'opus', 'the notice does not silently switch the old pick');
        if (mode === 'default') await drive.shot(s, '/tmp/conn-default-evidence/notice.png');
        await drive.click(s, mode === 'keep' ? 'Keep Opus' : 'Use default');
        await wait(() => settings().defaultModelAcknowledged === true);
        assert.equal(settings().model, mode === 'keep' ? 'opus' : '');
        assert.equal(settings().modelPicked, mode === 'keep');
        assert.equal(await page('window.conn.agent.defaultModelNotice()'), null);
      } else {
        assert.equal(await page('window.conn.agent.defaultModelNotice()'), null);
        assert.equal(await hasNotice(), false);
      }
      if (mode === 'default' || mode === 'cold') {
        assert.equal((await page('window.conn.agent.models()')).current, 'default');
        await wait(() => page('Array.from(document.querySelectorAll("button")).some((b) => b.title.startsWith("Default"))'));
        await drive.say(s, 'The account default is selected.');
        assert.equal(await main('globalThis.__agent.model'), null, 'the first chat receives no model override');
        await main(`(() => { globalThis.__agent.emit('ready', {sessionId:globalThis.__agent.sessionId,model:'claude-sonnet-5-5'}); return true; })()`);
        assert.equal((await page('window.conn.agent.models()')).current, 'default', 'a reported model does not pin the next session');
        if (mode === 'default') await drive.shot(s, '/tmp/conn-default-evidence/selected.png');
      }
      console.log(`PASS live ${mode}`);
    } finally {
      fs.writeFileSync = write;
      if (s) await drive.stop(s);
    }
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
