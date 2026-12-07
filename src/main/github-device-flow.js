'use strict';

const { setTimeout: delay } = require('node:timers/promises');

const DEVICE = 'https://github.com/login/device';
const TOKEN = 'https://github.com/login/oauth/access_token';
const RECONNECT = 'GitHub sign-in expired or was revoked. Reconnect from Marketplace.';

function createDeviceFlow({ clientId, request, openExternal, fail, wait = delay }) {
  async function post(url, params, signal) {
    const timeout = AbortSignal.timeout(15000);
    try {
      const response = await request(url, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams({ client_id: clientId, ...params }),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const body = await response.json();
      if (response.ok || typeof body?.error === 'string') return body;
    } catch {
      if (signal?.aborted) fail('GitHub sign-in was cancelled.');
      fail('Could not reach GitHub for sign-in. Try again.');
    }
    fail('GitHub could not complete sign-in. Try again.');
  }

  function tokens(body) {
    if (!/^ghu_[A-Za-z0-9_]{10,500}$/.test(body?.access_token) ||
        !/^ghr_[A-Za-z0-9_]{10,500}$/.test(body?.refresh_token) ||
        !Number.isInteger(body?.expires_in) || body.expires_in < 1 || body.expires_in > 86400) fail(RECONNECT);
    return {
      clientId, token: body.access_token, refresh: body.refresh_token,
      expiresAt: Date.now() + body.expires_in * 1000,
    };
  }

  async function authorize(signal, onCode) {
    const device = await post(DEVICE + '/code', { scope: 'offline_access' }, signal);
    if (!/^[a-z0-9_-]{20,200}$/i.test(device?.device_code) ||
        !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(device?.user_code) ||
        !Number.isInteger(device?.expires_in) || device.expires_in < 1 || device.expires_in > 1800) {
      fail('Could not start GitHub sign-in. Check that device flow is enabled for the Conn GitHub App.');
    }
    const expiresAt = Date.now() + device.expires_in * 1000;
    let interval = Number.isInteger(device.interval) && device.interval > 0 ? device.interval : 5;
    if (signal.aborted) fail('GitHub sign-in was cancelled.');
    onCode({ code: device.user_code });
    try {
      await openExternal(DEVICE);
    } catch {
      fail('Could not open GitHub in your browser. Try signing in again.');
    }
    while (Date.now() + interval * 1000 < expiresAt) {
      try {
        await wait(interval * 1000, undefined, { signal });
      } catch {
        fail('GitHub sign-in was cancelled.');
      }
      const result = await post(TOKEN, {
        device_code: device.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }, signal);
      if (result?.error === 'authorization_pending') continue;
      if (result?.error === 'slow_down') {
        interval = Math.max(interval + 5, Number.isInteger(result.interval) ? result.interval : 0);
        continue;
      }
      if (result?.error === 'expired_token' || result?.error === 'token_expired') break;
      if (result?.error === 'access_denied') fail('GitHub sign-in was declined.');
      return tokens(result);
    }
    fail('The GitHub sign-in code expired. Try again for a new code.');
  }

  async function refresh(refreshToken) {
    return tokens(await post(TOKEN, { grant_type: 'refresh_token', refresh_token: refreshToken }));
  }

  return { authorize, refresh };
}

module.exports = { createDeviceFlow, RECONNECT };
