'use strict';
// What every chat has spent, kept across restarts for the Usage page. Each chat
// is one entry replaced whole with the totals its meter shows, so recording the
// same numbers twice changes nothing and two windows never write the same key.
// Totals across chats are summed when read, not kept.
//
// Phase 5b adds who spent it: an entry carries the chat's teammate and its
// source (chat, review or compact). Review passes are recorded by main under
// review:<teammate>:<day>, added to rather than replaced, since each pass is
// its own query. A daily rollup per teammate (teammate-usage.json, 400 days)
// keeps the Profile's and the Usage page's ranges beyond the ledger's 30.
const fs = require('fs');
const path = require('path');
const { dayOf } = require('./usage-history');
const { spend } = require('../shared/usage');

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const ROLLUP_DAYS = 400;
const COUNTS = ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens', 'costUSD'];
const SOURCES = new Set(['chat', 'review', 'compact']);

const zero = () => Object.fromEntries(COUNTS.map((k) => [k, 0]));
const cleanModels = (models) => {
  const clean = {};
  for (const [model, m] of Object.entries(models || {})) clean[model] = Object.fromEntries(COUNTS.map((k) => [k, Number(m?.[k]) || 0]));
  return clean;
};

function createUsageLedger(dir) {
  const file = path.join(dir, 'usage.json');
  const rollFile = path.join(dir, 'teammate-usage.json');
  let chats = {};
  let roll = {};
  try { chats = JSON.parse(fs.readFileSync(file, 'utf8')).chats || {}; } catch {}
  try { roll = JSON.parse(fs.readFileSync(rollFile, 'utf8')).teammates || {}; } catch {}

  let timer = null;
  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ chats }));
      fs.renameSync(`${file}.tmp`, file);
      fs.writeFileSync(`${rollFile}.tmp`, JSON.stringify({ teammates: roll }), { mode: 0o600 });
      fs.renameSync(`${rollFile}.tmp`, rollFile);
    } catch {}
  }
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  };

  /* What changed between two totals of one chat, added to today's rollup of
     its teammate. A chat's totals only grow, so the difference is what was
     spent since the last record; a total that went down started over. */
  function rollup(teammate, source, before, after) {
    if (!teammate) return;
    const a = spend(after);
    const b = spend(before || {});
    let cost = (a.cost || 0) - (b.cost || 0);
    let tokens = a.tokens - b.tokens;
    if (tokens < 0 || cost < 0) { cost = a.cost || 0; tokens = a.tokens; }
    if (!tokens && !cost) return;
    const day = dayOf(Date.now());
    const into = ((roll[teammate] ||= {})[day] ||= { cost: 0, tokens: 0, reviewCost: 0, reviewTokens: 0, compactTokens: 0, priced: false });
    if (source === 'review') { into.reviewCost += cost; into.reviewTokens += tokens; }
    if (source === 'compact') into.compactTokens += tokens;
    else { into.cost += cost; into.tokens += tokens; }
    if (a.cost != null) into.priced = true;
    const cutoff = dayOf(Date.now() - ROLLUP_DAYS * 24 * 60 * 60 * 1000);
    for (const d of Object.keys(roll[teammate])) if (d < cutoff) delete roll[teammate][d];
  }

  function record(chat, provider, models, { teammate = null, source = 'chat' } = {}) {
    if (!chat || !models || typeof models !== 'object') return;
    const clean = cleanModels(models);
    const had = chats[chat];
    const src = SOURCES.has(source) ? source : 'chat';
    const mate = teammate || had?.teammate || null;
    rollup(mate, src, had?.models, clean);
    chats[chat] = { provider: provider || 'claude', at: Date.now(), models: clean, ...(mate && { teammate: mate }), source: src };
    const cutoff = Date.now() - KEEP_MS;
    for (const [k, e] of Object.entries(chats)) if (e.at < cutoff) delete chats[k];
    save();
  }

  /* One more run's spend, added to an entry rather than replacing it: a
     review pass, or a compaction recorded apart from its chat. */
  function add(key, provider, models, { teammate = null, source = 'review' } = {}) {
    if (!key || !models || typeof models !== 'object') return;
    const clean = cleanModels(models);
    const had = chats[key];
    const sum = { ...(had?.models || {}) };
    for (const [model, m] of Object.entries(clean)) {
      const into = (sum[model] ||= zero());
      for (const k of COUNTS) into[k] += m[k] || 0;
    }
    rollup(teammate, source, {}, clean);
    chats[key] = { provider: provider || 'claude', at: Date.now(), models: sum, ...(teammate && { teammate }), source };
    save();
  }

  // provider -> { byDay: {day: {model: counts}} }, the shape the transcripts
  // give the Usage page, so a CLI with no transcripts of its own draws the same.
  // A chat is filed under the day it last spent anything.
  function summary() {
    const providers = {};
    for (const e of Object.values(chats)) {
      if (e.source === 'compact') continue;
      const day = (providers[e.provider] ||= { byDay: {}, byProject: {} }).byDay[dayOf(e.at)] ||= {};
      for (const [model, m] of Object.entries(e.models)) {
        const into = (day[model] ||= zero());
        for (const k of COUNTS) into[k] += m[k] || 0;
      }
    }
    return providers;
  }

  /* teammate -> { cost, tokens, reviewCost, reviewTokens, priced } over the
     last `days` days, from the daily rollup. */
  function byTeammate({ days = 30 } = {}) {
    const since = dayOf(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
    const out = {};
    for (const [mate, byDay] of Object.entries(roll)) {
      const t = { cost: 0, tokens: 0, reviewCost: 0, reviewTokens: 0, compactTokens: 0, priced: false };
      for (const [day, v] of Object.entries(byDay)) {
        if (day < since) continue;
        t.cost += v.cost || 0;
        t.tokens += v.tokens || 0;
        t.reviewCost += v.reviewCost || 0;
        t.reviewTokens += v.reviewTokens || 0;
        t.compactTokens += v.compactTokens || 0;
        if (v.priced) t.priced = true;
      }
      out[mate] = t;
    }
    return out;
  }

  const entry = (key) => chats[key] || null;

  return { record, add, summary, byTeammate, entry, flush };
}

module.exports = { createUsageLedger };
