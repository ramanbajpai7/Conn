'use strict';
const { randomUUID } = require('crypto');
const { repositoryOf } = require('../shared/github-tool');
const { UUID, capabilityMatches, createConnection, registerAppIpc } = require('./app-connection');

const API = 'https://api.github.com';
const VERSION = '2022-11-28';
const PAGE_SIZE = 25;
const DENIED = 'GitHub access is not available in this chat. Check the connection in Marketplace and start a new chat.';
const CHANGED = 'The GitHub connection changed. Reopen it in Marketplace and try again.';

class GitHubError extends Error {}

function fail(message) { throw new GitHubError(message); }

function createGitHubApp({ file, vault, teammate, request = (...args) => fetch(...args) }) {
  const store = createConnection({
    file, name: 'GitHub', vault, teammate, fail, changed: CHANGED,
    valid: (grant) => !!grant.repo && repositoryOf(grant.repo) === grant.repo && typeof grant.login === 'string',
  });
  const { read, write, update, grantFor } = store;

  function secretOf(id) {
    const { secret, error } = vault.readSecret(id);
    if (error || typeof secret !== 'string' || !/^[\x21-\x7e]{20,512}$/.test(secret)) {
      fail('Choose an available GitHub token in your Vault.');
    }
    return secret;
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
        if (response.status === 401) fail('GitHub rejected this token. Replace it in your Vault.');
        if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
          fail('GitHub rate limited this connection. Try again later.');
        }
        if (response.status === 404 || response.status === 403) {
          fail('GitHub could not provide that resource. Check the repository and the token’s Issues and Pull requests read permissions.');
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
    if (!grant) return { connection: null };
    return {
      connection: {
        id: grant.id,
        credential: grant.credential,
        repo: grant.repo,
        login: grant.login,
        ...store.availability(grant),
      },
    };
  }

  async function connect({ repo: input, credential, expected } = {}) {
    const repo = repositoryOf(input);
    if (!repo) fail('Enter the repository as owner/repository.');
    if (typeof credential !== 'string' || !UUID.test(credential)) fail('Choose a GitHub token from your Vault.');
    if ((read()?.id ?? null) !== expected) fail(CHANGED);
    const secret = secretOf(credential);
    const { data: account } = await get('/user', secret);
    if (typeof account?.login !== 'string' || !/^[\w-]{1,64}$/.test(account.login) || account.login.includes(secret)) {
      fail('Conn could not verify the GitHub account.');
    }
    await Promise.all([
      get(`/repos/${repo}/issues?per_page=1`, secret),
      get(`/repos/${repo}/pulls?per_page=1`, secret),
    ]);
    update(expected, (previous) => {
      if (secretOf(credential) !== secret) fail('The credential changed. Check your selection and try again.');
      const teammates = previous?.repo.toLowerCase() === repo.toLowerCase() ? previous.teammates : [];
      write({ id: randomUUID(), credential, teammates, repo, login: account.login });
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
    const secret = secretOf(grant.credential);
    const params = number === undefined ? `?state=${state}&page=${page}&per_page=${PAGE_SIZE}` : `/${number}`;
    const { data, more } = await get(`/repos/${grant.repo}/${kind}${params}`, secret, signal);
    if (grantFor(id) !== grantId || !teammate(id)) fail(DENIED);
    if (secretOf(grant.credential) !== secret) fail('The GitHub credential changed during this read. Try again.');

    const label = (value, size) => String(value || '').replaceAll(secret, '[redacted]').slice(0, size);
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

  return { status, connect, disconnect: store.disconnect, setAccess, grantFor, run };
}

function registerGitHubIpc(ipcMain, github, getContents, rendererUrl) {
  registerAppIpc(ipcMain, github, getContents, rendererUrl, 'github', 'GitHub', GitHubError);
}

module.exports = { createGitHubApp, registerGitHubIpc, capabilityMatches, DENIED };
