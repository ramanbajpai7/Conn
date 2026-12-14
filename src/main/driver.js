'use strict';
// What the agent panel knows about the claude CLI without starting one.
//
// Populating the model picker used to call query.supportedModels(), which needs
// a live session, which spawns the ~360MB claude binary. That happened on mount,
// so opening the window paid for an agent nobody had talked to yet.
//
// Instead: find the binary, ask it for its version, and filter a catalogue held
// here. The answer is written to userData/drivers/claude.json so the next launch
// shows a picker before the probe has even run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const shellEnv = require('./shell-env');
const { unwrapShim, launchSpec, isBatch } = require('./launch');
const { binaryStamp } = require('./providers/find-binary');

const PROBE_TIMEOUT_MS = 4000;
// How long a list is trusted. New models arrive on the account without the
// CLI changing, so this is also the longest one can go unseen in an open app.
const TTL_MS = 60 * 60 * 1000;

/* The claude the agent runs is the one the person installed. Conn ships no
   copy of its own: the SDK's platform binary is ~320MB per architecture, it is
   frozen at whatever version the release was cut against, and a second claude
   on the machine means the app and the terminal disagree about what `claude`
   means. So the app looks on PATH, and if nothing is there the model picker
   says so and stays empty rather than pretending it can start a session.

   npm install still pulls those binaries down, as optional dependencies of the
   SDK, and there is no way to refuse just those: --omit=optional would also
   drop the ones rollup and esbuild need to build. They are excluded from the
   packaged app instead. See the build.files entry in package.json. */
const EXE = process.platform === 'win32'
  // The native installer writes claude.exe. npm writes claude.cmd next to an
  // extensionless shell script that Windows cannot run, so .exe leads.
  ? ['claude.exe', 'claude.cmd', 'claude.bat']
  : ['claude'];

// The PATH here is the login shell's, not the desktop launcher's. See
// shell-env.js: launched from a .desktop file the app inherits almost nothing,
// and ~/.local/bin is exactly the sort of directory that goes missing.
//
// The SDK spawns this file with no shell, and Windows refuses a .cmd that way
// (spawn EINVAL), so a wrapper Conn cannot see through loses to any real
// claude.exe: one anywhere on PATH, then the native installer's and npm's
// usual places. A wrapper is still returned when nothing else is found, and
// the session says what to do about it rather than fail on the spawn.
function systemBinary() {
  const dirs = (shellEnv.cached() || '').split(path.delimiter).filter(Boolean);
  let wrapper = null;
  for (const names of process.platform === 'win32' ? [['claude.exe'], ['claude.cmd', 'claude.bat']] : [EXE]) {
    for (const dir of dirs) {
      for (const name of names) {
        const candidate = path.join(dir, name);
        try {
          // Resolve it: a shim points at the real install, and the version probe
          // and the settings page should name the same file the SDK will spawn.
          if (!fs.existsSync(candidate)) continue;
          const real = unwrapShim(fs.realpathSync(candidate));
          if (!isBatch(real)) return real;
          wrapper ||= real;
        } catch {}
      }
    }
  }
  if (process.platform === 'win32') {
    const home = require('os').homedir();
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const npmPkg = path.join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code');
    for (const known of [
      path.join(home, '.local', 'bin', 'claude.exe'),
      path.join(npmPkg, 'bin', 'claude.exe'),
      path.join(npmPkg, 'cli.js'),
    ]) {
      try { if (fs.existsSync(known)) return fs.realpathSync(known); } catch {}
    }
  }
  return wrapper;
}

// An install somewhere PATH does not reach. Settings holds the path; empty
// means "whatever is on PATH", which is what nearly everyone wants.
let preferred = null;

function preferBinary(p) {
  preferred = p && typeof p === 'string' && fs.existsSync(p) ? p : null;
  return preferred;
}

function claudeBinary() {
  if (preferred) {
    try { if (fs.existsSync(preferred)) return unwrapShim(preferred); } catch {}
  }
  return systemBinary();
}

// Models the picker offers, and the CLI version each one needs. A binary older
// than `since` cannot route the slug, so offering it would only produce a send
// that fails. Left open where there is no floor to enforce.
//
// Sonnet leads because the order here decides what forgetModel() falls back to,
// and every paid plan can run Sonnet. Fable and Opus are gated on the account,
// not on the CLI, and nothing on this machine can see which plan someone is on.
// Each `since` is the release whose changelog entry added the model.
const CATALOG = [
  { value: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', since: '2.1.284' },
  { value: 'claude-sonnet-5', displayName: 'Sonnet 5' },
  { value: 'claude-opus-5-5', displayName: 'Opus 5.5', since: '2.1.280' },
  { value: 'claude-opus-5', displayName: 'Opus 5', since: '2.1.219' },
  { value: 'claude-fable-5-2', displayName: 'Fable 5.2', since: '2.1.321' },
  { value: 'claude-fable-5-1', displayName: 'Fable 5.1', since: '2.1.257', legacy: true },
  { value: 'claude-fable-5', displayName: 'Fable 5', since: '2.1.170', legacy: true },
  { value: 'claude-haiku-5-5', displayName: 'Haiku 5.5', since: '2.1.293' },
  { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
  { value: 'claude-opus-4-8', displayName: 'Opus 4.8', legacy: true },
  { value: 'claude-opus-4-7', displayName: 'Opus 4.7', legacy: true },
  { value: 'claude-opus-4-6', displayName: 'Opus 4.6', legacy: true },
  { value: 'claude-sonnet-4-6', displayName: 'Sonnet 4.6', legacy: true },
];

function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const modelsFor = (version) => CATALOG.filter(
  (m) => !m.since || (version && compareVersions(version, m.since) >= 0),
).map(({ value, displayName, legacy }) => ({ value, displayName, ...(legacy ? { legacy } : {}) }));

// A CLI older than this stops at `error: unknown option` when handed
// --thinking-display, so passing it to every binary would fail every chat on
// one that predates it. An unknown version gets no flag for the same reason.
const THINKING_DISPLAY_SINCE = '2.1.183';
const takesThinkingDisplay = (version) => !!version && compareVersions(version, THINKING_DISPLAY_SINCE) >= 0;

// The Agent SDK sends mcpServers in its initialize request by default, which a
// CLI older than this ignores, so its stdio and remote servers never start.
// Those CLIs, and one whose version is unknown, get them on the command line.
const MCP_INITIALIZE_SINCE = '2.1.326';
const mcpServersDelivery = (version) => (version && compareVersions(version, MCP_INITIALIZE_SINCE) >= 0 ? 'initialize' : 'argv');

/* Claude Code names the long-context variant of a model by suffixing its id:
   `opus` is the ordinary window, `opus[1m]` is the million-token one. The CLI
   lists whichever it defaults to and not both, so a person who wants the other
   one had no way to say so short of typing a name by hand. The suffix is the
   whole difference, so the picker can offer both from either. */
const LONG = '[1m]';

const isLong = (value) => String(value || '').endsWith(LONG);
const withLong = (value) => (isLong(value) ? value : `${value}${LONG}`);
const withoutLong = (value) => (isLong(value) ? value.slice(0, -LONG.length) : value);

// Haiku has no million-token window to offer, and asking for one gets an error
// rather than a longer window.
const LONG_CAPABLE = /(opus|fable|sonnet)/i;
const hasLong = (value) => LONG_CAPABLE.test(withoutLong(value));

/* Both halves of every pair, so the window is something you pick rather than
   something you are stuck with. The CLI lists whichever it defaults to and only
   that one, which is why the window looked unchangeable: there was no other row
   to choose. It also matters that both are always on the list, because a picker
   handed a value it cannot find falls back to its first item and quietly
   changes the model out from under you.

   The long one is named for what it is. Left alone, a pair reads as two rows
   with the same name and no way to tell which is which. */
const SUFFIX = ' (1M context)';

function withVariants(models) {
  const out = [];
  const seen = new Set();
  const add = (row) => { if (!seen.has(row.value)) { seen.add(row.value); out.push(row); } };

  for (const m of models) {
    const base = (m.displayName || m.value).replace(SUFFIX, '');
    if (!hasLong(m.value)) { add(m); continue; }
    // The row the CLI gave keeps its place; its twin follows it, so whatever
    // was first stays first and settleModel lands where it always did.
    const long = { ...m, value: withLong(m.value), displayName: base + SUFFIX };
    const short = { ...m, value: withoutLong(m.value), displayName: base };
    add(isLong(m.value) ? long : short);
    add(isLong(m.value) ? short : long);
  }
  return out;
}

const parseVersion = (out) => out.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] || null;

// `claude --version` and nothing else: it prints a line and exits, so the
// process is gone long before anyone reads the answer.
function probeVersion(bin) {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };

    let child;
    try {
      // See launch.js: a .cmd wrapper cannot be spawned bare on Windows.
      const spec = launchSpec(bin, ['--version']);
      child = spawn(spec.command, spec.args, {
        stdio: ['ignore', 'pipe', 'pipe'], env: shellEnv.env(), shell: spec.shell, windowsHide: true,
      });
    } catch {
      return finish(null);
    }

    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(null); }, PROBE_TIMEOUT_MS);
    const read = (s) => s.on('data', (d) => { if (out.length < 4096) out += d; });
    read(child.stdout);
    read(child.stderr);
    child.on('error', () => { clearTimeout(timer); finish(null); });
    child.on('close', (code) => { clearTimeout(timer); finish(code === 0 ? parseVersion(out) : null); });
  });
}

const LIST_TIMEOUT_MS = 30000;

async function probeCliModels(bin) {
  let q = null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), LIST_TIMEOUT_MS);
  try {
    const sdk = await import('@anthropic-ai/claude-agent-sdk');
    q = sdk.query({
      prompt: (async function* idle() { await new Promise((r) => abort.signal.addEventListener('abort', r)); })(),
      options: {
        cwd: os.homedir(),
        abortController: abort,
        env: shellEnv.env(),
        settingSources: [],
        pathToClaudeCodeExecutable: bin,
      },
    });
    const listed = await Promise.race([
      q.supportedModels(),
      new Promise((_, reject) => abort.signal.addEventListener('abort', () => reject(new Error('timeout')))),
    ]);
    const rows = clean(listed);
    return rows.length ? rows : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    abort.abort();
    try { q?.close?.(); } catch {}
  }
}

// Which endpoint the models belong to. A proxy hands out access per key, so two
// keys pointed at the same LiteLLM install can serve different lists and the
// same cache file must not answer for both.
const endpoint = () => shellEnv.baseUrl() || 'anthropic';

// Ask a custom endpoint what it serves. LiteLLM and every other OpenAI- or
// Anthropic-shaped proxy answers /v1/models scoped to the key presenting it,
// which is the only honest source for what this person can actually run. The
// header goes on twice because the two shapes disagree about which one to read.
async function probeModels(base, token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const headers = { 'anthropic-version': '2023-06-01' };
    if (token) { headers['x-api-key'] = token; headers.authorization = `Bearer ${token}`; }
    const res = await fetch(`${base}/v1/models`, { headers, signal: ctrl.signal });
    if (!res.ok) return null;
    const body = await res.json();
    const data = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : null;
    if (!data) return null;
    const list = data
      .map((m) => (typeof m === 'string' ? { value: m, displayName: m } : {
        value: m.id || m.name || m.value,
        displayName: m.display_name || m.displayName || m.id || m.name || m.value,
      }))
      .filter((m) => m.value);
    return list.length ? list : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Keep the CLI's default alias, including in the cache. It labels an unpicked
// chat without guessing a model from the order of an old catalogue.
const ALIAS = 'default';
const defaultName = (alias) => /((?:opus|sonnet|haiku|fable)\s+\d+(?:\.\d+)?)/i.exec(alias.description || '')?.[1] || versioned(alias);
const pickable = (models) => {
  const list = (models || []).filter((m) => m && m.value);
  const rest = list.filter((m) => m.value !== ALIAS);
  const alias = list.find((m) => m.value === ALIAS);
  const first = alias && standsFor(alias, rest);
  if (!alias) return rest;
  const firstName = first && (/^(?:opus|sonnet|haiku|fable)\s+\d/i.test(first.displayName || '')
    ? first.displayName : versioned(first) || first.displayName);
  const name = alias.defaultName || (firstName && `${firstName.replace(SUFFIX, '')}${isLong(first.value) ? SUFFIX : ''}`) || defaultName(alias);
  return [{ ...alias, displayName: name ? `Default (${name})` : 'Default',
    ...(name ? { defaultName: name } : {}),
    ...(alias.defaultValue || first ? { defaultValue: alias.defaultValue || first.value } : {}),
  }, ...(first ? [first, ...rest.filter((m) => m.value !== first.value)] : rest)];
};

/* The row the alias stands for. The id it resolves to says exactly, the
   window included (claude-opus-5-5[1m]), when the CLI gives one; its
   description names the model without the window. A default on the long
   window lands on the long twin, which withVariants lists either way. */
function standsFor(alias, rows) {
  const id = alias.resolvedModel || '';
  const named = (alias.defaultName || defaultName(alias) || '').replace(SUFFIX, '');
  const found = [
    (m) => alias.defaultValue && m.value === alias.defaultValue,
    (m) => id && (m.resolvedModel === id || m.value === id),
    (m) => id && (m.resolvedModel === withoutLong(id) || m.value === withoutLong(id)),
    (m) => named && (versioned(m) === named || m.displayName?.replace(SUFFIX, '') === named),
  ].reduce((hit, test) => hit || rows.find(test), null);
  const long = isLong(id) || /1M context/i.test(alias.description || alias.defaultName || '');
  if (!found || !long || isLong(found.value) || !hasLong(found.value)) return found;
  return rows.find((m) => m.value === withLong(found.value)) || { ...found, value: withLong(found.value) };
}

// The CLI's names leave the version out ("Opus"), which says nothing once two Opus
// releases are about. The description leads with it ("Opus 5.5 with 1M
// context · Best for…"), so the name comes from there when it can.
const versioned = (m) => /^(.+?)(?: with 1M context)?\s+·/.exec(m.description || '')?.[1] || null;

// "Opus 5.5 with 1M context · Best for complex work" -> "Best for complex work".
const blurb = (m) => /·\s*([^·]+)/.exec(m.description || '')?.[1].trim() || null;

const clean = (models) => pickable(models).map((m) => ({
  value: m.value,
  displayName: m.value === ALIAS ? m.displayName : versioned(m) || m.displayName || m.value,
  ...(m.defaultName ? { defaultName: m.defaultName, defaultValue: m.defaultValue } : {}),
  ...(blurb(m) ? { blurb: blurb(m) } : {}),
  ...(m.resolvedModel ? { resolved: withoutLong(m.resolvedModel) } : {}),
  ...(m.supportsEffort === undefined ? {} : { supportsEffort: !!m.supportsEffort }),
  ...(Array.isArray(m.supportedEffortLevels) ? { effortLevels: m.supportedEffortLevels } : {}),
}));

const family = (m) => /(opus|fable|sonnet|haiku)/i.exec(`${m.value} ${m.resolved || ''}`)?.[1].toLowerCase();

function insertAfterFamily(list, model) {
  const at = list.findLastIndex((r) => !r.legacy && family(r) === family(model));
  list.splice(at < 0 ? list.length : at + 1, 0, model);
}

// "Opus 4.8" and "Opus 4.8 (1M context)" name one model.
const nameKey = (name) => String(name || '').replace(SUFFIX, '').trim().toLowerCase();

function withCatalog(listed, version) {
  const covered = new Set(listed.flatMap((m) => [withoutLong(m.value), m.resolved].filter(Boolean)));
  // A CLI that gives no resolved id still names the model ("Opus 4.8" for
  // opus[1m]), and adding the catalogue's row for it would list it twice.
  const named = new Set(listed.filter((m) => m.value !== ALIAS).map((m) => nameKey(m.displayName)));
  const out = [...listed];
  for (const m of modelsFor(version).filter((c) => !covered.has(c.value) && !named.has(nameKey(c.displayName)))) {
    if (m.legacy) out.push(m);
    else insertAfterFamily(out, m);
  }
  return out;
}

// [4, 8] for "Opus 4.8 (1M context)".
const generation = (name) => {
  const m = /(\d+)(?:\.(\d+))?/.exec(String(name || ''));
  return m ? [Number(m[1]), Number(m[2] || 0)] : null;
};
const newerThan = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/* The newest model of the default's family that this CLI is too old to run:
   Opus 5.5 for a 2.1.175 whose default is Opus 4.8. Null when the default is
   the newest Conn knows of, or when nothing says what the default is. */
function updateFor(name, version) {
  const have = generation(name);
  const line = family({ value: name || '' });
  if (!version || !have || !line) return null;
  return CATALOG
    .filter((c) => c.since && family(c) === line && compareVersions(version, c.since) < 0 && newerThan(generation(c.displayName), have))
    .sort((a, b) => (newerThan(generation(a.displayName), generation(b.displayName)) ? -1 : 1))[0] || null;
}

/* Default is whatever the installed CLI defaults to, which on an old CLI is an
   old model. Its label stays what runs; its line under the label says which
   update brings the newer one, since nothing else in the picker would. */
function withUpdate(rows, version) {
  return rows.map((m) => {
    if (m.value !== ALIAS) return m;
    const newer = updateFor(m.defaultName, version);
    return newer ? { ...m, blurb: `Update Claude Code (${version}) for ${newer.displayName}` } : m;
  });
}

// The list the picker shows: what the endpoint or the CLI reported, plus any
// name the user typed in by hand for this endpoint, minus the duplicates.
function withCustom(models, custom) {
  const seen = new Set(models.map((m) => m.value));
  return [...models, ...custom.filter((v) => !seen.has(v)).map((v) => ({ value: v, displayName: v, custom: true }))];
}

class Driver {
  constructor({ cacheDir }) {
    this.file = path.join(cacheDir, 'drivers', 'claude.json');
    this.snapshot = this.#read() || {
      installed: false, version: null, status: 'unknown',
      models: [], message: 'Checking for the Claude CLI…', checkedAt: null,
      endpoint: endpoint(),
    };
    this.inflight = null;
  }

  #read() {
    try {
      const snap = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      // Every cache written before endpoints were a thing was written against
      // Anthropic's own. Saying so keeps an upgrade from throwing away a list a
      // real session had already learned.
      if (snap && !snap.endpoint) snap.endpoint = 'anthropic';
      return snap;
    } catch { return null; }
  }

  #write(snapshot) {
    // Names typed by hand outlive every probe, and belong to the endpoint they
    // were typed against, so they ride along rather than being rewritten.
    this.snapshot = {
      ...snapshot, custom: snapshot.custom || this.snapshot?.custom || {},
      binaryStamp: binaryStamp(snapshot.binaryPath),
    };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.snapshot, null, 2));
    } catch {}
    return this.snapshot;
  }

  get stale() {
    if (!this.snapshot.checkedAt) return true;
    if (this.snapshot.endpoint !== endpoint()) return true;
    if ((claudeBinary() || null) !== (this.snapshot.binaryPath || null)) return true;
    // The same path with a new build behind it: an update that brings models.
    if (binaryStamp(claudeBinary()) !== (this.snapshot.binaryStamp ?? null)) return true;
    return Date.now() - this.snapshot.checkedAt > TTL_MS;
  }

  // Whatever this endpoint had last time, plus anything typed by hand for it.
  #custom(ep = endpoint()) {
    const list = this.snapshot.custom?.[ep];
    return Array.isArray(list) ? list : [];
  }

  // What the picker gets: whatever is on disk, straight away. A stale entry is
  // refreshed behind the caller rather than made to wait for a spawn.
  current({ refresh = true } = {}) {
    if (refresh && this.stale) this.refresh().catch(() => {});
    const ep = endpoint();
    // A list cached against a different endpoint describes a different key's
    // access. Better to show only what was typed for this one and wait for the
    // refresh above than to offer models this key cannot run.
    if (this.snapshot.endpoint !== ep) {
      return {
        ...this.snapshot, endpoint: ep, models: withCustom([], this.#custom(ep)),
        message: ep === 'anthropic'
          ? 'Checking which models are available…'
          : `Checking which models ${ep} serves…`,
      };
    }
    let rows = pickable(this.snapshot.models);
    if (ep === 'anthropic' && !rows.some((m) => m.value === ALIAS)) rows.unshift({ value: ALIAS, displayName: 'Default' });
    // The version floors are about Anthropic's own API; a proxy serves its own.
    if (ep === 'anthropic') rows = withUpdate(rows, this.snapshot.version);
    return { ...this.snapshot, models: withCustom(withVariants(rows), this.#custom(ep)) };
  }

  // Answers with what the picker should show, hand-typed names included, since
  // the panel is handed this result directly as well as through current().
  async refresh() {
    if (this.inflight) return this.inflight;
    this.inflight = this.#probe()
      .then(() => this.current({ refresh: false }))
      .finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async #probe() {
    // Launched from the desktop, PATH has none of the home-folder installs
    // until the login shell's rc files have run.
    await shellEnv.ready();
    const bin = claudeBinary();
    const ep = endpoint();
    const checkedAt = Date.now();

    if (!bin) {
      return this.#write({
        installed: false, version: null, status: 'missing',
        models: [], checkedAt, endpoint: ep,
        message: 'No claude on your PATH. Install the Claude CLI and the models appear.',
        binaryPath: null,
      });
    }

    const version = await probeVersion(bin);
    // A list learned from a real session beats anything inferred from a version
    // number, so a later refresh must not overwrite it with guesses. It only
    // counts for the endpoint it was learned against.
    const learned = this.snapshot.learned && this.snapshot.endpoint === ep ? this.snapshot.models : null;

    // A proxy decides what this key may run, and the version floors below are
    // about Anthropic's own API, so they say nothing here. Ask the endpoint.
    if (ep !== 'anthropic') {
      const served = await probeModels(ep, shellEnv.authToken());
      const models = served || learned || [];
      return this.#write({
        installed: true, version, status: 'ready',
        models, learned: !served && !!learned,
        served: !!served, checkedAt, endpoint: ep, binaryPath: bin,
        message: models.length ? null
          : `${ep} did not say which models it serves. Type the name your proxy expects.`,
      });
    }

    if (!version) {
      return this.#write({
        installed: true, version: null, status: 'error',
        models: learned || modelsFor(null), learned: !!learned,
        served: false, checkedAt, endpoint: ep,
        message: 'The Claude CLI is installed but did not report a version.',
        binaryPath: bin,
      });
    }

    const listed = await probeCliModels(bin);
    return this.#write({
      installed: true, version, status: 'ready',
      // A list learned long ago knows nothing of models released since, and
      // a CLI that would not list (signed out, slow to start) leaves it as the
      // only source, so the catalogue fills in what this version can run.
      models: listed ? withCatalog(listed, version) : learned ? withCatalog(learned, version) : modelsFor(version),
      learned: !!(listed || learned),
      served: false, checkedAt, endpoint: ep, message: null, binaryPath: bin,
    });
  }

  // A live session knows the account's real entitlements, which the catalogue
  // here can only guess at. When one is running, let it correct the cache so the
  // next cold start is closer to the truth.
  learn(models) {
    if (!Array.isArray(models) || !models.length) return;
    const ep = endpoint();
    // A proxy already told us what it serves, and it knows better than the CLI,
    // which lists what Anthropic offers rather than what this key can reach.
    if (ep !== 'anthropic' && this.snapshot.served && this.snapshot.endpoint === ep) return;
    const rows = clean(models);
    if (!rows.length) return;
    this.#write({
      ...this.snapshot, models: rows, learned: true, served: false,
      status: 'ready', endpoint: ep, checkedAt: Date.now(),
    });
  }

  // A name the user typed because no probe offered it. Kept per endpoint, so
  // the one their proxy routes does not follow them to another one.
  remember(model) {
    const value = String(model || '').trim();
    if (!value) return this.current();
    const ep = endpoint();
    const custom = { ...(this.snapshot.custom || {}) };
    const known = (this.snapshot.endpoint === ep ? this.snapshot.models || [] : []).some((m) => m.value === value);
    if (!known && !this.#custom(ep).includes(value)) {
      custom[ep] = [...this.#custom(ep), value];
      this.#write({ ...this.snapshot, custom });
    }
    return this.current({ refresh: false });
  }

  forget(model) {
    const ep = endpoint();
    if (!this.#custom(ep).includes(model)) return this.current({ refresh: false });
    const custom = { ...(this.snapshot.custom || {}), [ep]: this.#custom(ep).filter((v) => v !== model) };
    this.#write({ ...this.snapshot, custom });
    return this.current({ refresh: false });
  }
}

module.exports = {
  Driver, claudeBinary, systemBinary, preferBinary,
  modelsFor, withCatalog, compareVersions, parseVersion, probeVersion, probeModels, takesThinkingDisplay, mcpServersDelivery,
  isLong, withLong, withoutLong, hasLong, withVariants,
  endpoint, CATALOG,
};
