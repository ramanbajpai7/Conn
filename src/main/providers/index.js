'use strict';

const PROVIDER_IDS = ['claude', 'cursor', 'grok', 'opencode', 'codex', 'copilot'];
const isProviderId = (id) => PROVIDER_IDS.includes(id);

function createRegistry({ cacheDir, settings, openrouterEnv }) {
  const ctx = { cacheDir, settings, openrouterEnv };
  const rows = [
    require('./claude').create(ctx),
    require('./cursor').create(ctx),
    require('./grok').create(ctx),
    require('./opencode').create(ctx),
    require('./codex').create(ctx),
    require('./copilot').create(ctx),
  ];
  for (const row of rows) {
    const bin = settings?.get?.(row.settingsKey)?.binary;
    if (bin) row.preferBinary(bin);
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    ids: rows.map((r) => r.id),
    all: () => rows,
    get: (id) => byId.get(id) || null,
    has: (id) => byId.has(id),
  };
}

module.exports = { createRegistry, isProviderId, PROVIDER_IDS };
