'use strict';
const { randomUUID } = require('crypto');
const { repositoryOf } = require('../shared/github-tool');
const { UUID, capabilityMatches, createConnection, registerAppIpc } = require('./app-connection');
const { createDeviceFlow, RECONNECT } = require('./github-device-flow');
const { takeLock, releaseLock } = require('./file-lock');

const API = 'https://api.github.com';
const VERSION = '2022-11-28';
const PAGE_SIZE = 25;
const DENIED = 'GitHub access is not available in this chat. Check the connection in Marketplace and start a new chat.';
const CHANGED = 'The GitHub connection changed. Reopen it in Marketplace and try again.';

class GitHubError extends Error {}

function fail(message) { throw new GitHubError(message); }

function createGitHubApp({ file, vault, teammate, oauth, openExternal, wait, request = (...args) => fetch(...args) }) {
  const store = createConnection({
    file, name: 'GitHub', vault, teammate, fail, changed: CHANGED,
    valid: (grant) => !!grant.repo && repositoryOf(grant.repo) === grant.repo && typeof grant.login === 'string',
  });
  const { read, write, update, grantFor } = store;
  const signInConfigured = typeof oauth?.clientId === 'string' && /^[a-z0-9.]{8,100}$/i.test(oauth.clientId)
    && typeof oauth.slug === 'string' && /^[a-z0-9-]{1,100}$/.test(oauth.slug);
  const installUrl = signInConfigured ? `https://github.com/apps/${oauth.slug}/installations/new` : null;
  const deviceFlow = signInConfigured && createDeviceFlow({ clientId: oauth.clientId, request, openExternal, fail, wait });
  const refreshing = new Map();
  let connecting;

  function secretOf(id) {
    const { secret, error } = vault.readSecret(id);
    if (error || typeof secret !== 'string' || !/^[\x21-\x7e]{20,512}$/.test(secret)) {
      fail('Choose an available GitHub token in your Vault.');
    }
    return secret;
  }

  function browserCredential(id) {
    const { secret } = vault.readSecret(id, 'github');
    try {
      const value = JSON.parse(secret);
      if (value.clientId === oauth?.clientId && typeof value.token === 'string' &&
          typeof value.refresh === 'string' && Number.isFinite(value.expiresAt)) return { ...value, secret };
    } catch {}
    fail(RECONNECT);
  }

  async function rotate(grant) {
    const lock = `${file}.${grant.credential}.refresh.lock`;
    if (!takeLock(lock, { pid: process.pid })) fail('Another Conn window is refreshing GitHub sign-in. Try again.');
    try {
      const stored = browserCredential(grant.credential);
      if (stored.expiresAt > Date.now() + 60000) return stored;
      const next = await deviceFlow.refresh(stored.refresh);
      const secret = JSON.stringify(next);
      update(grant.id, () => {
        if (vault.readSecret(grant.credential, 'github').secret !== stored.secret) fail(CHANGED);
        const saved = vault.save({ id: grant.credential, name: `GitHub (${grant.login})`, secret }, 'github');
        if (!saved.entry) fail(saved.error || RECONNECT);
      });
      return { ...next, secret };
    } finally {
      releaseLock(lock);
    }
  }

  function browserAccess(grant) {
    if (!deviceFlow) fail(RECONNECT);
    const stored = browserCredential(grant.credential);
    if (stored.expiresAt > Date.now() + 60000) return stored;
    const active = refreshing.get(grant.credential);
    if (active) return active;
    const pending = rotate(grant).finally(() => refreshing.delete(grant.credential));
    refreshing.set(grant.credential, pending);
    return pending;
  }

  async function get(endpoint, secret, signal) {
    const deadline = AbortSignal.timeout(12000);
    try {
      const response = await request(`${API}${endpoint}`, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${secret}`,
          'X-GitHub-Api-Version': VERSION,
          'User-Agent': 'Conn',
        },
        signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
      });
      if (!response.ok) {
        if (response.status === 401) fail(secret.startsWith('ghu_') ? RECONNECT : 'GitHub rejected this token. Replace it in your Vault.');
        if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
          fail('GitHub rate limited this connection. Try again later.');
        }
        if (response.status === 404 || response.status === 403) {
          fail(secret.startsWith('ghu_')
            ? 'GitHub denied access to this repository. Make sure the Conn GitHub App is installed for it and your account can read Issues and Pull Requests.'
            : 'GitHub could not provide that resource. Check the repository and the token’s Issues and Pull requests read permissions.');
        }
        fail('GitHub could not complete this read. Try again later.');
      }
      const data = await response.json();
      return { data, more: /;\s*rel="next"/.test(response.headers.get('link') || '') };
    } catch (err) {
      if (err instanceof GitHubError) throw err;
      fail(signal?.aborted ? 'The GitHub read was cancelled.' : 'Could not read from GitHub. Check your connection and try again.');
    }
  }

  function status() {
    const grant = read();
    const setup = { signInConfigured, installUrl };
    if (!grant) return { connection: null, ...setup };
    const availability = store.availability(grant);
    return {
      ...setup,
      connection: {
        id: grant.id,
        credential: grant.credential,
        repo: grant.repo,
        login: grant.login,
        ...availability,
        ...(grant.auth === 'browser' && { auth: 'browser', available: availability.available && signInConfigured }),
      },
    };
  }

  async function connect({ repo: input, credential, expected } = {}, onCode = () => {}) {
    const repo = repositoryOf(input);
    if (!repo) fail('Enter the repository as owner/repository.');
    const browser = credential === undefined;
    if (browser && !deviceFlow) fail('GitHub sign-in has not been configured for this build of Conn.');
    if (!browser && (typeof credential !== 'string' || !UUID.test(credential))) fail('Choose a GitHub token from your Vault.');
    if (connecting) fail('Finish the current GitHub sign-in first.');
    if ((read()?.id ?? null) !== expected) fail(CHANGED);
    if (browser && !vault.list().available) fail('Unlock the system keyring and reopen Conn.');
    connecting = new AbortController();
    const { signal } = connecting;
    try {
      const tokens = browser ? await deviceFlow.authorize(signal, onCode) : null;
      const token = tokens?.token ?? secretOf(credential);
      const { data: account } = await get('/user', token, signal);
      if (typeof account?.login !== 'string' || !/^[\w-]{1,64}$/.test(account.login) || account.login.includes(token)) {
        fail('Conn could not verify the GitHub account.');
      }
      await Promise.all([
        get(`/repos/${repo}/issues?per_page=1`, token, signal),
        get(`/repos/${repo}/pulls?per_page=1`, token, signal),
      ]);
      if (signal.aborted) fail('GitHub sign-in was cancelled.');
      update(expected, (previous) => {
        const teammates = previous?.repo.toLowerCase() === repo.toLowerCase() ? previous.teammates : [];
        const grant = { id: randomUUID(), credential, teammates, repo, login: account.login };
        if (browser) {
          const saved = vault.save({ name: `GitHub (${account.login})`, secret: JSON.stringify(tokens) }, 'github');
          if (!saved.entry) fail(saved.error || 'Could not save GitHub sign-in.');
          grant.auth = 'browser';
          grant.credential = saved.entry.id;
        } else if (secretOf(credential) !== token) {
          fail('The credential changed. Check your selection and try again.');
        }
        try {
          write(grant);
        } catch (err) {
          if (browser) vault.remove(grant.credential);
          throw err;
        }
        if (previous?.auth === 'browser') vault.remove(previous.credential);
      });
      return status();
    } finally {
      connecting = undefined;
    }
  }

  function cancelConnect() {
    connecting?.abort();
    return { ok: true };
  }

  function disconnect(expected) {
    store.disconnect(expected, (grant) => {
      if (grant.auth === 'browser') vault.remove(grant.credential);
    });
    return status();
  }

  function setAccess(input) {
    store.setAccess(input);
    return status();
  }

  async function run(id, grantId, args, signal) {
    const grant = read();
    if (!id || !grant || grant.id !== grantId || !grant.teammates.includes(id) || !teammate(id)) fail(DENIED);
    const { kind, number, state = 'open', page = 1 } = args || {};
    if (!['issues', 'pulls'].includes(kind) || !['open', 'closed', 'all'].includes(state)
      || !Number.isInteger(page) || page < 1 || page > 1000
      || (number !== undefined && (!Number.isSafeInteger(number) || number < 1 || number > 2147483647))) {
      fail('Choose issues or pulls, with a valid state, page or item number.');
    }
    const browser = grant.auth === 'browser';
    const legacyToken = browser ? null : secretOf(grant.credential);
    const { token, secret, refresh } = browser ? await browserAccess(grant) : { token: legacyToken, secret: legacyToken };
    if (grantFor(id) !== grantId || signal?.aborted) fail(DENIED);
    const params = number === undefined ? `?state=${state}&page=${page}&per_page=${PAGE_SIZE}` : `/${number}`;
    const { data, more } = await get(`/repos/${grant.repo}/${kind}${params}`, token, signal);
    if (grantFor(id) !== grantId || !teammate(id)) fail(DENIED);
    const current = browser ? browserCredential(grant.credential).secret : secretOf(grant.credential);
    if (current !== secret) fail('The GitHub credential changed during this read. Try again.');

    const label = (value, size) => {
      const redacted = String(value || '').replaceAll(token, '[redacted]');
      return (refresh ? redacted.replaceAll(refresh, '[redacted]') : redacted).slice(0, size);
    };
    const summarize = (row) => ({
      number: row.number,
      title: label(row.title, 300),
      state: row.merged_at ? 'merged' : label(row.state, 20),
      author: label(row.user?.login, 80),
      updatedAt: label(row.updated_at, 40),
      url: `https://github.com/${grant.repo}/${kind === 'pulls' ? 'pull' : 'issues'}/${row.number}`,
    });
    const valid = (row) => Number.isSafeInteger(row?.number) && row.number > 0;
    if (number !== undefined) {
      if (kind === 'issues' && data?.pull_request) fail('That number is a pull request. Read it with kind set to pulls.');
      if (!valid(data) || data.number !== number) fail('GitHub did not return the requested item.');
      return JSON.stringify({ repository: grant.repo, item: { ...summarize(data), body: label(data.body, 6000) } });
    }
    if (!Array.isArray(data)) fail('GitHub did not return a list.');
    const rows = data.filter((row) => valid(row) && (kind !== 'issues' || !row.pull_request)).slice(0, PAGE_SIZE);
    return JSON.stringify({ repository: grant.repo, items: rows.map(summarize), nextPage: more && page < 1000 ? page + 1 : null });
  }

  return { status, connect, cancelConnect, disconnect, setAccess, grantFor, run };
}

function registerGitHubIpc(ipcMain, github, getContents, rendererUrl) {
  registerAppIpc(ipcMain, github, getContents, rendererUrl, 'github', 'GitHub', GitHubError);
}

module.exports = { createGitHubApp, registerGitHubIpc, capabilityMatches, DENIED };
