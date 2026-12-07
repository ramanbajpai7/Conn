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
   The desktop is a finished one: a wallpaper that is not one flat colour,
   the tint2 dock at the bottom, and Chromium opening maximised, a second
   computer_open landing as a tab in the same window, and its profile
   (sign-ins) surviving sleep and wake. Then shared mode: two teammates on
   one computer, each command in its own folder, and a file one makes never
   showing up in the other's folder on this machine.

   Everything it makes carries app=conn. The containers, volumes and networks
   are removed at the end, pass or fail, by their exact names; the image too if
   this run built it (CONN_KEEP_IMAGE=1 keeps it). Nothing else on the
   machine is touched. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const WebSocket = require('ws');
const { Computers, containerOf, volumeOf, networkOf, CONTROL_REFUSAL } = require(path.join(ROOT, 'src/main/computers.js'));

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

/* The pixels of an 8-bit RGB or RGBA PNG (what scrot writes), so the
   desktop can be looked at rather than only measured: unfiltered row by row
   as the PNG spec says. Returns a function from (x, y) to [r, g, b]. */
function pixels(png) {
  const { width, height } = pngSize(png);
  const depth = png[24];
  const type = png[25];
  if (depth !== 8 || (type !== 2 && type !== 6)) throw new Error(`PNG type ${type} depth ${depth}`);
  const bpp = type === 6 ? 4 : 3;
  const idat = [];
  for (let at = 8; at < png.length;) {
    const len = png.readUInt32BE(at);
    const kind = png.toString('latin1', at + 4, at + 8);
    if (kind === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[y * stride + i - bpp] : 0;
      const b = y ? out[(y - 1) * stride + i] : 0;
      const c = y && i >= bpp ? out[(y - 1) * stride + i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + i] = v & 255;
    }
  }
  return (x, y) => [out[y * stride + x * bpp], out[y * stride + x * bpp + 1], out[y * stride + x * bpp + 2]];
}
const mouse = async (c) => (await c.inside(ID, ['xdotool', 'getmouselocation'])).trim();

const teammate = { id: ID, name: 'Repro', dir: DIR, computer: true };
const shots = path.join(tmp, 'shots');
const c = new Computers({ teammate: (id) => (id === ID ? teammate : null), teammates: () => [teammate], mode: () => 'each', shotDir: shots });
const states = [];
c.on('status', (s) => { if (states.at(-1) !== s.state) states.push(s.state); });

const tag = c.imageTag();
let builtHere = false;
let shared = null;
let sharedMade = false;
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
    // No host variable came along: only the image's own and the screen size.
    // The VNC password is not among them; it went in over stdin.
    const env = info.Config.Env.map((e) => e.split('=')[0]).sort();
    assert.ok(!env.includes('CONN_VNC_PASSWORD'), 'no password in the environment');
    assert.deepEqual(env.filter((k) => !['PATH', 'DEBIAN_FRONTEND', 'LANG', 'LC_ALL', 'HOME', 'DISPLAY', 'CONN_SCREEN', 'TZ'].includes(k)), []);
    assert.equal(h.NetworkMode, networkOf(ID));
    const net = JSON.parse(docker('network', 'inspect', networkOf(ID)))[0];
    assert.equal(net.Options['com.docker.network.bridge.enable_icc'], 'false');
    assert.equal(net.Labels.app, 'conn');
    const mounts = Object.fromEntries(info.Mounts.map((m) => [m.Destination, m]));
    assert.equal(mounts['/workspace'].Source, fs.realpathSync(DIR));
    assert.equal(mounts['/workspace'].RW, true);
    assert.equal(mounts['/home/conn'].Name, volumeOf(ID));
    const inside = await c.inside(ID, ['sh', '-c', 'grep -E "^(CapEff|NoNewPrivs)" /proc/self/status; cat /proc/net/tcp /proc/net/tcp6 2>/dev/null']);
    assert.match(inside, /CapEff:\s+0000000000000000/);
    assert.match(inside, /NoNewPrivs:\s+1/);
    // Listening sockets (state 0A): websockify on 6080, and x11vnc on 5900
    // on the two loopbacks, 127.0.0.1 and ::1. Nothing else.
    // On its own network Docker also answers DNS inside the container, on
    // 127.0.0.11 (0B00007F) at a port of its choosing; that is Docker's, and
    // reachable only from inside.
    const listening = inside.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f[3] === '0A').map((f) => f[1])
      .filter((a) => !a.startsWith('0B00007F:')).sort();
    assert.deepEqual(listening, ['00000000000000000000000001000000:170C', '00000000:17C0', '0100007F:170C']);
  });

  await check('screenshot-is-the-desktop', async () => {
    const r = await c.tool(ID, 'computer_screenshot', {});
    const png = fs.readFileSync(r.path);
    assert.deepEqual(pngSize(png), { width: 1280, height: 800 });
    assert.equal(r.model.width, 1280, 'without nativeImage the model gets the full picture');
    assert.ok(png.length > 4000, `a ${png.length}-byte picture is a blank one`);
  });

  await check('a-finished-desktop-wallpaper-and-dock', async () => {
    const procs = await c.inside(ID, ['sh', '-c', 'pgrep -a tint2; pgrep -a fluxbox']);
    assert.match(procs, /tint2/, 'the dock is running');
    assert.match(procs, /fluxbox/);
    const png = await c.inside(ID, ['conn-shot'], { buffer: true });
    fs.mkdirSync(process.env.CONN_COMPUTER_SHOTS || '/tmp/conn-phase2-shots', { recursive: true });
    fs.writeFileSync(path.join(process.env.CONN_COMPUTER_SHOTS || '/tmp/conn-phase2-shots', 'repro-desktop.png'), png);
    const at = pixels(png);
    // The wallpaper is not one colour from corner to corner.
    const corners = [at(5, 5), at(1270, 5), at(640, 400), at(5, 700)].map((p) => p.join(','));
    assert.ok(new Set(corners).size >= 2, `one flat colour: ${corners}`);
    // The bottom strip, where the dock sits, differs from the wallpaper above it.
    const dock = new Set();
    for (let x = 400; x < 880; x += 8) for (let y = 750; y < 798; y += 6) dock.add(at(x, y).join(','));
    assert.ok(dock.size > 12, `the dock area has ${dock.size} colours`);
  });

  await check('exec-runs-in-the-shared-folder', async () => {
    const out = await c.tool(ID, 'computer_exec', { command: 'id -un; pwd; echo "from the computer" > made-by-exec.txt' });
    assert.match(out, /^exit 0\nconn\n\/workspace$/m);
    assert.equal(fs.readFileSync(path.join(DIR, 'made-by-exec.txt'), 'utf8'), 'from the computer\n');
    await assert.rejects(c.tool(ID, 'computer_exec', { command: 'sleep 5', timeoutSec: 1 }), /^Error: timed out after 1 s/);
    await assert.rejects(c.tool(ID, 'computer_exec', { command: 'echo oops >&2; exit 7' }), /^Error: exit 7\n\[stderr\]\noops/);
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
    assert.equal(await c.setControl(ID, true), true);
    await assert.rejects(c.tool(ID, 'computer_click', { x: 600, y: 300 }), { message: CONTROL_REFUSAL });
    await assert.rejects(c.tool(ID, 'computer_exec', { command: 'touch refused.txt' }), { message: CONTROL_REFUSAL });
    assert.ok(!fs.existsSync(path.join(DIR, 'refused.txt')));
    // The person's own pointer goes through while they hold it.
    person.pointer(321, 123);
    await sleepMs(400);
    assert.match(await mouse(c), /^x:321 y:123 /);
    const look = await c.tool(ID, 'computer_screenshot', {});
    assert.equal(look.width, 1280, 'the agent may still look');
    await c.setControl(ID, false);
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

  const windows = async () => Number((await c.inside(ID, ['sh', '-c', 'xdotool search --onlyvisible --class chromium 2>/dev/null | wc -l']).catch(() => '0')).trim()) || 0;
  await check('browser-opens-maximised-and-a-second-url-is-a-tab', async () => {
    const out = await c.tool(ID, 'computer_open', { url: 'about:blank' });
    assert.match(out, /^opened about:blank/);
    let n = 0;
    for (let i = 0; i < 60 && !n; i++) { await sleepMs(250); n = await windows(); }
    assert.ok(n >= 1, 'a chromium window is up');
    await sleepMs(1500);
    const geo = await c.inside(ID, ['sh', '-c', 'xdotool getwindowgeometry $(xdotool search --onlyvisible --class chromium | tail -1)']);
    const size = /Geometry: (\d+)x(\d+)/.exec(geo);
    assert.ok(size && Number(size[1]) >= 1200 && Number(size[2]) >= 700, `maximised: ${geo}`);
    const before = await windows();
    await c.tool(ID, 'computer_open', { url: 'http://127.0.0.1:9/' });
    await sleepMs(2500);
    assert.equal(await windows(), before, 'the second address opened in the same window');
  });

  await check('browser-profile-survives-sleep-and-wake', async () => {
    let made = '';
    for (let i = 0; i < 40 && !made; i++) {
      await sleepMs(250);
      made = await c.inside(ID, ['sh', '-c', 'test -f ~/.config/chromium/Default/Preferences && echo yes || true']).catch(() => '');
    }
    assert.equal(made.trim(), 'yes', 'Chromium wrote its profile');
    await c.tool(ID, 'computer_exec', { command: 'echo signed-in > ~/.config/chromium/Default/conn-repro-marker' });
    await c.stop(ID);
    await c.start(ID);
    const out = await c.tool(ID, 'computer_exec', { command: 'cat ~/.config/chromium/Default/conn-repro-marker; test -f ~/.config/chromium/Default/Preferences && echo profile-kept' });
    assert.match(out, /signed-in\nprofile-kept/);
  });

  // Shared mode, on a second instance with two teammates of its own. Only if
  // no shared computer exists here already: that name may be a real Conn's.
  const sharedTaken = (() => {
    try { return docker('ps', '-a', '--filter', `name=^${containerOf('shared')}$`, '--format', '{{.Names}}') || docker('volume', 'ls', '--filter', `name=^${volumeOf('shared')}$`, '--format', '{{.Name}}'); } catch { return 'unknown'; }
  })();
  if (sharedTaken) console.log(`SKIP shared-mode: ${sharedTaken} already exists on this machine`);
  else {
    sharedMade = true;
    await check('shared-mode-two-teammates-each-in-its-own-folder', async () => {
      const a = path.join(tmp, 'ada'); const b = path.join(tmp, 'bob');
      fs.mkdirSync(a); fs.mkdirSync(b);
      const team = [{ id: `tm_ada${crypto.randomBytes(3).toString('hex')}`, name: 'Ada', dir: a, computer: true, createdAt: 1 },
        { id: `tm_bob${crypto.randomBytes(3).toString('hex')}`, name: 'Bob', dir: b, computer: true, createdAt: 2 }];
      shared = new Computers({ teammate: (id) => team.find((t) => t.id === id) || null, teammates: () => team, mode: () => 'shared', shotDir: shots });
      const s = await shared.start(team[0].id);
      assert.equal(s.state, 'running', JSON.stringify(s));
      assert.equal(s.computer, 'shared');
      const ra = await shared.tool(team[0].id, 'computer_exec', { command: 'pwd; echo from-ada > ada.txt' });
      const rb = await shared.tool(team[1].id, 'computer_exec', { command: 'pwd; echo from-bob > bob.txt; ls /workspace' });
      assert.match(ra, /^exit 0\n\/workspace\/ada$/m);
      assert.match(rb, /^exit 0\n\/workspace\/bob$/m);
      assert.equal(fs.readFileSync(path.join(a, 'ada.txt'), 'utf8'), 'from-ada\n');
      assert.equal(fs.readFileSync(path.join(b, 'bob.txt'), 'utf8'), 'from-bob\n');
      assert.ok(!fs.existsSync(path.join(b, 'ada.txt')) && !fs.existsSync(path.join(a, 'bob.txt')), 'each file stays in its own folder');
      const info = JSON.parse(docker('container', 'inspect', containerOf('shared')))[0];
      const dst = info.Mounts.filter((m) => m.Type === 'bind').map((m) => m.Destination).sort();
      assert.deepEqual(dst, ['/workspace/ada', '/workspace/bob']);
    });
  }
} finally {
  if (shared) {
    await shared.removeKey('shared', { volume: true }).catch((e) => console.log(`cleanup: ${e.message}`));
  }
  if (sharedMade) {
    try { docker('rm', '--force', containerOf('shared')); } catch {}
    try { docker('volume', 'rm', volumeOf('shared')); } catch {}
    try { docker('network', 'rm', networkOf('shared')); } catch {}
  }
  await c.remove(ID, { volume: true }).catch((e) => console.log(`cleanup: ${e.message}`));
  // By exact name, as a backstop: only what this run made.
  try { docker('rm', '--force', containerOf(ID)); } catch {}
  try { docker('volume', 'rm', volumeOf(ID)); } catch {}
  try { docker('network', 'rm', networkOf(ID)); } catch {}
  const left = [
    docker('ps', '-a', '--filter', 'label=app=conn', '--filter', `label=conn.teammate=${ID}`, '--format', '{{.Names}}'),
    docker('volume', 'ls', '--filter', 'label=app=conn', '--filter', `label=conn.teammate=${ID}`, '--format', '{{.Name}}'),
    docker('network', 'ls', '--filter', 'label=app=conn', '--filter', `label=conn.teammate=${ID}`, '--format', '{{.Name}}'),
    ...(sharedMade ? [
      docker('ps', '-a', '--filter', 'label=app=conn', '--filter', 'label=conn.teammate=shared', '--format', '{{.Names}}'),
      docker('volume', 'ls', '--filter', 'label=app=conn', '--filter', 'label=conn.teammate=shared', '--format', '{{.Name}}'),
      docker('network', 'ls', '--filter', 'label=app=conn', '--filter', 'label=conn.teammate=shared', '--format', '{{.Name}}'),
    ] : []),
  ].filter(Boolean);
  if (builtHere && process.env.CONN_KEEP_IMAGE !== '1') {
    try { docker('rmi', tag); console.log(`removed ${tag}, which this run built`); } catch (e) { console.log(`could not remove ${tag}: ${e.message}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (left.length) {
    failures.push('cleanup');
    console.log(`FAIL cleanup: left ${left.join(', ')}`);
  } else console.log('PASS cleanup: no container, volume or network left behind');
}

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
