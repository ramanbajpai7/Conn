import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import bridgeState from '../cli/state.js';
import githubModule from '../src/main/github-app.js';
import vaultModule from '../src/main/vault.js';
import bridgeModule from '../src/main/bridge.js';

const { createGitHubApp, registerGitHubIpc, capabilityMatches, DENIED } = githubModule;
const { createVault } = vaultModule;
const { Bridge } = bridgeModule;
const TOKEN = 'github_pat_conn_fixture_123456789';
const DISCONNECTED = { connection: null, signInConfigured: false, installUrl: null };
const record = (number, extra = {}) => ({ number, title: `Example ${number}`, state: 'open', ...extra });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-github-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'github.json');
  const id = randomUUID();
  const people = new Set(['ada', 'wren']);
  const calls = [];
  const replies = new Map();
  let token = TOKEN;
  const github = createGitHubApp({
    file,
    vault: {
      readSecret: (key) => key === id && token ? { secret: token } : { error: 'Missing' },
      list: () => ({ available: !!token, entries: token ? [{ id, name: 'GitHub test' }] : [] }),
    },
    teammate: (key) => people.has(key),
    request: (url, options) => {
      const address = new URL(url);
      calls.push({ address, options });
      assert.equal(address.origin, 'https://api.github.com');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, `Bearer ${token}`);
      const reply = replies.get(address.pathname);
      if (reply) return reply(address);
      return Response.json(address.pathname === '/user' ? { login: 'octocat' } : []);
    },
  });
  const connect = (repo = 'octo/shop', expected = null) => github.connect({ credential: id, repo, expected });
  const allow = (expected, teammate, access = true) => github.setAccess({ expected, teammate, allow: access });
  return { github, connect, allow, calls, file, replies, people, setToken: (next) => { token = next; } };
}

test('connects the app without granting access and keeps the token out of metadata and disk', async (t) => {
  const { github, connect, allow, file, calls } = fixture(t);
  assert.deepEqual(github.status(), DISCONNECTED);
  await assert.rejects(connect('octo/../other'), /owner\/repository/);
  assert.equal(calls.length, 0);
  const { connection } = await connect();
  assert.deepEqual(connection.teammates, []);
  assert.equal(connection.login, 'octocat');
  assert.ok(!JSON.stringify(connection).includes(TOKEN));
  assert.ok(!fs.readFileSync(file, 'utf8').includes(TOKEN));
  assert.deepEqual(calls.map(({ address }) => address.pathname), ['/user', '/repos/octo/shop/issues', '/repos/octo/shop/pulls']);

  await assert.rejects(github.run('ada', connection.id, { kind: 'issues' }), { message: DENIED });
  allow(connection.id, 'ada');
  allow(connection.id, 'wren');
  assert.equal(github.grantFor('ada'), connection.id);
  assert.equal(github.grantFor('wren'), connection.id);
  await assert.rejects(github.run('project-chat', connection.id, { kind: 'issues' }), { message: DENIED });
  await assert.rejects(github.run('ada', 'old-grant', { kind: 'issues' }), { message: DENIED });
  assert.equal(calls.length, 3);
});

test('lists issues and pull requests and reads one item without accepting path overrides', async (t) => {
  const { github, connect, allow, replies, calls } = fixture(t);
  const { connection } = await connect();
  allow(connection.id, 'ada');
  replies.set('/repos/octo/shop/issues', () => Response.json([record(1), record(2, { pull_request: {} })], {
    headers: { link: '<https://api.github.com/next>; rel="next"' },
  }));
  replies.set('/repos/octo/shop/pulls', () => Response.json([record(2)]));
  replies.set('/repos/octo/shop/pulls/2', () => Response.json(record(2, { body: `redact ${TOKEN}`, merged_at: '2026-12-06' })));
  replies.set('/repos/octo/shop/issues/2', () => Response.json(record(2, { pull_request: {} })));
  const issues = JSON.parse(await github.run('ada', connection.id, { kind: 'issues', state: 'all', page: 2, repository: 'outside/private' }));
  assert.deepEqual(issues.items.map((item) => item.number), [1]);
  assert.equal(issues.nextPage, 3);
  assert.equal(calls.at(-1).address.pathname, '/repos/octo/shop/issues');
  assert.equal(calls.at(-1).address.searchParams.get('page'), '2');
  const pulls = JSON.parse(await github.run('ada', connection.id, { kind: 'pulls' }));
  assert.deepEqual(pulls.items.map((item) => item.number), [2]);
  const detail = JSON.parse(await github.run('ada', connection.id, { kind: 'pulls', number: 2 }));
  assert.equal(detail.item.url, 'https://github.com/octo/shop/pull/2');
  assert.equal(detail.item.body, 'redact [redacted]');
  assert.equal(detail.item.state, 'merged');
  await assert.rejects(github.run('ada', connection.id, { kind: 'issues', number: 2 }), /is a pull request/);
  const before = calls.length;
  await assert.rejects(github.run('ada', connection.id, { kind: '../../other' }), /valid state/);
  await assert.rejects(github.run('ada', connection.id, { kind: 'issues', page: 0 }), /valid state/);
  assert.equal(calls.length, before);
});

test('revocation, removed teammates and unavailable credentials stop existing sessions', async (t) => {
  const { github, connect, allow, replies, people, setToken } = fixture(t);
  const { connection } = await connect();
  allow(connection.id, 'ada');
  allow(connection.id, 'wren');
  let release;
  replies.set('/repos/octo/shop/issues', () => new Promise((resolve) => { release = resolve; }));
  const running = github.run('ada', connection.id, { kind: 'issues' });
  allow(connection.id, 'ada', false);
  release(Response.json([record(1)]));
  await assert.rejects(running, { message: DENIED });
  people.delete('wren');
  await assert.rejects(github.run('wren', connection.id, { kind: 'issues' }), { message: DENIED });
  allow(connection.id, 'ada');
  setToken(null);
  await assert.rejects(github.run('ada', connection.id, { kind: 'issues' }), /available GitHub token/);
  assert.equal(github.status().connection.available, false);
  github.disconnect(connection.id);
  assert.deepEqual(github.status(), DISCONNECTED);
});

test('browser sign-in waits for approval, verifies the repository and refreshes once for concurrent readers', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-github-oauth-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'github.json');
  const vault = createVault(path.join(root, 'vault'), {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (value) => value.toString(),
  }, 'win32');
  const access = 'ghu_test_access_token';
  const refresh = 'ghr_test_refresh_token';
  const renewed = 'ghu_test_access_renewed';
  const code = 'TEST-CODE';
  const device = 'hidden-device-code-123456';
  const events = [];
  let polls = 0;
  let refreshes = 0;
  let cancelled = false;
  const oauth = { clientId: 'Iv23testclientid', slug: 'conn-test-app' };
  const github = createGitHubApp({
    file, vault, oauth, teammate: (id) => id === 'ada',
    wait: async (ms, _, { signal }) => {
      events.push(ms);
      signal.throwIfAborted();
    },
    openExternal: async (url) => {
      events.push(url);
      if (cancelled) github.cancelConnect();
    },
    request: async (url, options) => {
      if (new URL(url).origin === 'https://github.com') {
        const body = options.body;
        assert.equal(body.get('client_id'), oauth.clientId);
        assert.equal(body.has('client_secret'), false);
        if (url.endsWith('/device/code')) {
          assert.equal(body.get('scope'), 'offline_access');
          return Response.json({ device_code: device, user_code: code, expires_in: 900, interval: 5 });
        }
        if (body.get('grant_type') === 'refresh_token') {
          refreshes++;
          assert.equal(body.get('refresh_token'), refresh);
          return Response.json({ access_token: renewed, refresh_token: refresh + '_renewed', expires_in: 28800 });
        }
        assert.equal(body.get('device_code'), device);
        polls++;
        if (polls === 1) return Response.json({ error: 'authorization_pending' });
        if (polls === 2) return Response.json({ error: 'slow_down' });
        return Response.json({ access_token: access, refresh_token: refresh, expires_in: 1 });
      }
      assert.equal(options.headers.Authorization, `Bearer ${refreshes ? renewed : access}`);
      const endpoint = new URL(url).pathname;
      assert.ok(['/user', '/repos/octo/shop/issues', '/repos/octo/shop/pulls'].includes(endpoint));
      return Response.json(endpoint === '/user' ? { login: 'octocat' } : []);
    },
  });
  assert.deepEqual(github.status(), {
    connection: null, signInConfigured: true, installUrl: 'https://github.com/apps/conn-test-app/installations/new',
  });
  const { connection } = await github.connect({ repo: 'octo/shop', expected: null }, (progress) => events.push(progress));
  assert.deepEqual(events, [{ code }, 'https://github.com/login/device', 5000, 5000, 10000]);
  assert.equal(connection.auth, 'browser');
  assert.equal(connection.available, true);
  assert.deepEqual(connection.teammates, []);
  assert.equal(vault.list().entries[0].app, 'github');
  assert.equal(vault.readSecret(connection.credential).secret, undefined);
  const metadata = fs.readFileSync(file, 'utf8') + JSON.stringify(github.status());
  for (const value of [access, refresh, device]) assert.ok(!metadata.includes(value));
  github.setAccess({ expected: connection.id, teammate: 'ada', allow: true });
  await Promise.all([github.run('ada', connection.id, { kind: 'issues' }), github.run('ada', connection.id, { kind: 'pulls' })]);
  assert.equal(refreshes, 1);
  const stored = JSON.parse(vault.readSecret(connection.credential, 'github').secret);
  assert.equal(stored.refresh, refresh + '_renewed');
  cancelled = true;
  await assert.rejects(github.connect({ repo: 'octo/shop', expected: connection.id }), /cancelled/);
  assert.equal(github.grantFor('ada'), connection.id);
  github.disconnect(connection.id);
  assert.equal(github.status().connection, null);
  assert.deepEqual(vault.list().entries, []);
});

test('validates replacement before publishing and clears grants when the repository changes', async (t) => {
  const { github, connect, allow, replies } = fixture(t);
  const { connection } = await connect();
  allow(connection.id, 'ada');
  replies.set('/repos/octo/other/pulls', () => Response.json({ detail: TOKEN }, { status: 403 }));
  await assert.rejects(connect('octo/other', connection.id), { message: /read permissions/ });
  assert.equal(github.grantFor('ada'), connection.id);
  replies.delete('/repos/octo/other/pulls');
  const updated = await connect('octo/other', connection.id);
  assert.deepEqual(updated.connection.teammates, []);
  assert.equal(github.grantFor('ada'), null);
  await assert.rejects(connect('octo/third', connection.id), /connection changed/);
  assert.equal(github.status().connection.repo, 'octo/other');
});

for (const { app, kind, option, env } of [
  { app: 'github', kind: 'issues', option: 'githubCapability', env: 'CONN_GITHUB_CAPABILITY' },
  { app: 'gmail', kind: 'threads', option: 'gmailCapability', env: 'CONN_GMAIL_CAPABILITY' },
]) {
  test(`${app} over MCP requires a separate session capability`, async (t) => {
    await checkMcpAccess(t, { app, kind, option, env });
  });
}

async function checkMcpAccess(t, { app, kind, option, env }) {
  const toolName = `${app}_read`;
  const header = `x-conn-${app}-capability`;
  t.mock.method(bridgeState, 'write', () => {});
  t.mock.method(bridgeState, 'clear', () => {});
  const cap = randomBytes(32).toString('hex');
  const bridge = new Bridge({ cwds: [], run: (name, args, _from, chat, opts) => {
    assert.equal(name, toolName);
    assert.equal(args.kind, kind);
    if (chat !== 'ada-chat' || !capabilityMatches(cap, opts[option])) throw new Error(DENIED);
    return { result: 'allowed' };
  } });
  await bridge.start();
  t.after(() => bridge.stop());
  const headers = { 'content-type': 'application/json', 'x-conn-chat': 'ada-chat', 'x-conn-token': bridge.token, 'x-conn-report': '1' };
  const invoke = (extra) => fetch(`${bridge.url}/tool/${toolName}`, {
    method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify({ kind }),
  });
  assert.equal((await invoke({})).ok, false);
  assert.equal((await invoke({ [header]: cap, 'x-conn-chat': 'other-chat' })).ok, false);
  assert.deepEqual(await (await invoke({ [header]: cap })).json(), { ok: true, result: 'allowed' });

  async function clientFor(capability) {
    const client = new Client({ name: `${app}-check`, version: '1' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../mcp/server.js', import.meta.url))],
      env: {
        ...process.env,
        CONN_BRIDGE_URL: bridge.url,
        CONN_TOKEN: bridge.token,
        CONN_CHAT: 'ada-chat',
        [env]: capability,
      },
    });
    await client.connect(transport);
    t.after(() => client.close());
    return client;
  }
  const regular = await clientFor('');
  assert.ok(!(await regular.listTools()).tools.some((tool) => tool.name === toolName));
  const granted = await clientFor(cap);
  assert.ok((await granted.listTools()).tools.some((tool) => tool.name === toolName && tool.annotations?.readOnlyHint));
  const result = await granted.callTool({ name: toolName, arguments: { kind } });
  assert.deepEqual(result.content, [{ type: 'text', text: 'allowed' }]);
}

test('connection settings IPC is available only in the primary local frame', (t) => {
  const { github } = fixture(t);
  const frame = { url: 'file:///conn/index.html' };
  const contents = { mainFrame: frame, isDestroyed: () => false };
  const handlers = new Map();
  registerGitHubIpc({ handle: handlers.set.bind(handlers) }, github, () => contents, frame.url);
  const status = handlers.get('github-app:status');
  assert.deepEqual([...handlers.keys()], ['github-app:status', 'github-app:connect', 'github-app:cancel-connect', 'github-app:disconnect', 'github-app:set-access']);
  return Promise.all([
    status({ sender: contents, senderFrame: frame }).then((result) => assert.deepEqual(result, DISCONNECTED)),
    status({ sender: contents, senderFrame: { ...frame } }).then((result) => assert.ok(result.error)),
  ]);
});
