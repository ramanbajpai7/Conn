/* A teammate's computer against the real Docker on this machine.

   Builds the image from computer/ (or finds it built), starts a computer for
   a throwaway teammate whose folder is a temp dir, and checks what a person
   and an agent rely on: the container runs as locked down as computers.js
   says (read back with docker inspect and from inside); a screenshot is a
   real 1280x800 picture of a desktop; a command runs as conn in /workspace
   and a file it writes lands in the temp folder; the screen answers a VNC
   client through websockify on 127.0.0.1 with the password main holds and
   refuses a wrong one; taking control refuses the agent's input while the
   person's own input over VNC goes through, and handing back lets the agent
   in again; sleep keeps the home and wake brings it back with a new password.

   Everything it makes carries app=conn. The container and the volume are
   removed at the end, pass or fail, by their exact names; the image too if
   this run built it (CONN_KEEP_IMAGE=1 keeps it). Nothing else on the
   machine is touched. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const WebSocket = require('ws');
const { Computers, containerOf, volumeOf, CONTROL_REFUSAL } = require(path.join(ROOT, 'src/main/computers.js'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-computer-repro-'));
const DIR = path.join(tmp, 'teammate folder');
fs.mkdirSync(DIR);
const ID = `tm_repro${crypto.randomBytes(4).toString('hex')}`;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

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

/* Just enough of RFB 3.8 to prove the screen is behind the door: the version
   handshake, VNC authentication (DES of the challenge, keyed by the password
   with each byte's bits reversed; triple DES with one key repeated is DES),
   then ClientInit and the server's screen size. `send` writes a pointer event
   once connected, which is the person's own input. */
function vnc(url, password) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, ['binary']);
    let buf = Buffer.alloc(0);
    let stage = 'version';
    const done = (r) => { clearTimeout(t); resolve({ ...r, ws }); };
    const t = setTimeout(() => done({ ok: false, why: 'timeout' }), 10000);
    const take = (n) => { const b = buf.subarray(0, n); buf = buf.subarray(n); return b; };
    ws.on('error', (e) => done({ ok: false, why: e.message }));
    ws.on('close', () => done({ ok: false, why: `closed at ${stage}` }));
    ws.on('message', (data) => {
      buf = Buffer.concat([buf, Buffer.from(data)]);
      for (;;) {
        if (stage === 'version' && buf.length >= 12) {
          const v = take(12).toString('latin1');
          if (!v.startsWith('RFB ')) return done({ ok: false, why: `not VNC: ${v}` });
          ws.send(Buffer.from('RFB 003.008\n', 'latin1'));
          stage = 'types';
        } else if (stage === 'types' && buf.length >= 1 && buf.length >= 1 + buf[0]) {
          const n = take(1)[0];
          const types = [...take(n)];
          if (!types.includes(2)) return done({ ok: false, why: `no VNC auth offered: ${types}` });
          ws.send(Buffer.from([2]));
          stage = 'challenge';
        } else if (stage === 'challenge' && buf.length >= 16) {
          const challenge = take(16);
          const key = Buffer.alloc(8);
          Buffer.from(password, 'latin1').copy(key, 0, 0, 8);
          for (let i = 0; i < 8; i++) {
            let b = key[i]; let r = 0;
            for (let j = 0; j < 8; j++) { r = (r << 1) | (b & 1); b >>= 1; }
            key[i] = r;
          }
          const des = crypto.createCipheriv('des-ede3-ecb', Buffer.concat([key, key, key]), null);
          des.setAutoPadding(false);
          ws.send(Buffer.concat([des.update(challenge), des.final()]));
          stage = 'result';
        } else if (stage === 'result' && buf.length >= 4) {
          const res = take(4).readUInt32BE(0);
          if (res !== 0) return done({ ok: false, why: 'authentication failed' });
          ws.send(Buffer.from([1]));
          stage = 'init';
        } else if (stage === 'init' && buf.length >= 24) {
          const width = buf.readUInt16BE(0);
          const height = buf.readUInt16BE(2);
          stage = 'live';
          return done({
            ok: true, width, height,
            pointer: (x, y, mask = 0) => {
              const m = Buffer.alloc(6);
              m[0] = 5; m[1] = mask; m.writeUInt16BE(x, 2); m.writeUInt16BE(y, 4);
              ws.send(m);
            },
          });
        } else return undefined;
      }
    });
  });
}

const pngSize = (b) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });
const mouse = async (c) => (await c.inside(ID, ['xdotool', 'getmouselocation'])).trim();

const teammate = { id: ID, name: 'Repro', dir: DIR, computer: true };
const shots = path.join(tmp, 'shots');
const c = new Computers({ teammate: (id) => (id === ID ? teammate : null), shotDir: shots });
const states = [];
c.on('status', (s) => { if (states.at(-1) !== s.state) states.push(s.state); });

const tag = c.imageTag();
let builtHere = false;
try {
  try { docker('image', 'inspect', '--format', '{{.Id}}', tag); } catch { builtHere = true; }
  const t0 = Date.now();

  await check('starts-and-builds-if-needed', async () => {
    const s = await c.start(ID);
    assert.equal(s.state, 'running', JSON.stringify(s));
    const took = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`  ${builtHere ? 'built and started' : 'started'} in ${took} s; states ${states.join(' -> ')}`);
    assert.deepEqual(states.slice(-2), ['starting', 'running']);
    if (builtHere) assert.ok(states.includes('building'));
    const labels = JSON.parse(docker('image', 'inspect', '--format', '{{json .Config.Labels}}', tag));
    assert.equal(labels.app, 'conn');
    const size = Number(docker('image', 'inspect', '--format', '{{.Size}}', tag));
    console.log(`  image ${tag}, ${(size / 1e6).toFixed(0)} MB`);
  });

  await check('locked-down-as-promised', async () => {
    const info = JSON.parse(docker('container', 'inspect', containerOf(ID)))[0];
    const h = info.HostConfig;
    assert.deepEqual(h.CapDrop, ['ALL']);
    assert.ok(!h.CapAdd || !h.CapAdd.length);
    assert.equal(h.Privileged, false);
    assert.deepEqual(h.SecurityOpt, ['no-new-privileges']);
    assert.equal(h.ReadonlyRootfs, true);
    assert.equal(h.Memory, 2 * 1024 ** 3);
    assert.equal(h.MemorySwap, 2 * 1024 ** 3);
    assert.equal(h.NanoCpus, 2e9);
    assert.equal(h.PidsLimit, 512);
    assert.equal(h.ShmSize, 1024 ** 3);
    assert.deepEqual(Object.keys(h.PortBindings), ['6080/tcp']);
    assert.equal(h.PortBindings['6080/tcp'][0].HostIp, '127.0.0.1');
    assert.equal(info.Config.User, '1000:1000');
    assert.equal(info.Config.Labels.app, 'conn');
    assert.equal(info.Config.Labels['conn.teammate'], ID);
    // No host variable came along: only the image's own and the two Conn set.
    const env = info.Config.Env.map((e) => e.split('=')[0]).sort();
    assert.deepEqual(env.filter((k) => !['PATH', 'DEBIAN_FRONTEND', 'LANG', 'LC_ALL', 'HOME', 'DISPLAY', 'CONN_VNC_PASSWORD', 'CONN_SCREEN'].includes(k)), []);
    const mounts = Object.fromEntries(info.Mounts.map((m) => [m.Destination, m]));
    assert.equal(mounts['/workspace'].Source, DIR);
    assert.equal(mounts['/workspace'].RW, true);
    assert.equal(mounts['/home/conn'].Name, volumeOf(ID));
    const inside = await c.inside(ID, ['sh', '-c', 'grep -E "^(CapEff|NoNewPrivs)" /proc/self/status; cat /proc/net/tcp /proc/net/tcp6 2>/dev/null']);
    assert.match(inside, /CapEff:\s+0000000000000000/);
    assert.match(inside, /NoNewPrivs:\s+1/);
    // Listening sockets (state 0A): websockify on 6080, and x11vnc on 5900
    // on the two loopbacks, 127.0.0.1 and ::1. Nothing else.
    const listening = inside.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f[3] === '0A').map((f) => f[1]).sort();
    assert.deepEqual(listening, ['00000000000000000000000001000000:170C', '00000000:17C0', '0100007F:170C']);
  });

  await check('screenshot-is-the-desktop', async () => {
    const r = await c.tool(ID, 'computer_screenshot', {});
    const png = fs.readFileSync(r.path);
    assert.deepEqual(pngSize(png), { width: 1280, height: 800 });
    assert.equal(r.model.width, 1280, 'without nativeImage the model gets the full picture');
    // Not one flat colour: the desktop has its toolbar.
    assert.ok(png.length > 4000, `a ${png.length}-byte picture is a blank one`);
  });

  await check('exec-runs-in-the-shared-folder', async () => {
    const out = await c.tool(ID, 'computer_exec', { command: 'id -un; pwd; echo "from the computer" > made-by-exec.txt' });
    assert.match(out, /^exit 0\nconn\n\/workspace$/m);
    assert.equal(fs.readFileSync(path.join(DIR, 'made-by-exec.txt'), 'utf8'), 'from the computer\n');
    const slow = await c.tool(ID, 'computer_exec', { command: 'sleep 5', timeoutSec: 1 });
    assert.match(slow, /^timed out after 1 s/);
    const failed = await c.tool(ID, 'computer_exec', { command: 'echo oops >&2; exit 7' });
    assert.match(failed, /^exit 7\n\[stderr\]\noops/);
  });

  await check('vnc-through-websockify-with-the-password', async () => {
    const info = c.connectInfo(ID);
    assert.match(info.url, /^ws:\/\/127\.0\.0\.1:\d+\/$/);
    const bad = await vnc(info.url, info.password === 'wrongpw1' ? 'wrongpw2' : 'wrongpw1');
    bad.ws.terminate();
    assert.equal(bad.ok, false, 'a wrong password is refused');
    const good = await vnc(info.url, info.password);
    assert.ok(good.ok, good.why);
    assert.deepEqual([good.width, good.height], [1280, 800]);
    good.ws.terminate();
  });

  await check('take-control-and-hand-back', async () => {
    const info = c.connectInfo(ID);
    const person = await vnc(info.url, info.password);
    assert.ok(person.ok, person.why);
    assert.equal(c.setControl(ID, true), true);
    assert.equal(await c.tool(ID, 'computer_click', { x: 600, y: 300 }), CONTROL_REFUSAL);
    assert.equal(await c.tool(ID, 'computer_exec', { command: 'touch refused.txt' }), CONTROL_REFUSAL);
    assert.ok(!fs.existsSync(path.join(DIR, 'refused.txt')));
    // The person's own pointer goes through while they hold it.
    person.pointer(321, 123);
    await sleepMs(400);
    assert.match(await mouse(c), /^x:321 y:123 /);
    const look = await c.tool(ID, 'computer_screenshot', {});
    assert.equal(look.width, 1280, 'the agent may still look');
    c.setControl(ID, false);
    assert.match(await c.tool(ID, 'computer_click', { x: 600, y: 300 }), /clicked at \(600, 300\)/);
    assert.match(await mouse(c), /^x:600 y:300 /);
    person.ws.terminate();
  });

  await check('sleep-keeps-the-home-and-wake-changes-the-password', async () => {
    await c.tool(ID, 'computer_exec', { command: 'echo kept > ~/note.txt' });
    const before = c.connectInfo(ID);
    const s = await c.stop(ID);
    assert.equal(s.state, 'sleeping');
    assert.equal(docker('ps', '-a', '--filter', `name=^${containerOf(ID)}$`, '--format', '{{.Names}}'), '');
    assert.equal(docker('volume', 'ls', '--filter', `name=^${volumeOf(ID)}$`, '--format', '{{.Name}}'), volumeOf(ID));
    assert.equal(c.connectInfo(ID), null);
    const woke = await c.start(ID);
    assert.equal(woke.state, 'running');
    const after = c.connectInfo(ID);
    assert.notEqual(after.password, before.password);
    assert.match(await c.tool(ID, 'computer_exec', { command: 'cat ~/note.txt' }), /^exit 0\nkept$/m);
    const old = await vnc(after.url, before.password);
    old.ws.terminate();
    assert.equal(old.ok, false, 'last start\'s password is worth nothing');
    const fresh = await vnc(after.url, after.password);
    assert.ok(fresh.ok, fresh.why);
    fresh.ws.terminate();
  });

  await check('browser-opens-on-the-computer', async () => {
    const out = await c.tool(ID, 'computer_open', { url: 'about:blank' });
    assert.match(out, /^opened about:blank/);
    let up = '';
    for (let i = 0; i < 40 && !up; i++) {
      await sleepMs(250);
      up = await c.inside(ID, ['sh', '-c', 'pgrep -c chromium || true']).catch(() => '');
      if (Number(up) === 0) up = '';
    }
    assert.ok(Number(up) > 0, 'chromium is running');
  });
} finally {
  await c.remove(ID, { volume: true }).catch((e) => console.log(`cleanup: ${e.message}`));
  // By exact name, as a backstop: only what this run made.
  try { docker('rm', '--force', containerOf(ID)); } catch {}
  try { docker('volume', 'rm', volumeOf(ID)); } catch {}
  const left = [
    docker('ps', '-a', '--filter', 'label=app=conn', '--filter', `label=conn.teammate=${ID}`, '--format', '{{.Names}}'),
    docker('volume', 'ls', '--filter', 'label=app=conn', '--filter', `label=conn.teammate=${ID}`, '--format', '{{.Name}}'),
  ].filter(Boolean);
  if (builtHere && process.env.CONN_KEEP_IMAGE !== '1') {
    try { docker('rmi', tag); console.log(`removed ${tag}, which this run built`); } catch (e) { console.log(`could not remove ${tag}: ${e.message}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (left.length) {
    failures.push('cleanup');
    console.log(`FAIL cleanup: left ${left.join(', ')}`);
  } else console.log('PASS cleanup: no container or volume left behind');
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
