'use strict';

const { randomBytes, randomUUID, createHash } = require('crypto');
const { createServer } = require('http');
const { capabilityMatches, createConnection, registerAppIpc } = require('./app-connection');
const { KINDS, ITEM_ID, MAX_QUERY, MAX_PAGE_TOKEN } = require('../shared/gmail-tool');

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const DENIED = 'Gmail access is not available in this chat. Check the connection in Marketplace and start a new chat.';
const CHANGED = 'The Gmail connection changed. Reopen it in Marketplace and try again.';
const RECONNECT = 'Google rejected the Gmail authorization. Reconnect Gmail from Marketplace.';
const PAGE_SIZE = 25;
const THREAD_LIMIT = 15;
const BODY_LIMIT = 6000;

class GmailError extends Error {}
function fail(message) { throw new GmailError(message); }

function desktopClient({ clientId, clientSecret }) {
  const client_id = typeof clientId === 'string' ? clientId.trim() : '';
  const client_secret = typeof clientSecret === 'string' ? clientSecret.trim() : '';
  if (!/^[\w-]{1,200}\.apps\.googleusercontent\.com$/.test(client_id)) {
    fail('Enter the client ID from your Google OAuth Desktop app.');
  }
  if (!/^[\w-]{1,256}$/.test(client_secret)) {
    fail('Enter the client secret from the same Google OAuth Desktop app.');
  }
  return { client_id, client_secret };
}

// Bind only on loopback and use an ephemeral port so two windows can sign in
// independently. The callback and token exchange both belong to this attempt.
async function authorize(client, openExternal, signal) {
  const state = randomBytes(32).toString('hex');
  const verifier = randomBytes(32).toString('base64url');
  const callback = '/gmail/oauth';
  let resolveCode;
  const code = new Promise((resolve) => { resolveCode = resolve; });
  const server = createServer((req, res) => {
    const address = server.address();
    if (!address || req.method !== 'GET' || req.headers.host !== `127.0.0.1:${address.port}` || !req.url?.startsWith(callback + '?')) {
      res.writeHead(404).end();
      return;
    }
    const params = new URLSearchParams(req.url.slice(callback.length + 1));
    if (!capabilityMatches(state, params.get('state'))) {
      res.writeHead(400).end('Invalid authorization state.');
      return;
    }
    const value = params.has('error') ? null : params.get('code');
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      Connection: 'close',
    }).end('Return to Conn to finish connecting Gmail.');
    resolveCode(value);
  });
  const abort = () => resolveCode(null);
  signal.addEventListener('abort', abort, { once: true });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const redirect_uri = `http://127.0.0.1:${server.address().port}${callback}`;
    const url = new URL(AUTH);
    url.search = new URLSearchParams({
      client_id: client.client_id, redirect_uri, state, response_type: 'code',
      scope: SCOPE, access_type: 'offline', prompt: 'consent select_account',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    });
    if (signal.aborted) fail('Gmail sign-in was cancelled or timed out. Try connecting again.');
    await openExternal(url.href);
    const value = await code;
    if (!value) fail('Gmail sign-in was cancelled or timed out. Try connecting again.');
    return { code: value, code_verifier: verifier, redirect_uri };
  } finally {
    signal.removeEventListener('abort', abort);
    server.close();
    server.closeIdleConnections();
  }
}

function formatMessage(message, clean) {
  const parts = [message.payload];
  let plain = '';
  let html = '';
  while (parts.length && plain.length < BODY_LIMIT) {
    const part = parts.pop();
    if (!part || part.filename) continue;
    if (Array.isArray(part.parts)) {
      // For multipart/alternative, prefer text/plain over the HTML alternative.
      parts.push(...part.parts.slice(0, 100).reverse());
    }
    const encoded = part.body?.data;
    if (typeof encoded !== 'string') continue;
    if (part.mimeType !== 'text/plain' && part.mimeType !== 'text/html') continue;
    const decoded = Buffer.from(encoded.slice(0, BODY_LIMIT * 6), 'base64url').toString('utf8');
    if (part.mimeType === 'text/plain') plain += (plain ? '\n' : '') + decoded;
    else if (!html) html = decoded;
  }
  const headers = Array.isArray(message.payload?.headers) ? message.payload.headers : [];
  const header = (name) => clean(headers.find((item) => item?.name?.toLowerCase() === name)?.value, 500);
  return {
    id: clean(message.id, 128), threadId: clean(message.threadId, 128), subject: header('subject'),
    from: header('from'), to: header('to'), date: header('date'),
    snippet: clean(message.snippet, 500), body: clean(plain || html || message.snippet, BODY_LIMIT),
    ...(html && !plain && { bodyFormat: 'html' }),
  };
}

function createGmailApp({ file, vault, teammate, openExternal, oauth, request = (...args) => fetch(...args) }) {
  const store = createConnection({
    file, name: 'Gmail', vault, teammate, changed: CHANGED, fail,
    valid: (grant) => typeof grant.email === 'string' && grant.email.length > 0,
  });
  let connecting;
  let cached;
  let configuredClient;
  if (oauth) {
    try {
      configuredClient = desktopClient(oauth);
    } catch {
      console.warn('Invalid Gmail desktop OAuth configuration.');
    }
  }

  function status() {
    const grant = store.read();
    const info = vault.list();
    const available = !!info.available;
    const signInConfigured = !!configuredClient;
    if (!grant) return { connection: null, available, signInConfigured };
    const { id, email } = grant;
    const { teammates, available: credentialAvailable } = store.availability(grant, info);
    return { connection: { id, email, teammates, available: credentialAvailable }, available, signInConfigured };
  }

  function credentialOf(id) {
    const { secret } = vault.readSecret(id, 'gmail');
    if (typeof secret !== 'string') fail('The Gmail Vault credential is unavailable. Reconnect from Marketplace.');
    try {
      const { client, refresh } = JSON.parse(secret);
      if (typeof client.client_id === 'string' && typeof client.client_secret === 'string' && typeof refresh === 'string' && refresh) {
        return { client, refresh, secret };
      }
    } catch {}
    fail(RECONNECT);
  }

  async function json(url, options, signal) {
    try {
      const deadline = AbortSignal.timeout(15000);
      const response = await request(url, {
        ...options, redirect: 'error', signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
      });
      if (!response.ok) {
        if (response.status === 401 || url === TOKEN && response.status === 400) fail(RECONNECT);
        if (response.status === 403) fail('Google denied Gmail access. Check the Gmail API and your Google account permissions.');
        if (response.status === 404) fail('Gmail could not find that item.');
        if (response.status === 429) fail('Gmail rate limited this connection. Try again later.');
        fail('Google could not complete the Gmail request.');
      }
      return await response.json();
    } catch (err) {
      if (err instanceof GmailError) throw err;
      fail(signal?.aborted ? 'The Gmail request was cancelled.' : 'Could not reach Gmail. Try again.');
    }
  }

  async function exchange(params, signal) {
    const result = await json(TOKEN, { method: 'POST', body: new URLSearchParams(params) }, signal);
    if (typeof result?.access_token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(result.access_token)) fail(RECONNECT);
    if (result.scope && result.scope !== SCOPE) fail('Authorize Gmail with read-only access to continue.');
    return result;
  }

  function get(endpoint, token, signal) {
    return json(API + endpoint, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, signal);
  }

  async function connect(input = {}) {
    const { clientId, clientSecret, expected } = input || {};
    if (connecting) fail('Finish the current Gmail sign-in first.');
    const previous = store.read();
    if ((previous?.id ?? null) !== expected) fail(CHANGED);
    if (!vault.list().available) fail('Unlock the system keyring and reopen Conn.');
    const custom = clientId !== undefined || clientSecret !== undefined;
    const client = custom ? desktopClient({ clientId, clientSecret })
      : configuredClient ?? (previous && credentialOf(previous.credential).client);
    if (!client) fail('Google sign-in has not been configured for this build of Conn.');
    connecting = new AbortController();
    try {
      const signal = AbortSignal.any([connecting.signal, AbortSignal.timeout(180000)]);
      const authorization = await authorize(client, openExternal, signal);
      const result = await exchange({ ...client, ...authorization, grant_type: 'authorization_code' }, signal);
      if (result.scope !== SCOPE || typeof result.refresh_token !== 'string' || !result.refresh_token) fail(RECONNECT);
      const profile = await get('/profile', result.access_token, signal);
      const email = profile?.emailAddress;
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) fail('Conn could not verify the Gmail mailbox.');
      if (signal.aborted) fail('Gmail sign-in was cancelled or timed out. Try connecting again.');
      store.update(expected, (current) => {
        const saved = vault.save({
          name: `Gmail (${email.slice(0, 65)})`,
          secret: JSON.stringify({ client, refresh: result.refresh_token }),
        }, 'gmail');
        if (!saved.entry) fail(saved.error || 'Could not save the Gmail credential.');
        try {
          store.write({
            id: randomUUID(), credential: saved.entry.id, email,
            teammates: current?.email.toLowerCase() === email.toLowerCase() ? current.teammates : [],
          });
        } catch (err) {
          vault.remove(saved.entry.id);
          throw err;
        }
        if (current) vault.remove(current.credential);
        cached = undefined;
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
      vault.remove(grant.credential);
      cached = undefined;
    });
    return status();
  }

  function setAccess(input) {
    store.setAccess(input);
    return status();
  }

  async function run(teammateId, grantId, args, signal) {
    const grant = store.read();
    const checkAccess = () => {
      if (!grantId || store.grantFor(teammateId) !== grantId) fail(DENIED);
    };
    if (!grant || grant.id !== grantId) fail(DENIED);
    checkAccess();
    const { kind, id, query, pageToken } = args || {};
    if (!KINDS.includes(kind) || (id !== undefined && (typeof id !== 'string' || !ITEM_ID.test(id) || query !== undefined || pageToken !== undefined))
      || (query !== undefined && (typeof query !== 'string' || query.length > MAX_QUERY))
      || (pageToken !== undefined && (typeof pageToken !== 'string' || pageToken.length > MAX_PAGE_TOKEN))) {
      fail('Choose messages or threads, with either an item ID or a search and page token.');
    }
    const { client, refresh, secret } = credentialOf(grant.credential);
    const checkCredential = () => {
      checkAccess();
      if (vault.readSecret(grant.credential, 'gmail').secret !== secret) fail(RECONNECT);
    };
    let token;
    if (cached?.credential === grant.credential && cached.secret === secret && cached.expires > Date.now()) {
      token = cached.token;
    } else {
      const result = await exchange({ ...client, refresh_token: refresh, grant_type: 'refresh_token' }, signal);
      checkCredential();
      token = result.access_token;
      cached = { credential: grant.credential, secret, token, expires: Date.now() + Math.max(0, result.expires_in - 60) * 1000 };
    }
    const params = new URLSearchParams(id ? { format: 'full' } : { maxResults: PAGE_SIZE });
    if (query) params.set('q', query);
    if (pageToken) params.set('pageToken', pageToken);
    const data = await get(`/${kind}${id ? '/' + id : ''}?${params}`, token, signal);
    checkCredential();
    const clean = (value, limit) => typeof value === 'string'
      ? value.replaceAll(token, '[redacted]').replaceAll(refresh, '[redacted]').replaceAll(client.client_secret, '[redacted]').slice(0, limit) : '';
    if (id) {
      if (data?.id !== id) fail('Gmail did not return the requested item.');
      if (kind === 'messages') return JSON.stringify({ message: formatMessage(data, clean) });
      if (!Array.isArray(data.messages)) fail('Gmail did not return the requested thread.');
      return JSON.stringify({
        thread: { id: clean(data.id, 128), messages: data.messages.slice(-THREAD_LIMIT).map((message) => formatMessage(message, clean)),
          omittedMessages: Math.max(0, data.messages.length - THREAD_LIMIT) },
      });
    }
    const items = data?.[kind] ?? [];
    if (!data || !Array.isArray(items)) fail('Gmail did not return a list.');
    return JSON.stringify({
      items: items.filter((item) => typeof item?.id === 'string' && ITEM_ID.test(item.id)).slice(0, PAGE_SIZE).map((item) => ({
        id: clean(item.id, 128), ...(item.threadId && { threadId: clean(item.threadId, 128) }),
        ...(item.snippet && { snippet: clean(item.snippet, 500) }),
      })),
      nextPageToken: clean(data.nextPageToken, MAX_PAGE_TOKEN) || null,
    });
  }

  return { status, connect, cancelConnect, disconnect, setAccess, grantFor: store.grantFor, run };
}

function registerGmailIpc(ipcMain, gmail, getContents, rendererUrl) {
  registerAppIpc(ipcMain, gmail, getContents, rendererUrl, 'gmail', 'Gmail', GmailError);
}

module.exports = { createGmailApp, registerGmailIpc, DENIED };
