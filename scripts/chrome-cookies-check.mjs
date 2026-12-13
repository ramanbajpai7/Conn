// Chrome cookie import against a synthetic profile: values encrypted here,
// in a database written here. Never reads a real profile or keyring.
//   node scripts/chrome-cookies-check.mjs              run the checks
//   node scripts/chrome-cookies-check.mjs --make DIR   leave a fake profile under DIR/.config
// Needs a Node with node:sqlite (22.5+) to write the database; Conn's own
// reader (src/main/sqlite-read.js) is what reads it back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const cc = require('../src/main/chrome-cookies.js');

const SCHEMA = `CREATE TABLE cookies(creation_utc INTEGER NOT NULL,host_key TEXT NOT NULL,top_frame_site_key TEXT NOT NULL,name TEXT NOT NULL,value TEXT NOT NULL,encrypted_value BLOB NOT NULL,path TEXT NOT NULL,expires_utc INTEGER NOT NULL,is_secure INTEGER NOT NULL,is_httponly INTEGER NOT NULL,last_access_utc INTEGER NOT NULL,has_expires INTEGER NOT NULL,is_persistent INTEGER NOT NULL,priority INTEGER NOT NULL,samesite INTEGER NOT NULL,source_scheme INTEGER NOT NULL,source_port INTEGER NOT NULL,last_update_utc INTEGER NOT NULL,source_type INTEGER NOT NULL,has_cross_site_ancestor INTEGER NOT NULL, UNIQUE (host_key, top_frame_site_key, name, path, source_scheme, source_port))`;

const chromeTime = (unixS) => BigInt(Math.round((unixS + 11644473600) * 1e6));
const inAYear = Date.now() / 1000 + 365 * 86400;

function makeProfile(home, { version = 24, extra = 0 } = {}) {
  const root = path.join(home, '.config', 'google-chrome');
  const dir = path.join(root, 'Default', 'Network');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Fake Person' } } } }));
  const file = path.join(dir, 'Cookies');
  fs.rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR)');
  db.prepare('INSERT INTO meta VALUES (?, ?)').run('version', String(version));
  db.exec(SCHEMA);
  const ins = db.prepare('INSERT INTO cookies (creation_utc,host_key,top_frame_site_key,name,value,encrypted_value,path,expires_utc,is_secure,is_httponly,last_access_utc,has_expires,is_persistent,priority,samesite,source_scheme,source_port,last_update_utc,source_type,has_cross_site_ancestor) VALUES (0,?,\'\',?,\'\',?,?,?,?,?,0,?,1,1,?,2,443,0,0,0)');
  const add = (host, name, text, { secure = 1, httpOnly = 0, sameSite = 1, expires = inAYear, cookiePath = '/' } = {}) => {
    ins.run(host, name, cc.encryptValue(text, 'peanuts', { version, host }), cookiePath,
      expires ? chromeTime(expires) : 0n, secure, httpOnly, expires ? 1 : 0, sameSite);
  };
  add('.example.test', 'sid', 'synthetic-session-1', { httpOnly: 1, sameSite: 2 });
  add('app.example.test', 'host_only', 'synthetic-host-only', { secure: 0, sameSite: -1, expires: 0 });
  add('.example.test', 'big', 'x'.repeat(6000));
  add('.example.test', 'gone', 'expired', { expires: Date.now() / 1000 - 60 });
  add('.other.test', 'theme', 'dark');
  for (let i = 0; i < extra; i++) add(`.filler${i}.test`, 'n', `v${i}`);
  db.close();
  return file;
}

if (process.argv[2] === '--make') {
  const home = path.resolve(process.argv[3] || '.');
  const file = makeProfile(home);
  console.log(`fake Chrome profile "Fake Person" with cookies for example.test and other.test at ${file}`);
  process.exit(0);
}

// The decrypt on its own: v10 with the fixed key, with and without the host hash.
const keys = { v10: cc.keyOf('peanuts'), v11: [cc.keyOf('pw-from-keyring')] };
assert.equal(cc.decryptValue(cc.encryptValue('hello'), { keys }), 'hello', 'v10 round trip');
assert.equal(cc.decryptValue(cc.encryptValue('hello', 'peanuts', { version: 24, host: '.a.test' }), { keys, version: 24, host: '.a.test' }), 'hello', 'v24 strips the host hash');
assert.throws(() => cc.decryptValue(cc.encryptValue('hello', 'peanuts', { version: 24, host: '.a.test' }), { keys, version: 24, host: '.b.test' }), 'a hash for another host is refused');
assert.equal(cc.decryptValue(cc.encryptValue('k', 'pw-from-keyring', { tag: 'v11' }), { keys }), 'k', 'v11 with the keyring password');
assert.throws(() => cc.decryptValue(Buffer.from('v12abc'), { keys }), 'unknown prefix');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-cc-check-'));
try {
  makeProfile(home, { extra: 400 });
  const profiles = cc.listProfiles(home);
  assert.deepEqual(profiles, [{ browser: 'chrome', browserLabel: 'Google Chrome', profile: 'Default', name: 'Fake Person' }]);
  const sites = cc.listSites(profiles[0], home);
  assert.equal(sites.length, 403, 'every host, many pages deep');
  assert.deepEqual(sites.find((s) => s.site === 'example.test'), { site: 'example.test', count: 3 });
  assert.throws(() => cc.listSites({ browser: 'chrome', profile: '../x' }, home), 'no path out of the browser dir');

  const { cookies, skipped } = await cc.readCookies({ ...profiles[0], sites: ['example.test'] }, home);
  assert.equal(skipped, 0);
  const by = Object.fromEntries(cookies.map((c) => [c.name, c]));
  assert.deepEqual(Object.keys(by).sort(), ['big', 'host_only', 'sid'], 'expired one dropped, other site left out, subdomain included');
  assert.equal(by.sid.value, 'synthetic-session-1');
  assert.equal(by.sid.domain, '.example.test');
  assert.equal(by.sid.httpOnly, true);
  assert.equal(by.sid.sameSite, 'strict');
  assert.equal(by.sid.url, 'https://example.test/');
  assert.ok(Math.abs(by.sid.expirationDate - inAYear) < 2, 'expiry mapped from 1601 microseconds');
  assert.equal(by.host_only.domain, undefined, 'host-only stays host-only');
  assert.equal(by.host_only.expirationDate, undefined, 'session cookie');
  assert.equal(by.host_only.url, 'http://app.example.test/');
  assert.equal(by.host_only.sameSite, 'unspecified');
  assert.equal(by.big.value.length, 6000, 'overflow pages read');
  console.log('chrome-cookies-check: ok');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
