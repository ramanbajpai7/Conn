'use strict';
/* Every teammate's computer: a Linux desktop in a local Docker container,
   built from computer/ in this repo, which the Screen tab shows over VNC and
   the agent drives with the computer_* tools.

   Docker is driven through its own CLI with execFile and spawn, every argument
   its own array entry. No shell ever reads a command line built here, so a
   folder or a URL with quotes or semicolons in it is only ever a string.

   One container per teammate, conn-computer-<id>, and one named volume for its
   home, conn-home-<id>, so files and the browser profile outlive a sleep, a
   restart and an image rebuild. Both carry app=conn and conn.teammate=<id>,
   which is how this finds its own and leaves every other container alone.

   A container is never restarted, only run again: the VNC password is new on
   every start and lives in main only, and a container keeps the environment
   it was created with. Sleep is `docker stop` and then `docker rm`; the volume
   stays, which is what makes it sleep rather than delete.

   The lock-down, and why each flag is there, is in runArgs below. */
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

const IMAGE_DIR = path.join(__dirname, '..', '..', 'computer')
  .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
const SCREEN = { width: 1280, height: 800 };
const LIMITS = { memory: '2g', cpus: '2', pids: '512', shm: '1g' };
const IDLE_MS = 15 * 60 * 1000;
const READY_MS = 45 * 1000;
const EXEC = { default: 60, max: 300 };
// The same ceiling browser_evaluate puts on what it hands back, so a command
// that prints a whole log costs a page, not a context window.
const OUTPUT_CHARS = 10000;
const CONTROL_REFUSAL = 'The person has control of the computer right now. Wait, or ask them to hand it back.';

const STATES = ['unavailable', 'absent', 'building', 'starting', 'running', 'sleeping', 'error'];
const ID = /^tm_[a-z0-9]{6,32}$/;
const containerOf = (id) => `conn-computer-${id}`;
const volumeOf = (id) => `conn-home-${id}`;

/* What the docker CLI is started with: enough to find the daemon (a context,
   a socket, a rootless runtime dir) and nothing else of Conn's. The container
   itself is handed none of it: docker passes a variable on only when `-e`
   names it, and only the VNC password is ever named. */
const DOCKER_ENV = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY',
  'XDG_RUNTIME_DIR', 'SystemRoot', 'ProgramFiles', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE'];
function dockerEnv(extra = {}) {
  const out = { LANG: 'C', LC_ALL: 'C' };
  for (const k of DOCKER_ENV) if (process.env[k]) out[k] = process.env[k];
  return { ...out, ...extra };
}

/* What is wrong, in plain words, and the one thing to do about it. Read off
   the CLI's own error: a missing binary, a daemon that is not up, a socket the
   person may not open. */
function unavailableReason(err, platform = process.platform) {
  const text = `${err?.stderr || ''}\n${err?.message || ''}`;
  if (err?.code === 'ENOENT') {
    return platform === 'linux'
      ? { reason: 'Docker is not installed.', fix: 'Install Docker Engine, then reopen Conn.' }
      : { reason: 'Docker Desktop is needed.', fix: 'Install Docker Desktop and start it.' };
  }
  if (/permission denied/i.test(text)) {
    return { reason: 'Conn may not talk to Docker.', fix: 'Add your user to the docker group, then sign out and back in.' };
  }
  if (/cannot connect to the docker daemon|is the docker daemon running|error during connect|no such file or directory.*docker\.sock|connection refused/i.test(text)) {
    return platform === 'linux'
      ? { reason: 'Docker is not running.', fix: 'Start Docker (sudo systemctl start docker).' }
      : { reason: 'Docker is not running.', fix: 'Start Docker Desktop.' };
  }
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) || 'Docker did not answer.';
  return { reason: line.slice(0, 200), fix: 'Check that `docker version` works in a terminal.' };
}

/* The image is named by what it is built from, so an edit anywhere under
   computer/ is a new tag and the next start builds it. Paths and the
   executable bit count as well as bytes: a script that lost its +x is a
   different image. */
function imageHash(dir = IMAGE_DIR) {
  const h = crypto.createHash('sha256');
  const walk = (rel) => {
    const abs = path.join(dir, rel);
    for (const name of fs.readdirSync(abs).sort()) {
      const r = path.posix.join(rel, name);
      const st = fs.statSync(path.join(dir, r));
      if (st.isDirectory()) { walk(r); continue; }
      h.update(`${r}\0${st.mode & 0o111 ? 'x' : '-'}\0`);
      h.update(fs.readFileSync(path.join(dir, r)));
      h.update('\0');
    }
  };
  walk('');
  return h.digest('hex').slice(0, 12);
}

// A --mount value is CSV, so a folder with a comma or a quote in its name is
// quoted the way CSV quotes it rather than split into two fields.
const csv = (field) => (/[",\n]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field);

/* The `docker run` for one computer, every flag explained once.

   --cap-drop ALL keeps none of Docker's default capabilities. Nothing in the
   container needs one: Xvfb, x11vnc and websockify bind ports above 1024 and
   run as uid 1000, and Chromium runs with --no-sandbox (computer/rootfs/usr/
   local/bin/conn-browser says why), so it asks for no namespaces either.
   no-new-privileges stops a setuid binary from handing any of them back.
   The default seccomp profile stays on.

   --read-only keeps the image as built; what changes lives in the home volume,
   the shared folder, or a tmpfs that a stop throws away.

   Memory and swap are the same number so the limit is a limit, and the pids
   cap ends a fork bomb at the container. --shm-size gives Chromium the shared
   memory it renders through; Docker's 64 MB default crashes tabs.

   6080 is published on 127.0.0.1 only, on a port the host picks, so nothing
   off this machine can reach the screen and two computers never collide. The
   password rides in the docker CLI's own environment, named by -e without a
   value, so it is not on any command line `ps` can read. */
function runArgs({ id, dir, image, limits = LIMITS }) {
  return [
    'run', '--detach', '--init',
    '--name', containerOf(id),
    '--hostname', 'computer',
    '--label', 'app=conn',
    '--label', `conn.teammate=${id}`,
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--read-only',
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
    '--pids-limit', String(limits.pids),
    '--memory', limits.memory,
    '--memory-swap', limits.memory,
    '--cpus', String(limits.cpus),
    '--shm-size', limits.shm,
    '--publish', '127.0.0.1::6080',
    '--mount', `type=volume,src=${volumeOf(id)},dst=/home/conn`,
    '--mount', `type=bind,${csv(`src=${dir}`)},dst=/workspace`,
    '--workdir', '/workspace',
    '--user', '1000:1000',
    '--env', 'CONN_VNC_PASSWORD',
    '--env', `CONN_SCREEN=${SCREEN.width}x${SCREEN.height}`,
    image,
  ];
}

// Eight characters: the VNC handshake reads no more than that.
const PASSWORD_CHARS = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newPassword() {
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => PASSWORD_CHARS[b % PASSWORD_CHARS.length]).join('');
}

// A PNG's size, from its header, so a screenshot is measured without decoding.
function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const capped = (t, n = OUTPUT_CHARS) => (t.length > n ? `${t.slice(0, n)}\n… truncated at ${n} of ${t.length} characters` : t);

/* Whether websockify is answering with a VNC server behind it: a websocket
   upgrade, then the first frame, which is x11vnc's "RFB 003.008" greeting. A
   port that only accepts TCP is not enough; websockify takes connections
   before x11vnc is up and drops them. */
function probeVnc(port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    let WebSocket;
    try { WebSocket = require('ws'); } catch { return resolve(false); }
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, ['binary']);
    const done = (ok) => { clearTimeout(t); try { ws.terminate(); } catch {} resolve(ok); };
    const t = setTimeout(() => done(false), timeoutMs);
    ws.on('message', (data) => done(Buffer.from(data).toString('latin1').startsWith('RFB ')));
    ws.on('error', () => done(false));
    ws.on('close', () => done(false));
  });
}

class Computers extends EventEmitter {
  /**
   * `teammate(id)` answers the teammate or null; only a teammate that exists
   * gets a computer, and its folder is read at every start. `shrink(png, file)`
   * makes the copy of a screenshot the model is sent, which main does with
   * nativeImage; without one the model gets the full picture. `ready` and
   * `docker` are for the checks.
   */
  constructor({ teammate, shotDir, shrink = null, docker = 'docker', imageDir = IMAGE_DIR, idleMs = IDLE_MS,
    platform = process.platform, ready = probeVnc, readyMs = READY_MS, now = Date.now } = {}) {
    super();
    this.teammate = teammate || (() => null);
    this.shotDir = shotDir;
    this.shrink = shrink;
    this.docker = docker;
    this.imageDir = imageDir;
    this.idleMs = idleMs;
    this.platform = platform;
    this.ready = ready;
    this.readyMs = readyMs;
    this.now = now;
    this.states = new Map();     // id -> status
    this.secrets = new Map();    // id -> { password, port }
    this.viewers = new Map();    // id -> number of Screen tabs showing it
    this.lastUse = new Map();    // id -> ms
    this.control = new Set();    // ids the person has taken
    this.ops = new Map();        // id -> the start or stop in flight
    this.available = null;       // { ok, reason, fix, at }
    this.build = null;           // the image build in flight, shared
    this.builder = null;         // its docker process
    this.closing = false;        // set by stopAll: nothing new starts after it
    this.timer = null;
  }

  // ------------------------------------------------------------- docker

  /* One docker call. Rejects with the CLI's stderr on the error so a caller
     can say what went wrong; `buffer` keeps stdout as bytes for screenshots. */
  run(args, { env, timeout = 60000, buffer = false, maxBuffer = 16 * 1024 * 1024 } = {}) {
    return new Promise((resolve, reject) => {
      execFile(this.docker, args, { env: dockerEnv(env), timeout, maxBuffer, encoding: buffer ? 'buffer' : 'utf8', windowsHide: true },
        (err, stdout, stderr) => {
          if (err) {
            err.stderr = String(stderr || '');
            err.stdout = stdout;
            return reject(err);
          }
          resolve(buffer ? stdout : String(stdout));
        });
    });
  }

  // ------------------------------------------------------------- status

  status(id) {
    return this.states.get(id) || { id, state: this.available && !this.available.ok ? 'unavailable' : 'absent',
      ...(this.available && !this.available.ok ? { reason: this.available.reason, fix: this.available.fix } : {}) };
  }

  all() { return [...this.states.values()]; }

  #set(id, state, extra = {}) {
    if (!STATES.includes(state)) throw new Error(`no computer state ${state}`);
    const next = { id, state, ...extra, since: this.now() };
    this.states.set(id, next);
    if (state !== 'running') {
      this.secrets.delete(id);
      this.control.delete(id);
    }
    this.emit('status', next);
    return next;
  }

  /* Whether Docker can be used at all, asked again after a minute so a
     daemon started meanwhile is noticed, and at once with `fresh`. */
  async availability({ fresh = false } = {}) {
    if (!fresh && this.available && this.now() - this.available.at < 60000) return this.available;
    try {
      await this.run(['version', '--format', '{{.Server.Version}}'], { timeout: 10000 });
      this.available = { ok: true, at: this.now() };
    } catch (e) {
      this.available = { ok: false, ...unavailableReason(e, this.platform), at: this.now() };
    }
    return this.available;
  }

  /* What Docker says about one teammate's computer right now: running,
     there but asleep (the volume exists), or never made. A container left
     running by a Conn that did not quit cleanly has a password nobody here
     knows, so it is put to sleep rather than shown. */
  async refresh(id) {
    if (!ID.test(String(id))) throw new Error('not a teammate id');
    if (this.ops.has(id)) return this.status(id);
    const avail = await this.availability();
    if (!avail.ok) return this.#set(id, 'unavailable', { reason: avail.reason, fix: avail.fix });
    const known = this.states.get(id);
    if (known?.state === 'running' && this.secrets.has(id)) return known;
    if (known?.state === 'error') return known;
    const running = await this.#running(id);
    if (running) await this.#discard(id);
    const volume = await this.#hasVolume(id);
    return this.#set(id, volume ? 'sleeping' : 'absent');
  }

  async #running(id) {
    try {
      return (await this.run(['container', 'inspect', '--format', '{{.State.Running}}', containerOf(id)])).trim() === 'true';
    } catch { return false; }
  }

  async #hasVolume(id) {
    try { await this.run(['volume', 'inspect', '--format', '{{.Name}}', volumeOf(id)]); return true; } catch { return false; }
  }

  // Stops and removes the container, whatever state it is in. Never the volume.
  async #discard(id) {
    try { await this.run(['stop', '--time', '5', containerOf(id)], { timeout: 30000 }); } catch {}
    try { await this.run(['rm', '--force', containerOf(id)], { timeout: 30000 }); } catch {}
  }

  // ------------------------------------------------------------- image

  imageTag() { return `conn-computer:${imageHash(this.imageDir)}`; }

  async #hasImage(tag) {
    try { await this.run(['image', 'inspect', '--format', '{{.Id}}', tag]); return true; } catch { return false; }
  }

  /* Built here, from the folder that ships with Conn, never pulled: there is
     no registry copy of this image to trust. One build at a time serves every
     teammate waiting on it, and its output goes out a line at a time. */
  ensureImage(id) {
    const tag = this.imageTag();
    if (this.build?.tag === tag) {
      if (id) this.build.waiting.add(id);
      return this.build.done;
    }
    const waiting = new Set(id ? [id] : []);
    const done = (async () => {
      if (await this.#hasImage(tag)) return tag;
      const progress = (line, step, total) => {
        for (const w of waiting) this.#set(w, 'building', { progress: { line, step, total } });
      };
      progress('Preparing the image', 0, 0);
      await new Promise((resolve, reject) => {
        const child = spawn(this.docker, ['build', '--label', 'app=conn', '--label', `conn.image=${tag}`, '--tag', tag, this.imageDir],
          { env: dockerEnv(), windowsHide: true });
        this.builder = child;
        let step = 0;
        let total = 0;
        let tail = '';
        const read = (chunk) => {
          const lines = (tail + chunk.toString('utf8')).split(/\r?\n/);
          tail = lines.pop() || '';
          for (const raw of lines) {
            const line = raw.trim();
            if (!line) continue;
            // "Step 3/9 : RUN ..." from the classic builder, "#7 [3/9] RUN"
            // from BuildKit's plain output.
            const m = /^Step (\d+)\/(\d+) :/.exec(line) || /^#\d+ \[(?:[^\]]*?\s)?(\d+)\/(\d+)\]/.exec(line);
            if (m) { step = Number(m[1]); total = Number(m[2]); }
            progress(line.slice(0, 160), step, total);
          }
        };
        let err = '';
        child.stdout.on('data', read);
        child.stderr.on('data', (d) => { err = (err + d).slice(-4000); read(d); });
        child.on('error', reject);
        child.on('close', (code) => {
          if (this.builder === child) this.builder = null;
          return code === 0 ? resolve() : reject(Object.assign(new Error(`docker build failed (exit ${code})`), { stderr: err }));
        });
      });
      return tag;
    })();
    this.build = { tag, done, waiting };
    done.then(() => { if (this.build?.done === done) this.build = null; }, () => { if (this.build?.done === done) this.build = null; });
    return done;
  }

  // ------------------------------------------------------------- lifecycle

  /* Wake on demand: a viewer opening the Screen tab, or a tool call. A start
     already under way is the one answer for everyone who asks meanwhile. */
  start(id) {
    if (this.ops.has(id)) return this.ops.get(id);
    const op = this.#start(id).finally(() => this.ops.delete(id));
    this.ops.set(id, op);
    return op;
  }

  async #start(id) {
    const t = this.teammate(id);
    if (!t) throw new Error('That teammate is no longer on your team.');
    if (!t.computer) throw new Error(`${t.name} has no computer. Turn it on in the teammate's settings.`);
    const avail = await this.availability({ fresh: true });
    if (!avail.ok) return this.#set(id, 'unavailable', { reason: avail.reason, fix: avail.fix });
    if (this.states.get(id)?.state === 'running' && this.secrets.has(id) && await this.#running(id)) return this.states.get(id);
    try {
      if (!fs.existsSync(t.dir)) throw new Error(`${t.name}'s folder is gone: ${t.dir}`);
      const image = await this.ensureImage(id);
      if (this.closing) throw new Error('Conn is closing.');
      this.#set(id, 'starting');
      // Anything left from an earlier run goes first; its password is not ours.
      await this.#discard(id);
      if (!await this.#hasVolume(id)) {
        await this.run(['volume', 'create', '--label', 'app=conn', '--label', `conn.teammate=${id}`, volumeOf(id)]);
      }
      const password = newPassword();
      await this.run(runArgs({ id, dir: t.dir, image }), { env: { CONN_VNC_PASSWORD: password }, timeout: 60000 });
      const port = await this.#port(id);
      const end = this.now() + this.readyMs;
      let up = false;
      while (!up && this.now() < end) {
        up = await this.ready(port);
        if (!up) {
          if (!await this.#running(id)) break;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      if (!up) {
        const logs = await this.run(['logs', '--tail', '15', containerOf(id)]).catch(() => '');
        await this.#discard(id);
        throw new Error(`The computer did not come up.${logs.trim() ? `\n${logs.trim().slice(-600)}` : ''}`);
      }
      this.secrets.set(id, { password, port });
      this.lastUse.set(id, this.now());
      this.#arm();
      return this.#set(id, 'running', { port });
    } catch (e) {
      return this.#set(id, 'error', { reason: (e.stderr || e.message || String(e)).trim().split('\n').slice(0, 6).join('\n').slice(0, 600) });
    }
  }

  async #port(id) {
    const out = await this.run(['port', containerOf(id), '6080/tcp']);
    // "127.0.0.1:49153", possibly once per address family.
    const m = /127\.0\.0\.1:(\d+)/.exec(out);
    if (!m) throw new Error(`Docker published the screen somewhere other than 127.0.0.1: ${out.trim()}`);
    return Number(m[1]);
  }

  // Sleep: the container goes, the home stays.
  stop(id, { reason } = {}) {
    const prior = this.ops.get(id) || Promise.resolve();
    const op = prior.catch(() => {}).then(async () => {
      await this.#discard(id);
      return this.#set(id, (await this.#hasVolume(id)) ? 'sleeping' : 'absent', reason ? { why: reason } : {});
    }).finally(() => { if (this.ops.get(id) === op) this.ops.delete(id); });
    this.ops.set(id, op);
    return op;
  }

  async restart(id) {
    await this.stop(id);
    return this.start(id);
  }

  // The computer and, when asked, its home. Only ever these two names.
  async remove(id, { volume = false } = {}) {
    await this.ops.get(id)?.catch(() => {});
    await this.#discard(id);
    if (volume) {
      try { await this.run(['volume', 'rm', volumeOf(id)]); } catch (e) {
        if (!/no such volume/i.test(e.stderr || '')) throw e;
      }
    }
    this.viewers.delete(id);
    this.lastUse.delete(id);
    if (volume) {
      this.states.delete(id);
      this.emit('status', { id, state: 'absent', since: this.now() });
      return { id, state: 'absent' };
    }
    return this.#set(id, (await this.#hasVolume(id)) ? 'sleeping' : 'absent');
  }

  // How much the home volume holds, in bytes, or null when Docker will not say.
  async volumeSize(id) {
    try {
      const out = await this.run(['system', 'df', '--verbose', '--format', '{{json .Volumes}}'], { timeout: 30000 });
      const list = JSON.parse(out.trim().split('\n').pop() || '[]');
      const row = (list || []).find((v) => v.Name === volumeOf(id));
      if (!row) return null;
      return parseSize(row.Size);
    } catch { return null; }
  }

  /* On quit. A build is stopped where it is, and a start still on its way
     is let finish its docker run before everything up is removed, so no
     container outlives Conn. */
  async stopAll() {
    this.closing = true;
    this.builder?.kill();
    await Promise.allSettled([...this.ops.values()]);
    const ids = [...this.states.values()].filter((s) => ['running', 'starting', 'building'].includes(s.state)).map((s) => s.id);
    await Promise.all(ids.map((id) => this.#discard(id)));
    clearInterval(this.timer);
    this.timer = null;
    return ids;
  }

  /* What the Screen tab connects with: only for a running computer of a
     teammate that still exists, and only the address on this machine. */
  connectInfo(id) {
    const s = this.states.get(id);
    const secret = this.secrets.get(id);
    if (!this.teammate(id) || s?.state !== 'running' || !secret) return null;
    return { url: `ws://127.0.0.1:${secret.port}/`, password: secret.password };
  }

  // ------------------------------------------------------------- idle

  /* A computer nobody is watching and no agent has touched for idleMs goes to
     sleep. A viewer counts as use for as long as the tab is on screen. */
  viewer(id, on) {
    const n = Math.max(0, (this.viewers.get(id) || 0) + (on ? 1 : -1));
    if (n) this.viewers.set(id, n);
    else this.viewers.delete(id);
    this.touch(id);
    return n;
  }

  touch(id) { this.lastUse.set(id, this.now()); }

  setIdle(ms) {
    if (Number(ms) > 0) this.idleMs = Number(ms);
  }

  #arm() {
    if (this.timer) return;
    this.timer = setInterval(() => this.sweep(), 60000);
    this.timer.unref?.();
  }

  async sweep() {
    const slept = [];
    for (const s of this.states.values()) {
      if (s.state !== 'running' || this.ops.has(s.id) || this.viewers.get(s.id)) continue;
      if (this.now() - (this.lastUse.get(s.id) || 0) < this.idleMs) continue;
      slept.push(s.id);
      await this.stop(s.id, { reason: 'idle' });
    }
    return slept;
  }

  // ------------------------------------------------------------- control

  setControl(id, on) {
    if (on && this.states.get(id)?.state !== 'running') return false;
    if (on) this.control.add(id);
    else this.control.delete(id);
    this.touch(id);
    const s = this.states.get(id);
    if (s) this.emit('status', { ...s, control: this.control.has(id) });
    return this.control.has(id);
  }

  hasControl(id) { return this.control.has(id); }

  // ------------------------------------------------------------- tools

  /* A computer_* call. The computer is woken if it is asleep, since the agent
     calling is as good a reason to be up as the person looking. Input and
     commands are refused, without touching anything, while the person has
     control. Permission is the caller's: this never asks. */
  async tool(id, name, args = {}) {
    const t = this.teammate(id);
    if (!t?.computer) throw new Error('This chat has no computer.');
    if (name !== 'computer_screenshot' && this.control.has(id)) return CONTROL_REFUSAL;
    let s = this.states.get(id);
    if (s?.state !== 'running') s = await this.start(id);
    if (s?.state !== 'running') {
      throw new Error(s?.state === 'unavailable' ? `${s.reason} ${s.fix}` : `The computer could not start: ${s?.reason || s?.state}`);
    }
    // A start can take long enough for the person to have taken over.
    if (name !== 'computer_screenshot' && this.control.has(id)) return CONTROL_REFUSAL;
    this.touch(id);
    const run = TOOLS[name];
    if (!run) throw new Error(`no computer tool ${name}`);
    const out = await run.call(this, id, args || {});
    this.touch(id);
    return out;
  }

  // As the computer's user, on its screen. Arguments only; no shell between.
  inside(id, argv, opts = {}) {
    return this.run(['exec', '--user', 'conn', '--env', 'DISPLAY=:0', containerOf(id), ...argv], opts);
  }

  xdo(id, ...argv) { return this.inside(id, ['xdotool', ...argv.map(String)], { timeout: 30000 }); }

  /* The command the Screen tab's Open terminal runs: a login shell as the
     computer's user, in the shared folder, through the same CLI. */
  terminalArgs(id) {
    if (this.states.get(id)?.state !== 'running') return null;
    return { file: this.docker, args: ['exec', '--interactive', '--tty', '--user', 'conn', '--workdir', '/workspace', containerOf(id), 'bash', '-l'], env: dockerEnv() };
  }
}

const SIZE_UNITS = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
function parseSize(text) {
  const m = /^([\d.]+)\s*([a-z]*)$/i.exec(String(text || '').trim());
  if (!m) return null;
  const unit = SIZE_UNITS[(m[2] || 'B').toUpperCase()];
  return unit ? Math.round(Number(m[1]) * unit) : null;
}

// Screen coordinates, checked so a wrong one is an error the agent can read
// rather than a click somewhere off the edge.
function point(x, y) {
  const nx = Math.round(Number(x));
  const ny = Math.round(Number(y));
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) throw new Error('x and y must be numbers');
  if (nx < 0 || ny < 0 || nx >= SCREEN.width || ny >= SCREEN.height) {
    throw new Error(`(${nx}, ${ny}) is off the screen, which is ${SCREEN.width}x${SCREEN.height}`);
  }
  return [nx, ny];
}

const BUTTONS = { left: 1, middle: 2, right: 3 };
const WHEEL = { up: 4, down: 5, left: 6, right: 7 };

// A URL the computer's browser can open. A bare host gets https, as an
// address bar would give it.
function browserUrl(raw) {
  const u = String(raw || '').trim();
  if (!u) throw new Error('url is required');
  if (/^(https?|file):\/\//i.test(u) || u === 'about:blank') return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^localhost:\d/i.test(u)) throw new Error(`the computer's browser opens http and https addresses, not ${u.split(':')[0]}:`);
  return `${/^(localhost|127\.)/i.test(u) ? 'http' : 'https'}://${u}`;
}

const TOOLS = {
  async computer_screenshot(id) {
    const png = await this.run(['exec', '--user', 'conn', '--env', 'DISPLAY=:0', containerOf(id), 'conn-shot'], { buffer: true, timeout: 30000 });
    const size = pngSize(png);
    if (!size) throw new Error('the computer did not hand back a picture');
    fs.mkdirSync(this.shotDir, { recursive: true });
    const file = path.join(this.shotDir, `computer-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.png`);
    fs.writeFileSync(file, png, { mode: 0o600 });
    const model = this.shrink ? this.shrink(png, file) : { path: file, width: size.width, height: size.height, mime: 'image/png' };
    return { path: file, width: size.width, height: size.height, model };
  },
  async computer_click(id, a) {
    const [x, y] = point(a.x, a.y);
    const button = BUTTONS[a.button || 'left'];
    if (!button) throw new Error('button is left, right or middle');
    await this.xdo(id, 'mousemove', '--sync', x, y, 'click', ...(a.double ? ['--repeat', '2', '--delay', '80'] : []), button);
    return `${a.double ? 'double-clicked' : 'clicked'} ${a.button && a.button !== 'left' ? `${a.button} ` : ''}at (${x}, ${y})`;
  },
  async computer_move(id, a) {
    const [x, y] = point(a.x, a.y);
    await this.xdo(id, 'mousemove', '--sync', x, y);
    return `moved to (${x}, ${y})`;
  },
  async computer_drag(id, a) {
    const [x0, y0] = point(a.fromX, a.fromY);
    const [x1, y1] = point(a.toX, a.toY);
    await this.xdo(id, 'mousemove', '--sync', x0, y0, 'mousedown', 1, 'mousemove', '--sync', x1, y1, 'mouseup', 1);
    return `dragged from (${x0}, ${y0}) to (${x1}, ${y1})`;
  },
  async computer_type(id, a) {
    const text = String(a.text ?? '');
    if (!text) throw new Error('text is required');
    await this.inside(id, ['xdotool', 'type', '--clearmodifiers', '--delay', '12', '--', text], { timeout: 120000 });
    return `typed ${Array.from(text).length} characters`;
  },
  async computer_key(id, a) {
    const keys = String(a.keys ?? '').trim().split(/\s+/).filter(Boolean);
    if (!keys.length) throw new Error('keys is required, in xdotool syntax: "ctrl+l", "Return"');
    await this.inside(id, ['xdotool', 'key', '--clearmodifiers', '--', ...keys], { timeout: 30000 });
    return `pressed ${keys.join(' ')}`;
  },
  async computer_scroll(id, a) {
    const [x, y] = point(a.x, a.y);
    const button = WHEEL[a.direction || 'down'];
    if (!button) throw new Error('direction is up, down, left or right');
    const amount = Math.min(50, Math.max(1, Math.round(Number(a.amount) || 3)));
    await this.xdo(id, 'mousemove', '--sync', x, y, 'click', '--repeat', amount, '--delay', '30', button);
    return `scrolled ${a.direction || 'down'} ${amount} at (${x}, ${y})`;
  },
  async computer_exec(id, a) {
    const command = String(a.command ?? '');
    if (!command.trim()) throw new Error('command is required');
    const secs = Math.min(EXEC.max, Math.max(1, Math.round(Number(a.timeoutSec) || EXEC.default)));
    let code = 0;
    let stdout = '';
    let stderr = '';
    try {
      // timeout inside the container ends the command itself; the CLI's own
      // timeout is only the backstop for a container that stopped answering.
      stdout = await this.run(['exec', '--user', 'conn', '--workdir', '/workspace', '--env', 'DISPLAY=:0', containerOf(id),
        'timeout', '--kill-after=5', String(secs), 'bash', '-lc', command], { timeout: (secs + 20) * 1000 });
    } catch (e) {
      code = typeof e.code === 'number' ? e.code : 1;
      stdout = String(e.stdout || '');
      stderr = e.stderr || '';
      if (e.killed) stderr += `\nConn stopped waiting after ${secs + 20} s.`;
    }
    const timedOut = code === 124 || code === 137;
    const body = [stdout.replace(/\n$/, ''), stderr.trim() && `[stderr]\n${stderr.trim()}`].filter(Boolean).join('\n');
    const head = timedOut ? `timed out after ${secs} s (exit ${code})` : `exit ${code}`;
    return capped(body ? `${head}\n${body}` : head);
  },
  async computer_open(id, a) {
    const url = browserUrl(a.url);
    await this.run(['exec', '--detach', '--user', 'conn', '--env', 'DISPLAY=:0', containerOf(id), 'conn-browser', url]);
    return `opened ${url} in the computer's browser`;
  },
};

module.exports = {
  Computers, runArgs, imageHash, unavailableReason, pngSize, parseSize, browserUrl, containerOf, volumeOf,
  IMAGE_DIR, SCREEN, LIMITS, IDLE_MS, STATES, CONTROL_REFUSAL, OUTPUT_CHARS,
};
