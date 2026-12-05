#!/usr/bin/env node
/* Independent verification of the Screen tab's remaining states and two
   lifecycle edges, in the real app through handoff-harness.mjs (Xvfb, a
   conn-verify-* HOME, the stub agents, claude against the stand-in API).

   Shots: unavailable (dark), the editor's switch with Docker away (light and
   dark), the error state (light and dark), sleeping (dark). Then two probes:
   a renderer reload while the person holds control, and a graceful
   app.quit() while the computer runs. A `docker` shim first on PATH fails
   like a stopped daemon (`down`) or fails `docker run` (`failrun`), and
   otherwise execs /usr/bin/docker. Only conn-computer-<id> and
   conn-home-<id> of this run's teammate are ever removed, by exact name. */
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drive, safeBoot, cleanupShims, SHIMS } from './handoff-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CONN_COMPUTER_SHOTS || '/tmp/conn-verify-shots/computer';
const DOCKER = '/usr/bin/docker';
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const realDocker = (...a) => { try { return childProcess.execFileSync(DOCKER, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
fs.mkdirSync(OUT, { recursive: true });
const CTL = path.join(SHIMS, 'docker-ctl');
fs.mkdirSync(CTL);
fs.writeFileSync(path.join(SHIMS, 'docker'), `#!/bin/bash
CTL=${J(CTL)}
if [ -e "$CTL/down" ]; then echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2; exit 1; fi
if [ "$1" = run ] && [ -e "$CTL/failrun" ]; then echo "docker: Error response from daemon: driver failed programming external connectivity on endpoint: Bind for 127.0.0.1 failed: port is already allocated." >&2; exit 125; fi
exec ${J(DOCKER)} "$@"
`, { mode: 0o755 });
const flag = (n, on) => (on ? fs.writeFileSync(path.join(CTL, n), '') : fs.rmSync(path.join(CTL, n), { force: true }));
flag('down', true);

const api = childProcess.spawn(process.execPath, [path.join(ROOT, 'scripts/fake-responses-api.mjs'), path.join(os.tmpdir(), `cv-${process.pid}.jsonl`)], { stdio: ['ignore', 'pipe', 'inherit'] });
const codexPort = await new Promise((resolve) => api.stdout.on('data', (d) => { const m = /port (\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); }));
const { stop, evaluate, click, key, type, shot } = drive;
const report = (k, v) => console.log(`RESULT ${k}: ${typeof v === 'string' ? v : J(v)}`);
let s = null; let ada = null;
try {
  s = await safeBoot({ codexPort });
  const inMain = (e) => evaluate(s, e, { main: true, awaitPromise: true });
  const inPage = (e) => evaluate(s, e, { awaitPromise: true });
  const until = async (fn, ms = 10000) => { const end = Date.now() + ms; let g; while (Date.now() < end && !(g = await fn().catch(() => null))) await sleep(150); return g; };
  const later = async () => { for (let i = 0; i < 4; i++) { if (!await inPage(`[...document.querySelectorAll('[data-sonner-toast] button')].some((b) => b.textContent === 'Later')`)) return; await click(s, 'Later').catch(() => {}); } };
  const snap = async (n) => { await later(); await sleep(300); await shot(s, path.join(OUT, `${n}.png`)); console.log(`  shot ${n}.png`); };
  const theme = async (t) => { await inPage(`window.conn.settings.set({ appearance: { theme: '${t}' } })`); await sleep(700); };
  const view = () => inPage(`document.querySelector('#computer-view')?.innerText || ''`);
  const status = () => inPage(`document.querySelector('[data-slot=computer-status]')?.innerText || ''`);

  // Round 2 (lead's adaptation, assertions unchanged): computers are shared
  // by default now, and this repro's names and cleanup are per teammate, so
  // it runs in "a computer for each teammate" mode. A teammate's chat opens
  // its panel rather than the Screen, so the Screen tab is opened by command.
  await inPage(`window.conn.settings.set({ computers: { mode: 'each' } })`);
  const openScreen = () => inMain(`(() => { const win = electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL())); win.webContents.send('app:command', { name: 'screen', open: true }); return 1; })()`);
  ada = (await inPage(`window.conn.teammates.create({ name: 'Ada', dir: ${J(s.project)}, mode: 'auto', computer: true })`)).teammate;
  await inPage(`window.connChat.startTeammate(${J(ada)})`);
  await sleep(800);
  await openScreen();
  await until(async () => /Docker is not running/.test(await view()), 15000);
  await theme('dark');
  await snap('verify-unavailable-dark');

  // Editor with Docker away: the switch is off and disabled, with the reason.
  await click(s, 'css=[data-slot=teammates-fold] ~ button[title="New teammate"]');
  const sw = await until(() => inPage(`(() => { const e = document.querySelector('[data-slot=teammate-computer-switch]'); return e && e.disabled ? { checked: e.getAttribute('aria-checked'), disabled: e.disabled, text: e.parentElement.innerText } : null; })()`), 8000);
  report('editor switch with Docker away', sw);
  await snap('verify-editor-docker-away-dark');
  await theme('light');
  await snap('verify-editor-docker-away-light');
  await key(s, 'Escape');
  await sleep(500);

  // Error state: docker run fails.
  flag('down', false);
  flag('failrun', true);
  await click(s, 'Check again');
  await until(async () => /did not start/.test(await view()), 60000);
  report('error view', await view());
  await snap('verify-error-light');
  await theme('dark');
  await snap('verify-error-dark');
  await theme('light');
  flag('failrun', false);
  await click(s, 'Try again');
  const live = await until(() => inPage(`document.querySelector('[data-slot=computer-screen]')?.dataset.link === 'live'`), 90000);
  report('running after Try again', !!live);

  // Probe 1: take control, then reload the window.
  await click(s, 'Take control');
  await until(async () => /You have control/.test(await status()), 5000);
  await inPage('location.reload()').catch(() => {});
  await sleep(4000);
  await until(() => inPage(`!!document.querySelector('[data-teammate="${ada.id}"]')`), 15000);
  await inPage(`window.connChat.startTeammate(${J(ada)})`).catch(() => {});
  await sleep(800);
  await openScreen().catch(() => {});
  await until(async () => /Running|control/.test(await status()), 15000);
  report('bar after reload', await status());
  await snap('verify-after-reload-with-control');
  // An agent click in Auto mode (no card): main still says the person has control.
  await inPage(`document.querySelector('#composer [contenteditable="true"]').focus()`);
  await type(s, 'tool mcp__preview__computer_click {"x":100,"y":100} ;; say: clicked it.', { enter: true });
  const said = await until(() => inPage(`document.body.innerText.includes('clicked it.')`), 45000);
  await sleep(500);
  report('agent turn finished', !!said);
  report('person-has-control refusal shown in transcript', await inPage(`document.body.innerText.includes('has control')`));
  await inPage(`[...document.querySelectorAll('button')].find((b) => /computer step|Click/.test(b.innerText))?.click()`).catch(() => {});
  await sleep(500);
  await snap('verify-agent-refused-after-reload');

  // Sleeping, dark.
  await click(s, 'css=button[title="Put the computer to sleep. Its files are kept."]');
  await until(async () => /asleep/.test(await view()), 30000);
  await theme('dark');
  await snap('verify-sleeping-dark');
  await theme('light');

  // Probe 2: wake, then a graceful app.quit() while it runs.
  await click(s, 'Wake');
  await until(() => inPage(`document.querySelector('[data-slot=computer-screen]')?.dataset.link === 'live'`), 60000);
  report('container before quit', realDocker('inspect', '--format', '{{.State.Status}}', `conn-computer-${ada.id}`));
  const t0 = Date.now();
  await inMain(`(electron.app.quit(), 1)`).catch(() => {});
  await until(async () => realDocker('inspect', '--format', '{{.State.Status}}', `conn-computer-${ada.id}`) === null, 20000);
  report('container after graceful quit', `${realDocker('inspect', '--format', '{{.State.Status}}', `conn-computer-${ada.id}`) || 'gone'} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
} catch (e) {
  console.log('ERROR', e.stack);
} finally {
  if (s) await stop(s).catch((e) => console.log(`stop: ${e.message}`));
  api.kill();
  if (ada?.id) {
    realDocker('rm', '--force', `conn-computer-${ada.id}`);
    realDocker('volume', 'rm', '--force', `conn-home-${ada.id}`);
    realDocker('network', 'rm', `conn-net-${ada.id}`);
    report('left in Docker', (realDocker('ps', '-aq', '--filter', `label=conn.teammate=${ada.id}`) || '') + (realDocker('volume', 'ls', '-q', '--filter', `label=conn.teammate=${ada.id}`) || ''));
  }
  cleanupShims();
}
