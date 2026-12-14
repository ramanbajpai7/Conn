'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { AcpRpc, HANDSHAKE_MS, dropSession } = require('./acp-rpc');
const { CLIENT } = require('./acp-session');
const { modelsFrom } = require('./acp-models');
const shellEnv = require('../shell-env');
const { launchSpec } = require('../launch');
const { DEFAULT_MODE } = require('../modes');
const { binaryStamp } = require('./find-binary');

const PROBE_TIMEOUT_MS = 20000;
const TTL_MS = 60 * 60 * 1000;

const parseVersion = (out) => out.match(/(?:\bv|\b)(\d+\.\d+\.\d+[\w.-]*)\b/)?.[1] || null;

function probeVersion(bin, args = ['--version']) {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };

    let child;
    try {
      const spec = launchSpec(bin, args);
      child = spawn(spec.command, spec.args, {
        stdio: ['ignore', 'pipe', 'pipe'], env: shellEnv.env(), shell: spec.shell, windowsHide: true,
      });
    } catch { return finish(null); }

    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(null); }, 8000);
    const read = (s) => s.on('data', (d) => { if (out.length < 4096) out += d; });
    read(child.stdout);
    read(child.stderr);
    child.on('error', () => { clearTimeout(timer); finish(null); });
    child.on('close', () => { clearTimeout(timer); finish(parseVersion(out)); });
  });
}

// Which of spec.env's variables are set, never their values, since the
// snapshot is written to disk.
const envStamp = (spec) => Object.keys(spec.env?.() || {}).sort().join(',');

function isAuth(err) {
  return err?.code === 'auth' || /auth|login|unauthor/i.test(err?.message || '');
}

async function probeModels(bin, spec) {
  // An empty folder, not the home directory: cursor-agent indexes and syncs
  // whatever folder a session opens in, and this session only lists models.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-probe-'));
  const rpc = new AcpRpc({
    bin,
    argv: spec.argv || ['acp'],
    cwd,
    // spec.env holds keys Conn keeps for the CLI, such as OpenCode's
    // OpenRouter key, which decide what it lists.
    env: { ...(spec.modes?.[DEFAULT_MODE].env || {}), ...(spec.env?.() || {}) },
  });
  let init = null;
  let ses = null;
  try {
    await rpc.start();
    init = await rpc.request('initialize', {
      protocolVersion: 1,
      clientInfo: CLIENT,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
    }, HANDSHAKE_MS);
    ses = await rpc.request('session/new', { cwd, mcpServers: [] }, PROBE_TIMEOUT_MS);
    const listed = modelsFrom(ses);
    if (listed.length) return listed;
    return (await spec.discoverModels?.(bin)) || null;
  } catch (e) {
    if (isAuth(e)) throw e;
    return null;
  } finally {
    await dropSession(rpc, init, ses?.sessionId);
    rpc.close();
    fs.rm(cwd, { recursive: true, force: true }, () => {});
  }
}

class AcpDriver {
  constructor({ spec, cacheDir }) {
    this.spec = spec;
    this.file = path.join(cacheDir, 'drivers', `${spec.id}.json`);
    this.snapshot = this.#read() || {
      installed: false, version: null, status: 'unknown',
      models: [], message: `Checking for ${spec.cli}…`, checkedAt: null,
    };
    this.inflight = null;
  }

  #read() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return null; }
  }

  #write(snapshot) {
    this.snapshot = { ...snapshot, binaryStamp: binaryStamp(snapshot.binaryPath), envStamp: envStamp(this.spec) };
    snapshot = this.snapshot;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(snapshot, null, 2));
    } catch {}
    return snapshot;
  }

  get stale() {
    if (!this.snapshot.checkedAt) return true;
    if ((this.spec.binary() || null) !== (this.snapshot.binaryPath || null)) return true;
    // The same path with a new build behind it: an update that brings models.
    if (binaryStamp(this.spec.binary()) !== (this.snapshot.binaryStamp ?? null)) return true;
    // A key saved or deleted since, which adds or takes away models.
    if (envStamp(this.spec) !== (this.snapshot.envStamp ?? '')) return true;
    return Date.now() - this.snapshot.checkedAt > TTL_MS;
  }

  current({ refresh = true } = {}) {
    if (refresh && this.stale) this.refresh().catch(() => {});
    return { ...this.snapshot };
  }

  async refresh() {
    if (this.inflight) return this.inflight;
    this.inflight = this.#probe()
      .then(() => this.current({ refresh: false }))
      .finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async #probe() {
    // A CLI installed under the home folder is often on PATH only once the
    // login shell's rc files have run.
    await shellEnv.ready();
    const bin = this.spec.binary();
    const checkedAt = Date.now();
    if (!bin) {
      return this.#write({
        installed: false, version: null, status: 'missing', models: [], checkedAt,
        message: this.spec.missing, binaryPath: null,
      });
    }

    const version = await probeVersion(bin, this.spec.versionArgs || ['--version']);
    let models = null;
    try {
      models = await probeModels(bin, this.spec);
    } catch (e) {
      if (isAuth(e)) {
        return this.#write({
          installed: true, version, status: 'error', models: [], checkedAt, binaryPath: bin,
          message: `${this.spec.cli} is installed but not logged in. Run \`${this.spec.login}\` in a terminal.`,
        });
      }
    }

    const list = (models && models.length) ? models : (this.spec.catalog || []);
    // What else the CLI can say about itself, such as which accounts it holds.
    const extras = (await this.spec.extras?.(bin).catch(() => null)) || {};
    return this.#write({
      ...extras,
      installed: true, version, status: list.length ? 'ready' : 'error',
      models: list, checkedAt, binaryPath: bin,
      message: list.length ? null
        : `${this.spec.cli} is installed but did not list any models. Run \`${this.spec.login}\` in a terminal.`,
    });
  }

  learn(models) {
    if (!Array.isArray(models) || !models.length) return;
    const clean = models.map((m) => ({
      value: m.value || m.modelId || m.id,
      displayName: m.displayName || m.name || m.value || m.modelId || m.id,
      ...(m.description ? { blurb: String(m.description).trim() } : {}),
    })).filter((m) => m.value);
    if (!clean.length) return;
    this.#write({
      ...this.snapshot, models: clean, status: 'ready', message: null, checkedAt: Date.now(),
    });
  }
}

module.exports = { AcpDriver, probeVersion, probeModels, parseVersion };
