'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeLocator } = require('./find-binary');
const { AcpDriver, probeVersion } = require('./acp-driver');
const { AcpSession } = require('./acp-session');
const { createAcpHistory } = require('./acp-history');
const { AcpCatalog, run } = require('./acp-catalog');
const { everyMode } = require('../modes');

const locate = makeLocator(['opencode']);

const CATALOG = [
  { value: 'opencode/big-pickle', displayName: 'OpenCode Zen/Big Pickle' },
];

// OpenCode allows every edit and command unless its config says ask, and a
// request it never sends is one Conn's modes cannot answer. Bypass says allow,
// which only a new process can take on or off.
//
// Its own question tool is denied in every mode. Over ACP it reaches Conn as
// a plain tool call with no way to answer it, and opencode then ends the turn
// as cancelled, the questions unseen (opencode 2.0.15). Denied, the model
// asks in its reply or on Conn's own ask_person card. opencode 2.0.15 reads
// `question: 'deny'` as a `question * deny` rule after its agents' own.
const permission = (rule) => ({
  OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { edit: rule, bash: rule, webfetch: rule, question: 'deny' } }),
});

// Its session modes are build and plan. Everything but Plan works in build.
const MODES = everyMode('opencode', {
  plan: { session: 'plan', env: permission('ask') },
  ask: { session: 'build', env: permission('ask') },
  auto: { session: 'build', env: permission('ask') },
  bypass: { session: 'build', env: permission('allow') },
});

// OpenCode 1.x caches models.dev's catalog, prices included, and refreshes it
// itself. Free is a zero input and output price there. OpenCode 2 keeps no
// such file and gives no prices over ACP either, so a model the file does
// not know (every model on a machine that only ever ran 2.x, and each one
// released since on the rest) is free when its name says so, which is how
// Zen marks them, or when it is Big Pickle, Zen's standing free model.
const PRICES = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'opencode', 'models.json');
let prices = { mtime: 0, byId: new Map() };

function priceList() {
  let mtime;
  try { mtime = fs.statSync(PRICES).mtimeMs; } catch { return prices.byId; }
  if (mtime === prices.mtime) return prices.byId;
  const byId = new Map();
  try {
    for (const [provider, p] of Object.entries(JSON.parse(fs.readFileSync(PRICES, 'utf8')))) {
      for (const [model, m] of Object.entries(p?.models || {})) byId.set(`${provider}/${model}`, m?.cost);
    }
  } catch {}
  prices = { mtime, byId };
  return byId;
}

// OpenCode names every model after its provider, as in "opencode/Big Pickle"
// or, on 1.x, "OpenCode Zen/Big Pickle". Under an OpenCode heading its own
// models need no prefix; another provider's keeps it, since the same model
// can come from two. OpenRouter's say so in its own spelling, and some of
// its names carry a doubled space ("Gemma 4 26B A4B  (free)").
function ownName(m) {
  if (m.value.startsWith('opencode/')) return m.displayName.replace(/^[^/]*\//, '');
  if (m.value.startsWith('openrouter/')) return m.displayName.replace(/^openrouter\//i, 'OpenRouter/').replace(/\s+/g, ' ');
  return m.displayName;
}

/* Whether this machine holds an OpenCode Zen (or Go) account. OpenCode lists
   every Zen model signed in or not, so the list alone cannot say which of
   them would run. `opencode auth list` names each saved account on a line of
   its own; a line that only names where the file lives is not one. */
const ZEN_LINE = /^[^\w/]*opencode(\s+(zen|go))?\b/i;
function zenFrom(text) {
  // eslint-disable-next-line no-control-regex
  const plain = String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
  return plain.split('\n').some((l) => !l.includes('/') && ZEN_LINE.test(l));
}
async function extras(bin) {
  if (process.env.OPENCODE_API_KEY) return { zen: true };
  const res = await run(bin, ['auth', 'list'], os.tmpdir());
  return { zen: res.code === 0 && zenFrom(res.out) };
}

/* `free` is a zero price. `open` is whether the picker shows the model
   before anyone has chosen: a free one, one from a provider the person
   connected themselves (OpenCode lists another provider's models only once
   it holds that provider's key), and a paid Zen one when there is a Zen
   account to pay for it. OpenRouter is the exception among providers: with
   a key it lists some 400 models, most of them paid, and the free ones (an
   id ending in :free) are what people add a key for, so only those show
   until the person picks more. Its Free Models Router, which hands each
   request to one of those, counts as free too. */
const NAMED_FREE = /(-free|:free|\/big-pickle)$|^openrouter\/openrouter\/free$/i;
function annotate(models, snapshot) {
  const byId = priceList();
  const rows = models.map((m) => {
    const cost = byId.get(m.value);
    const free = cost ? !(cost.input > 0) && !(cost.output > 0) : NAMED_FREE.test(m.value);
    const paidOpen = m.value.startsWith('opencode/') ? !!snapshot?.zen : !m.value.startsWith('openrouter/');
    return { ...m, displayName: ownName(m), free, open: free || paidOpen };
  });
  // OpenRouter's paid models go last, so in Settings its free ones are not
  // lost among hundreds of names in the alphabet.
  const last = (m) => !m.open && m.value.startsWith('openrouter/');
  return [...rows.filter((m) => !last(m)), ...rows.filter(last)];
}

const spec = {
  id: 'opencode',
  cli: 'opencode',
  argv: ['acp'],
  modes: MODES,
  login: 'opencode auth login',
  missing: 'No opencode on your PATH. Install it from opencode.ai, run opencode auth login, then restart Conn.',
  catalog: CATALOG,
  extras,
  binary: () => locate.current(),
  updatesProbe: (bin) => probeVersion(bin),
};

function create({ cacheDir, settings, openrouterEnv }) {
  locate.prefer(settings?.get?.('opencode')?.binary);
  // The OpenRouter key from Settings, read fresh for each probe and session.
  if (openrouterEnv) spec.env = openrouterEnv;
  const driver = new AcpDriver({ spec, cacheDir });
  return {
    id: 'opencode',
    label: 'OpenCode',
    cli: 'opencode',
    modelKey: 'opencodeModel',
    settingsKey: 'opencode',
    catalogKind: 'acp',
    hasHistory: true,
    driver,
    catalog: new AcpCatalog({ id: 'opencode', spec, cacheDir }),
    history: createAcpHistory({ spec, label: 'OpenCode' }),
    spec,
    preferBinary: (p) => locate.prefer(p),
    binary: () => locate.current(),
    createSession: (opts) => new AcpSession({ spec, ...opts }),
    annotate,
    has: () => !!driver.current({ refresh: false }).installed,
    install: 'npm install -g opencode-ai',
    login: 'opencode auth login',
    update: 'opencode upgrade',
    missing: spec.missing,
    npmPackage: null,
  };
}

module.exports = { annotate, zenFrom, create, opencodeBinary: () => locate.current(), preferBinary: (p) => locate.prefer(p), probeVersion, CATALOG };
