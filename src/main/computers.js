'use strict';
/* The teammates' computers: a Linux desktop in a local Docker container,
   built from computer/ in this repo, which the Screen tab and the teammate
   panel show over VNC and the agent drives with the computer_* tools.

   Docker is driven through its own CLI with execFile and spawn, every argument
   its own array entry. No shell ever reads a command line built here, so a
   folder or a URL with quotes or semicolons in it is only ever a string.

   Two ways to run them, a setting (computers.mode):
   - shared, the default: one computer the whole team works on. Every
     teammate with Computer on has its folder at /workspace/<its name>, runs
     its commands there, and takes the screen in turn: one teammate's input
     at a time, the others wait a little and are then told who has it.
   - each: one computer per teammate, its folder at /workspace.
   Everything outside talks about a teammate's computer by the teammate's id;
   inside, a computer has a key, `shared` or the teammate's id, and its
   container, volume and network are conn-computer-<key>, conn-home-<key> and
   conn-net-<key>. All carry app=conn and conn.teammate=<key>, and conn.owner
   names the Conn (by its settings folder) that made them, which is how this
   finds its own and leaves every other container alone, another Conn's too.

   A container is never restarted, only run again: the VNC password is new on
   every start and lives in main only. It goes in over `docker exec` stdin
   after the start, never in the container's environment. Sleep is `docker
   stop` and then `docker rm`; the volume stays, which is what makes it sleep
   rather than delete.

   The lock-down, and why each flag is there, is in runArgs below. */
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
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
// How long a teammate waits for another to finish with the shared screen,
// and how long the screen stays one teammate's after its last input, so a
// click and the typing after it are not split by someone else's.
const LOCK_WAIT_MS = 30 * 1000;
const LOCK_HOLD_MS = 5 * 1000;
// Screenshots kept per teammate in its Library; the oldest go first.
const LIBRARY_MAX = 200;
const CONTROL_REFUSAL = 'The person has control of the computer right now. Wait, or ask them to hand it back.';
const CONTROL_STOPPED = 'The person took control of the computer, so this was stopped part way. Wait, or ask them to hand it back.';

const STATES = ['unavailable', 'absent', 'building', 'starting', 'running', 'sleeping', 'error'];
const MODES = ['shared', 'each'];
const SHARED = 'shared';
const ID = /^tm_[a-z0-9]{6,32}$/;
const KEY = /^(shared|tm_[a-z0-9]{6,32})$/;
const containerOf = (key) => `conn-computer-${key}`;
const volumeOf = (key) => `conn-home-${key}`;
const networkOf = (key) => `conn-net-${key}`;
const validId = (id) => {
  if (!ID.test(String(id))) throw new Error('not a teammate id');
  return id;
};

// A start or a build that was told to stop part way: Conn is quitting, or
// the computer was switched off or its teammate deleted meanwhile.
class Halted extends Error {}

/* What the docker CLI is started with: enough to find the daemon (a context,
   a socket, a rootless runtime dir) and nothing else of Conn's. The container
   itself is handed none of it: docker passes a variable on only when `-e`
   names it. */
const DOCKER_ENV = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY',
  'XDG_RUNTIME_DIR', 'SystemRoot', 'ProgramFiles', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE'];
function dockerEnv(extra = {}) {
  const out = { LANG: 'C', LC_ALL: 'C' };
  for (const k of DOCKER_ENV) if (process.env[k]) out[k] = process.env[k];
  return { ...out, ...extra };
}

/* What is wrong, in plain words, and the one thing to do about it. Read off
   the CLI's own error: a missing binary, a daemon that is not up, a socket the
   person may not open. Docker 28 and later say "failed to connect to the
   docker API" where older ones said "cannot connect to the Docker daemon", so
   both mean not running; without that, the CLI's whole line, socket path and
   all, was what the person read.

   `url` is where to get Docker on this system, for the Get Docker button the
   window shows when Docker is missing. */
const DAEMON_DOWN = /cannot connect to the docker daemon|is the docker daemon running|failed to connect to the docker api|error during connect|no such file or directory.*docker\.sock|connection refused/i;
const SOCKET_DENIED = /permission denied while trying to connect|permission denied.*docker\.sock/i;
const GET_DOCKER = {
  linux: 'https://docs.docker.com/engine/install/',
  darwin: 'https://docs.docker.com/desktop/setup/install/mac-install/',
  win32: 'https://docs.docker.com/desktop/setup/install/windows-install/',
};
function unavailableReason(err, platform = process.platform) {
  const text = `${err?.stderr || ''}\n${err?.message || ''}`;
  const url = GET_DOCKER[platform] || 'https://docs.docker.com/get-started/get-docker/';
  if (err?.code === 'ENOENT') {
    return platform === 'linux'
      ? { reason: 'Docker is not installed.', fix: 'Install Docker Engine, then reopen Conn.', url }
      : { reason: 'Docker Desktop is needed.', fix: 'Install Docker Desktop and start it.', url };
  }
  if (SOCKET_DENIED.test(text) || /permission denied/i.test(text)) {
    return { reason: 'Conn may not talk to Docker.', fix: 'Add your user to the docker group, then sign out and back in.' };
  }
  if (DAEMON_DOWN.test(text)) {
    return platform === 'linux'
      ? { reason: 'Docker is not running.', fix: 'Start Docker (sudo systemctl start docker).' }
      : { reason: 'Docker is not running.', fix: 'Start Docker Desktop.' };
  }
  // Anything else: a plain sentence on top, and Docker's own line kept apart
  // for whoever wants it, since it names sockets and API versions.
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  return {
    reason: 'Docker did not answer.',
    fix: 'Check that Docker is installed and open, then try again. Running docker version in a terminal shows what is wrong.',
    url,
    ...(line && { detail: line.slice(0, 300) }),
  };
}
// What a computer's status carries of the above, for the window to show.
const unavailableFields = (a) => ({ reason: a.reason, fix: a.fix, ...(a.url && { url: a.url }), ...(a.detail && { detail: a.detail }) });
// Docker as a whole out of reach, as opposed to one call going wrong.
const daemonGone = (err) => err?.code === 'ENOENT' || DAEMON_DOWN.test(`${err?.stderr || ''}\n${err?.message || ''}`)
  || SOCKET_DENIED.test(err?.stderr || '');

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

/* Whether a folder may be shared with a computer, read-write, and the real
   path to share. Anything the agent can reach there it can read, change and
   send anywhere, so the folder has to be a project and not a place that holds
   the person's keys or their whole machine: not /, not the home folder or
   anything above it, not a system folder, and nothing inside (or holding) the
   folders where credentials and Conn's own state live. Symlinks are resolved
   first, so a link to ~/.ssh is judged as ~/.ssh, and the resolved path is
   the one mounted. */
const SYSTEM_TREES = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/proc', '/root', '/run', '/sbin',
  '/sys', '/usr', '/var/run', '/var/lib', '/var/log', '/snap', '/System', '/Library', '/private/etc', '/private/var'];
const SYSTEM_ROOTS = ['/home', '/Users', '/tmp', '/var', '/opt', '/srv', '/mnt', '/media', '/Volumes', '/private', '/Applications'];
const SECRET_DIRS = ['.ssh', '.gnupg', '.aws', '.docker', '.conn', '.claude', '.config', '.kube', '.azure', '.gcloud'];
function mountProblem(dir, { home = os.homedir(), realpath = fs.realpathSync.native } = {}) {
  let real;
  try { real = realpath(String(dir || '')); } catch { return { problem: 'That folder does not exist.' }; }
  let realHome = home;
  try { realHome = realpath(home); } catch {}
  const within = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`);
  if (real === path.parse(real).root) return { problem: 'A computer cannot share the whole disk. Pick a project folder.' };
  if (within(realHome, real)) return { problem: 'A computer cannot share your home folder or anything above it. Pick a project folder inside it.' };
  if (SYSTEM_ROOTS.includes(real) || SYSTEM_TREES.some((t) => within(real, t))) return { problem: 'A computer cannot share a system folder. Pick a project folder.' };
  for (const name of SECRET_DIRS) {
    const secret = path.join(realHome, name);
    if (within(real, secret) || within(secret, real)) return { problem: `A computer cannot share ~/${name} or a folder that holds it.` };
  }
  return { problem: null, dir: real };
}

/* The folder name a teammate gets under /workspace on the shared computer:
   its name, lower case, letters and digits joined by dashes, so it reads the
   same in a terminal as in the rail. Two teammates whose names fold to the
   same thing get -2, -3 by age. */
function slugs(list) {
  const out = new Map();
  const taken = new Set();
  for (const t of [...list].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id)))) {
    const base = String(t.name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'teammate';
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    out.set(t.id, slug);
  }
  return out;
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
   the shared folders, or a tmpfs that a stop throws away.

   Memory and swap are the same number so the limit is a limit, and the pids
   cap ends a fork bomb at the container. --shm-size gives Chromium the shared
   memory it renders through; Docker's 64 MB default crashes tabs.

   The network is the computer's own, made with inter-container traffic off,
   so no other container on this machine can reach its websockify.

   6080 is published on 127.0.0.1 only, on a port the host picks, so nothing
   off this machine can reach the screen and two computers never collide.

   `mounts` are the folders already judged by mountProblem, each at its own
   place under /workspace.

   No password is passed here: it would sit in the container's environment,
   where docker inspect and every command run inside could read it. */
function runArgs({ key, mounts, image, owner = '', limits = LIMITS }) {
  return [
    'run', '--detach', '--init',
    '--name', containerOf(key),
    '--hostname', 'computer',
    '--label', 'app=conn',
    '--label', `conn.teammate=${key}`,
    ...(owner ? ['--label', `conn.owner=${owner}`] : []),
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--read-only',
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
    '--pids-limit', String(limits.pids),
    '--memory', limits.memory,
    '--memory-swap', limits.memory,
    '--cpus', String(limits.cpus),
    '--shm-size', limits.shm,
    '--network', networkOf(key),
    '--publish', '127.0.0.1::6080',
    '--mount', `type=volume,src=${volumeOf(key)},dst=/home/conn`,
    ...mounts.flatMap((m) => ['--mount', `type=bind,${csv(`src=${m.dir}`)},${csv(`dst=${m.target}`)}`]),
    '--workdir', '/workspace',
    '--user', '1000:1000',
    '--env', `CONN_SCREEN=${SCREEN.width}x${SCREEN.height}`,
    // The desktop's clock should read the person's time, not the image's UTC.
    ...(hostZone() ? ['--env', `TZ=${hostZone()}`] : []),
    image,
  ];
}

/* An IANA zone name such as Asia/Kolkata, or null when the host reports none
   that looks like one, so a bad value never reaches docker run. */
function hostZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof zone === 'string' && /^[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+)*$/.test(zone) ? zone : null;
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

// What a failed docker call says to the agent: Docker's own words, without
// the argv execFile puts in front of them.
function plainError(e) {
  if (!e?.cmd) return e?.message || String(e);
  const line = String(e.stderr || '').split('\n').map((l) => l.replace(/^Error response from daemon:\s*/i, '').trim()).find(Boolean);
  return line ? line.slice(0, 300) : 'The computer did not answer.';
}
const CONTAINER_GONE = /no such container|is not running|container .* is restarting/i;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

class Computers extends EventEmitter {
  /**
   * `teammate(id)` answers the teammate or null and `teammates()` all of
   * them; only a teammate that exists and has Computer on gets one, and its
   * folder is read at every start. `mode()` says shared or each. `shrink(png,
   * file)` makes the copy of a screenshot the model is sent, and `thumbnail
   * (png)` the small JPEG the panel shows; main does both with nativeImage.
   * `libraryDir` keeps each teammate's screenshots for its Library. `owner`
   * labels what this Conn makes, so its sweep never touches another's.
   * `ready`, `docker` and `home` are for the checks.
   */
  constructor({ teammate, teammates, mode, shotDir, libraryDir = null, shrink = null, thumbnail = null, docker = 'docker',
    imageDir = IMAGE_DIR, idleMs = IDLE_MS, owner = '', platform = process.platform, ready = probeVnc, readyMs = READY_MS,
    now = Date.now, home = os.homedir(), lockWaitMs = LOCK_WAIT_MS, lockHoldMs = LOCK_HOLD_MS } = {}) {
    super();
    this.teammate = teammate || (() => null);
    this.teammates = teammates || (() => []);
    this.mode = mode || (() => 'each');
    this.shotDir = shotDir;
    this.libraryDir = libraryDir;
    this.shrink = shrink;
    this.thumbnail = thumbnail;
    this.docker = docker;
    this.imageDir = imageDir;
    this.idleMs = idleMs;
    this.owner = owner;
    this.platform = platform;
    this.ready = ready;
    this.readyMs = readyMs;
    this.now = now;
    this.home = home;
    this.lockWaitMs = lockWaitMs;
    this.lockHoldMs = lockHoldMs;
    // Each of these is by computer key, `shared` or a teammate's id.
    this.states = new Map();     // key -> status
    this.secrets = new Map();    // key -> { password, port }
    this.mounted = new Map();    // key -> Map(teammate id -> { slug, dir, target })
    this.viewers = new Map();    // key -> Map(holder -> count): windows showing it, open terminals
    this.lastUse = new Map();    // key -> ms
    this.control = new Set();    // keys the person has taken
    this.locks = new Map();      // key -> { holder: teammate id, until: ms }
    this.ops = new Map();        // key -> the start or stop in flight
    this.halted = new Set();     // keys whose start was told to stop
    this.calls = new Map();      // key -> Set of docker processes working for it
    this.thumbs = new Map();     // key -> { at, url }
    this.available = null;       // { ok, reason, fix, at }
    this.build = null;           // the image build in flight, shared
    this.closing = false;        // set by stopAll: nothing new starts after it
    this.timer = null;
  }

  // ------------------------------------------------------------- keys

  modeNow() { return MODES.includes(this.mode()) ? this.mode() : 'shared'; }

  /** The computer a teammate works on: the shared one, or its own. */
  keyOf(id) { return this.modeNow() === SHARED ? SHARED : validId(id); }

  // The teammates a computer serves, whose rows and panels follow its state.
  #idsOf(key) {
    if (key !== SHARED) return [key];
    return this.teammates().filter((t) => t.computer).map((t) => t.id);
  }

  // Where a teammate's folder is inside its computer, and where its commands run.
  workdir(id) {
    if (this.modeNow() !== SHARED) return '/workspace';
    const slug = slugs(this.teammates().filter((t) => t.computer)).get(id);
    return slug ? `/workspace/${slug}` : '/workspace';
  }

  // ------------------------------------------------------------- docker

  /* One docker call. Rejects with the CLI's stderr on the error so a caller
     can say what went wrong; `buffer` keeps stdout as bytes for screenshots,
     `input` is written to its stdin, and `key` files the process under that
     computer so a quit or a cancel can end it. */
  run(args, { env, timeout = 60000, buffer = false, maxBuffer = 16 * 1024 * 1024, input, key } = {}) {
    return new Promise((resolve, reject) => {
      const child = execFile(this.docker, args, { env: dockerEnv(env), timeout, maxBuffer, encoding: buffer ? 'buffer' : 'utf8', windowsHide: true },
        (err, stdout, stderr) => {
          if (key) this.calls.get(key)?.delete(child);
          if (err) {
            err.stderr = String(stderr || '');
            err.stdout = stdout;
            return reject(err);
          }
          resolve(buffer ? stdout : String(stdout));
        });
      if (key) {
        if (!this.calls.has(key)) this.calls.set(key, new Set());
        this.calls.get(key).add(child);
      }
      if (input !== undefined) child.stdin?.end(input);
    });
  }

  #endCalls(key) {
    for (const child of this.calls.get(key) || []) { try { child.kill('SIGKILL'); } catch {} }
  }

  // ------------------------------------------------------------- status

  /** A teammate's computer as the window shows it. */
  status(id) {
    const key = this.keyOf(id);
    return { ...this.#statusOf(key), id };
  }

  #statusOf(key) {
    const s = this.states.get(key);
    const base = s || { state: this.available && !this.available.ok ? 'unavailable' : 'absent',
      ...(this.available && !this.available.ok ? unavailableFields(this.available) : {}) };
    const lock = this.locks.get(key);
    const busy = lock && lock.until > this.now() ? lock.holder : null;
    return { ...base, computer: key, mode: this.modeNow(), control: this.control.has(key), busy };
  }

  /** Every computer there is a state for, by key, for Settings. */
  all() { return [...this.states.keys()].map((key) => this.#statusOf(key)); }

  #set(key, state, extra = {}) {
    if (!STATES.includes(state)) throw new Error(`no computer state ${state}`);
    this.states.set(key, { state, ...extra, since: this.now() });
    if (state !== 'running') {
      this.secrets.delete(key);
      this.control.delete(key);
      this.locks.delete(key);
      this.thumbs.delete(key);
    }
    this.#announce(key);
    return this.#statusOf(key);
  }

  // Every teammate on a computer hears its new state, and Settings the computer's.
  #announce(key) {
    const st = this.#statusOf(key);
    for (const id of this.#idsOf(key)) this.emit('status', { ...st, id });
    this.emit('computer', st);
  }

  /* Docker went away under a computer: the daemon stopped, or the socket
     closed to this user. Every computer is unavailable, none hands out an
     address, and the reason is the one the window shows. */
  #lost(e) {
    this.available = { ok: false, ...unavailableReason(e, this.platform), at: this.now() };
    for (const key of [...this.states.keys()]) {
      if (this.states.get(key).state !== 'unavailable') this.#set(key, 'unavailable', unavailableFields(this.available));
    }
    return `${this.available.reason} ${this.available.fix}`;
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

  /* What Docker says about a teammate's computer right now: running, there
     but asleep (the volume exists), or never made. A container left running
     by a Conn that did not quit cleanly has a password nobody here knows, so
     it is put to sleep rather than shown. */
  async refresh(id) {
    const key = this.keyOf(id);
    if (this.ops.has(key)) return this.status(id);
    const avail = await this.availability();
    if (!avail.ok) { this.#set(key, 'unavailable', unavailableFields(avail)); return this.status(id); }
    const known = this.states.get(key);
    if (known?.state === 'running' && this.secrets.has(key)) {
      if (await this.#running(key)) return this.status(id);
    } else if (known?.state === 'error') return this.status(id);
    try {
      if (await this.#running(key)) await this.#discard(key);
      const volume = await this.#hasVolume(key, { strict: true });
      this.#set(key, volume ? 'sleeping' : 'absent');
    } catch (e) {
      if (!daemonGone(e)) throw e;
      this.#lost(e);
    }
    return this.status(id);
  }

  async #running(key) {
    try {
      return (await this.run(['container', 'inspect', '--format', '{{.State.Running}}', containerOf(key)])).trim() === 'true';
    } catch { return false; }
  }

  async #hasVolume(key, { strict = false } = {}) {
    try { await this.run(['volume', 'inspect', '--format', '{{.Name}}', volumeOf(key)]); return true; } catch (e) {
      if (strict && daemonGone(e)) throw e;
      return false;
    }
  }

  // Stops and removes the container and its network, whatever state they are
  // in. Never the volume.
  async #discard(key, { force = false } = {}) {
    if (!force) { try { await this.run(['stop', '--time', '5', containerOf(key)], { timeout: 30000 }); } catch {} }
    try { await this.run(['rm', '--force', containerOf(key)], { timeout: 30000 }); } catch {}
    try { await this.run(['network', 'rm', networkOf(key)], { timeout: 30000 }); } catch {}
    this.mounted.delete(key);
  }

  async #network(key) {
    try { await this.run(['network', 'inspect', '--format', '{{.Name}}', networkOf(key)]); return; } catch {}
    await this.run(['network', 'create', '--driver', 'bridge', '--label', 'app=conn', '--label', `conn.teammate=${key}`,
      ...(this.owner ? ['--label', `conn.owner=${this.owner}`] : []),
      '--opt', 'com.docker.network.bridge.enable_icc=false', networkOf(key)], { key });
  }

  // ------------------------------------------------------------- image

  imageTag() { return `conn-computer:${imageHash(this.imageDir)}`; }

  async #hasImage(tag) {
    try { await this.run(['image', 'inspect', '--format', '{{.Id}}', tag]); return true; } catch (e) {
      if (daemonGone(e)) throw e;
      return false;
    }
  }

  /* Built here, from the folder that ships with Conn, never pulled: there is
     no registry copy of this image to trust. One build at a time serves every
     computer waiting on it, and its output goes out a line at a time. When
     nobody is waiting any more, or Conn quits, the build is stopped and what
     it left is removed by its own build name. Once a new image is built, the
     ones it replaces go. `fresh` rebuilds even when the image is there, for
     Update computer in Settings, so the packages in it are today's. */
  ensureImage(key, { fresh = false } = {}) {
    const tag = this.imageTag();
    if (this.build?.tag === tag) {
      if (key) this.build.waiting.add(key);
      return this.build.done;
    }
    // computer/ changed under a build still running (an update of Conn, or
    // a developer editing it): that build is for an image nobody will start,
    // and left alone it would be one quit could not find.
    if (this.build) this.#stopBuild();
    const nonce = crypto.randomBytes(6).toString('hex');
    const waiting = new Set(key ? [key] : []);
    const build = { tag, nonce, waiting, child: null, done: null, fresh };
    build.done = (async () => {
      if (!fresh && await this.#hasImage(tag)) return tag;
      if (this.closing) throw new Halted('Conn is closing.');
      const before = fresh ? (await this.run(['image', 'inspect', '--format', '{{.Id}}', tag]).catch(() => '')).trim() : '';
      const progress = (line, step, total) => {
        build.progress = { line, step, total };
        for (const w of waiting) this.#set(w, 'building', { progress: build.progress });
        this.emit('build', { ...build.progress, tag });
      };
      progress('Preparing the image', 0, 0);
      try {
        await new Promise((resolve, reject) => {
          // Its own process group, so a stop ends whatever the CLI started.
          const child = spawn(this.docker, ['build', '--force-rm', ...(fresh ? ['--no-cache'] : []), '--label', 'app=conn', '--label', `conn.image=${tag}`,
            '--build-arg', `CONN_BUILD=${nonce}`, '--tag', tag, this.imageDir],
          { env: dockerEnv(), windowsHide: true, detached: process.platform !== 'win32' });
          build.child = child;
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
            build.child = null;
            if (build.stopped) return reject(new Halted('The build was stopped.'));
            return code === 0 ? resolve() : reject(Object.assign(new Error(`docker build failed (exit ${code})`), { stderr: err }));
          });
        });
      } catch (e) {
        await this.#buildLeftovers(nonce);
        throw e;
      }
      // A rebuild under the same tag leaves the image it replaced untagged.
      if (before) await this.run(['rmi', before]).catch(() => {});
      await this.#oldImages(tag);
      return tag;
    })();
    this.build = build;
    const clear = () => { if (this.build === build) this.build = null; this.emit('build', null); };
    build.done.then(clear, clear);
    return build.done;
  }

  #stopBuild() {
    const b = this.build;
    if (!b?.child) return;
    b.stopped = true;
    try { process.kill(-b.child.pid, 'SIGTERM'); } catch { try { b.child.kill('SIGTERM'); } catch {} }
  }

  // A stopped or failed build's containers and images, by its own name only.
  async #buildLeftovers(nonce) {
    const ids = async (args) => (await this.run(args).catch(() => '')).split('\n').map((s) => s.trim()).filter(Boolean);
    for (const c of await ids(['ps', '--all', '--quiet', '--filter', `label=conn.build=${nonce}`])) {
      await this.run(['rm', '--force', c]).catch(() => {});
    }
    // Each layer can only go once the one built on it has.
    for (let pass = 0; pass < 3; pass++) {
      const left = await ids(['images', '--all', '--quiet', '--filter', `label=conn.build=${nonce}`]);
      if (!left.length) break;
      for (const i of left) await this.run(['rmi', i]).catch(() => {});
    }
  }

  // Images an older Conn built, which no computer starts from any more.
  async #oldImages(current) {
    const out = await this.run(['images', '--filter', 'label=app=conn', '--format', '{{.Repository}}:{{.Tag}}']).catch(() => '');
    for (const tag of new Set(out.split('\n').map((s) => s.trim()))) {
      if (/^conn-computer:[0-9a-f]{12}$/.test(tag) && tag !== current) await this.run(['rmi', tag]).catch(() => {});
    }
  }

  /* Update computer, in Settings: the image built again from scratch. The
     homes stay. A computer that is up keeps running on the old image until it
     next starts, which the caller offers as a restart. */
  async update() {
    if (this.closing) return null;
    // Asked first, so a machine without Docker hears why in plain words
    // rather than "spawn docker ENOENT" or a build that failed.
    const avail = await this.availability({ fresh: true });
    if (!avail.ok) throw new Error(`${avail.reason} ${avail.fix}`);
    return this.ensureImage(null, { fresh: true });
  }

  // ------------------------------------------------------------- lifecycle

  /* Wake on demand: a viewer opening the Screen tab, or a tool call. A start
     already under way is the one answer for everyone who asks meanwhile. */
  async start(id) {
    const key = this.keyOf(id);
    await this.#startKey(key, id);
    return this.status(id);
  }

  #startKey(key, id) {
    if (this.ops.has(key)) return this.ops.get(key);
    const op = this.#start(key, id).finally(() => { if (this.ops.get(key) === op) this.ops.delete(key); });
    this.ops.set(key, op);
    return op;
  }

  // The folders a computer shares, each judged first. A teammate whose folder
  // may not be shared is left out, and its own calls say why.
  #mounts(key) {
    const out = new Map();
    if (key !== SHARED) {
      const t = this.teammate(key);
      const m = mountProblem(t.dir, { home: this.home });
      if (m.problem) throw new Error(m.problem);
      out.set(key, { slug: '', dir: m.dir, target: '/workspace' });
      return out;
    }
    const mates = this.teammates().filter((t) => t.computer);
    const names = slugs(mates);
    for (const t of mates) {
      const m = mountProblem(t.dir, { home: this.home });
      if (!m.problem) out.set(t.id, { slug: names.get(t.id), dir: m.dir, target: `/workspace/${names.get(t.id)}` });
    }
    return out;
  }

  async #start(key, id) {
    const t = this.teammate(id);
    if (!t) throw new Error('That teammate is no longer on your team.');
    if (!t.computer) throw new Error(`${t.name} has no computer. Turn it on in the teammate's settings.`);
    this.halted.delete(key);
    if (this.closing) return this.#statusOf(key);
    const avail = await this.availability({ fresh: true });
    if (!avail.ok) return this.#set(key, 'unavailable', unavailableFields(avail));
    if (this.states.get(key)?.state === 'running' && this.secrets.has(key) && await this.#running(key)) return this.#statusOf(key);
    // Asked after every wait: Conn may be quitting, or the computer switched
    // off, and then nothing more is made and what was made goes.
    const go = () => {
      if (this.closing) throw new Halted('Conn is closing.');
      if (this.halted.has(key)) throw new Halted('The start was stopped.');
    };
    try {
      // The folders are judged again here, right before they are shared: the
      // teammate file can be edited by hand, and a link can move.
      const mounts = this.#mounts(key);
      const image = await this.ensureImage(key);
      go();
      this.#set(key, 'starting');
      // Anything left from an earlier run goes first; its password is not ours.
      await this.#discard(key);
      if (!await this.#hasVolume(key)) {
        await this.run(['volume', 'create', '--label', 'app=conn', '--label', `conn.teammate=${key}`,
          ...(this.owner ? ['--label', `conn.owner=${this.owner}`] : []), volumeOf(key)], { key });
      }
      await this.#network(key);
      go();
      await this.run(runArgs({ key, mounts: [...mounts.values()], image, owner: this.owner }), { timeout: 60000, key });
      this.mounted.set(key, mounts);
      go();
      const port = await this.#port(key);
      const password = newPassword();
      await this.run(['exec', '--interactive', '--user', 'conn', containerOf(key), 'conn-vnc-password'], { input: `${password}\n`, timeout: 20000, key });
      const end = this.now() + this.readyMs;
      let up = false;
      while (!up && this.now() < end) {
        go();
        up = await this.ready(port);
        if (!up) {
          if (!await this.#running(key)) break;
          await sleepMs(300);
        }
      }
      go();
      if (!up) {
        const logs = await this.run(['logs', '--tail', '15', containerOf(key)]).catch(() => '');
        await this.#discard(key);
        throw new Error(`The computer did not come up.${logs.trim() ? `\n${logs.trim().slice(-600)}` : ''}`);
      }
      this.secrets.set(key, { password, port });
      this.lastUse.set(key, this.now());
      this.#arm();
      return this.#set(key, 'running', { port });
    } catch (e) {
      if (e instanceof Halted || this.closing || this.halted.has(key)) {
        await this.#discard(key, { force: true });
        return this.#set(key, (await this.#hasVolume(key)) ? 'sleeping' : 'absent');
      }
      if (daemonGone(e)) { this.#lost(e); return this.#statusOf(key); }
      return this.#set(key, 'error', { reason: (e.stderr || e.message || String(e)).trim().split('\n').slice(0, 6).join('\n').slice(0, 600) });
    }
  }

  async #port(key) {
    const out = await this.run(['port', containerOf(key), '6080/tcp']);
    // "127.0.0.1:49153", possibly once per address family.
    const m = /127\.0\.0\.1:(\d+)/.exec(out);
    if (!m) throw new Error(`Docker published the screen somewhere other than 127.0.0.1: ${out.trim()}`);
    return Number(m[1]);
  }

  /* Sleep: the container goes, the home stays. A build or a start under way
     for this computer is stopped first rather than waited out: this is also
     what switching Computer off and deleting the teammate do. */
  stop(id, { reason } = {}) { return this.stopKey(this.keyOf(id), { reason }).then(() => this.status(id)); }

  stopKey(key, { reason } = {}) {
    if (!KEY.test(String(key))) throw new Error('not a computer');
    this.halted.add(key);
    this.#endCalls(key);
    if (this.build?.waiting.delete(key) && !this.build.waiting.size && !this.build.fresh) this.#stopBuild();
    const prior = this.ops.get(key) || Promise.resolve();
    const op = prior.catch(() => {}).then(async () => {
      await this.#discard(key);
      return this.#set(key, (await this.#hasVolume(key)) ? 'sleeping' : 'absent', reason ? { why: reason } : {});
    }).finally(() => { if (this.ops.get(key) === op) this.ops.delete(key); });
    this.ops.set(key, op);
    return op;
  }

  /* What a teammate going (deleted, or Computer switched off) means for the
     computers. Its own computer stops; the shared one goes on for the others
     and is restarted only when nobody else is left on it. */
  async leave(id) {
    validId(id);
    if (this.modeNow() !== SHARED) return this.stopKey(id);
    // A start for it in each mode, from before a mode switch, stops too.
    if (this.ops.has(id) || ['running', 'starting', 'building'].includes(this.states.get(id)?.state)) await this.stopKey(id).catch(() => {});
    if (!this.#idsOf(SHARED).length) return this.stopKey(SHARED);
    return this.#statusOf(SHARED);
  }

  // Up, or on its way up: a start or a stop in flight, or a build for it.
  #live(key) {
    return this.ops.has(key) || ['running', 'starting', 'building'].includes(this.states.get(key)?.state) || !!this.build?.waiting.has(key);
  }

  /** Whether anything is up or on its way, which quitting has to end first. */
  busy() {
    return !!this.build || this.ops.size > 0 || [...this.states.keys()].some((k) => this.#live(k));
  }

  /* After the team changed (a teammate deleted, Computer switched off, the
     mode switched): every computer nobody may use any more is stopped, or its
     build or start cancelled, whatever state it is in. A teammate's own
     computer goes when the teammate does or its switch goes off; the shared
     one when nobody with Computer on is left; the other mode's leftovers go
     too. Homes stay. */
  async settle() {
    const mode = this.modeNow();
    const keys = new Set([...this.states.keys(), ...this.ops.keys(), ...(this.build ? this.build.waiting : [])]);
    const stale = [...keys].filter((key) => {
      if (!this.#live(key)) return false;
      if (key === SHARED) return mode !== SHARED || !this.#idsOf(SHARED).length;
      return mode === SHARED || !this.teammate(key)?.computer;
    });
    await Promise.all(stale.map((key) => this.stopKey(key).catch(() => {})));
    return stale;
  }

  /* Restart from Settings, by computer: stopped, then started again for a
     teammate it serves, so it comes back with the folders as they are now. */
  async restartKey(key) {
    if (!KEY.test(String(key))) throw new Error('not a computer');
    await this.stopKey(key);
    const id = key === SHARED ? this.#idsOf(SHARED)[0] : key;
    if (!id || !this.teammate(id)?.computer || this.keyOf(id) !== key) return this.#statusOf(key);
    await this.#startKey(key, id);
    return this.#statusOf(key);
  }

  async restart(id) {
    const key = this.keyOf(id);
    await this.stopKey(key);
    return this.start(id);
  }

  // A teammate's computer and, when asked, its home. Only ever these names.
  async remove(id, { volume = false } = {}) {
    validId(id);
    if (this.modeNow() === SHARED) {
      // The shared computer is the whole team's; it goes from Settings only.
      await this.leave(id);
      return this.status(id);
    }
    return { ...(await this.removeKey(id, { volume })), id };
  }

  async removeKey(key, { volume = false } = {}) {
    if (!KEY.test(String(key))) throw new Error('not a computer');
    await this.stopKey(key).catch(() => {});
    if (volume) {
      try { await this.run(['volume', 'rm', volumeOf(key)]); } catch (e) {
        if (!/no such volume/i.test(e.stderr || '')) throw e;
      }
    }
    this.viewers.delete(key);
    this.lastUse.delete(key);
    if (volume) {
      this.states.delete(key);
      this.#announce(key);
    }
    return this.#statusOf(key);
  }

  // How much a teammate's computer's home holds, in bytes, or null when
  // Docker will not say.
  async volumeSize(id) { return this.keySize(this.keyOf(id)); }

  async keySize(key) {
    if (!KEY.test(String(key))) throw new Error('not a computer');
    const sizes = await this.#volumeSizes();
    return sizes.get(volumeOf(key)) ?? null;
  }

  async #volumeSizes() {
    try {
      const out = await this.run(['system', 'df', '--verbose', '--format', '{{json .Volumes}}'], { timeout: 30000 });
      const list = JSON.parse(out.trim().split('\n').pop() || '[]') || [];
      return new Map(list.map((v) => [v.Name, parseSize(v.Size)]));
    } catch { return new Map(); }
  }

  /* Every computer this Conn has a home for, its state and the size of that
     home, and the image's size: what Settings lists. */
  async inventory() {
    const out = await this.run(['volume', 'ls', '--filter', 'label=app=conn', ...(this.owner ? ['--filter', `label=conn.owner=${this.owner}`] : []),
      '--format', '{{.Name}}']).catch(() => '');
    const keys = out.split('\n').map((s) => s.trim().replace(/^conn-home-/, '')).filter((k) => KEY.test(k));
    for (const k of this.states.keys()) if (!keys.includes(k)) keys.push(k);
    const sizes = await this.#volumeSizes();
    const image = await this.run(['image', 'inspect', '--format', '{{.Size}}', this.imageTag()]).then((s) => Number(s.trim()) || null, () => null);
    const name = (key) => (key === SHARED ? 'The team\'s computer' : `${this.teammate(key)?.name || 'A teammate that is gone'}'s computer`);
    return {
      mode: this.modeNow(),
      image: { tag: this.imageTag(), size: image },
      computers: keys.map((key) => ({ ...this.#statusOf(key), name: name(key), size: sizes.get(volumeOf(key)) ?? null })),
    };
  }

  /* After the setting changes between shared and each: every computer that is
     up goes to sleep, so the next start is the new kind. No home is deleted:
     the other kind's homes stay until removed in Settings. */
  async switchMode() {
    const up = [...this.states.entries()].filter(([, s]) => ['running', 'starting', 'building'].includes(s.state)).map(([k]) => k);
    await Promise.all([...new Set([...up, ...this.ops.keys()])].map((k) => this.stopKey(k).catch(() => {})));
    for (const t of this.teammates()) if (t.computer) this.emit('status', this.status(t.id));
    return up;
  }

  /* On quit, inside the few seconds main gives it. Nothing is waited out: a
     build is stopped and its leftovers removed, every docker call in flight is
     ended, and every computer that is up or on its way is removed with
     `rm --force`. A `docker run` ended part way may still land a moment
     later, so those are removed once more after a short wait. */
  async stopAll() {
    this.closing = true;
    this.#stopBuild();
    const busy = new Set([...this.ops.keys()]);
    for (const key of this.calls.keys()) { if (this.calls.get(key).size) busy.add(key); this.#endCalls(key); }
    const keys = new Set([...busy, ...[...this.states.entries()].filter(([, s]) => ['running', 'starting', 'building'].includes(s.state)).map(([k]) => k)]);
    await Promise.all([...keys].map((key) => this.#discard(key, { force: true })));
    if (busy.size) {
      await sleepMs(1500);
      await Promise.all([...busy].map((key) => this.#discard(key, { force: true })));
    }
    if (this.build) await this.#buildLeftovers(this.build.nonce);
    clearInterval(this.timer);
    this.timer = null;
    return [...keys];
  }

  /* Containers this Conn made that no computer here is using: left by a Conn
     that was killed, or by a teammate deleted or switched off meanwhile. Run
     at startup, when none is in use yet, and with the idle sweep. Only
     containers and networks labelled with this Conn's owner are looked at. */
  async sweepOrphans() {
    if (!this.owner) return [];
    const live = (key) => this.ops.has(key) || ['running', 'starting', 'building'].includes(this.states.get(key)?.state);
    const list = async (kind) => (await this.run([...kind, '--filter', 'label=app=conn', '--filter', `label=conn.owner=${this.owner}`,
      '--format', '{{.Name}}\t{{.Label "conn.teammate"}}']).catch(() => ''))
      .split('\n').map((l) => l.split('\t')).filter(([n, key]) => n && KEY.test(key || ''));
    const gone = [];
    for (const [name, key] of await list(['ps', '--all'])) {
      if (name !== containerOf(key) || live(key)) continue;
      gone.push(name);
      await this.run(['rm', '--force', name]).catch(() => {});
    }
    for (const [name, key] of await list(['network', 'ls'])) {
      if (name !== networkOf(key) || live(key)) continue;
      await this.run(['network', 'rm', name]).catch(() => {});
    }
    return gone;
  }

  /* What a window connects with: only for a running computer of a teammate
     that still exists, and only the address on this machine. */
  connectInfo(id) {
    if (!this.teammate(id)?.computer) return null;
    const key = this.keyOf(id);
    const secret = this.secrets.get(key);
    if (this.states.get(key)?.state !== 'running' || !secret) return null;
    if (this.available && !this.available.ok) return null;
    return { url: `ws://127.0.0.1:${secret.port}/`, password: secret.password };
  }

  // ------------------------------------------------------------- idle

  /* A computer nobody is watching and no agent has touched for idleMs goes to
     sleep. A window showing it counts as use, and so does an open terminal on
     it. Each is counted under its holder (a window, a terminal), so a window
     that reloads or closes takes its count with it. */
  viewer(id, on, holder = '') {
    const key = this.keyOf(id);
    const by = this.viewers.get(key) || new Map();
    const n = Math.max(0, (by.get(holder) || 0) + (on ? 1 : -1));
    if (n) by.set(holder, n);
    else by.delete(holder);
    if (by.size) this.viewers.set(key, by);
    else this.viewers.delete(key);
    this.lastUse.set(key, this.now());
    return this.#watchers(key);
  }

  dropHolder(holder) {
    for (const [key, by] of [...this.viewers]) {
      if (!by.delete(holder)) continue;
      if (!by.size) this.viewers.delete(key);
      this.lastUse.set(key, this.now());
    }
  }

  #watchers(key) { return [...(this.viewers.get(key)?.values() || [])].reduce((a, b) => a + b, 0); }

  touch(id) { this.lastUse.set(this.keyOf(id), this.now()); }

  setIdle(ms) {
    if (Number(ms) > 0) this.idleMs = Number(ms);
  }

  #arm() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.sweep().catch(() => {}); this.sweepOrphans().catch(() => {}); }, 60000);
    this.timer.unref?.();
  }

  async sweep() {
    const slept = [];
    for (const [key, s] of [...this.states.entries()]) {
      if (s.state !== 'running' || this.ops.has(key) || this.#watchers(key)) continue;
      if (this.now() - (this.lastUse.get(key) || 0) < this.idleMs) continue;
      slept.push(key);
      await this.stopKey(key, { reason: 'idle' });
    }
    return slept;
  }

  // ------------------------------------------------------------- control

  /* Take control and Hand back. Taking it also ends whatever an agent has
     under way in there (typing, a drag, a command), so nothing goes on moving
     under the person's hands. */
  async setControl(id, on) {
    const key = this.keyOf(id);
    if (on && this.states.get(key)?.state !== 'running') return false;
    if (on) this.control.add(key);
    else this.control.delete(key);
    this.lastUse.set(key, this.now());
    if (this.states.has(key)) this.#announce(key);
    if (on) await this.inside(key, ['conn-stop-jobs'], { timeout: 15000 }).catch(() => {});
    return this.control.has(key);
  }

  hasControl(id) { return this.control.has(this.keyOf(id)); }

  /* One teammate's input at a time on a computer. A teammate that asks while
     another has the screen waits, up to lockWaitMs, for the other to finish
     and its short hold to lapse, and is then told who has it. */
  async #lock(key, id) {
    const end = this.now() + this.lockWaitMs;
    for (;;) {
      const lock = this.locks.get(key);
      if (!lock || lock.holder === id || lock.until <= this.now()) {
        this.locks.set(key, { holder: id, until: Infinity });
        return null;
      }
      if (this.now() >= end) return lock.holder;
      await sleepMs(Math.min(250, Math.max(10, end - this.now())));
    }
  }

  #unlock(key, id) {
    const lock = this.locks.get(key);
    if (lock?.holder === id) lock.until = this.now() + this.lockHoldMs;
  }

  // ------------------------------------------------------------- tools

  /* A computer_* call. The computer is woken if it is asleep, since the agent
     calling is as good a reason to be up as the person looking. Input and
     commands are refused, without touching anything, while the person has
     control, and one under way when they take it is ended. On the shared
     computer, input waits its turn behind another teammate's. Permission is
     the caller's: this never asks. What goes wrong comes back in plain
     words. */
  async tool(id, name, args = {}) {
    const t = this.teammate(id);
    if (!t?.computer) throw new Error('This chat has no computer.');
    const run = TOOLS[name];
    if (!run) throw new Error(`no computer tool ${name}`);
    const key = this.keyOf(id);
    const input = name !== 'computer_screenshot';
    if (input && this.control.has(key)) throw new Error(CONTROL_REFUSAL);
    let s = this.#statusOf(key);
    if (s.state === 'running' && key === SHARED && !this.#mountedRight(key, t)) {
      // A teammate whose folder the shared computer does not have yet (new,
      // or its folder changed) gets it on a restart, once nobody is mid-input.
      if (await this.#lock(key, id)) throw new Error(`The computer is busy with ${this.#nameOf(this.locks.get(key)?.holder)}. Try again shortly.`);
      await this.stopKey(key);
      this.locks.delete(key);
    }
    s = this.#statusOf(key);
    if (s.state !== 'running') s = await this.#startKey(key, id);
    if (s?.state !== 'running') {
      throw new Error(s?.state === 'unavailable' ? `${s.reason} ${s.fix}` : `The computer could not start: ${s?.reason || s?.state}`);
    }
    if (key === SHARED && !this.mounted.get(key)?.has(id)) throw new Error(mountProblem(t.dir, { home: this.home }).problem || 'This teammate\'s folder is not on the computer.');
    // A start can take long enough for the person to have taken over.
    if (input && this.control.has(key)) throw new Error(CONTROL_REFUSAL);
    const takes = INPUT.has(name);
    if (takes) {
      const other = await this.#lock(key, id);
      if (other) throw new Error(`The computer is busy with ${this.#nameOf(other)}. Try again shortly.`);
      if (this.control.has(key)) { this.#unlock(key, id); throw new Error(CONTROL_REFUSAL); }
    }
    this.lastUse.set(key, this.now());
    this.#announce(key);
    let out;
    try {
      out = await run.call(this, { key, id, workdir: this.workdir(id) }, args || {});
    } catch (e) {
      if (input && this.control.has(key)) throw new Error(CONTROL_STOPPED);
      if (e?.failedRun) throw e;
      if (daemonGone(e)) throw new Error(this.#lost(e));
      if (CONTAINER_GONE.test(e?.stderr || '')) {
        await this.refresh(id).catch(() => {});
        throw new Error('The computer stopped. It starts again on the next computer call.');
      }
      throw new Error(plainError(e));
    } finally {
      if (takes) { this.#unlock(key, id); this.#announce(key); }
    }
    this.lastUse.set(key, this.now());
    if (input && this.control.has(key)) throw new Error(typeof out === 'string' ? `${CONTROL_STOPPED}\n${out}` : CONTROL_STOPPED);
    return out;
  }

  #mountedRight(key, t) {
    const m = this.mounted.get(key)?.get(t.id);
    if (!m) return false;
    const now = mountProblem(t.dir, { home: this.home });
    return !now.problem && now.dir === m.dir && `/workspace/${slugs(this.teammates().filter((x) => x.computer)).get(t.id)}` === m.target;
  }

  #nameOf(id) { return this.teammate(id)?.name || 'another teammate'; }

  // As the computer's user, on its screen. Arguments only; no shell between.
  inside(key, argv, opts = {}) {
    return this.run(['exec', '--user', 'conn', '--env', 'DISPLAY=:0', containerOf(key), ...argv], opts);
  }

  /* The agent's input and commands run under conn-job, in a session of their
     own that Take control can end (conn-stop-jobs). */
  job(key, argv, opts = {}) { return this.inside(key, ['conn-job', ...argv.map(String)], opts); }

  xdo(key, ...argv) { return this.job(key, ['xdotool', ...argv], { timeout: 30000 }); }

  /* The command a window's Open terminal runs: a login shell as the
     computer's user, in the teammate's folder, through the same CLI. */
  terminalArgs(id) {
    const key = this.keyOf(id);
    if (this.states.get(key)?.state !== 'running') return null;
    return { file: this.docker, args: ['exec', '--interactive', '--tty', '--user', 'conn', '--workdir', this.workdir(id), containerOf(key), 'bash', '-l'], env: dockerEnv() };
  }

  // ------------------------------------------------------------- panel

  /* The panel's live picture: a small JPEG of the screen, made at most every
     few seconds however many windows ask. Never wakes a computer, and never
     waits for the input lock: looking is not input. */
  async thumb(id) {
    if (!this.teammate(id)?.computer) return null;
    const key = this.keyOf(id);
    if (this.states.get(key)?.state !== 'running') return null;
    const had = this.thumbs.get(key);
    if (had && this.now() - had.at < 4000) return had;
    try {
      const png = await this.inside(key, ['conn-shot'], { buffer: true, timeout: 15000 });
      if (!pngSize(png)) return had || null;
      const url = this.thumbnail ? this.thumbnail(png) : `data:image/png;base64,${png.toString('base64')}`;
      const next = { at: this.now(), url };
      this.thumbs.set(key, next);
      return next;
    } catch { return had || null; }
  }

  /* A teammate's Library: the screenshots it took, kept by Conn, and the
     files in its computer's Downloads (asked of the computer while it is up;
     what it last said otherwise). Newest first. */
  async library(id) {
    validId(id);
    const shots = this.#shots(id).map((f) => ({ kind: 'screenshot', name: f.name, path: f.path, at: f.at, size: f.size }));
    const key = this.keyOf(id);
    let downloads = this.downloads?.get(key) || [];
    if (this.states.get(key)?.state === 'running') {
      try {
        const out = await this.inside(key, ['find', '/home/conn/Downloads', '-maxdepth', '1', '-type', 'f', '-printf', '%T@\\t%s\\t%f\\n'], { timeout: 15000 });
        downloads = out.split('\n').filter(Boolean).map((l) => l.split('\t')).filter((p) => p.length === 3 && !p[2].endsWith('.crdownload'))
          .map(([at, size, name]) => ({ kind: 'download', name, at: Math.round(Number(at) * 1000), size: Number(size) }));
        (this.downloads ||= new Map()).set(key, downloads);
      } catch {}
    }
    return [...shots, ...downloads].sort((a, b) => b.at - a.at);
  }

  #libraryOf(id) { return this.libraryDir ? path.join(this.libraryDir, validId(id)) : null; }

  #shots(id) {
    const dir = this.#libraryOf(id);
    if (!dir) return [];
    try {
      return fs.readdirSync(dir).filter((n) => /^shot-[\w-]+\.png$/.test(n)).map((name) => {
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        return { name, path: p, at: st.mtimeMs, size: st.size };
      }).sort((a, b) => b.at - a.at);
    } catch { return []; }
  }

  // A screenshot into the teammate's Library; past the cap the oldest go.
  keepShot(id, png) {
    const dir = this.#libraryOf(id);
    if (!dir) return null;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `shot-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.png`);
    fs.writeFileSync(file, png, { mode: 0o600 });
    for (const old of this.#shots(id).slice(LIBRARY_MAX)) { try { fs.rmSync(old.path); } catch {} }
    return file;
  }

  /* A Library item, ready to look at or show in its folder: a screenshot is
     already on disk; a download is copied out of the computer first, into the
     teammate's Library folder. */
  async libraryFile(id, item) {
    const dir = this.#libraryOf(id);
    if (!dir || !item?.name || /[/\\]/.test(item.name) || item.name.startsWith('.')) throw new Error('not a library item');
    if (item.kind === 'screenshot') {
      const p = path.join(dir, item.name);
      if (!fs.existsSync(p)) throw new Error('That screenshot is gone.');
      return p;
    }
    const key = this.keyOf(id);
    if (this.states.get(key)?.state !== 'running') throw new Error('Wake the computer to open its downloads.');
    const into = path.join(dir, 'downloads');
    fs.mkdirSync(into, { recursive: true, mode: 0o700 });
    await this.run(['cp', `${containerOf(key)}:/home/conn/Downloads/${item.name}`, path.join(into, item.name)], { timeout: 120000 });
    return path.join(into, item.name);
  }

  async deleteItem(id, item) {
    const dir = this.#libraryOf(id);
    if (!dir || !item?.name || /[/\\]/.test(item.name) || item.name.startsWith('.')) throw new Error('not a library item');
    if (item.kind === 'screenshot') { fs.rmSync(path.join(dir, item.name), { force: true }); return true; }
    const key = this.keyOf(id);
    if (this.states.get(key)?.state !== 'running') throw new Error('Wake the computer to delete its downloads.');
    await this.inside(key, ['rm', '-f', '--', `/home/conn/Downloads/${item.name}`]);
    // The copy Open made on this machine goes with it.
    fs.rmSync(path.join(dir, 'downloads', item.name), { force: true });
    this.downloads?.set(key, (this.downloads.get(key) || []).filter((d) => d.name !== item.name));
    return true;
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

/* Keys for computer_key: keysyms joined by +, "ctrl+l", "Return", "alt+F4".
   xdotool reads its argument list as a chain of commands, so a word such as
   `exec` among the keys would start one (`shift exec touch x` runs touch).
   Only keysym-shaped words pass, and none that names an xdotool command. */
const KEY_CHORD = /^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/;
const XDO_COMMANDS = new Set(['exec', 'type', 'key', 'keydown', 'keyup', 'mousemove', 'mousemove_relative', 'click', 'mousedown',
  'mouseup', 'getmouselocation', 'behave', 'behave_screen_edge', 'search', 'selectwindow', 'getactivewindow', 'getwindowfocus',
  'getwindowname', 'getwindowclassname', 'getwindowpid', 'getwindowgeometry', 'windowsize', 'windowmove', 'windowfocus', 'windowmap',
  'windowminimize', 'windowraise', 'windowreparent', 'windowkill', 'windowclose', 'windowquit', 'windowunmap', 'windowactivate',
  'windowstate', 'set_window', 'set_num_desktops', 'get_num_desktops', 'set_desktop', 'get_desktop', 'set_desktop_for_window',
  'get_desktop_for_window', 'get_desktop_viewport', 'set_desktop_viewport', 'sleep', 'getdisplaygeometry', 'help', 'version']);
function keyChords(raw) {
  const keys = String(raw ?? '').trim().split(/\s+/).filter(Boolean);
  if (!keys.length) throw new Error('keys is required, in xdotool syntax: "ctrl+l", "Return"');
  for (const k of keys) {
    if (!KEY_CHORD.test(k) || k.split('+').some((p) => XDO_COMMANDS.has(p.toLowerCase()))) {
      throw new Error(`"${k.slice(0, 40)}" is not a key. Use key names joined by +, such as ctrl+l or Return, and computer_type for text.`);
    }
  }
  return keys;
}

// A URL the computer's browser can open. A bare host gets https, as an
// address bar would give it.
function browserUrl(raw) {
  const u = String(raw || '').trim();
  if (!u) throw new Error('url is required');
  if (/^(https?|file):\/\//i.test(u) || u === 'about:blank') return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^localhost:\d/i.test(u)) throw new Error(`the computer's browser opens http and https addresses, not ${u.split(':')[0]}:`);
  return `${/^(localhost|127\.)/i.test(u) ? 'http' : 'https'}://${u}`;
}

// The tools that move the shared screen, which one teammate holds at a time.
// A command runs in the teammate's own folder and waits for nobody.
const INPUT = new Set(['computer_click', 'computer_move', 'computer_drag', 'computer_type', 'computer_key', 'computer_scroll', 'computer_open']);

// Each runs with `c` = { key, id, workdir }: which computer, for which
// teammate, and where that teammate's folder is inside it.
const TOOLS = {
  async computer_screenshot(c) {
    const png = await this.inside(c.key, ['conn-shot'], { buffer: true, timeout: 30000 });
    const size = pngSize(png);
    if (!size) throw new Error('the computer did not hand back a picture');
    fs.mkdirSync(this.shotDir, { recursive: true });
    const file = path.join(this.shotDir, `computer-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.png`);
    fs.writeFileSync(file, png, { mode: 0o600 });
    try { this.keepShot(c.id, png); } catch {}
    this.emit('library', { id: c.id });
    const model = this.shrink ? this.shrink(png, file) : { path: file, width: size.width, height: size.height, mime: 'image/png' };
    return { path: file, width: size.width, height: size.height, model };
  },
  async computer_click(c, a) {
    const [x, y] = point(a.x, a.y);
    const button = BUTTONS[a.button || 'left'];
    if (!button) throw new Error('button is left, right or middle');
    await this.xdo(c.key, 'mousemove', '--sync', x, y, 'click', ...(a.double ? ['--repeat', '2', '--delay', '80'] : []), button);
    return `${a.double ? 'double-clicked' : 'clicked'} ${a.button && a.button !== 'left' ? `${a.button} ` : ''}at (${x}, ${y})`;
  },
  async computer_move(c, a) {
    const [x, y] = point(a.x, a.y);
    await this.xdo(c.key, 'mousemove', '--sync', x, y);
    return `moved to (${x}, ${y})`;
  },
  async computer_drag(c, a) {
    const [x0, y0] = point(a.fromX, a.fromY);
    const [x1, y1] = point(a.toX, a.toY);
    await this.xdo(c.key, 'mousemove', '--sync', x0, y0, 'mousedown', 1, 'mousemove', '--sync', x1, y1, 'mouseup', 1);
    return `dragged from (${x0}, ${y0}) to (${x1}, ${y1})`;
  },
  async computer_type(c, a) {
    const text = String(a.text ?? '');
    if (!text) throw new Error('text is required');
    await this.job(c.key, ['xdotool', 'type', '--clearmodifiers', '--delay', '12', '--', text], { timeout: 120000 });
    return `typed ${Array.from(text).length} characters`;
  },
  async computer_key(c, a) {
    const keys = keyChords(a.keys);
    await this.job(c.key, ['xdotool', 'key', '--clearmodifiers', '--', ...keys], { timeout: 30000 });
    return `pressed ${keys.join(' ')}`;
  },
  async computer_scroll(c, a) {
    const [x, y] = point(a.x, a.y);
    const button = WHEEL[a.direction || 'down'];
    if (!button) throw new Error('direction is up, down, left or right');
    const amount = Math.min(50, Math.max(1, Math.round(Number(a.amount) || 3)));
    await this.xdo(c.key, 'mousemove', '--sync', x, y, 'click', '--repeat', amount, '--delay', '30', button);
    return `scrolled ${a.direction || 'down'} ${amount} at (${x}, ${y})`;
  },
  async computer_exec(c, a) {
    const command = String(a.command ?? '');
    if (!command.trim()) throw new Error('command is required');
    const secs = Math.min(EXEC.max, Math.max(1, Math.round(Number(a.timeoutSec) || EXEC.default)));
    let code = 0;
    let stdout = '';
    let stderr = '';
    try {
      // timeout inside the container ends the command itself; the CLI's own
      // timeout is only the backstop for a container that stopped answering.
      stdout = await this.run(['exec', '--user', 'conn', '--workdir', c.workdir, '--env', 'DISPLAY=:0', containerOf(c.key),
        'conn-job', 'timeout', '--kill-after=5', String(secs), 'bash', '-lc', command], { timeout: (secs + 20) * 1000 });
    } catch (e) {
      // Docker itself failing is not the command's exit code.
      if (daemonGone(e) || CONTAINER_GONE.test(e.stderr || '')) throw e;
      code = typeof e.code === 'number' ? e.code : 1;
      stdout = String(e.stdout || '');
      stderr = e.stderr || '';
      if (e.killed) stderr += `\nConn stopped waiting after ${secs + 20} s.`;
    }
    const timedOut = code === 124 || code === 137;
    const body = [stdout.replace(/\n$/, ''), stderr.trim() && `[stderr]\n${stderr.trim()}`].filter(Boolean).join('\n');
    const head = timedOut ? `timed out after ${secs} s (exit ${code})` : `exit ${code}`;
    const text = capped(body ? `${head}\n${body}` : head);
    if (code === 0) return text;
    // A command that failed is the call failing, so the agent and the step row
    // both see it as one; its output still goes back with it.
    throw Object.assign(new Error(text), { failedRun: true });
  },
  // A new tab in the browser that is already open, or the browser itself.
  async computer_open(c, a) {
    const url = browserUrl(a.url);
    await this.run(['exec', '--detach', '--user', 'conn', '--env', 'DISPLAY=:0', containerOf(c.key), 'conn-browser', url]);
    return `opened ${url} in the computer's browser`;
  },
};

module.exports = {
  Computers, runArgs, imageHash, unavailableReason, pngSize, parseSize, browserUrl, containerOf, volumeOf, networkOf,
  mountProblem, keyChords, plainError, slugs, IMAGE_DIR, SCREEN, LIMITS, IDLE_MS, STATES, MODES, SHARED, INPUT,
  CONTROL_REFUSAL, CONTROL_STOPPED, OUTPUT_CHARS, LIBRARY_MAX,
};
