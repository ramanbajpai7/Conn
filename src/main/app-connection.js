'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID, timingSafeEqual } = require('crypto');
const { localRenderer } = require('./vault');
const { takeLock, releaseLock } = require('./file-lock');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function capabilityMatches(expected, sent) {
  return typeof expected === 'string' && typeof sent === 'string' && /^[a-f0-9]{64}$/.test(expected) && /^[a-f0-9]{64}$/.test(sent)
    && timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sent, 'hex'));
}

function createConnection({ file, name, vault, teammate, valid, fail, changed }) {
  const loadError = `Conn could not read the ${name} connection.`;

  function read() {
    try {
      const grant = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!UUID.test(grant?.id) || !UUID.test(grant?.credential)
        || !Array.isArray(grant.teammates) || grant.teammates.some((id) => typeof id !== 'string')
        || !valid(grant)) fail(loadError);
      return grant;
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      fail(loadError);
    }
  }

  function write(grant) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(grant), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, file);
    } finally {
      try { fs.unlinkSync(temp); } catch {}
    }
  }

  function update(expected, change) {
    const lock = `${file}.lock`;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (!takeLock(lock, { pid: process.pid })) fail(`Another Conn window is updating ${name}. Try again.`);
    try {
      const grant = read();
      if ((grant?.id ?? null) !== expected) fail(changed);
      change(grant);
    } finally {
      releaseLock(lock);
    }
  }

  function setAccess({ expected, teammate: id, allow } = {}) {
    if (typeof id !== 'string' || !teammate(id) || typeof allow !== 'boolean') fail('Choose a current teammate.');
    update(expected, (grant) => {
      if (!grant) fail(changed);
      const teammates = new Set(grant.teammates.filter((name) => teammate(name)));
      if (allow) teammates.add(id);
      else teammates.delete(id);
      write({ ...grant, teammates: [...teammates] });
    });
  }

  function remove() {
    fs.unlinkSync(file);
  }

  function disconnect(expected, after) {
    update(expected, (grant) => {
      if (!grant) return;
      remove();
      after(grant);
    });
  }

  function grantFor(id) {
    try {
      const grant = read();
      return id && grant?.teammates.includes(id) && teammate(id) ? grant.id : null;
    } catch {
      return null;
    }
  }

  function availability(grant, info = vault.list()) {
    const credential = info.entries?.find((entry) => entry.id === grant.credential && !entry.unreadable);
    return {
      teammates: grant.teammates.filter((id) => teammate(id)),
      credentialName: credential?.name,
      available: !!(credential && info.available),
    };
  }

  return { read, write, update, grantFor, setAccess, disconnect, availability };
}

function registerAppIpc(ipcMain, app, getContents, rendererUrl, id, name, ErrorType) {
  const handle = (operation, action) => ipcMain.handle(`${id}-app:${operation}`, async (event, input) => {
    if (!localRenderer(event, getContents(), rendererUrl)) return { error: 'Open Marketplace in the Conn window.' };
    try {
      return await action(input, event.sender);
    } catch (err) {
      return { error: err instanceof ErrorType ? err.message : `Could not update the ${name} connection.` };
    }
  });
  handle('status', app.status);
  handle('connect', (input, sender) => app.connect(input, (progress) => {
    if (!sender.isDestroyed()) sender.send(`${id}-app:connect-progress`, progress);
  }));
  if (app.cancelConnect) handle('cancel-connect', app.cancelConnect);
  handle('disconnect', app.disconnect);
  handle('set-access', app.setAccess);
}

module.exports = { UUID, capabilityMatches, createConnection, registerAppIpc };
