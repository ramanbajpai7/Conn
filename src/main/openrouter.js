'use strict';
const { localRenderer } = require('./vault');

/* An OpenRouter key, kept in the vault and handed to OpenCode.

   Conn has no agent loop of its own, so OpenRouter's models run through
   OpenCode, which lists them (as openrouter/<vendor>/<model>) once
   OPENROUTER_API_KEY is in its environment. The key lives in the vault as an
   entry owned by 'openrouter', so it shows in Settings > Vault where it can
   be deleted, but never in settings.json, and only this module reads it. */
const APP = 'openrouter';
const NAME = 'OpenRouter API key';

function createOpenRouter({ vault }) {
  const entry = () => (vault.list().entries || []).find((e) => e.app === APP && !e.unreadable) || null;

  function status() {
    const listed = vault.list();
    if (listed.error) return { error: listed.error };
    return { available: !!listed.available, saved: !!entry() };
  }

  function save(input) {
    const key = typeof input === 'string' ? input.trim() : '';
    if (!key || /\s/.test(key)) return { error: 'Paste the key on its own, with no spaces.' };
    const was = entry();
    const saved = vault.save({ ...(was && { id: was.id }), name: NAME, secret: key }, APP);
    return saved.error ? { error: saved.error } : status();
  }

  function remove() {
    const was = entry();
    if (was) {
      const gone = vault.remove(was.id);
      if (gone.error) return { error: gone.error };
    }
    return status();
  }

  // What OpenCode's probe and sessions add to their environment. Empty while
  // no key is saved or the keyring is locked, so OpenCode runs as it would
  // without Conn.
  function env() {
    const was = entry();
    if (!was) return {};
    const { secret } = vault.readSecret(was.id, APP);
    return secret ? { OPENROUTER_API_KEY: secret } : {};
  }

  return { status, save, remove, env };
}

function registerOpenRouterIpc(ipcMain, openrouter, getContents, rendererUrl, changed) {
  const handle = (name, action) => ipcMain.handle(`openrouter:${name}`, async (event, input) => {
    if (!localRenderer(event, getContents(), rendererUrl)) {
      return { error: 'The OpenRouter key can only be set in Conn Settings.' };
    }
    const result = action(input);
    // A saved or removed key changes what OpenCode lists, so it lists again
    // before the answer goes back and the Settings page shows the new list.
    if (name !== 'status' && !result.error) await changed().catch(() => {});
    return result;
  });
  handle('status', openrouter.status);
  handle('save', openrouter.save);
  handle('remove', openrouter.remove);
}

module.exports = { createOpenRouter, registerOpenRouterIpc };
