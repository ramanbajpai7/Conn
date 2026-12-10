/* #194 in real Electron, with the verify driver's stand-in agent and a
   disposable HOME. Run with xvfb-run on PATH; no model account is used. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, stop, evaluate, click, say, shot } from '../.claude/skills/verify/drive.mjs';
const teammate = 'tm_abcdef123456';
const routine = 'rt_abcdef123456';
const write = fs.writeFileSync;
fs.writeFileSync = function(file, data, ...args) {
  if (String(file).endsWith('/home/.conn/settings.json')) {
    data = JSON.stringify({ ...JSON.parse(data), startup: { checkUpdates: false } });
  }
  const result = write.call(this, file, data, ...args);
  if (String(file).endsWith('/home/.conn/open-projects.json')) {
    const dir = path.dirname(file);
    const project = JSON.parse(data)[0];
    write(path.join(dir, 'teammates.json'), JSON.stringify([{ id: teammate, name: 'Bram', dir: project, provider: 'claude', review: false }]));
    write(path.join(dir, 'routines.json'), JSON.stringify({ routines: [{ id: routine, teammate,
      name: 'Morning check', prompt: 'Check the shop', on: false,
      schedule: { repeat: 'daily', at: ['09:00'] },
      createdAt: Date.now() - 86400000, updatedAt: Date.now(),
    }] }));
  }
  return result;
};
let s;
try {
  s = await boot({ xvfb: true });
  fs.writeFileSync = write;
  const page = (code) => evaluate(s, code, { awaitPromise: true });
  const until = async (fn) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      const result = await fn();
      if (result) return result;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('UI did not reach the expected calendar state');
  };
  await until(() => page(`!document.getElementById('boot')`));
  await page('window.connChat.schedule()');
  await until(() => page(`!!document.querySelector('[data-slot="schedule-routines"] [data-routine="${routine}"]')`));
  assert.ok(await page(`document.querySelectorAll('[data-slot="schedule-block"]:not([data-manual])').length > 0`));
  await new Promise((r) => setTimeout(r, 600));
  await click(s, 'More for Morning check');
  await click(s, 'Run now');
  const run = await until(async () => {
    const list = await page('window.conn.routines.list()');
    return list.runs.find((r) => r.manual && r.state === 'running');
  });
  const target = `css=[data-slot="schedule-block"][data-run="${run.id}"]`;
  await until(() => page(`!!document.querySelector('[data-run="${run.id}"][data-state="running"]')`));
  assert.equal(await page(`Number(document.querySelector('[data-run="${run.id}"]').dataset.at)`), run.startedAt);
  assert.ok(await page(`!!document.querySelector('[data-run="${run.id}"]').closest('[data-today]')`));
  await click(s, target);
  await until(() => page(`document.querySelector('[data-slot="schedule-picked"]')?.innerText.includes('Running')`));
  console.log('PASS Run now appears in today\'s column at its actual start time and opens its running details');
  await say(s, 'Morning check done: all green');
  await until(() => page(`!!document.querySelector('[data-run="${run.id}"][data-state="done"]')`));
  await until(() => page(`document.querySelector('[data-slot="schedule-picked"]')?.innerText.includes('Morning check done: all green')`));
  assert.equal(await page(`document.querySelector('[data-run="${run.id}"]').classList.contains('opacity-60')`), false);
  assert.equal(await page(`document.querySelector('[data-slot="schedule-picked"]').innerText.includes('Skip this one')`), false);
  console.log('PASS selected manual run updates to its finished result, including when its routine is off');
  while (await page(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === 'Later')`)) await click(s, 'Later');
  await until(() => page(`!document.querySelector('[data-sonner-toast][data-visible="true"]')`));
  const screenshot = process.env.SHOT_PATH || '/tmp/conn-manual-run-calendar.png';
  await shot(s, screenshot);
  console.log(`png ${screenshot}`);
} catch (error) {
  if (s) {
    console.log(await evaluate(s, 'document.body.innerText'));
    console.log('png', await shot(s, '/tmp/conn-manual-run-calendar-failure.png'));
  }
  throw error;
} finally {
  fs.writeFileSync = write;
  if (s) await stop(s);
}
