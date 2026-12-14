/* Teammates' computers, in plain node against the real computers.js, with a
   fake `docker` first on PATH that logs every argv it is handed and answers
   from a small state file. No real Docker is reached.

   What it holds the lifecycle to: the exact hardening flags, the 127.0.0.1
   publish, the labels, the home volume, the computer's own network and the
   bind mounts; that nothing goes through a shell (a folder and a command full
   of shell syntax reach docker as single words and run nothing on the host);
   the states a computer moves through; idle sleep, and a viewer keeping it
   awake, counted per window; the plain-words reasons for Docker missing, down
   or locked; control refusing input without touching the screen, and ending
   input already under way; shared mode (one computer, a folder per teammate,
   one teammate's input at a time); the Library cap; and the mode rules the
   tools are judged by. Each finding of the review (specs/02-review-findings
   .md) has a check named after it. */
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
const STOPPED = path.join(tmp, 'jobs-stopped');
fs.mkdirSync(BIN);
const FAKE = path.join(tmp, 'fake-docker.cjs');
fs.writeFileSync(FAKE, `
const fs = require('fs');
const argv = process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8'));
let stdin = null;
if (argv[0] === 'exec' && argv.includes('--interactive') && !argv.includes('--tty')) {
  try { stdin = fs.readFileSync(0, 'utf8'); } catch { stdin = ''; }
}
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ argv, stdin, password: process.env.CONN_VNC_PASSWORD || null, envKeys: Object.keys(process.env).sort(), pid: process.pid }) + '\\n');
const save = () => fs.writeFileSync(${JSON.stringify(STATE)}, JSON.stringify(st));
const fail = (msg, code = 1) => { process.stderr.write(msg + '\\n'); process.exit(code); };
if (st.mode === 'down') fail('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?');
if (st.mode === 'denied') fail('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock');
const [cmd, sub] = argv;
const name = argv[argv.length - 1];
const filters = argv.flatMap((a, i) => (a === '--filter' ? [argv[i + 1]] : []));
const labelled = (labels) => filters.every((f) => { const m = /^label=([^=]+)(?:=(.*))?$/.exec(f); return !m || (m[2] === undefined ? m[1] in labels : labels[m[1]] === m[2]); });
const labelsOf = () => Object.fromEntries(argv.flatMap((a, i) => (a === '--label' ? [argv[i + 1].split('=')] : [])).map(([k, ...v]) => [k, v.join('=')]));
const wait = (ms) => { const end = Date.now() + ms; while (Date.now() < end) {} };
if (cmd === 'version') { console.log('29.0.0'); process.exit(0); }
if (cmd === 'image' && sub === 'inspect') { if (st.images.some((i) => i.tag === name || i.id === name)) { console.log(name.startsWith('sha') ? name : 'sha256:' + name.replace(/\\W/g, '')); process.exit(0); } fail('Error: No such image: ' + name); }
if (cmd === 'images') {
  const all = st.images.filter((i) => labelled(i.labels || {}));
  if (argv.includes('--quiet')) console.log(all.map((i) => i.id).join('\\n'));
  else console.log(all.map((i) => i.tag).join('\\n'));
  process.exit(0);
}
if (cmd === 'rmi') { st.images = st.images.filter((i) => i.tag !== name && i.id !== name); save(); process.exit(0); }
if (cmd === 'build') {
  const nonce = (argv[argv.indexOf('--build-arg') + 1] || '').replace(/^CONN_BUILD=/, '');
  const tag = argv[argv.indexOf('--tag') + 1];
  for (let i = 1; i <= 3; i++) console.log('Step ' + i + '/3 : RUN thing ' + i);
  // The classic builder's container for a step, carrying the build's name.
  st.containers['build-step-' + nonce] = { running: true, labels: { app: 'conn', 'conn.build': nonce } };
  st.images.push({ id: 'sha256:layer' + nonce, tag: '<none>:<none>', labels: { app: 'conn', 'conn.build': nonce } });
  save();
  if (st.hangBuild) { fs.writeFileSync(${JSON.stringify(path.join(tmp, 'build.pid'))}, String(process.pid)); setInterval(() => {}, 1000); }
  else {
    delete st.containers['build-step-' + nonce];
    st.images = st.images.filter((i) => i.id !== 'sha256:layer' + nonce);
    st.images.push({ id: 'sha256:' + tag.split(':')[1], tag, labels: { app: 'conn', 'conn.image': tag } }); save(); process.exit(0);
  }
}
if (cmd === 'volume' && sub === 'inspect') { if (st.volumes.includes(name)) { console.log(name); process.exit(0); } fail('Error: No such volume: ' + name); }
if (cmd === 'volume' && sub === 'create') { st.volumes.push(name); save(); console.log(name); process.exit(0); }
if (cmd === 'volume' && sub === 'rm') { if (!st.volumes.includes(name)) fail('Error: No such volume: ' + name); st.volumes = st.volumes.filter((v) => v !== name); save(); console.log(name); process.exit(0); }
if (cmd === 'volume' && sub === 'ls') { console.log(st.volumes.join('\\n')); process.exit(0); }
if (cmd === 'network' && sub === 'inspect') { if (st.networks[name]) { console.log(name); process.exit(0); } fail('Error: network ' + name + ' not found'); }
if (cmd === 'network' && sub === 'create') { st.networks[name] = { labels: labelsOf() }; save(); console.log('n0'); process.exit(0); }
if (cmd === 'network' && sub === 'rm') { delete st.networks[name]; save(); process.exit(0); }
if (cmd === 'network' && sub === 'ls') { console.log(Object.entries(st.networks).filter(([, n]) => labelled(n.labels)).map(([n, v]) => n + '\\t' + (v.labels['conn.teammate'] || '')).join('\\n')); process.exit(0); }
if (cmd === 'container' && sub === 'inspect') { if (!st.containers[name]) fail('Error: No such container: ' + name); console.log(st.containers[name].running ? 'true' : 'false'); process.exit(0); }
if (cmd === 'ps') {
  const list = Object.entries(st.containers).filter(([, c]) => labelled(c.labels || {}));
  if (argv.includes('--quiet')) console.log(list.map(([n]) => n).join('\\n'));
  else console.log(list.map(([n, c]) => n + '\\t' + ((c.labels || {})['conn.teammate'] || '')).join('\\n'));
  process.exit(0);
}
if (cmd === 'run') {
  if (st.failRun) fail('docker: Error response from daemon: something broke.');
  if (st.runDelayMs) wait(st.runDelayMs);
  const n = argv[argv.indexOf('--name') + 1];
  const s2 = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8'));
  s2.containers[n] = { running: true, labels: labelsOf() }; fs.writeFileSync(${JSON.stringify(STATE)}, JSON.stringify(s2)); console.log('c0ffee'); process.exit(0);
}
if (cmd === 'port') { console.log('127.0.0.1:49999'); process.exit(0); }
if (cmd === 'stop') { if (st.containers[name]) st.containers[name].running = false; save(); console.log(name); process.exit(0); }
if (cmd === 'rm') { delete st.containers[name]; save(); console.log(name); process.exit(0); }
if (cmd === 'logs') process.exit(0);
if (cmd === 'system' && sub === 'df') { console.log(JSON.stringify(st.volumes.map((v) => ({ Name: v, Size: '12.5MB' })))); process.exit(0); }
if (cmd === 'exec') {
  if (st.mode === 'gone') fail('Error response from daemon: No such container: ' + argv.find((a) => a.startsWith('conn-computer-')));
  if (argv.includes('conn-shot')) {
    const png = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.write('IHDR', 12, 'ascii'); png.writeUInt32BE(1280, 16); png.writeUInt32BE(800, 20);
    process.stdout.write(png); process.exit(0);
  }
  if (argv.includes('conn-stop-jobs')) { fs.writeFileSync(${JSON.stringify(STOPPED)}, '1'); process.exit(0); }
  if (argv.includes('conn-vnc-password')) process.exit(stdin && stdin.trim() ? 0 : 1);
  if (argv.includes('find')) { console.log((st.downloads || []).map((d) => d.at + '\\t' + d.size + '\\t' + d.name).join('\\n')); process.exit(0); }
  // Input that runs until Take control ends it, as conn-stop-jobs would.
  if (st.slowInput && argv.includes('conn-job') && (argv.includes('xdotool') || argv.includes('-lc'))) {
    const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(STOPPED)})) { clearInterval(t); process.exit(143); } }, 20);
    setTimeout(() => { clearInterval(t); process.exit(0); }, 8000);
  } else {
    const at = argv.indexOf('-lc');
    if (at >= 0) { process.stdout.write('ran: ' + argv[at + 1] + '\\n'); process.exit(Number(st.execCode || 0)); }
    process.exit(0);
  }
}
if (!(cmd === 'build' && st.hangBuild) && !(cmd === 'exec')) fail('fake docker: no answer for ' + JSON.stringify(argv));
`);
fs.writeFileSync(path.join(BIN, 'docker'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`, { mode: 0o755 });
const REAL_PATH = process.env.PATH;
process.env.PATH = [BIN, '/usr/bin', '/bin'].join(path.delimiter);
process.env.SECRET_OF_CONN = 'must-not-reach-docker';

const reset = (over = {}) => {
  fs.writeFileSync(STATE, JSON.stringify({ mode: 'ok', images: [], volumes: [], containers: {}, networks: {}, ...over }));
  fs.writeFileSync(LOG, '');
  fs.rmSync(STOPPED, { force: true });
};
const patch = (over) => fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(STATE, 'utf8')), ...over }));
const dockerState = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const calls = () => fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const argvs = () => calls().map((c) => c.argv);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const {
  Computers, runArgs, unavailableReason, imageHash, browserUrl, mountProblem, keyChords, slugs,
  CONTROL_REFUSAL, CONTROL_STOPPED, LIMITS, LIBRARY_MAX,
} = require(path.join(ROOT, 'src/main/computers.js'));
const { decide } = require(path.join(ROOT, 'src/main/modes.js'));
const { normalize } = require(path.join(ROOT, 'src/shared/teammate.js'));
const { computerTool, computerGrants, computerInstructions } = require(path.join(ROOT, 'src/shared/computer-tools.js'));

const ID = 'tm_abc123def';
const ID2 = 'tm_bob456xyz';
// A folder whose name is shell syntax: if any of it reached a shell, the file
// below would appear.
const PWNED = path.join(tmp, 'pwned');
const DIR = path.join(tmp, `work, "quoted" $(touch ${PWNED}); echo`);
const DIR2 = path.join(tmp, 'bobs-work');
fs.mkdirSync(DIR, { recursive: true });
fs.mkdirSync(DIR2, { recursive: true });
const REAL_DIR = fs.realpathSync(DIR);
const shots = path.join(tmp, 'shots');
const library = path.join(tmp, 'library');

const ada = { id: ID, name: 'Ada', dir: DIR, computer: true, createdAt: 1 };
const bob = { id: ID2, name: 'Bob', dir: DIR2, computer: true, createdAt: 2 };

function make({ team = [ada], mode = 'each', now, idleMs, lockWaitMs, owner = '', ready } = {}) {
  let clock = 1_000_000;
  const box = { team, mode };
  const c = new Computers({
    teammate: (id) => box.team.find((t) => t.id === id) || null,
    teammates: () => box.team,
    mode: () => box.mode,
    shotDir: shots,
    libraryDir: library,
    ready: ready || (async () => true),
    readyMs: 2000,
    now: now || (() => clock),
    idleMs: idleMs || 15 * 60 * 1000,
    lockWaitMs: lockWaitMs ?? 300,
    lockHoldMs: 100,
    owner,
  });
  const states = [];
  c.on('status', (s) => states.push(s.state));
  return { c, states, box, tick: (ms) => { clock += ms; } };
}

const runCall = () => calls().find((x) => x.argv[0] === 'run');
const flag = (argv, name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));

// ------------------------------------------------------------ run flags

const MOUNT = [{ dir: '/home/me/project', target: '/workspace' }];

await check('run-args-hardening', () => {
  const args = runArgs({ key: ID, mounts: MOUNT, image: 'conn-computer:abc' });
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

await check('run-args-publish-localhost-only-on-its-own-network', () => {
  const args = runArgs({ key: ID, mounts: MOUNT, image: 'i' });
  assert.deepEqual(flag(args, '--publish'), ['127.0.0.1::6080']);
  assert.ok(!args.some((a) => a === '-p' || a === '-P' || a === '--publish-all' || /^0\.0\.0\.0/.test(a)));
  assert.deepEqual(flag(args, '--network'), [`conn-net-${ID}`]);
});

await check('run-args-labels-volume-and-bind', () => {
  const args = runArgs({ key: ID, mounts: MOUNT, image: 'i', owner: 'abc123' });
  assert.deepEqual(flag(args, '--label'), ['app=conn', `conn.teammate=${ID}`, 'conn.owner=abc123']);
  assert.deepEqual(flag(args, '--name'), [`conn-computer-${ID}`]);
  assert.deepEqual(flag(args, '--mount'), [
    `type=volume,src=conn-home-${ID},dst=/home/conn`,
    'type=bind,src=/home/me/project,dst=/workspace',
  ]);
  assert.deepEqual(flag(args, '--workdir'), ['/workspace']);
});

await check('run-args-quote-a-folder-with-a-comma', () => {
  const args = runArgs({ key: ID, mounts: [{ dir: '/home/me/a,b "c"', target: '/workspace' }], image: 'i' });
  assert.equal(flag(args, '--mount')[1], 'type=bind,"src=/home/me/a,b ""c""",dst=/workspace');
});

await check('minor-vnc-password-not-in-the-environment', () => {
  const args = runArgs({ key: ID, mounts: MOUNT, image: 'i' });
  const envs = flag(args, '--env');
  assert.ok(!envs.some((e) => e.startsWith('CONN_VNC_PASSWORD')), 'the password is not named at all');
  assert.deepEqual(envs.filter((e) => !e.startsWith('CONN_')), [], 'nothing of the host environment is named');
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
  assert.deepEqual(run.argv, runArgs({ key: ID, mounts: [{ dir: REAL_DIR, target: '/workspace' }], image: c.imageTag() }));
  assert.equal(run.password, null, 'docker run is handed no password');
});

await check('minor-vnc-password-goes-in-over-stdin', async () => {
  const pw = calls().find((x) => x.argv.includes('conn-vnc-password'));
  assert.ok(pw, 'the password is handed in after the start');
  assert.deepEqual(pw.argv, ['exec', '--interactive', '--user', 'conn', `conn-computer-${ID}`, 'conn-vnc-password']);
  assert.match(pw.stdin, /^[A-Za-z0-9]{8}\n$/);
  assert.ok(!calls().some((x) => x.argv.some((a) => a.includes(pw.stdin.trim()))), 'the password is on no command line');
});

await check('minor-own-network-with-inter-container-traffic-off', async () => {
  const net = argvs().find((a) => a[0] === 'network' && a[1] === 'create');
  assert.deepEqual(net, ['network', 'create', '--driver', 'bridge', '--label', 'app=conn', '--label', `conn.teammate=${ID}`,
    '--opt', 'com.docker.network.bridge.enable_icc=false', `conn-net-${ID}`]);
});

await check('docker-gets-no-conn-environment', () => {
  for (const call of calls()) {
    assert.ok(!call.envKeys.includes('SECRET_OF_CONN'), `${call.argv[0]} saw Conn's own env`);
  }
});

await check('no-shell-anywhere', async () => {
  // The folder named $(touch ...) reached docker as one word, and nothing ran it.
  assert.ok(!fs.existsSync(PWNED), 'a folder name was run by a shell');
  assert.equal(flag(runCall().argv, '--mount')[1], `type=bind,"src=${REAL_DIR.replace(/"/g, '""')}",dst=/workspace`);
  const { c } = make();
  await c.start(ID);
  fs.writeFileSync(LOG, '');
  const cmd = `echo hi; touch ${PWNED}-cmd && $(touch ${PWNED}-sub)`;
  const out = await c.tool(ID, 'computer_exec', { command: cmd });
  assert.match(out, /^exit 0\nran: /);
  assert.ok(!fs.existsSync(`${PWNED}-cmd`) && !fs.existsSync(`${PWNED}-sub`), 'the command ran on the host');
  const exec = argvs().find((a) => a[0] === 'exec' && a.includes('-lc'));
  assert.deepEqual(exec, ['exec', '--user', 'conn', '--workdir', '/workspace', '--env', 'DISPLAY=:0', `conn-computer-${ID}`,
    'conn-job', 'timeout', '--kill-after=5', '60', 'bash', '-lc', cmd]);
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
  assert.equal(info.password, calls().find((x) => x.argv.includes('conn-vnc-password')).stdin.trim());
  assert.equal(c.connectInfo('tm_nobody000'), null, 'not for a teammate that does not exist');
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
  assert.ok(argvs().some((a) => a[0] === 'network' && a[1] === 'rm' && a[2] === `conn-net-${ID}`), 'its network goes with it');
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
  const names = new Set([`conn-computer-${ID}`, `conn-home-${ID}`, `conn-net-${ID}`]);
  for (const a of argvs()) {
    if (!['stop', 'rm', 'volume', 'network'].includes(a[0])) continue;
    if (['volume', 'network'].includes(a[0]) && !['rm', 'create'].includes(a[1])) continue;
    assert.ok(names.has(a.at(-1)), `touched ${a.at(-1)}`);
    assert.ok(!a.includes('prune') && !a.includes('--all') && !a.includes('-a'), `bulk: ${a.join(' ')}`);
  }
});

await check('a-stale-container-is-not-adopted', async () => {
  reset({ volumes: [`conn-home-${ID}`], containers: { [`conn-computer-${ID}`]: { running: true, labels: {} } } });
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
  const { c } = make({ team: [{ ...ada, computer: false }] });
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
  assert.deepEqual(unavailableReason({ code: 'ENOENT' }, 'darwin'), { reason: 'Docker Desktop is needed.', fix: 'Install Docker Desktop and start it.', url: 'https://docs.docker.com/desktop/setup/install/mac-install/' });
  assert.deepEqual(unavailableReason({ code: 'ENOENT' }, 'win32').reason, 'Docker Desktop is needed.');
});

await check('minor-an-unknown-docker-error-has-no-backticks', () => {
  const r = unavailableReason({ stderr: 'something odd happened' });
  assert.equal(r.reason, 'Docker did not answer.');
  assert.equal(r.detail, 'something odd happened');
  assert.ok(!/`/.test(r.fix), r.fix);
});

await check('minor-docker-28-not-running-reads-plainly', () => {
  const stderr = 'failed to connect to the docker API at unix:///run/docker.sock; check if the path is correct and if the daemon is running: dial unix /run/docker.sock: connect: no such file or directory';
  assert.equal(unavailableReason({ stderr }, 'linux').reason, 'Docker is not running.');
  assert.equal(unavailableReason({ stderr: stderr.replace('unix:///run/docker.sock', 'npipe:////./pipe/dockerDesktopLinuxEngine') }, 'win32').fix, 'Start Docker Desktop.');
});

await check('minor-daemon-gone-mid-run-is-unavailable', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  assert.ok(c.connectInfo(ID));
  patch({ mode: 'down' });
  const err = await c.tool(ID, 'computer_click', { x: 5, y: 5 }).then(() => null, (e) => e);
  assert.ok(err, 'the call fails');
  assert.equal(err.message, 'Docker is not running. Start Docker (sudo systemctl start docker).');
  assert.ok(!/docker exec|\[|conn-computer/.test(err.message), 'no argv in what the agent reads');
  assert.equal(c.status(ID).state, 'unavailable');
  assert.equal(c.connectInfo(ID), null, 'no address is handed out');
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
  c.viewer(ID, true, 'wc:1');
  tick(10 * 60 * 1000);
  assert.deepEqual(await c.sweep(), []);
  c.viewer(ID, false, 'wc:1');
  tick(30 * 1000);
  assert.deepEqual(await c.sweep(), [], 'the clock restarts when the last viewer leaves');
  tick(31 * 1000);
  assert.deepEqual(await c.sweep(), [ID]);
});

await check('minor-viewers-are-counted-per-window-and-dropped-on-reload', async () => {
  reset();
  const { c, tick } = make({ idleMs: 60 * 1000 });
  await c.start(ID);
  // A window that shows it twice, then reloads without saying goodbye.
  c.viewer(ID, true, 'wc:7');
  c.viewer(ID, true, 'wc:7');
  c.viewer(ID, true, 'wc:8');
  c.dropHolder('wc:7');
  tick(5 * 60 * 1000);
  assert.deepEqual(await c.sweep(), [], 'the other window still watches');
  c.viewer(ID, false, 'wc:8');
  tick(61 * 1000);
  assert.deepEqual(await c.sweep(), [ID], 'nothing of the reloaded window is left holding it');
});

await check('minor-an-open-terminal-counts-as-use', async () => {
  reset();
  const { c, tick } = make({ idleMs: 60 * 1000 });
  await c.start(ID);
  const t = c.terminalArgs(ID);
  assert.deepEqual(t.args, ['exec', '--interactive', '--tty', '--user', 'conn', '--workdir', '/workspace', `conn-computer-${ID}`, 'bash', '-l']);
  c.viewer(ID, true, 'term:t1');
  tick(10 * 60 * 1000);
  assert.deepEqual(await c.sweep(), [], 'a shell is open on it');
  c.dropHolder('term:t1');
  tick(61 * 1000);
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

// ------------------------------------------------------------ quit (finding 5)

await check('finding-5-quit-removes-with-rm-force-and-waits-for-nothing', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  assert.equal(c.busy(), true);
  fs.writeFileSync(LOG, '');
  assert.deepEqual(await c.stopAll(), [ID]);
  assert.ok(argvs().some((a) => a[0] === 'rm' && a[1] === '--force' && a.at(-1) === `conn-computer-${ID}`));
  assert.ok(!argvs().some((a) => a[0] === 'stop'), 'no docker stop waits out the container');
  assert.ok(!dockerState().containers[`conn-computer-${ID}`]);
});

await check('finding-5-quit-mid-build-kills-the-build-and-its-step-container', async () => {
  reset({ hangBuild: true });
  const { c } = make();
  const started = c.start(ID);
  for (let i = 0; i < 150 && !fs.existsSync(path.join(tmp, 'build.pid')); i++) await sleep(20);
  assert.ok(fs.existsSync(path.join(tmp, 'build.pid')), 'the build is under way');
  assert.equal(c.status(ID).state, 'building');
  assert.equal(c.busy(), true, 'a build counts for the quit check');
  const pid = Number(fs.readFileSync(path.join(tmp, 'build.pid'), 'utf8'));
  await c.stopAll();
  const st = await started;
  let alive = true;
  for (let i = 0; i < 50 && alive; i++) { try { process.kill(pid, 0); await sleep(20); } catch { alive = false; } }
  assert.equal(alive, false, 'the docker build process is gone');
  assert.notEqual(st.state, 'running');
  assert.ok(!argvs().some((a) => a[0] === 'run'), 'no container is started after quit');
  const left = dockerState();
  assert.deepEqual(Object.keys(left.containers), [], 'the builder\'s step container is removed by its build name');
  assert.ok(!left.images.some((i) => i.labels?.['conn.build']), 'and its layers');
  const rm = argvs().find((a) => a[0] === 'rm' && /^build-step-/.test(a.at(-1)));
  assert.ok(rm, 'removed by exact name');
  fs.rmSync(path.join(tmp, 'build.pid'), { force: true });
});

await check('finding-5-quit-during-docker-run-removes-what-it-made', async () => {
  reset({ images: [], runDelayMs: 600 });
  const { c } = make();
  const started = c.start(ID);
  for (let i = 0; i < 200 && !calls().some((x) => x.argv[0] === 'run'); i++) await sleep(10);
  assert.ok(calls().some((x) => x.argv[0] === 'run'), 'docker run is under way');
  await c.stopAll();
  await started;
  await sleep(900);
  // The run landed after the quit; the second pass (or the start's own
  // closing check) took it away again.
  assert.ok(!dockerState().containers[`conn-computer-${ID}`], 'no container is left');
  assert.ok(!calls().some((x) => x.argv.includes('conn-vnc-password') && calls().indexOf(x) > calls().findIndex((y) => y.argv[0] === 'rm')), 'nothing is handed in after the quit');
});

await check('finding-5-closing-is-checked-in-the-readiness-loop', async () => {
  reset();
  let c;
  ({ c } = make({ ready: async () => { await c.stopAll(); return false; } }));
  const s = await c.start(ID);
  assert.notEqual(s.state, 'running');
  assert.ok(!dockerState().containers[`conn-computer-${ID}`], 'the container went');
  assert.equal(c.secrets.size, 0);
});

await check('finding-5-startup-sweep-removes-only-its-own-orphans', async () => {
  reset({
    containers: {
      [`conn-computer-${ID}`]: { running: true, labels: { app: 'conn', 'conn.teammate': ID, 'conn.owner': 'me' } },
      'conn-computer-tm_other0000': { running: true, labels: { app: 'conn', 'conn.teammate': 'tm_other0000', 'conn.owner': 'someone-else' } },
      'unrelated-db': { running: true, labels: { app: 'postgres' } },
    },
    networks: { [`conn-net-${ID}`]: { labels: { app: 'conn', 'conn.teammate': ID, 'conn.owner': 'me' } } },
  });
  const { c } = make({ owner: 'me' });
  const gone = await c.sweepOrphans();
  assert.deepEqual(gone, [`conn-computer-${ID}`]);
  const left = dockerState();
  assert.deepEqual(Object.keys(left.containers).sort(), ['conn-computer-tm_other0000', 'unrelated-db']);
  assert.deepEqual(Object.keys(left.networks), []);
  for (const a of argvs()) assert.ok(!a.includes('prune'));
  // A computer that is up is not an orphan.
  reset();
  const live = make({ owner: 'me' }).c;
  await live.start(ID);
  assert.deepEqual(await live.sweepOrphans(), []);
  assert.ok(dockerState().containers[`conn-computer-${ID}`]);
});

// ------------------------------------------------------------ settle (minor)

await check('minor-computer-off-mid-build-cancels-it', async () => {
  reset({ hangBuild: true });
  const { c, box } = make();
  const started = c.start(ID);
  for (let i = 0; i < 150 && !fs.existsSync(path.join(tmp, 'build.pid')); i++) await sleep(20);
  box.team = [{ ...ada, computer: false }];
  const stopped = await c.settle();
  assert.deepEqual(stopped, [ID]);
  const st = await started;
  assert.notEqual(st.state, 'running');
  assert.ok(!argvs().some((a) => a[0] === 'run'), 'nothing was run');
  fs.rmSync(path.join(tmp, 'build.pid'), { force: true });
});

await check('minor-teammate-deleted-mid-start-cancels-it', async () => {
  reset({ runDelayMs: 500 });
  const { c, box } = make();
  const started = c.start(ID);
  for (let i = 0; i < 200 && !calls().some((x) => x.argv[0] === 'run'); i++) await sleep(10);
  box.team = [];
  await c.settle();
  await started;
  await sleep(700);
  assert.notEqual(c.status(ID).state, 'running');
  assert.ok(!dockerState().containers[`conn-computer-${ID}`], 'its container went');
});

await check('minor-ids-are-validated-in-stop-remove-and-size', async () => {
  reset();
  const { c } = make();
  for (const bad of ['../x', 'conn-computer-x', 'tm_', '', 'shared; rm -rf /', 'TM_ABCDEFG']) {
    assert.throws(() => c.stopKey(bad), /not a computer/);
    await assert.rejects(c.removeKey(bad), /not a computer/);
    await assert.rejects(c.keySize(bad), /not a computer/);
    await assert.rejects(c.remove(bad), /not a teammate id/);
  }
  assert.deepEqual(argvs(), [], 'docker was never asked');
});

await check('minor-older-images-go-once-a-new-one-is-built', async () => {
  reset({ images: [
    { id: 'sha256:old1', tag: 'conn-computer:0123456789ab', labels: { app: 'conn' } },
    { id: 'sha256:x', tag: 'someone/else:latest', labels: {} },
    { id: 'sha256:y', tag: 'conn-computer:keep-me-not-ours', labels: {} },
  ] });
  const { c } = make();
  await c.start(ID);
  const rmi = argvs().filter((a) => a[0] === 'rmi').map((a) => a.at(-1));
  assert.deepEqual(rmi, ['conn-computer:0123456789ab']);
  assert.ok(dockerState().images.some((i) => i.tag === c.imageTag()));
});

// ------------------------------------------------------------ control (finding 7)

await check('control-refuses-input-and-commands', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  assert.equal(await c.setControl(ID, true), true);
  assert.equal(c.status(ID).control, true, 'status says who has it (minor)');
  fs.writeFileSync(LOG, '');
  for (const [name, args] of [['computer_click', { x: 1, y: 1 }], ['computer_type', { text: 'x' }], ['computer_key', { keys: 'Return' }],
    ['computer_exec', { command: 'ls' }], ['computer_scroll', { x: 1, y: 1 }], ['computer_drag', { fromX: 1, fromY: 1, toX: 2, toY: 2 }],
    ['computer_move', { x: 1, y: 1 }], ['computer_open', { url: 'a.b' }]]) {
    await assert.rejects(c.tool(ID, name, args), { message: CONTROL_REFUSAL }, name);
  }
  assert.deepEqual(argvs(), [], 'nothing reached the computer');
  assert.equal(CONTROL_REFUSAL, 'The person has control of the computer right now. Wait, or ask them to hand it back.');
  const shot = await c.tool(ID, 'computer_screenshot', {});
  assert.equal(shot.width, 1280, 'looking is still allowed');
  await c.setControl(ID, false);
  assert.match(await c.tool(ID, 'computer_click', { x: 10, y: 20, double: true }), /double-clicked at \(10, 20\)/);
  const click = argvs().find((a) => a.includes('xdotool'));
  assert.deepEqual(click.slice(click.indexOf('xdotool')), ['xdotool', 'mousemove', '--sync', '10', '20', 'click', '--repeat', '2', '--delay', '80', '1']);
  assert.ok(click.includes('conn-job'), 'input runs as a job Take control can end');
  assert.equal((await c.refresh(ID)).control, false, 'refresh says it too (minor)');
  await c.stop(ID);
  assert.equal(c.hasControl(ID), false, 'control ends with the computer');
});

await check('finding-7-take-control-stops-input-under-way', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  patch({ slowInput: true });
  for (const [name, args] of [['computer_type', { text: 'a long paragraph of text' }], ['computer_exec', { command: 'sleep 100' }]]) {
    fs.rmSync(STOPPED, { force: true });
    const t0 = Date.now();
    const going = c.tool(ID, name, args);
    await sleep(150);
    await c.setControl(ID, true);
    const out = await going.then(() => 'not refused', (e) => e.message);
    assert.ok(Date.now() - t0 < 3000, `${name} stopped at once (${Date.now() - t0} ms)`);
    assert.ok(String(out).startsWith(CONTROL_STOPPED), `${name}: ${out}`);
    assert.ok(argvs().some((a) => a.includes('conn-stop-jobs')), 'the jobs in the computer were ended');
    await c.setControl(ID, false);
  }
  patch({ slowInput: false });
});

await check('input-is-checked-and-clamped', async () => {
  reset();
  const { c } = make();
  await c.start(ID);
  await assert.rejects(c.tool(ID, 'computer_click', { x: 5000, y: 1 }), /off the screen/);
  fs.writeFileSync(LOG, '');
  await c.tool(ID, 'computer_exec', { command: 'sleep 1', timeoutSec: 9999 });
  const exec = argvs().find((a) => a[0] === 'exec' && a.includes('-lc'));
  assert.equal(exec[exec.indexOf('timeout') + 2], '300', 'at most 300 s');
  patch({ execCode: 3 });
  await assert.rejects(c.tool(ID, 'computer_exec', { command: 'false' }), /^Error: exit 3/, 'a failed command fails the call');
  await c.tool(ID, 'computer_key', { keys: 'ctrl+l  Return' });
  const key = argvs().find((a) => a.includes('key'));
  assert.deepEqual(key.slice(key.indexOf('xdotool')), ['xdotool', 'key', '--clearmodifiers', '--', 'ctrl+l', 'Return']);
  assert.equal(browserUrl('localhost:3000'), 'http://localhost:3000');
  assert.throws(() => browserUrl('javascript:alert(1)'), /http and https/);
});

await check('finding-2-computer-key-takes-keysyms-only', async () => {
  assert.deepEqual(keyChords('ctrl+l Return alt+F4 shift+Tab'), ['ctrl+l', 'Return', 'alt+F4', 'shift+Tab']);
  for (const bad of ['shift exec touch /workspace/x', 'exec', 'ctrl+l type hello', 'Return;ls', 'key Return', 'a+exec', '$(touch x)',
    'mousemove 1 1', 'ctrl+l --window 1', 'search --name x', 'sleep 5', 'shift+']) {
    assert.throws(() => keyChords(bad), /is not a key/, bad);
  }
  reset();
  const { c } = make();
  await c.start(ID);
  fs.writeFileSync(LOG, '');
  await assert.rejects(c.tool(ID, 'computer_key', { keys: 'shift exec touch /workspace/x' }), /is not a key/);
  assert.ok(!argvs().some((a) => a.includes('xdotool')), 'xdotool was never run');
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

// ------------------------------------------------------------ mounts (finding 6)

await check('finding-6-mount-validation', () => {
  const home = path.join(tmp, 'fakehome');
  for (const d of ['.ssh', '.config/app', 'code/project', 'code/x']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.symlinkSync(path.join(home, '.ssh'), path.join(home, 'code', 'innocent'));
  const judge = (dir) => mountProblem(dir, { home });
  assert.equal(judge(path.join(home, 'code/project')).problem, null);
  assert.equal(judge(path.join(home, 'code/project')).dir, fs.realpathSync(path.join(home, 'code/project')), 'the resolved path is what is mounted');
  const refused = {
    '/': /whole disk/,
    [home]: /home folder/,
    [path.dirname(home)]: /home folder or anything above it|system folder/,
    '/etc': /system folder/,
    '/usr/lib': /system folder/,
    '/var/lib/docker': /system folder/,
    '/home': /home folder|system folder/,
    [path.join(home, '.ssh')]: /\.ssh/,
    [path.join(home, '.config/app')]: /\.config/,
    [path.join(home, 'code/innocent')]: /\.ssh/,
    [path.join(home, 'nope')]: /does not exist/,
  };
  for (const [dir, why] of Object.entries(refused)) {
    const p = judge(dir).problem;
    assert.ok(p && why.test(p), `${dir}: ${p}`);
  }
  // A folder that holds a credentials folder is refused too.
  const holder = path.join(tmp, 'holder');
  fs.mkdirSync(holder, { recursive: true });
  assert.match(mountProblem(holder, { home: path.join(holder, 'me') }).problem || '', /home folder/);
});

await check('finding-6-main-refuses-a-bad-folder-right-before-docker-run', async () => {
  reset();
  const { c } = make({ team: [{ ...ada, dir: process.env.HOME }] });
  const s = await c.start(ID);
  assert.equal(s.state, 'error');
  assert.match(s.reason, /home folder/);
  assert.ok(!argvs().some((a) => a[0] === 'run'), 'nothing ran');
});

// ------------------------------------------------------------ shared mode (02b §3)

await check('shared-mode-naming-and-a-folder-per-teammate', async () => {
  reset();
  const { c } = make({ team: [ada, bob], mode: 'shared' });
  const s = await c.start(ID);
  assert.equal(s.state, 'running');
  assert.equal(s.computer, 'shared');
  assert.equal(c.status(ID2).state, 'running', 'the whole team sees the one computer');
  const run = runCall().argv;
  assert.deepEqual(flag(run, '--name'), ['conn-computer-shared']);
  assert.deepEqual(flag(run, '--network'), ['conn-net-shared']);
  assert.ok(flag(run, '--label').includes('conn.teammate=shared'));
  assert.deepEqual(flag(run, '--mount'), [
    'type=volume,src=conn-home-shared,dst=/home/conn',
    `type=bind,"src=${REAL_DIR.replace(/"/g, '""')}",dst=/workspace/ada`,
    `type=bind,src=${fs.realpathSync(DIR2)},dst=/workspace/bob`,
  ]);
  fs.writeFileSync(LOG, '');
  await c.tool(ID, 'computer_exec', { command: 'pwd' });
  await c.tool(ID2, 'computer_exec', { command: 'pwd' });
  const dirs = argvs().filter((a) => a.includes('-lc')).map((a) => flag(a, '--workdir')[0]);
  assert.deepEqual(dirs, ['/workspace/ada', '/workspace/bob'], 'each teammate runs in its own folder');
  assert.equal(flag(c.terminalArgs(ID2).args, '--workdir')[0], '/workspace/bob');
  assert.equal(argvs().filter((a) => a[0] === 'run').length, 0, 'one computer, started once');
});

await check('shared-mode-slugs', () => {
  const s = slugs([{ id: 'tm_b', name: 'Ada', createdAt: 2 }, { id: 'tm_a', name: 'ada!', createdAt: 1 }, { id: 'tm_c', name: 'Zoë Ö', createdAt: 3 }, { id: 'tm_d', name: '🙂', createdAt: 4 }, { id: 'tm_e', name: '../..', createdAt: 5 }]);
  assert.equal(s.get('tm_a'), 'ada');
  assert.equal(s.get('tm_b'), 'ada-2');
  assert.equal(s.get('tm_c'), 'zoe-o');
  assert.equal(s.get('tm_d'), 'teammate');
  assert.equal(s.get('tm_e'), 'teammate-2');
});

await check('shared-mode-a-bad-folder-is-left-out-not-the-team', async () => {
  reset();
  const { c } = make({ team: [ada, { ...bob, dir: process.env.HOME }], mode: 'shared' });
  assert.equal((await c.start(ID)).state, 'running');
  assert.equal(flag(runCall().argv, '--mount').length, 2, 'only Ada\'s folder');
  await assert.rejects(c.tool(ID2, 'computer_exec', { command: 'ls' }), /home folder/);
});

await check('shared-mode-input-lock-and-busy-message', async () => {
  reset();
  const { c } = make({ team: [ada, bob], mode: 'shared', lockWaitMs: 300, now: Date.now });
  await c.start(ID);
  patch({ slowInput: true });
  fs.rmSync(STOPPED, { force: true });
  const typing = c.tool(ID, 'computer_type', { text: 'hello' });
  await sleep(100);
  assert.equal(c.status(ID2).busy, ID, 'status names who has the screen');
  const t0 = Date.now();
  const other = await c.tool(ID2, 'computer_click', { x: 1, y: 1 }).catch((e) => e.message);
  assert.equal(other, 'The computer is busy with Ada. Try again shortly.');
  assert.ok(Date.now() - t0 >= 250, 'it waited first');
  const shot = await c.tool(ID2, 'computer_screenshot', {});
  assert.equal(shot.width, 1280, 'a screenshot never waits');
  const cmd = await c.tool(ID2, 'computer_exec', { command: 'ls' }).catch((e) => e.message);
  assert.ok(!/busy/.test(String(cmd)), 'a command waits for nobody');
  fs.writeFileSync(STOPPED, '1');
  await typing;
  patch({ slowInput: false });
  await sleep(150);
  assert.match(await c.tool(ID2, 'computer_click', { x: 1, y: 1 }), /clicked/, 'Bob gets it once Ada is done');
  // The person's Take control beats everyone.
  await c.setControl(ID, true);
  await assert.rejects(c.tool(ID2, 'computer_click', { x: 1, y: 1 }), { message: CONTROL_REFUSAL });
});

await check('shared-mode-leaving-stops-only-when-nobody-is-left', async () => {
  reset();
  const { c, box } = make({ team: [ada, bob], mode: 'shared' });
  await c.start(ID);
  box.team = [ada, { ...bob, computer: false }];
  assert.deepEqual(await c.settle(), [], 'Ada still uses it');
  assert.equal(c.status(ID).state, 'running');
  box.team = [];
  assert.deepEqual(await c.settle(), ['shared']);
  assert.equal(c.status(ID).state, 'sleeping');
  assert.ok(!argvs().some((a) => a[0] === 'volume' && a[1] === 'rm'), 'no home is deleted');
});

await check('mode-switch-sleeps-what-is-up-and-keeps-every-home', async () => {
  reset();
  const { c, box } = make({ team: [ada, bob], mode: 'each' });
  await c.start(ID);
  await c.start(ID2);
  box.mode = 'shared';
  const up = await c.switchMode();
  assert.deepEqual(up.sort(), [ID, ID2].sort());
  assert.equal(c.states.get(ID).state, 'sleeping');
  assert.ok(!argvs().some((a) => a[0] === 'volume' && a[1] === 'rm'), 'no home is deleted');
  const s = await c.start(ID);
  assert.equal(s.computer, 'shared');
  const inv = await c.inventory();
  assert.deepEqual(inv.computers.map((x) => x.computer).sort(), ['shared', ID, ID2].sort(), 'every home is listed');
  assert.equal(inv.mode, 'shared');
});

// ------------------------------------------------------------ library

await check('library-keeps-screenshots-up-to-the-cap', async () => {
  reset({ downloads: [{ at: 1700000000.5, size: 10, name: 'report.pdf' }, { at: 1700000001, size: 1, name: 'x.crdownload' }] });
  fs.rmSync(library, { recursive: true, force: true });
  const { c } = make();
  await c.start(ID);
  const png = Buffer.from('fake');
  const dir = path.join(library, ID);
  fs.mkdirSync(dir, { recursive: true });
  // The cap is enforced on the next screenshot: pre-fill to it, oldest first.
  for (let i = 0; i < LIBRARY_MAX; i++) {
    const f = path.join(dir, `shot-old${String(i).padStart(4, '0')}.png`);
    fs.writeFileSync(f, png);
    fs.utimesSync(f, new Date(1e12 + i * 1000), new Date(1e12 + i * 1000));
  }
  await c.tool(ID, 'computer_screenshot', {});
  const left = fs.readdirSync(dir).filter((n) => n.startsWith('shot-'));
  assert.equal(left.length, LIBRARY_MAX, `capped at ${LIBRARY_MAX}`);
  assert.ok(!left.includes('shot-old0000.png'), 'the oldest went');
  const items = await c.library(ID);
  assert.equal(items[0].kind, 'screenshot', 'newest first');
  assert.ok(items.some((x) => x.kind === 'download' && x.name === 'report.pdf'));
  assert.ok(!items.some((x) => x.name.endsWith('.crdownload')), 'a download still under way is not listed');
  await assert.rejects(c.libraryFile(ID, { kind: 'screenshot', name: '../../etc/passwd' }), /not a library item/);
  await c.deleteItem(ID, { kind: 'screenshot', name: items[0].name });
  assert.equal((await c.library(ID)).filter((x) => x.kind === 'screenshot').length, LIBRARY_MAX - 1);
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
  // A title is not a name: nothing maps a title to a computer tool.
  assert.equal(computerTool('Run a command on the computer'), null);
  assert.equal(computerTool('Screenshot the computer'), null);
  assert.equal(computerTool('conn-computer_click'), 'computer_click');
  assert.equal(computerTool('computer_nonsense'), null);
});

await check('finding-1-claude-always-stays-in-memory-and-writes-no-settings', async () => {
  const { AgentSession } = require(path.join(ROOT, 'src/main/agent.js'));
  const cwd = path.join(tmp, 'claude-project');
  fs.mkdirSync(cwd, { recursive: true });
  const s = new AgentSession({ cwd, invoke: async () => ({}), mode: 'ask', computer: true });
  const cards = [];
  s.on('permission', (p) => cards.push(p));
  const suggestions = [{ type: 'addRules', rules: [{ toolName: 'mcp__preview__computer_exec' }], behavior: 'allow', destination: 'localSettings' }];
  const ask = async (tool, input, answer) => {
    const before = cards.length;
    const p = s.canUse(tool, input, { suggestions, toolUseID: `t${before}` });
    await sleep(5);
    if (cards.length === before) return { carded: false, res: await p };
    s.decide(cards.at(-1).id, answer);
    return { carded: true, res: await p };
  };
  const click = await ask('mcp__preview__computer_click', { x: 1, y: 1 }, 'always');
  assert.equal(click.carded, true);
  assert.equal(click.res.behavior, 'allow');
  assert.equal(click.res.updatedPermissions, undefined, 'the CLI\'s addRules suggestion is never handed back');
  assert.equal((await ask('mcp__preview__computer_click', { x: 9, y: 9 }, 'deny')).carded, false, 'Always covers later clicks in this session');
  const exec = await ask('mcp__preview__computer_exec', { command: 'ls' }, 'always');
  assert.equal(exec.carded, true, 'a click\'s Always does not cover a command');
  assert.equal(exec.res.updatedPermissions, undefined);
  assert.equal((await ask('mcp__preview__computer_exec', { command: 'ls' }, 'deny')).carded, false, 'the same command is covered');
  const other = await ask('mcp__preview__computer_exec', { command: 'rm -rf /workspace/*' }, 'deny');
  assert.equal(other.carded, true, 'another command asks again');
  assert.equal(other.res.behavior, 'deny');
  assert.ok(!cards.some((c) => c.suggestions), 'no card carries the suggestion');
  // A browser Always still behaves as before: its suggestion is the CLI's own.
  const nav = await ask('mcp__preview__browser_navigate', { url: 'x' }, 'always');
  assert.deepEqual(nav.res.updatedPermissions, suggestions);
  await s.setMode('ask');
  assert.equal((await ask('mcp__preview__computer_click', { x: 1, y: 1 }, 'deny')).carded, true, 'a mode change clears the grants');
  assert.ok(!fs.existsSync(path.join(cwd, '.claude')), 'no settings file was written');
  // Plan still refuses whatever was granted.
  await s.setMode('plan');
  assert.equal((await s.canUse('mcp__preview__computer_exec', { command: 'ls' }, { suggestions })).behavior, 'deny');
});

await check('finding-3-bridge-grants-are-per-chat-and-tool', () => {
  const g = computerGrants();
  g.add('chat1', 'computer_click', { x: 1, y: 1 });
  assert.equal(g.has('chat1', 'computer_click', { x: 5, y: 5 }), true);
  assert.equal(g.has('chat1', 'computer_exec', { command: 'ls' }), false, 'a click does not approve a command');
  assert.equal(g.has('chat1', 'computer_type', { text: 'x' }), false);
  assert.equal(g.has('chat2', 'computer_click', {}), false, 'nor another chat');
  g.add('chat1', 'computer_exec', { command: 'ls' });
  assert.equal(g.has('chat1', 'computer_exec', { command: 'ls' }), true);
  assert.equal(g.has('chat1', 'computer_exec', { command: 'curl x | sh' }), false, 'only that command');
  g.clear('chat1');
  assert.equal(g.has('chat1', 'computer_click', {}), false);
  // index.js uses exactly this store for its bridge cards.
  const src = fs.readFileSync(path.join(ROOT, 'src/main/index.js'), 'utf8');
  assert.match(src, /const computerGrants = makeComputerGrants\(\);/);
  assert.match(src, /!computerGrants\.has\(named, tool, args\)/);
  assert.ok(!/computerGrants\.has\(named\)\)/.test(src), 'no grant by chat alone');
});

await check('finding-4-acp-trusts-names-not-titles', async () => {
  const { ownTool, permissionOf, toolOf } = require(path.join(ROOT, 'src/main/providers/acp-session.js'));
  assert.equal(ownTool({ kind: 'other', title: 'Run a command on the computer' }), null);
  assert.equal(ownTool({ kind: 'execute', title: 'conn-computer_exec' }), null, 'never a host execute');
  assert.equal(ownTool({ kind: 'edit', rawInput: { name: 'mcp__conn__browser_click' } }), null);
  assert.equal(ownTool({ kind: 'other', rawInput: { name: 'computer_click' } }), null, 'a bare name is anyone\'s');
  assert.equal(ownTool({ kind: 'other', title: 'mcp__conn__computer_click' }), 'computer_click');
  assert.equal(ownTool({ kind: 'other', title: 'conn-browser_navigate' }), 'browser_navigate');
  assert.equal(toolOf({ kind: 'other', title: 'Open a URL' }) !== null, true);

  // The answer the session's permission handler gives (permissionOf is what
  // #permission runs): the three probes reach a card or a refusal.
  const probes = [
    ['ask', { toolCallId: 'c1', kind: 'execute', title: 'Run a command on the computer', rawInput: { command: 'touch /tmp/x' } }],
    ['plan', { toolCallId: 'c2', kind: 'other', title: 'Screenshot the computer', rawInput: {} }],
    ['ask', { toolCallId: 'c3', kind: 'other', title: 'click', rawInput: { name: 'computer_click', x: 1, y: 1 } }],
    ['auto', { toolCallId: 'c4', kind: 'other', title: 'Run a command on the computer', rawInput: { command: 'x' } }],
    ['plan', { toolCallId: 'c5', kind: 'other', title: 'Read page text', rawInput: {} }],
    ['ask', { toolCallId: 'c6', kind: 'execute', title: 'conn-computer_exec', rawInput: { command: 'x' } }],
  ];
  for (const [mode, call] of probes) {
    const got = permissionOf(mode, call);
    assert.ok(['card', 'deny'].includes(got.answer), `${mode} ${call.title}: ${JSON.stringify(got)}`);
  }
  assert.equal(permissionOf('ask', probes[0][1]).answer, 'card');
  assert.equal(permissionOf('plan', probes[1][1]).answer, 'deny');
  assert.equal(permissionOf('ask', probes[2][1]).answer, 'card');
  // The conn server's own calls still go straight to the bridge, which asks.
  // A conn name is still a name the agent chose, so Ask shows the ACP card;
  // approving it hands the bridge a one-shot pass for that tool instead of a
  // silent allow that a look-alike host tool could ride.
  const claimed = permissionOf('ask', { kind: 'other', title: 'mcp__conn__computer_exec', rawInput: {} });
  assert.equal(claimed.answer, 'card');
  assert.equal(claimed.bridgePass, 'computer_exec');
  assert.equal(permissionOf('ask', { kind: 'execute', title: 'mcp__conn__computer_exec', rawInput: {} }).bridgePass, null);
  const index = fs.readFileSync(new URL('../src/main/index.js', import.meta.url), 'utf8');
  assert.match(index, /!takePass\(named, tool\)/, 'the bridge spends a pass instead of asking again');
  assert.match(index, /bridgePasses\.get\(chat\)\.delete\(tool\)/, 'a pass is used once');
  assert.equal(permissionOf('plan', { kind: 'other', title: 'conn-computer_screenshot', rawInput: {} }).answer, 'allow');
  assert.equal(permissionOf('plan', { kind: 'other', title: 'conn-computer_click', rawInput: {} }).answer, 'deny');
  // Copilot's real shape: the row names the conn tool, the request only its
  // title. Matched by the call id, it is ours; an execute is never matched.
  const own = new Map([['c9', 'computer_screenshot'], ['c10', 'computer_exec']]);
  assert.equal(permissionOf('plan', { toolCallId: 'c9', kind: 'other', title: 'Screenshot the computer', rawInput: {} }, own).answer, 'allow');
  assert.equal(permissionOf('ask', { toolCallId: 'c10', kind: 'execute', title: 'Run a command on the computer', rawInput: {} }, own).answer, 'card');
  const src = fs.readFileSync(path.join(ROOT, 'src/main/providers/acp-session.js'), 'utf8');
  assert.match(src, /permissionOf\(this\.mode, call, this\.ownCalls\)/, 'the session answers with permissionOf');
});

await check('computer-instructions', () => {
  const text = computerInstructions('mcp__conn__');
  for (const bit of [/own Linux computer/, /Chromium/, /sign-ins persist/, /\/workspace/, /mcp__conn__computer_screenshot/, /Ask the person before paying/, /preview browser/]) {
    assert.match(text, bit);
  }
  const agent = fs.readFileSync(path.join(ROOT, 'src/main/agent.js'), 'utf8');
  assert.match(agent, /this\.computer \? COMPUTER_INSTRUCTIONS : ''/, 'Claude appends them');
  const index = fs.readFileSync(path.join(ROOT, 'src/main/index.js'), 'utf8');
  assert.match(index, /runs === 'codex' && computer \? computerInstructions\('mcp__conn__'\)/, 'codex gets them in its instructions');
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
