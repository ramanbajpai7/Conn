'use strict';
/* Who used which Conn skill and when (phase 6, spec section 11.2), in
   skill-usage.json in the data dir. A use is seen by main, in any chat of a
   teammate, whether or not its history is kept:
   - read_skill answered with a skill's SKILL.md (not one of its files): `read`
   - Claude's Skill tool loading conn-skills:<name>: `loaded`
   - a message sent with /<name> from the composer's menu: `asked`

   Counted from the tool calls, not the CLI's skill machinery, so it carries
   on when bot mode (phase 8) takes the CLI's own skills away. */
const fs = require('fs');
const path = require('path');

const S = require('../../shared/conn-skill');
const { jsonStore, SKIP } = require('./store');

const KINDS = new Set(['read', 'loaded', 'asked']);
const ORIGINS = new Set(['person', 'teammate', 'routine']);

function createUsage({ file, lockFile, now = Date.now }) {
  const store = jsonStore({
    file,
    lockFile,
    blank: () => ({ v: 1, uses: {}, backfilled: false }),
    normalize: (d) => S.mergeUsage(d, {}),
    merge: (fresh, mine) => S.mergeUsage(fresh, mine),
  });

  function record({ name, teammate, chat = null, item = null, kind = 'read', origin = 'person', at = now() } = {}) {
    if (!S.validName(name) || !/^tm_[a-z0-9]{6,32}$/.test(teammate || '')) return;
    store.save((st) => {
      const u = (st.uses[name] ||= { count: 0, byTeammate: {}, recent: [] });
      u.count += 1;
      u.byTeammate[teammate] = (u.byTeammate[teammate] || 0) + 1;
      u.recent.push({
        teammate, at,
        chat: typeof chat === 'string' ? chat.slice(0, 300) : null,
        item: typeof item === 'string' ? item.slice(0, 200) : null,
        kind: KINDS.has(kind) ? kind : 'read',
        origin: ORIGINS.has(origin) ? origin : 'person',
      });
      if (u.recent.length > S.LIMITS.recent) u.recent = u.recent.slice(-S.LIMITS.recent);
    });
  }

  const all = () => store.load().uses;
  const of = (name) => all()[name] || { count: 0, byTeammate: {}, recent: [] };

  // What a row shows: how many times, when last, by how many teammates.
  function brief(u) {
    if (!u) return { count: 0, at: 0, teammates: 0 };
    const last = u.recent[u.recent.length - 1];
    return { count: u.count || 0, at: last?.at || 0, teammates: Object.keys(u.byTeammate || {}).length, byTeammate: u.byTeammate || {} };
  }

  // name -> uses by this teammate in the last `days`, for the index order.
  function recentBy(teammate, days = S.LIMITS.usedDays) {
    const since = now() - days * S.DAY;
    const out = {};
    for (const [name, u] of Object.entries(all())) {
      const n = (u.recent || []).filter((r) => r.teammate === teammate && r.at >= since).length;
      if (n) out[name] = n;
    }
    return out;
  }

  // A skill renamed keeps its uses; one deleted for good loses them.
  function rename(from, to) {
    store.save((st) => {
      if (!st.uses[from]) return SKIP;
      st.uses[to] = st.uses[from];
      delete st.uses[from];
      return null;
    });
  }
  function forget(name) {
    store.save((st) => {
      if (!st.uses[name]) return SKIP;
      delete st.uses[name];
      return null;
    });
  }

  /* Once, on the first start of this build: the recall mirror
     (teammates/<id>/history/chats/*.jsonl) is read for the read_skill calls
     and Claude Skill loads phase 5 made, so the uses before this phase are
     not lost. Phase 5 names map through `aliasOf` (migration's renames). */
  function backfill({ teammatesRoot, aliasOf = (n) => n, known = () => true } = {}) {
    if (store.load().backfilled) return 0;
    const found = [];
    let mates = [];
    try { mates = fs.readdirSync(teammatesRoot).filter((d) => /^tm_[a-z0-9]{6,32}$/.test(d)); } catch {}
    for (const tm of mates) {
      const chats = path.join(teammatesRoot, tm, 'history', 'chats');
      let files = [];
      try { files = fs.readdirSync(chats).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
      for (const f of files) {
        let text = '';
        try { text = fs.readFileSync(path.join(chats, f), 'utf8'); } catch { continue; }
        for (const line of text.split('\n')) {
          if (!line.includes('skill')) continue;
          let r;
          try { r = JSON.parse(line); } catch { continue; }
          if (r?.role !== 'tool' || !r.tool) continue;
          let input = {};
          try { input = typeof r.tool.input === 'string' ? JSON.parse(r.tool.input) : r.tool.input || {}; } catch {}
          const toolName = String(r.tool.name || '');
          let name = null;
          let kind = 'read';
          if (/(?:^|__|-|_)read_skill$/.test(toolName)) name = input?.name;
          else if (toolName === 'Skill') {
            const m = /^conn-(?:teammate-[a-z0-9-]+|skills):([a-z0-9-]+)$/.exec(String(input?.skill || ''));
            if (m) { name = m[1]; kind = 'loaded'; }
          }
          if (!name) continue;
          const mapped = aliasOf(String(name), tm);
          if (!mapped || !known(mapped)) continue;
          found.push({
            name: mapped, teammate: tm, chat: typeof r.chat === 'string' ? r.chat : null, item: typeof r.item === 'string' ? r.item : null,
            kind, origin: 'person', at: Number(r.at) || now(),
          });
        }
      }
    }
    store.save((st) => {
      for (const u of found) {
        const e = (st.uses[u.name] ||= { count: 0, byTeammate: {}, recent: [] });
        e.count += 1;
        e.byTeammate[u.teammate] = (e.byTeammate[u.teammate] || 0) + 1;
        e.recent.push(u);
      }
      for (const e of Object.values(st.uses)) e.recent = e.recent.sort((a, b) => a.at - b.at).slice(-S.LIMITS.recent);
      st.backfilled = true;
    });
    return found.length;
  }

  return { record, of, brief, all, recentBy, rename, forget, backfill, load: store.load };
}

module.exports = { createUsage };
