import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import gmailModule from '../src/main/gmail-app.js';
import vaultModule from '../src/main/vault.js';

const { createGmailApp, registerGmailIpc, DENIED } = gmailModule;
const { createVault } = vaultModule;
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const CLIENT_SECRET = 'desktop-client-fixture';
const REFRESH = 'refresh-token-fixture';
const ACCESS = 'access-token-fixture';
const CONFIG = { clientId: 'fixture.apps.googleusercontent.com', clientSecret: CLIENT_SECRET };

function fixture(t, oauth) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-gmail-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'apps', 'gmail.json');
  const vault = createVault(path.join(root, 'vault'), {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (value) => value.toString(),
  }, 'win32');
  const calls = [];
  const replies = new Map();
  let authorization;
  let email = 'ada@example.test';
  let scope = SCOPE;
  let onBrowser;
  const app = createGmailApp({
    file,
    vault,
    oauth,
    teammate: (id) => ['ada', 'wren'].includes(id),
    openExternal: async (url) => {
      if (onBrowser) return onBrowser();
      const auth = new URL(url);
      authorization = auth.searchParams;
      assert.equal(auth.origin, 'https://accounts.google.com');
      assert.equal(authorization.get('scope'), SCOPE);
      assert.equal(authorization.get('access_type'), 'offline');
      assert.equal(authorization.get('code_challenge_method'), 'S256');
      const callback = new URL(authorization.get('redirect_uri'));
      assert.equal(callback.hostname, '127.0.0.1');
      callback.search = new URLSearchParams({ code: 'fixture-code', state: 'wrong-state' });
      assert.equal((await fetch(callback)).status, 400);
      callback.searchParams.set('state', authorization.get('state'));
      assert.equal((await fetch(callback)).status, 200);
    },
    request: async (url, options) => {
      const address = new URL(url);
      calls.push({ address, options });
      assert.equal(options.redirect, 'error');
      if (address.origin === 'https://oauth2.googleapis.com') {
        assert.equal(address.pathname, '/token');
        assert.equal(options.method, 'POST');
        const params = options.body;
        assert.equal(params.get('client_secret'), CLIENT_SECRET);
        if (params.get('grant_type') === 'authorization_code') {
          assert.equal(params.get('code'), 'fixture-code');
          assert.equal(params.get('redirect_uri'), authorization.get('redirect_uri'));
          const challenge = createHash('sha256').update(params.get('code_verifier')).digest('base64url');
          assert.equal(challenge, authorization.get('code_challenge'));
        } else {
          assert.equal(params.get('grant_type'), 'refresh_token');
          assert.equal(params.get('refresh_token'), REFRESH);
        }
        return Response.json({ scope, access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 });
      }
      assert.equal(address.origin, 'https://gmail.googleapis.com');
      assert.equal(options.method, 'GET');
      assert.equal(options.headers.Authorization, `Bearer ${ACCESS}`);
      const item = address.pathname.replace(/^\/gmail\/v1\/users\/me/, '');
      if (item === '/profile') return Response.json({ emailAddress: email });
      const reply = replies.get(item);
      assert.ok(reply, `unexpected Gmail request to ${item}`);
      return Response.json(typeof reply === 'function' ? await reply() : reply);
    },
  });
  return {
    app, vault, file, calls, replies,
    connect: (expected = null, credentials = CONFIG) => app.connect({ ...credentials, expected }),
    grant: (id, allow = true) => app.setAccess({ expected: id, teammate: 'ada', allow }),
    setEmail: (value) => { email = value; },
    setScope: (value) => { scope = value; },
    onBrowser: (fn) => { onBrowser = fn; },
  };
}

const mail = {
  id: 'abc', threadId: 'thread-1', snippet: 'Hello',
  payload: {
    mimeType: 'multipart/alternative',
    headers: [{ name: 'Subject', value: 'Meeting' }],
    parts: [
      { mimeType: 'text/html', body: { data: Buffer.from('<p>Hello</p>').toString('base64url') } },
      { mimeType: 'text/plain', body: { data: Buffer.from(`Hello ${ACCESS}`).toString('base64url') } },
      { mimeType: 'text/plain', filename: 'attachment.txt', body: { data: Buffer.from('private attachment').toString('base64url') } },
    ],
  },
};

test('OAuth validates state and PKCE, verifies the scope, and keeps credentials in Vault', async (t) => {
  const { app, vault, file, connect, setScope } = fixture(t);
  await assert.rejects(connect(null, { clientId: CONFIG.clientId }), /client secret/);
  await assert.rejects(connect(null, { ...CONFIG, clientId: 'invalid-id' }), /client ID/);
  setScope(`${SCOPE} https://www.googleapis.com/auth/gmail.modify`);
  await assert.rejects(connect(), /read-only/);
  assert.equal(vault.list().entries.length, 0);
  setScope(SCOPE);
  const { connection } = await connect();
  assert.equal(connection.email, 'ada@example.test');
  assert.deepEqual(connection.teammates, []);
  const [entry] = vault.list().entries;
  assert.equal(entry.app, 'gmail');
  assert.equal(vault.readSecret(entry.id).secret, undefined);
  assert.match(vault.save({ id: entry.id, name: entry.name, secret: 'replacement' }).error, /Marketplace/);
  const publicData = JSON.stringify(app.status()) + fs.readFileSync(file, 'utf8');
  for (const secret of [REFRESH, ACCESS, CLIENT_SECRET]) assert.ok(!publicData.includes(secret));
  await assert.rejects(app.run('ada', connection.id, { kind: 'messages' }), { message: DENIED });
});

test('configured Google sign-in needs only the user’s browser approval', async (t) => {
  const { app, calls } = fixture(t, CONFIG);
  assert.equal(app.status().signInConfigured, true);
  const { connection } = await app.connect({ expected: null });
  assert.equal(connection.email, 'ada@example.test');
  assert.equal(calls[0].options.body.get('client_id'), CONFIG.clientId);
  assert.ok(!JSON.stringify(app.status()).includes(CLIENT_SECRET));
  const unconfigured = fixture(t);
  await assert.rejects(unconfigured.app.connect({ expected: null }), /not been configured/);
});

test('lists, searches and reads from the granted mailbox; checks revocation during and before a call', async (t) => {
  const { app, calls, replies, connect, grant } = fixture(t);
  const { connection: { id } } = await connect();
  grant(id);
  replies.set('/messages', { messages: [{ id: 'abc', threadId: 'thread-1' }], nextPageToken: 'next&token' });
  replies.set('/messages/abc', mail);
  replies.set('/threads/thread-1', { id: 'thread-1', messages: [mail] });
  const query = 'in:inbox is:unread & q=override';
  const listing = JSON.parse(await app.run('ada', id, { kind: 'messages', query, pageToken: 'next&token', mailbox: 'wren' }));
  assert.deepEqual(listing, { items: [{ id: 'abc', threadId: 'thread-1' }], nextPageToken: 'next&token' });
  const url = calls.at(-1).address;
  assert.equal(url.searchParams.get('q'), query);
  assert.equal(url.searchParams.get('pageToken'), 'next&token');
  const message = JSON.parse(await app.run('ada', id, { kind: 'messages', id: 'abc' })).message;
  assert.equal(message.body, 'Hello [redacted]');
  assert.equal(message.subject, 'Meeting');
  assert.deepEqual(JSON.parse(await app.run('ada', id, { kind: 'threads', id: 'thread-1' })).thread.messages, [message]);
  await assert.rejects(app.run('ada', id, { kind: 'messages', id: '../profile' }), /item ID/);
  await assert.rejects(app.run('wren', id, { kind: 'messages' }), { message: DENIED });

  let started;
  let reply;
  const waiting = new Promise((resolve) => { started = resolve; });
  replies.set('/messages', () => new Promise((resolve) => { reply = resolve; started(); }));
  const running = app.run('ada', id, { kind: 'messages' });
  await waiting;
  grant(id, false);
  reply({ messages: [] });
  await assert.rejects(running, { message: DENIED });
  const callCount = calls.length;
  await assert.rejects(app.run('ada', id, { kind: 'messages' }), { message: DENIED });
  assert.equal(calls.length, callCount);
});

test('reconnect replaces the credential and session grant; switching mailboxes clears access', async (t) => {
  const { app, vault, connect, grant, setEmail } = fixture(t);
  const first = (await connect()).connection;
  grant(first.id);
  const second = (await app.connect({ expected: first.id })).connection;
  assert.notEqual(second.id, first.id);
  assert.deepEqual(second.teammates, ['ada']);
  assert.equal(vault.list().entries.length, 1);
  await assert.rejects(app.run('ada', first.id, { kind: 'threads' }), { message: DENIED });
  setEmail('wren@example.test');
  const third = (await connect(second.id)).connection;
  assert.deepEqual(third.teammates, []);
  assert.equal(vault.list().entries.length, 1);
  assert.equal(app.disconnect(third.id).connection, null);
  assert.equal(vault.list().entries.length, 0);
});

test('cancel closes the pending connection and IPC rejects foreign frames', async (t) => {
  const { app, vault, connect, onBrowser } = fixture(t);
  onBrowser(() => app.cancelConnect());
  await assert.rejects(connect(), /cancelled/);
  assert.equal(vault.list().entries.length, 0);
  const handlers = new Map();
  const frame = { url: 'file:///conn/index.html' };
  const contents = { mainFrame: frame, isDestroyed: () => false };
  registerGmailIpc({ handle: handlers.set.bind(handlers) }, app, () => contents, frame.url);
  const status = handlers.get('gmail-app:status');
  assert.equal((await status({ sender: contents, senderFrame: frame })).connection, null);
  assert.match((await status({ sender: contents, senderFrame: { ...frame } })).error, /Conn window/);
});
