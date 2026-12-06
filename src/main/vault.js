'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const LOCKED = 'Secure storage is unavailable. Unlock or enable your system keyring and reopen Conn.';
const MISSING = 'This credential no longer exists.';

function createVault(dir, safeStorage, platform = process.platform) {
  function available() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (platform !== 'linux') return true;
      const backend = safeStorage.getSelectedStorageBackend();
      return !!backend && backend !== 'basic_text' && backend !== 'unknown';
    } catch {
      return false;
    }
  }

  function checkDir(folder) {
    if (!fs.lstatSync(folder).isDirectory()) throw new Error('Expected a vault directory.');
  }

  function read(folder) {
    checkDir(folder);
    const file = path.join(folder, 'credential.json');
    if (!fs.lstatSync(file).isFile()) throw new Error('Expected a credential file.');
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof record?.name !== 'string' || typeof record?.sealed !== 'string' || !record.sealed) {
      throw new Error('Invalid credential file.');
    }
    return record;
  }

  function write(folder, record) {
    const temporary = path.join(folder, `.write-${randomUUID()}`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, path.join(folder, 'credential.json'));
    } finally {
      try { fs.unlinkSync(temporary); } catch {}
    }
  }

  function list() {
    const entries = [];
    try {
      checkDir(dir);
      for (const folder of fs.readdirSync(dir, { withFileTypes: true })) {
        const id = folder.name;
        if (!folder.isDirectory() || !ID.test(id)) continue;
        try {
          const { name, app } = read(path.join(dir, id));
          entries.push({ id, name, ...(app && { app }) });
        } catch (err) {
          if (err.code !== 'ENOENT') entries.push({ id, name: 'Unreadable credential', unreadable: true });
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') return { error: 'Could not open the vault.' };
    }
    entries.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { available: available(), entries };
  }

  function save(input, app) {
    const { id, name, secret } = input || {};
    const replacing = id !== undefined;
    if (replacing && (typeof id !== 'string' || !ID.test(id))) return { error: MISSING };
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)) {
      return { error: 'Enter a name of up to 80 characters on one line.' };
    }
    if (typeof secret !== 'string' || !secret.length || Buffer.byteLength(secret, 'utf8') > 16384) {
      return { error: 'Enter a credential value of up to 16 KiB.' };
    }
    if (!available()) return { error: LOCKED };

    const entry = { id: id ?? randomUUID(), name: label, ...(app && { app }) };
    const folder = path.join(dir, entry.id);
    let temporary;
    try {
      if (replacing) {
        checkDir(dir);
        checkDir(folder);
        if (read(folder).app !== app) return { error: 'Manage this credential from Marketplace.' };
      } else {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        checkDir(dir);
        temporary = fs.mkdtempSync(path.join(dir, '.new-'));
      }
      const sealed = safeStorage.encryptString(secret).toString('base64');
      write(temporary || folder, { name: label, sealed, ...(app && { app }) });
      if (temporary) fs.renameSync(temporary, folder);
      return { entry };
    } catch (err) {
      return { error: replacing && err.code === 'ENOENT' ? MISSING : 'Could not save the credential.' };
    } finally {
      if (temporary) {
        try { fs.rmSync(temporary, { recursive: true, force: true }); } catch {}
      }
    }
  }

  function remove(id) {
    if (typeof id !== 'string' || !ID.test(id)) return { error: MISSING };
    const deleted = path.join(dir, `.deleted-${randomUUID()}`);
    try {
      checkDir(dir);
      fs.renameSync(path.join(dir, id), deleted);
    } catch (err) {
      return { error: err.code === 'ENOENT' ? MISSING : 'Could not delete the credential.' };
    }
    try { fs.rmSync(deleted, { recursive: true, force: true }); } catch {}
    return { ok: true };
  }

  // Integration code can resolve one saved value when needed. No IPC calls this.
  function readSecret(id, app) {
    if (typeof id !== 'string' || !ID.test(id)) return { error: MISSING };
    if (!available()) return { error: LOCKED };
    try {
      checkDir(dir);
      const { sealed, app: owner } = read(path.join(dir, id));
      if (owner !== app) return { error: MISSING };
      return { secret: safeStorage.decryptString(Buffer.from(sealed, 'base64')) };
    } catch (err) {
      return { error: err.code === 'ENOENT' ? MISSING : 'Could not unlock the credential.' };
    }
  }

  return { list, save, remove, readSecret };
}

function localRenderer(event, contents, rendererUrl) {
  const frame = event.senderFrame;
  return !!contents && !contents.isDestroyed() && event.sender === contents
    && !!frame && frame === contents.mainFrame && frame.url === rendererUrl;
}

function registerVaultIpc(ipcMain, vault, getContents, rendererUrl) {
  const handle = (name, action) => ipcMain.handle(`vault:${name}`, (event, input) => {
    if (!localRenderer(event, getContents(), rendererUrl)) {
      return { error: 'The vault is only available in Conn Settings.' };
    }
    return action(input);
  });
  handle('list', vault.list);
  handle('save', vault.save);
  handle('remove', vault.remove);
}

module.exports = { createVault, registerVaultIpc, localRenderer };
