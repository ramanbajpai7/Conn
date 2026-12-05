/* Teammates' computers, in plain node against the real computers.js, with a
   fake `docker` first on PATH that logs every argv it is handed and answers
   from a small state file. No real Docker is reached.

   What it holds the lifecycle to: the exact hardening flags, the 127.0.0.1
   publish, the labels, the home volume and the bind mount; that nothing goes
   through a shell (a folder and a command full of shell syntax reach docker
   as single words and run nothing on the host); the states a computer moves
   through; idle sleep, and a viewer keeping it awake; the plain-words reasons
   for Docker missing, down or locked; control refusing input without touching
   the screen; and the mode rules the tools are judged by. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-computers-check-'));
process.env.HOME = path.join(tmp, 'home');
fs.mkdirSync(process.env.HOME);

// ------------------------------------------------------------ fake docker

const BIN = path.join(tmp, 'bin');
const LOG = path.join(tmp, 'docker.jsonl');
const STATE = path.join(tmp, 'docker-state.json');
fs.mkdirSync(BIN);
const FAKE = path.join(tmp, 'fake-docker.cjs');
fs.writeFileSync(FAKE, `
const fs = require('fs');
const argv = process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8'));
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ argv, password: process.env.CONN_VNC_PASSWORD || null, envKeys: Object.keys(process.env).sort() }) + '\\n');
const save = () => fs.writeFileSync(${JSON.stringify(STATE)}, JSON.stringify(st));
const fail = (msg, code = 1) => { process.stderr.write(msg + '\\n'); process.exit(code); };
if (st.mode === 'down') fail('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?');
if (st.mode === 'denied') fail('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock');
const [cmd, sub] = argv;
const name = argv[argv.length - 1];
if (cmd === 'version') { console.log('29.0.0'); process.exit(0); }
if (cmd === 'image' && sub === 'inspect') { if (st.images.includes(name)) { console.log('sha256:abc'); process.exit(0); } fail('Error: No such image: ' + name); }
if (cmd === 'build') {
  for (let i = 1; i <= 3; i++) console.log('Step ' + i + '/3 : RUN thing ' + i);
  // A build that never ends, until it is killed.
  if (st.hangBuild) setInterval(() => {}, 1000);
  else { st.images.push(argv[argv.indexOf('--tag') + 1]); save(); process.exit(0); }
}
if (cmd === 'volume' && sub === 'inspect') { if (st.volumes.includes(name)) { console.log(name); process.exit(0); } fail('Error: No such volume: ' + name); }
if (cmd === 'volume' && sub === 'create') { st.volumes.push(name); save(); console.log(name); process.exit(0); }
if (cmd === 'volume' && sub === 'rm') { if (!st.volumes.includes(name)) fail('Error: No such volume: ' + name); st.volumes = st.volumes.filter((v) => v !== name); save(); console.log(name); process.exit(0); }
if (cmd === 'container' && sub === 'inspect') { if (!st.containers[name]) fail('Error: No such container: ' + name); console.log(st.containers[name].running ? 'true' : 'false'); process.exit(0); }
if (cmd === 'run') {
  if (st.failRun) fail('docker: Error response from daemon: something broke.');
  const n = argv[argv.indexOf('--name') + 1];
  st.containers[n] = { running: true }; save(); console.log('c0ffee'); process.exit(0);
}
if (cmd === 'port') { console.log('127.0.0.1:49999'); process.exit(0); }
if (cmd === 'stop') { if (st.containers[name]) st.containers[name].running = false; save(); console.log(name); process.exit(0); }
if (cmd === 'rm') { delete st.containers[name]; save(); console.log(name); process.exit(0); }
if (cmd === 'logs') process.exit(0);
if (cmd === 'system' && sub === 'df') { console.log(JSON.stringify(st.volumes.map((v) => ({ Name: v, Size: '12.5MB' })))); process.exit(0); }
if (cmd === 'exec') {
  if (argv.includes('conn-shot')) {
    const png = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.write('IHDR', 12, 'ascii'); png.writeUInt32BE(1280, 16); png.writeUInt32BE(800, 20);
    process.stdout.write(png); process.exit(0);
  }
  const at = argv.indexOf('-lc');
  if (at >= 0) { process.stdout.write('ran: ' + argv[at + 1] + '\\n'); process.exit(Number(st.execCode || 0)); }
  process.exit(0);
}
if (!(cmd === 'build' && st.hangBuild)) fail('fake docker: no answer for ' + JSON.stringify(argv));
`);
fs.writeFileSync(path.join(BIN, 'docker'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`, { mode: 0o755 });
const REAL_PATH = process.env.PATH;
process.env.PATH = [BIN, '/usr/bin', '/bin'].join(path.delimiter);
process.env.SECRET_OF_CONN = 'must-not-reach-docker';

const reset = (over = {}) => {
  fs.writeFileSync(STATE, JSON.stringify({ mode: 'ok', images: [], volumes: [], containers: {}, ...over }));
  fs.writeFileSync(LOG, '');
};
const calls = () => fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const argvs = () => calls().map((c) => c.argv);

// ------------------------------------------------------------ harness

let passed = 0;
const failures = [];
const check = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e.stack || e.message}`);
  }
};

const { Computers, runArgs, unavailableReason, imageHash, browserUrl, CONTROL_REFUSAL, LIMITS } = require(path.join(ROOT, 'src/main/computers.js'));
const { decide } = require(path.join(ROOT, 'src/main/modes.js'));
const { normalize } = require(path.join(ROOT, 'src/shared/teammate.js'));
const { computerTool } = require(path.join(ROOT, 'src/shared/computer-tools.js'));

const ID = 'tm_abc123def';
// A folder whose name is shell syntax: if any of it reached a shell, the file
// below would appear.
const PWNED = path.join(tmp, 'pwned');
const DIR = path.join(tmp, `work, "quoted" $(touch ${PWNED}); echo`);
fs.mkdirSync(DIR, { recursive: true });
const shots = path.join(tmp, 'shots');

function make({ teammate, now, idleMs } = {}) {
  let clock = 1_000_000;
  const c = new Computers({
    teammate: teammate || ((id) => (id === ID ? { id, name: 'Ada', dir: DIR, computer: true } : null)),
    shotDir: shots,
    ready: async () => true,
    readyMs: 2000,
    now: now || (() => clock),
    idleMs: idleMs || 15 * 60 * 1000,
  });
  const states = [];
  c.on('status', (s) => states.push(s.state));
  return { c, states, tick: (ms) => { clock += ms; } };
}

const runCall = () => calls().find((x) => x.argv[0] === 'run');
const flag = (argv, name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));

// ------------------------------------------------------------ run flags

await check('run-args-hardening', () => {
  const args = runArgs({ id: ID, dir: '/home/me/project', image: 'conn-computer:abc' });
  assert.equal(args[0], 'run');
  assert.deepEqual(flag(args, '--cap-drop'), ['ALL']);
  assert.ok(!args.includes('--cap-add'), 'no capability is added back');
  assert.ok(!args.includes('--privileged'));
  assert.deepEqual(flag(args, '--security-opt'), ['no-new-privileges']);
  assert.deepEqual(flag(args, '--pids-limit'), [LIMITS.pids]);
  assert.deepEqual(flag(args, '--memory'), ['2g']);
  assert.deepEqual(flag(args, '--memory-swap'), ['2g']);
  assert.deepEqual(flag(args, '--cpus'), ['2']);
  assert.deepEqual(flag(args, '--shm-size'), ['1g']);
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--init'));
  assert.deepEqual(flag(args, '--user'), ['1000:1000']);
  assert.equal(args.at(-1), 'conn-computer:abc');
});

await check('run-args-publish-localhost-only', () => {
  const args = runArgs({ id: ID, dir: '/x', image: 'i' });
  assert.deepEqual(flag(args, '--publish'), ['127.0.0.1::6080']);
  assert.ok(!args.some((a) => a === '-p' || a === '-P' || a === '--publish-all' || /^0\.0\.0\.0/.test(a)));
  assert.ok(!args.includes('--network') || flag(args, '--network')[0] !== 'host');
});

await check('run-args-labels-volume-and-bind', () => {
  const args = runArgs({ id: ID, dir: '/home/me/project', image: 'i' });
  assert.deepEqual(flag(args, '--label'), ['app=conn', `conn.teammate=${ID}`]);
  assert.deepEqual(flag(args, '--name'), [`conn-computer-${ID}`]);
  assert.deepEqual(flag(args, '--mount'), [
    `type=volume,src=conn-home-${ID},dst=/home/conn`,
    'type=bind,src=/home/me/project,dst=/workspace',
  ]);
  assert.deepEqual(flag(args, '--workdir'), ['/workspace']);
});

await check('run-args-quote-a-folder-with-a-comma', () => {
  const args = runArgs({ id: ID, dir: '/home/me/a,b "c"', image: 'i' });
  assert.equal(flag(args, '--mount')[1], 'type=bind,"src=/home/me/a,b ""c""",dst=/workspace');
});

await check('run-args-password-by-name-only', () => {
  const args = runArgs({ id: ID, dir: '/x', image: 'i' });
  const envs = flag(args, '--env');
  assert.ok(envs.includes('CONN_VNC_PASSWORD'), 'named without a value');
  assert.ok(!envs.some((e) => e.startsWith('CONN_VNC_PASSWORD=')));
  // Nothing of the host's environment is named.
  assert.deepEqual(envs.filter((e) => !e.startsWith('CONN_')), []);
});

// ------------------------------------------------------------ lifecycle

await check('start-builds-then-runs-hardened', async () => {
  reset();
  const { c, states } = make();
  const progress = [];
  c.on('status', (s) => { if (s.state === 'building') progress.push(s.progress); });
  const s = await c.start(ID);
  assert.equal(s.state, 'running', JSON.stringify(s));
  assert.deepEqual(states.filter((x, i) => x !== states[i - 1]), ['building', 'starting', 'running']);
  assert.ok(progress.some((p) => p.step === 3 && p.total === 3), 'build progress is read off the builder');
  const build = argvs().find((a) => a[0] === 'build');
  assert.deepEqual(flag(build, '--label'), ['app=conn', `conn.image=${c.imageTag()}`]);
  assert.match(c.imageTag(), /^conn-computer:[0-9a-f]{12}$/);
  const vol = argvs().find((a) => a[0] === 'volume' && a[1] === 'create');
  assert.deepEqual(vol, ['volume', 'create', '--label', 'app=conn', '--label', `conn.teammate=${ID}`, `conn-home-${ID}`]);
  const run = runCall();
  assert.deepEqual(run.argv, runArgs({ id: ID, dir: DIR, image: c.imageTag() }));
  assert.match(run.password, /^[A-Za-z0-9]{8}$/);
  assert.ok(!run.argv.some((a) => a.includes(run.password)), 'the password is on no command line');
});

await check('docker-gets-no-conn-environment', () => {
  for (const call of calls()) {
    assert.ok(!call.envKeys.includes('SECRET_OF_CONN'), `${call.argv[0]} saw Conn's own env`);
  }
});

await check('no-shell-anywhere', async () => {
  // The folder named $(touch ...) reached docker as one word, and nothing ran it.
  assert.ok(!fs.existsSync(PWNED), 'a folder name was run by a shell');
  assert.equal(flag(runCall().argv, '--mount')[1], `type=bind,"src=${DIR.replace(/"/g, '""')}",dst=/workspace`);
  const { c } = make();
  await c.start(ID);
  fs.writeFileSync(LOG, '');
  const cmd = `echo hi; touch ${PWNED}-cmd && $(touch ${PWNED}-sub)`;
  const out = await c.tool(ID, 'computer_exec', { command: cmd });
  assert.match(out, /^exit 0\nran: /);
  assert.ok(!fs.existsSync(`${PWNED}-cmd`) && !fs.existsSync(`${PWNED}-sub`), 'the command ran on the host');
  const exec = argvs().find((a) => a[0] === 'exec');
  assert.deepEqual(exec, ['exec', '--user', 'conn', '--workdir', '/workspace', '--env', 'DISPLAY=:0', `conn-computer-${ID}`,
    'timeout', '--kill-after=5', '60', 'bash', '-lc', cmd]);
  await c.tool(ID, 'computer_open', { url: 'example.com/?q=a;b&c=$(x)' });
  const open = argvs().find((a) => a.includes('conn-browser'));
  assert.equal(open.at(-1), 'https://example.com/?q=a;b&c=$(x)');
});

await check('connect-info-only-when-running', async () => {
  reset();
  const { c } = make();
  assert.equal(c.connectInfo(ID), null);
  await c.start(ID);
  const info = c.connectInfo(ID);
  assert.equal(info.url, 'ws://127.0.0.1:49999/');
  assert.equal(info.password, runCall().password);
  assert.equal(c.connectInfo('tm_nobody000'), null, 'not for a teammate that does not exist');
  const gone = new Computers({ teammate: () => null, shotDir: shots, ready: async () => true });
  assert.equal(gone.connectInfo(ID), null);
  await c.stop(ID);
  assert.equal(c.connectInfo(ID), null);
});

await check('a-new-password-every-start', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  const first = c.connectInfo(ID).password;
  await c.stop(ID);
  await c.start(ID);
  assert.notEqual(c.connectInfo(ID).password, first);
});

await check('sleep-keeps-the-home-and-remove-asks', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  fs.writeFileSync(LOG, '');
  const s = await c.stop(ID);
  assert.equal(s.state, 'sleeping');
  assert.deepEqual(argvs().filter((a) => a[0] === 'stop' || a[0] === 'rm'), [['stop', '--time', '5', `conn-computer-${ID}`], ['rm', '--force', `conn-computer-${ID}`]]);
  assert.ok(!argvs().some((a) => a[0] === 'volume' && a[1] === 'rm'), 'sleep never removes the volume');
  assert.equal((await c.refresh(ID)).state, 'sleeping');
  const kept = await c.remove(ID);
  assert.equal(kept.state, 'sleeping', 'remove without volume keeps the home');
  assert.equal(await c.volumeSize(ID), 12500000);
  const gone = await c.remove(ID, { volume: true });
  assert.equal(gone.state, 'absent');
  assert.deepEqual(argvs().filter((a) => a[0] === 'volume' && a[1] === 'rm'), [['volume', 'rm', `conn-home-${ID}`]]);
  assert.equal((await c.refresh(ID)).state, 'absent');
});

await check('only-its-own-names-are-touched', () => {
  const names = new Set([`conn-computer-${ID}`, `conn-home-${ID}`]);
  for (const a of argvs()) {
    if (!['stop', 'rm', 'volume'].includes(a[0])) continue;
    if (a[0] === 'volume' && !['rm', 'create'].includes(a[1])) continue;
    assert.ok(names.has(a.at(-1)), `touched ${a.at(-1)}`);
    assert.ok(!a.includes('prune') && !a.includes('--all') && !a.includes('-a'), `bulk: ${a.join(' ')}`);
  }
});

await check('a-stale-container-is-not-adopted', async () => {
  reset({ volumes: [`conn-home-${ID}`], containers: { [`conn-computer-${ID}`]: { running: true } } });
  const { c } = make();
  const s = await c.refresh(ID);
  assert.equal(s.state, 'sleeping', 'a running container with an unknown password is put to sleep');
  assert.ok(argvs().some((a) => a[0] === 'rm' && a.at(-1) === `conn-computer-${ID}`));
});

await check('a-failed-run-is-an-error-with-the-reason', async () => {
  reset({ failRun: true });
  const { c } = make();
  const s = await c.start(ID);
  assert.equal(s.state, 'error');
  assert.match(s.reason, /something broke/);
});

await check('a-teammate-without-a-computer-gets-none', async () => {
  reset();
  const { c } = make({ teammate: (id) => ({ id, name: 'Bo', dir: DIR, computer: false }) });
  await assert.rejects(c.start(ID), /has no computer/);
  await assert.rejects(c.tool(ID, 'computer_screenshot', {}), /no computer/);
  assert.ok(!argvs().some((a) => a[0] === 'run'));
});

// ------------------------------------------------------------ unavailable

await check('unavailable-when-docker-is-down', async () => {
  reset({ mode: 'down' });
  const { c } = make();
  const s = await c.start(ID);
  assert.equal(s.state, 'unavailable');
  assert.equal(s.reason, 'Docker is not running.');
  assert.match(s.fix, /^Start Docker/);
  assert.ok(!argvs().some((a) => a[0] === 'run'));
});

await check('unavailable-when-permission-is-denied', async () => {
  reset({ mode: 'denied' });
  const { c } = make();
  const s = await c.refresh(ID);
  assert.equal(s.state, 'unavailable');
  assert.equal(s.fix, 'Add your user to the docker group, then sign out and back in.');
});

await check('unavailable-when-docker-is-missing', async () => {
  reset();
  process.env.PATH = [path.join(tmp, 'empty'), '/nonexistent'].join(path.delimiter);
  try {
    const { c } = make();
    const s = await c.refresh(ID);
    assert.equal(s.state, 'unavailable');
    assert.equal(s.reason, 'Docker is not installed.');
  } finally {
    process.env.PATH = [BIN, '/usr/bin', '/bin'].join(path.delimiter);
  }
  assert.deepEqual(unavailableReason({ code: 'ENOENT' }, 'darwin'), { reason: 'Docker Desktop is needed.', fix: 'Install Docker Desktop and start it.' });
  assert.deepEqual(unavailableReason({ code: 'ENOENT' }, 'win32').reason, 'Docker Desktop is needed.');
});

// ------------------------------------------------------------ idle

await check('idle-sleep-after-the-quiet-period', async () => {
  reset();
  const { c, tick } = make({ idleMs: 15 * 60 * 1000 });
  await c.start(ID);
  tick(14 * 60 * 1000);
  assert.deepEqual(await c.sweep(), [], 'not yet');
  await c.tool(ID, 'computer_screenshot', {});
  tick(14 * 60 * 1000);
  assert.deepEqual(await c.sweep(), [], 'a tool call counts as use');
  tick(2 * 60 * 1000);
  assert.deepEqual(await c.sweep(), [ID]);
  assert.equal(c.status(ID).state, 'sleeping');
  assert.equal(c.status(ID).why, 'idle');
});

await check('a-viewer-keeps-it-awake', async () => {
  reset();
  const { c, tick } = make({ idleMs: 60 * 1000 });
  await c.start(ID);
  c.viewer(ID, true);
  tick(10 * 60 * 1000);
  assert.deepEqual(await c.sweep(), []);
  c.viewer(ID, false);
  tick(30 * 1000);
  assert.deepEqual(await c.sweep(), [], 'the clock restarts when the last viewer leaves');
  tick(31 * 1000);
  assert.deepEqual(await c.sweep(), [ID]);
});

await check('a-tool-call-wakes-a-sleeping-computer', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  await c.stop(ID);
  const r = await c.tool(ID, 'computer_screenshot', {});
  assert.equal(c.status(ID).state, 'running');
  assert.equal(r.width, 1280);
  assert.equal(r.height, 800);
  assert.ok(fs.existsSync(r.path));
});

await check('stop-all-on-quit', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  fs.writeFileSync(LOG, '');
  assert.deepEqual(await c.stopAll(), [ID]);
  assert.ok(argvs().some((a) => a[0] === 'stop' && a.at(-1) === `conn-computer-${ID}`));
});

await check('quit-mid-build-stops-the-build-and-runs-nothing', async () => {
  reset({ hangBuild: true });
  const { c } = make();
  const started = c.start(ID);
  for (let i = 0; i < 100 && !c.builder; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(c.builder, 'the build is under way');
  const builder = c.builder;
  await c.stopAll();
  const st = await started;
  assert.ok(builder.signalCode === 'SIGTERM', `the build process is stopped (${builder.exitCode}, ${builder.signalCode})`);
  assert.equal(st.state, 'error');
  assert.ok(!argvs().some((a) => a[0] === 'run'), 'no container is started after quit');
});

// ------------------------------------------------------------ control

await check('control-refuses-input-and-commands', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  assert.equal(c.setControl(ID, true), true);
  fs.writeFileSync(LOG, '');
  for (const [name, args] of [['computer_click', { x: 1, y: 1 }], ['computer_type', { text: 'x' }], ['computer_key', { keys: 'Return' }],
    ['computer_exec', { command: 'ls' }], ['computer_scroll', { x: 1, y: 1 }], ['computer_drag', { fromX: 1, fromY: 1, toX: 2, toY: 2 }],
    ['computer_move', { x: 1, y: 1 }], ['computer_open', { url: 'a.b' }]]) {
    assert.equal(await c.tool(ID, name, args), CONTROL_REFUSAL, name);
  }
  assert.deepEqual(argvs(), [], 'nothing reached the computer');
  assert.equal(CONTROL_REFUSAL, 'The person has control of the computer right now. Wait, or ask them to hand it back.');
  const shot = await c.tool(ID, 'computer_screenshot', {});
  assert.equal(shot.width, 1280, 'looking is still allowed');
  c.setControl(ID, false);
  assert.match(await c.tool(ID, 'computer_click', { x: 10, y: 20, double: true }), /double-clicked at \(10, 20\)/);
  const click = argvs().find((a) => a.includes('xdotool'));
  assert.deepEqual(click.slice(click.indexOf('xdotool')), ['xdotool', 'mousemove', '--sync', '10', '20', 'click', '--repeat', '2', '--delay', '80', '1']);
  await c.stop(ID);
  assert.equal(c.hasControl(ID), false, 'control ends with the computer');
});

await check('input-is-checked-and-clamped', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  await assert.rejects(c.tool(ID, 'computer_click', { x: 5000, y: 1 }), /off the screen/);
  fs.writeFileSync(LOG, '');
  await c.tool(ID, 'computer_exec', { command: 'sleep 1', timeoutSec: 9999 });
  const exec = argvs().find((a) => a[0] === 'exec');
  assert.equal(exec[exec.indexOf('timeout') + 2], '300', 'at most 300 s');
  fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(STATE, 'utf8')), execCode: 3 }));
  const out = await c.tool(ID, 'computer_exec', { command: 'false' });
  assert.match(out, /^exit 3/);
  await c.tool(ID, 'computer_key', { keys: 'ctrl+l  Return' });
  const key = argvs().find((a) => a.includes('key'));
  assert.deepEqual(key.slice(key.indexOf('xdotool')), ['xdotool', 'key', '--clearmodifiers', '--', 'ctrl+l', 'Return']);
  assert.equal(browserUrl('localhost:3000'), 'http://localhost:3000');
  assert.throws(() => browserUrl('javascript:alert(1)'), /http and https/);
});

await check('image-hash-follows-the-folder', () => {
  const a = path.join(tmp, 'img');
  fs.mkdirSync(path.join(a, 'rootfs'), { recursive: true });
  fs.writeFileSync(path.join(a, 'Dockerfile'), 'FROM x\n');
  fs.writeFileSync(path.join(a, 'rootfs', 'run'), 'echo\n');
  const one = imageHash(a);
  fs.chmodSync(path.join(a, 'rootfs', 'run'), 0o755);
  const two = imageHash(a);
  fs.writeFileSync(path.join(a, 'Dockerfile'), 'FROM y\n');
  assert.equal(new Set([one, two, imageHash(a)]).size, 3);
  assert.equal(imageHash(path.join(ROOT, 'computer')), imageHash(path.join(ROOT, 'computer')));
});

// ------------------------------------------------------------ policy

await check('modes-judge-the-computer-tools', () => {
  for (const mode of ['plan', 'ask', 'auto', 'bypass']) {
    for (const prefix of ['', 'mcp__preview__', 'mcp__conn__']) {
      assert.equal(decide(mode, `${prefix}computer_screenshot`, {}).action, 'allow', `${mode} screenshot`);
    }
  }
  assert.equal(decide('plan', 'mcp__preview__computer_click', { x: 1, y: 1 }).action, 'deny');
  assert.equal(decide('plan', 'computer_exec', { command: 'ls' }).action, 'deny');
  assert.equal(decide('ask', 'mcp__preview__computer_exec', { command: 'ls' }).action, 'ask');
  assert.equal(decide('ask', 'computer_type', { text: 'x' }).action, 'ask');
  assert.equal(decide('auto', 'computer_type', { text: 'x' }).action, 'allow');
  assert.equal(decide('auto', 'mcp__conn__computer_exec', { command: 'ls -la' }).action, 'allow');
  const risky = decide('auto', 'computer_exec', { command: 'rm -rf /workspace' });
  assert.equal(risky.action, 'ask');
  assert.match(risky.reason, /deletes/);
  assert.equal(decide('bypass', 'computer_exec', { command: 'rm -rf /' }).action, 'allow');
  assert.equal(computerTool('Run a command on the computer'), 'computer_exec', 'Copilot asks by title');
  assert.equal(computerTool('conn-computer_click'), 'computer_click');
  assert.equal(computerTool('computer_nonsense'), null);
});

await check('teammates-without-the-field-have-no-computer', () => {
  const base = { id: 'tm_abcdef12', name: 'Ada', dir: '/tmp/x' };
  assert.equal(normalize(base).computer, false);
  assert.equal(normalize({ ...base, computer: 'yes' }).computer, false);
  assert.equal(normalize({ ...base, computer: true }).computer, true);
});

process.env.PATH = REAL_PATH;
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
