import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vaultModule from '../src/main/vault.js';

const { createVault, registerVaultIpc } = vaultModule;

function fixture(t, platform = 'linux') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-vault-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const key = randomBytes(32);
  const dir = path.join(root, 'vault');
  const storage = {
    backend: 'gnome_libsecret',
    ready: true,
    isEncryptionAvailable() { return this.ready; },
    getSelectedStorageBackend() { return this.backend; },
    encryptString(value) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      return Buffer.concat([nonce, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    },
    decryptString(bytes) {
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8');
    },
  };
  return { dir, storage, vault: createVault(dir, storage, platform) };
}

test('save, replace, persist, and delete without exposing values in metadata', (t) => {
  const { dir, storage, vault } = fixture(t);
  const original = '  dummy-private-value  ';
  assert.deepEqual(vault.list(), { available: true, entries: [] });
  const { entry } = vault.save({ name: ' Work token ', secret: original });
  assert.equal(entry.name, 'Work token');
  assert.deepEqual(Object.keys(entry).sort(), ['id', 'name']);
  assert.deepEqual(vault.list().entries, [entry]);
  const record = path.join(dir, entry.id, 'credential.json');
  assert.ok(!fs.readFileSync(record, 'utf8').includes(original.trim()));
  if (process.platform !== 'win32') assert.equal(fs.statSync(record).mode & 0o777, 0o600);
  const reopened = createVault(dir, storage, 'linux');
  assert.deepEqual(reopened.readSecret(entry.id), { secret: original });
  const replacement = reopened.save({ id: entry.id, name: entry.name, secret: 'another-dummy-value' });
  assert.deepEqual(replacement.entry, entry);
  assert.deepEqual(vault.readSecret(entry.id), { secret: 'another-dummy-value' });
  assert.deepEqual(vault.remove(entry.id), { ok: true });
  assert.ok(!fs.existsSync(record));
  assert.deepEqual(reopened.list().entries, []);
  assert.ok(reopened.readSecret(entry.id).error);
});

test('basic text, unavailable keys, and invalid requests cannot store credentials', (t) => {
  const { dir, storage, vault } = fixture(t);
  const input = { name: 'Token', secret: 'dummy' };
  storage.backend = 'basic_text';
  assert.equal(vault.list().available, false);
  assert.ok(vault.save(input).error);
  assert.equal(fs.existsSync(dir), false);
  storage.backend = 'gnome_libsecret';
  assert.ok(vault.save({ ...input, id: '../../outside' }).error);
  assert.ok(vault.save({ ...input, name: 'one\ntwo' }).error);
  assert.ok(vault.save({ ...input, secret: '🔥'.repeat(4097) }).error);
  const { entry } = vault.save(input);
  storage.ready = false;
  assert.deepEqual(vault.list(), { available: false, entries: [entry] });
  assert.ok(vault.readSecret(entry.id).error);
  assert.ok(vault.save({ ...input, id: entry.id, secret: 'second' }).error);
  storage.ready = true;
  assert.deepEqual(vault.readSecret(entry.id), { secret: 'dummy' });
});

test('encryption failure preserves the old entry; a concurrent deletion wins over replacement', (t) => {
  const { dir, storage, vault } = fixture(t);
  const { entry } = vault.save({ name: 'Token', secret: 'dummy' });
  const encrypt = storage.encryptString.bind(storage);
  storage.encryptString = () => { throw new Error('arbitrary sensitive backend detail'); };
  const failed = vault.save({ ...entry, secret: 'replacement' });
  assert.deepEqual(failed, { error: 'Could not save the credential.' });
  assert.deepEqual(vault.readSecret(entry.id), { secret: 'dummy' });
  storage.encryptString = (value) => {
    assert.deepEqual(createVault(dir, storage, 'linux').remove(entry.id), { ok: true });
    return encrypt(value);
  };
  assert.ok(vault.save({ ...entry, secret: 'replacement' }).error);
  assert.deepEqual(vault.list().entries, []);
});

test('IPC allows metadata and mutations only from the main local frame', (t) => {
  const { vault } = fixture(t);
  const url = 'file:///conn/index.html';
  const frame = { url };
  const contents = { mainFrame: frame, isDestroyed: () => false };
  const handles = new Map();
  registerVaultIpc({ handle: handles.set.bind(handles) }, vault, () => contents, url);
  assert.deepEqual([...handles.keys()], ['vault:list', 'vault:save', 'vault:remove']);
  const sender = { sender: contents, senderFrame: frame };
  const { entry } = handles.get('vault:save')(sender, { name: 'Test', secret: 'dummy' });
  assert.deepEqual(handles.get('vault:list')(sender).entries, [entry]);
  assert.ok(handles.get('vault:remove')({ ...sender, senderFrame: { url } }, entry.id).error);
  assert.ok(handles.get('vault:list')({ ...sender, sender: {} }).error);
  frame.url = 'https://example.invalid';
  assert.ok(handles.get('vault:list')(sender).error);
  assert.deepEqual(vault.list().entries, [entry]);
});
