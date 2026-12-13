'use strict';
/* Cookies from a Chrome or Chromium profile on Linux, for "Import cookies
   from Chrome". Nothing here touches the keyring or a cookie's value until
   the person has picked a profile and its sites in the import dialog, and no
   value is ever logged. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { readTable } = require('./sqlite-read');

const BROWSERS = [
  { id: 'chrome', label: 'Google Chrome', dir: 'google-chrome', keyring: 'chrome' },
  { id: 'chromium', label: 'Chromium', dir: 'chromium', keyring: 'chromium' },
];

// Chrome counts time in microseconds from 1601; Unix from 1970.
const EPOCH_GAP_S = 11644473600;
const SAME_SITE = { 0: 'no_restriction', 1: 'lax', 2: 'strict' };

function cookiesFile(dir) {
  for (const f of [path.join(dir, 'Network', 'Cookies'), path.join(dir, 'Cookies')]) {
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/* Every profile with a cookie database, from each browser's Local State.
   [{ browser, browserLabel, profile, name }] */
function listProfiles(home = os.homedir()) {
  const out = [];
  for (const b of BROWSERS) {
    const root = path.join(home, '.config', b.dir);
    let info = {};
    try { info = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8'))?.profile?.info_cache || {}; } catch { continue; }
    for (const [dir, meta] of Object.entries(info)) {
      if (dir.includes('/') || dir.includes('\\') || dir === '..') continue;
      if (!cookiesFile(path.join(root, dir))) continue;
      out.push({ browser: b.id, browserLabel: b.label, profile: dir, name: meta?.name || dir });
    }
  }
  return out;
}

function profileDir(browser, profile, home) {
  const b = BROWSERS.find((x) => x.id === browser);
  if (!b || !profile || /[\\/]|^\.\.?$/.test(profile)) throw new Error('unknown profile');
  return { b, dir: path.join(home, '.config', b.dir, profile) };
}

/* The database is read from a copy: Chrome holds the file locked while it
   runs, and a copy also cannot be written to by mistake. The copy, which
   holds the encrypted values, is gone before this returns. */
function readCookieRows(file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-cookies-'));
  try {
    const copy = path.join(tmp, 'Cookies');
    fs.copyFileSync(file, copy);
    try { fs.copyFileSync(file + '-wal', copy + '-wal'); } catch { /* not in WAL mode */ }
    const cookies = readTable(copy, 'cookies');
    let version = 0;
    try { version = Number(readTable(copy, 'meta').find((r) => r.key === 'version')?.value) || 0; } catch { /* old db */ }
    return { cookies, version };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const bareHost = (h) => String(h || '').replace(/^\./, '').toLowerCase();

/* The sites a profile has cookies for, with how many each, for the dialog
   to offer. Reads host names only, so it needs no keyring. */
function listSites({ browser, profile }, home = os.homedir()) {
  const { dir } = profileDir(browser, profile, home);
  const file = cookiesFile(dir);
  if (!file) throw new Error('that profile has no cookies');
  const counts = new Map();
  for (const r of readCookieRows(file).cookies) {
    const site = bareHost(r.host_key);
    if (site) counts.set(site, (counts.get(site) || 0) + 1);
  }
  return [...counts].map(([site, count]) => ({ site, count })).sort((a, b) => a.site.localeCompare(b.site));
}

const keyOf = (password) => crypto.pbkdf2Sync(password, 'saltysalt', 1, 16, 'sha1');
const IV = Buffer.alloc(16, ' ');

/* One encrypted_value to its text. v10 is keyed with the fixed 'peanuts', v11
   with the password from the keyring. From database version 24 the plain
   text starts with the SHA-256 of the cookie's host, which is not the value. */
function decryptValue(enc, { keys, version = 0, host = '' }) {
  const buf = Buffer.from(enc);
  const tag = buf.toString('latin1', 0, 3);
  if (tag !== 'v10' && tag !== 'v11') throw new Error('unknown cookie encryption');
  const body = buf.subarray(3);
  const tries = tag === 'v10' ? [keys.v10] : keys.v11;
  for (const key of tries) {
    if (!key) continue;
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', key, IV);
      let plain = Buffer.concat([d.update(body), d.final()]);
      if (version >= 24) {
        // The host's hash doubles as a check that the key was the right one.
        if (!plain.subarray(0, 32).equals(crypto.createHash('sha256').update(host).digest())) continue;
        plain = plain.subarray(32);
      }
      return plain.toString('utf8');
    } catch { /* wrong key, try the next */ }
  }
  throw new Error('could not decrypt');
}

function encryptValue(text, password = 'peanuts', { version = 0, host = '', tag = 'v10' } = {}) {
  const c = crypto.createCipheriv('aes-128-cbc', keyOf(password), IV);
  let plain = Buffer.from(String(text), 'utf8');
  if (version >= 24) plain = Buffer.concat([crypto.createHash('sha256').update(host).digest(), plain]);
  return Buffer.concat([Buffer.from(tag, 'latin1'), c.update(plain), c.final()]);
}

// The keyring's password for this browser's cookies, or '' if it has none or
// there is no secret-tool to ask. Asked once per import.
function keyringPassword(app) {
  return new Promise((resolve) => {
    execFile('secret-tool', ['lookup', 'application', app], { timeout: 10000 }, (err, stdout) => {
      resolve(err ? '' : String(stdout).replace(/\n$/, ''));
    });
  });
}

// One Chrome row to what session.cookies.set takes, or null if it is expired.
function toElectronCookie(r, value, now = Date.now() / 1000) {
  const host = String(r.host_key || '');
  const bare = bareHost(host);
  const secure = !!r.is_secure;
  const out = {
    url: `${secure ? 'https' : 'http'}://${bare}${r.path || '/'}`,
    name: String(r.name || ''),
    value,
    path: r.path || '/',
    secure,
    httpOnly: !!r.is_httponly,
    sameSite: SAME_SITE[r.samesite] || 'unspecified',
  };
  // A leading dot is a domain cookie; without one the cookie is host-only,
  // which Electron makes by leaving domain out.
  if (host.startsWith('.')) out.domain = host;
  const expires = Number(r.expires_utc) || 0;
  if (expires && (Number(r.has_expires) !== 0 || r.has_expires == null)) {
    out.expirationDate = expires / 1e6 - EPOCH_GAP_S;
    if (out.expirationDate <= now) return null;
  }
  return out;
}

const siteMatches = (host, sites) => {
  const h = bareHost(host);
  return sites.some((s) => h === s || h.endsWith('.' + s));
};

/* The chosen sites' cookies, decrypted and ready for session.cookies.set.
   { cookies, skipped, note } where skipped counts the ones that could not be
   read and note says why, if all of them could not. */
async function readCookies({ browser, profile, sites }, home = os.homedir(), { password } = {}) {
  const { b, dir } = profileDir(browser, profile, home);
  const file = cookiesFile(dir);
  if (!file) throw new Error('that profile has no cookies');
  const want = (sites || []).map(bareHost).filter(Boolean);
  if (!want.length) return { cookies: [], skipped: 0 };
  const { cookies: rows, version } = readCookieRows(file);
  const picked = rows.filter((r) => siteMatches(r.host_key, want));
  const needKeyring = picked.some((r) => r.encrypted_value?.length && Buffer.from(r.encrypted_value).toString('latin1', 0, 3) === 'v11');
  const kr = needKeyring ? (password ?? await keyringPassword(b.keyring)) : '';
  const keys = { v10: keyOf('peanuts'), v11: [kr && keyOf(kr), keyOf(''), keyOf('peanuts')] };
  const out = [];
  let skipped = 0;
  for (const r of picked) {
    let value = r.value == null ? '' : String(r.value);
    if (r.encrypted_value?.length) {
      try { value = decryptValue(r.encrypted_value, { keys, version, host: String(r.host_key || '') }); } catch { skipped++; continue; }
    }
    const c = toElectronCookie(r, value);
    if (c) out.push(c);
  }
  const note = skipped && !out.length && needKeyring && !kr
    ? 'These cookies are locked with the keyring, and secret-tool (libsecret-tools) could not unlock them.'
    : '';
  return { cookies: out, skipped, note };
}

module.exports = { listProfiles, listSites, readCookies, decryptValue, encryptValue, keyOf, toElectronCookie, BROWSERS };
