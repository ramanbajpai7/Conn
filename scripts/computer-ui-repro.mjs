#!/usr/bin/env node
/* A teammate's computer in the real app, with a real container.

   Ada is made with a computer and her chat opened. Her Screen tab opens on its
   own and first finds Docker away (a docker shim that fails the way a stopped
   daemon does), says so with the fix, and Check again goes on to build the
   image, start the computer and show the live desktop over noVNC. Then: the
   strip keeps its height and the preview its box beside the new tab, the rail
   avatar wears the running glyph, a click lands on the desktop only after Take
   control, Hand back takes it away again, a Claude turn takes a screenshot
   without asking and asks before computer_exec in Ask mode, Sleep removes the
   container and keeps the home, Wake brings it back, the editor shows its
   Computer switch, and deleting Ada with "Also delete its computer" leaves no
   container or volume behind. Light and dark.

   Booted through handoff-harness.mjs: Xvfb, HOME and CONN_CWD in a
   conn-verify-* folder, the stub ACP agents, claude against the local
   stand-in API and codex against fake-responses-api.mjs. The harness PATH
   reaches /usr/bin/docker, but this run puts a `docker` shim first on it, for
   these tests only, that execs /usr/bin/docker unless told to fail like a
   stopped daemon, to report the image missing once (so the build is seen, from
   Docker's cache), or to slow the build output and the run so the Building and
   Starting screens stay up long enough to photograph.

   Everything made is removed by exact name at the end, pass or fail: the
   container conn-computer-<id> and the volume conn-home-<id>. The image
   conn-computer:<hash> is kept for the next run (it carries app=conn).
   Screenshots go to $CONN_COMPUTER_SHOTS, default /tmp/conn-computer-shots. */
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drive, safeBoot, watchNet, providerAddresses, cleanupShims, SHIMS } from './handoff-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CONN_COMPUTER_SHOTS || '/tmp/conn-computer-shots';
const DOCKER = '/usr/bin/docker';
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${typeof detail === 'string' ? detail : J(detail)}`.slice(0, 800)}`);
  if (!ok) failures.push(name);
};
const realDocker = (...args) => {
  try { return childProcess.execFileSync(DOCKER, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
};
fs.mkdirSync(OUT, { recursive: true });

// The shim. Its switches are files in CTL, so the run flips them without a restart.
const CTL = path.join(SHIMS, 'docker-ctl');
fs.mkdirSync(CTL);
fs.writeFileSync(path.join(SHIMS, 'docker'), `#!/bin/bash
CTL=${J(CTL)}
if [ -e "$CTL/down" ]; then
  echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2
  exit 1
fi
if [ "$1" = image ] && [ "$2" = inspect ] && [ -e "$CTL/rebuild" ]; then
  rm -f "$CTL/rebuild"
  echo "Error response from daemon: No such image" >&2
  exit 1
fi
if [ "$1" = build ] && [ -e "$CTL/slow" ]; then
  ${J(DOCKER)} "$@" > >(while IFS= read -r line; do printf '%s\\n' "$line"; case "$line" in Step*) sleep 0.5;; esac; done) 2>&1 &
  pid=$!
  trap 'kill $pid 2>/dev/null' TERM INT
  wait $pid
  exit $?
fi
if [ "$1" = run ] && [ -e "$CTL/slow" ]; then sleep 4; fi
exec ${J(DOCKER)} "$@"
`, { mode: 0o755 });
const flag = (name, on) => (on ? fs.writeFileSync(path.join(CTL, name), '') : fs.rmSync(path.join(CTL, name), { force: true }));
flag('down', true);

const log = path.join(os.tmpdir(), `conn-computer-ui-responses-${process.pid}.jsonl`);
const api = childProcess.spawn(process.execPath, [path.join(ROOT, 'scripts/fake-responses-api.mjs'), log], { stdio: ['ignore', 'pipe', 'inherit'] });
const codexPort = await new Promise((resolve) => api.stdout.on('data', (d) => { const m = /port (\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); }));

const { stop, evaluate, click, key, type, shot, bounds } = drive;
let s = null;
let net = null;
let ada = null;
try {
  s = await safeBoot({ codexPort });
  net = watchNet(s, await providerAddresses());
  console.log(`session ${s.dir}`);
  const inMain = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
  const inPage = (expr) => evaluate(s, expr, { awaitPromise: true });
  const until = async (fn, ms = 10000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end && !(got = await fn().catch(() => null))) await sleep(150);
    return got;
  };
  const later = async () => {
    for (let i = 0; i < 4; i++) {
      if (!await inPage(`[...document.querySelectorAll('[data-sonner-toast] button')].some((b) => b.textContent === 'Later')`)) return;
      await click(s, 'Later').catch(() => {});
    }
  };
  const snap = async (name, opts) => { await later(); await sleep(250); await shot(s, path.join(OUT, `${name}.png`), opts); console.log(`  shot ${name}.png`); };
  const view = () => inPage(`document.querySelector('#computer-view')?.innerText || ''`);
  const status = () => inPage(`document.querySelector('[data-slot=computer-status]')?.innerText || ''`);
  const stripHeight = () => inPage(`Math.round(document.querySelector('section#right [role=tablist]').getBoundingClientRect().height)`);
  const tabs = () => inPage(`[...document.querySelectorAll('section#right [role=tab]')].map((t) => t.innerText.trim())`);
  const name = (id) => `conn-computer-${id}`;

  // The app finds the shim, not /usr/bin/docker, ahead of anything else.
  const seen = await inMain(`req('child_process').execFileSync('sh', ['-c', 'command -v docker'], { env: process.env, encoding: 'utf8' }).trim()`);
  check('the app runs the docker shim', seen === path.join(SHIMS, 'docker'), seen);

  // (a) Ada, with a computer, in Ask mode. Her chat opens her Screen tab.
  ada = (await inPage(`window.conn.teammates.create({ name: 'Ada', dir: ${J(s.project)}, mode: 'ask', computer: true })`)).teammate;
  check('the teammate keeps computer: true', ada?.computer === true, ada);
  await inPage(`window.connChat.startTeammate(${J(ada)})`);
  const opened = await until(async () => (await tabs()).some((t) => /Screen/.test(t)), 8000);
  check('her chat opens a Screen tab on its own', !!opened, await tabs());

  // (b) Docker away: the reason and the fix, and a way to look again.
  const away = await until(async () => /Docker is not running/.test(await view()), 10000);
  check('a stopped daemon reads as Docker is not running', !!away, await view());
  check('the fix is given', /systemctl start docker/.test(await view()), await view());
  await snap('unavailable');

  // (c) Docker back. Check again builds (from cache, slowed), then starts.
  flag('down', false);
  flag('rebuild', true);
  flag('slow', true);
  await click(s, 'Check again');
  const building = await until(async () => /^Step \d+ of \d+ · /.test(await inPage(`document.querySelector('[data-slot=computer-progress]')?.innerText || ''`)), 20000);
  check('the build shows its progress', !!building, await view());
  await snap('building');
  const starting = await until(async () => /Starting Ada's computer/.test(await view()), 120000);
  check('then Starting', !!starting, await view());
  await snap('starting');
  flag('slow', false);
  const live = await until(() => inPage(`document.querySelector('[data-slot=computer-screen]')?.dataset.link === 'live'`), 60000);
  check('then Running, with the desktop live over noVNC', !!live && /Running/.test(await status()), await status());
  // Something on the desktop to look at: a terminal and the file manager on
  // the project folder, opened from here as setup (the agent's own turn is
  // further down).
  realDocker('exec', '--detach', '--user', 'conn', '--env', 'DISPLAY=:0', name(ada.id), 'xterm', '-geometry', '92x22+40+40', '-e', 'bash', '-lc', 'cd /workspace && ls -la && exec bash');
  realDocker('exec', '--detach', '--user', 'conn', '--env', 'DISPLAY=:0', name(ada.id), 'pcmanfm', '/workspace');
  await sleep(3000);
  // The desktop's own colour (#334155) is on the canvas: the picture is real.
  const pixel = await inPage(`(() => {
    const c = document.querySelector('[data-slot=computer-screen] canvas');
    if (!c) return null;
    const d = c.getContext('2d').getImageData(c.width - 30, c.height - 60, 1, 1).data;
    return [d[0], d[1], d[2], c.width, c.height];
  })()`);
  check('the canvas shows the 1280x800 desktop', pixel && pixel[3] === 1280 && pixel[4] === 800 && Math.abs(pixel[0] - 0x33) < 6 && Math.abs(pixel[1] - 0x41) < 6 && Math.abs(pixel[2] - 0x55) < 6, pixel);
  check('its container runs, labelled app=conn', realDocker('inspect', '--format', '{{index .Config.Labels "app"}}', name(ada.id)) === 'conn');
  check('the rail avatar wears the running glyph', await until(() => inPage(`!!document.querySelector('[data-teammate="${ada.id}"] [data-slot=computer-on]')`), 5000));
  await snap('running-light');
  await snap('running-light-column', { css: 'section#right' });

  // (d) Beside a browser tab: the strip keeps its height, the preview its box,
  // and the preview is put away while the Screen tab is in front.
  const screenHeight = await stripHeight();
  await key(s, 'Ctrl+Shift+B');
  await until(async () => (await tabs()).length > 1, 5000);
  await sleep(800);
  const browserHeight = await stripHeight();
  check('the strip keeps its height', screenHeight === browserHeight, `${screenHeight} then ${browserHeight}`);
  const box = await bounds(s).catch((e) => ({ match: false, error: e.message }));
  check('the preview is placed in its box', box.match === true, box);
  await click(s, 'css=section#right [role=tab][title=Screen]');
  await until(() => inPage(`!document.querySelector('#computer-view')?.hidden`), 4000);
  await sleep(800);
  // Main's own view of it: no page view is shown over the Screen tab's box.
  const r = await inPage(`(() => { const r = document.querySelector('#computer-view').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const views = await inMain(`(() => {
    const win = electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL()));
    return win.contentView.children
      .filter((v) => v.__shown !== false && v.webContents && !v.webContents.isDestroyed() && v.webContents !== win.webContents)
      .map((v) => ({ ...v.getBounds(), url: v.webContents.getURL() }));
  })()`);
  const over = (views || []).filter((v) => v.width > 1 && v.height > 1 && v.x < r.x + r.width && r.x < v.x + v.width && v.y < r.y + r.height && r.y < v.y + v.height);
  check('no page view is shown over the Screen tab', over.length === 0, { r, views });
  check('the desktop is still live after the tab swap', await until(() => inPage(`document.querySelector('[data-slot=computer-screen]')?.dataset.link === 'live'`), 10000));

  // (e) A click on the screen moves nothing until Take control, then lands
  // where it was aimed.
  const mouse = () => {
    const out = realDocker('exec', '--user', 'conn', '--env', 'DISPLAY=:0', name(ada.id), 'xdotool', 'getmouselocation', '--shell') || '';
    return { x: Number(/X=(\d+)/.exec(out)?.[1]), y: Number(/Y=(\d+)/.exec(out)?.[1]) };
  };
  const aim = async (fx, fy) => inPage(`(() => {
    const c = document.querySelector('[data-slot=computer-screen] canvas').getBoundingClientRect();
    return { at: Math.round(c.x + c.width * ${fx}) + ',' + Math.round(c.y + c.height * ${fy}), want: { x: Math.round(1280 * ${fx}), y: Math.round(800 * ${fy}) } };
  })()`);
  const before = mouse();
  const first = await aim(0.3, 0.4);
  await click(s, `xy=${first.at}`);
  await sleep(600);
  const viewOnly = mouse();
  check('a click while watching does not reach the computer', viewOnly.x === before.x && viewOnly.y === before.y, { before, viewOnly });
  await click(s, 'Take control');
  const took = await until(async () => /You have control/.test(await status()), 5000);
  check('Take control says who has it', !!took && /Ada waits until you hand it back/.test(await status()), await status());
  check('the screen is marked as yours', await inPage(`document.querySelector('[data-slot=computer-screen]')?.dataset.control === 'true'`));
  const second = await aim(0.6, 0.5);
  await click(s, `xy=${second.at}`);
  await sleep(600);
  const moved = mouse();
  check('a click in control lands where it was aimed', Math.abs(moved.x - second.want.x) <= 4 && Math.abs(moved.y - second.want.y) <= 4, { moved, want: second.want });
  await snap('you-have-control');
  await click(s, 'Hand back');
  const back = await until(async () => /^Running/.test(await status()), 5000);
  check('Hand back returns it to Ada', !!back && await inPage(`!document.querySelector('[data-slot=computer-screen]')?.dataset.control`), await status());

  // (f) A Claude turn in Ask mode: a screenshot goes through, computer_exec
  // asks first and then runs in /workspace, which is the project folder.
  await inPage(`document.querySelector('#composer [contenteditable="true"]').focus()`);
  await type(s, 'tool mcp__preview__computer_screenshot {} ;; tool mcp__preview__computer_exec {"command":"echo hello from $(hostname) > /workspace/from-computer.txt && cat /workspace/from-computer.txt"} ;; say: The desktop is up, and I left a note in the project.', { enter: true });
  const card = await until(() => inPage(`document.body.innerText.includes('Allow computer_exec?')`), 30000);
  check('computer_exec asks in Ask mode', !!card, await inPage('document.querySelector("#chat")?.innerText.slice(-1500) || document.body.innerText.slice(-1500)'));
  const asked = await inPage(`document.body.innerText`);
  check('the card shows the command', /echo hello from/.test(asked), asked.slice(-1200));
  await snap('agent-turn-permission');
  await click(s, 'Allow');
  const said = await until(() => inPage(`document.body.innerText.includes('I left a note in the project')`), 45000);
  check('the turn finishes', !!said);
  const note = fs.existsSync(path.join(s.project, 'from-computer.txt')) ? fs.readFileSync(path.join(s.project, 'from-computer.txt'), 'utf8').trim() : '';
  check('the command ran in the computer, on the project folder', note === 'hello from computer', note);
  const decided = await inMain('globalThis.__decided');
  check('one card was asked, for computer_exec: the screenshot went through without one', Array.isArray(decided) && decided.length === 1 && decided[0].decision === 'allow', decided);
  await snap('agent-turn-done');

  // (g) Sleep: the container goes, the home stays. Wake brings it back live.
  await click(s, 'css=button[title="Put the computer to sleep. Its files are kept."]');
  const asleep = await until(async () => /Ada's computer is asleep/.test(await view()), 30000);
  check('Sleep puts it to sleep', !!asleep, await view());
  check('the container is gone', realDocker('container', 'inspect', name(ada.id)) === null);
  check('the home volume is kept', realDocker('volume', 'inspect', '--format', '{{.Name}}', `conn-home-${ada.id}`) === `conn-home-${ada.id}`);
  check('the rail glyph goes with it', await until(() => inPage(`!document.querySelector('[data-teammate="${ada.id}"] [data-slot=computer-on]')`), 5000));
  await snap('sleeping');
  await click(s, 'Wake');
  const woke = await until(() => inPage(`document.querySelector('[data-slot=computer-screen]')?.dataset.link === 'live'`), 60000);
  check('Wake brings the desktop back', !!woke, await view());
  await sleep(1500);
  await snap('woken');

  // (h) Dark.
  await inPage(`window.conn.settings.set({ appearance: { theme: 'dark' } })`);
  await sleep(800);
  await snap('running-dark');
  await click(s, 'Take control');
  await until(async () => /You have control/.test(await status()), 5000);
  await snap('you-have-control-dark');
  await click(s, 'Hand back');
  await inPage(`window.conn.settings.set({ appearance: { theme: 'light' } })`);
  await sleep(600);

  // (i) The editor's Computer switch, on by default where Docker answers.
  await click(s, 'css=[data-slot=rail-actions] button[title="New teammate"]');
  const sw = await until(() => inPage(`document.querySelector('[data-slot=teammate-computer-switch]')?.getAttribute('aria-checked')`), 6000);
  check('a new teammate gets a computer by default when Docker runs', sw === 'true', sw);
  await snap('editor-computer-switch');
  await key(s, 'Escape');
  await sleep(500);

  // (j) Deleting Ada offers to delete her computer too, with its size.
  await inPage(`document.querySelector('[data-teammate="${ada.id}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 200 }))`);
  await click(s, 'css=[role=menuitem][data-variant=destructive]');
  const dialog = () => inPage('document.querySelector("[role=dialog]")?.innerText || ""');
  const offer = await until(async () => /Also delete its computer/.test(await dialog()), 6000);
  check('delete offers to delete the computer too', !!offer, await dialog());
  // The home's size is asked of docker system df, which takes a few seconds.
  const sized = await until(async () => /Its home \(\d+(\.\d+)? ?(bytes|KB|MB|GB)\)/.test(await dialog()), 20000);
  check('with the size of its home', !!sized, await dialog());
  await click(s, 'Also delete its computer');
  await snap('delete-with-computer');
  await click(s, 'css=[role=dialog] button[data-variant=destructive]');
  const gone = await until(async () => realDocker('container', 'inspect', name(ada.id)) === null && realDocker('volume', 'inspect', `conn-home-${ada.id}`) === null, 30000);
  check('deleting with the box ticked removes container and volume', !!gone);
} finally {
  if (net) {
    const traffic = net.stop();
    check('no agent process reached past the machine', traffic.bad.length === 0, traffic.bad);
  }
  if (s) await stop(s).catch((e) => console.log(`stop: ${e.message}`));
  api.kill();
  fs.rmSync(log, { force: true });
  // Exact names only: this run's container and volume.
  if (ada?.id) {
    realDocker('rm', '--force', `conn-computer-${ada.id}`);
    realDocker('volume', 'rm', '--force', `conn-home-${ada.id}`);
    const left = realDocker('ps', '--all', '--quiet', '--filter', `label=conn.teammate=${ada.id}`) || '';
    const vols = realDocker('volume', 'ls', '--quiet', '--filter', `label=conn.teammate=${ada.id}`) || '';
    check('nothing of this run is left in Docker', !left && !vols, { left, vols });
  }
  cleanupShims();
}
console.log(failures.length ? `computer-ui-repro: ${failures.length} failed` : `computer-ui-repro: all passed, shots in ${OUT}`);
process.exit(failures.length ? 1 : 0);
