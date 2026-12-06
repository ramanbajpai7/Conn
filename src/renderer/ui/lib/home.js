/* What Home draws, as plain functions over plain rows so a check under plain
   node can hold them (scripts/home-check.mjs): how far off a run is, the next
   few runs across the team, and what the team finished lately. The stores
   (shell/teammate-status.js and the routines store) hand these their rows. */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* "in 12 min", "in 1 h 20 min", "in 5 h", "in 2 days": how far off a time is,
   to the minute, which is as often as the scheduler's clock is read. */
export function countdown(ms, now) {
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return '';
  const d = ms - now;
  if (d <= 0) return 'now';
  if (d < MINUTE) return 'in under a minute';
  if (d < HOUR) return `in ${Math.round(d / MINUTE)} min`;
  if (d < 3 * HOUR) {
    const h = Math.floor(d / HOUR);
    const m = Math.round((d - h * HOUR) / MINUTE);
    return m ? `in ${h} h ${m} min` : `in ${h} h`;
  }
  if (d < DAY) return `in ${Math.round(d / HOUR)} h`;
  const days = Math.round(d / DAY);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/* What comes next across the team: each routine that is on, once, at its
   next run, soonest first, at most `n`. One row a routine, not the next `n`
   runs, or a daily routine fills the list and a weekly one never shows. The
   scheduler's own list gives the run (and whether it is skipped, so the skip
   can be taken back where it was made); a routine whose next run is past
   that list's end falls back to its own next time. */
export function comingUp(data, n = 5) {
  if (!data) return [];
  const out = [];
  for (const r of (data.routines || []).filter((x) => x.on)) {
    const run = (data.upcoming || []).find((u) => u.routine === r.id);
    const at = run ? run.at : Date.parse(r.next?.[0] || '') || Number(r.next?.[0]) || 0;
    if (!at) continue;
    out.push({ ...(run || { routine: r.id, at }), name: r.name, teammate: r.teammate });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, n);
}

const RUN_ENDED = new Set(['done', 'failed', 'stopped']);

/**
 * What the team finished lately, newest first: the last reply of each of its
 * chats that is not mid-turn or waiting, and routine runs that ended. A
 * routine run's chat already says its result as the run, so the chat's own
 * entry gives way to the run unless something was said there after it.
 *
 * @param {{ chats: object[], runs: object[] }} rows
 *   chats: { teammate, key, id, at, reply, title, busy, waiting }
 *   runs: the routines ledger's entries
 */
export function recentlyDone({ chats = [], runs = [] } = {}, limit = 8) {
  const ended = runs
    .filter((r) => RUN_ENDED.has(r.state) && r.teammate)
    .map((r) => ({
      kind: 'run', id: `run:${r.id}`, teammate: r.teammate, at: r.endedAt || r.startedAt || r.at || 0,
      title: r.name || 'Routine', line: r.reply || '', state: r.state, run: r,
    }));
  const runAt = new Map();
  for (const e of ended) {
    for (const k of [e.run.chat, e.run.session]) if (k && (runAt.get(k) || 0) < e.at) runAt.set(k, e.at);
  }
  const turns = chats
    .filter((c) => c.teammate && c.at > 0 && !c.busy && !c.waiting && (c.reply || c.title))
    .filter((c) => !(Math.max(runAt.get(c.key) || 0, runAt.get(c.id) || 0) >= c.at - MINUTE))
    .map((c) => ({
      kind: 'turn', id: `chat:${c.key || c.id}`, teammate: c.teammate, at: c.at,
      title: c.title || 'Chat', line: c.reply || '', state: c.failed ? 'failed' : 'done', chat: c,
    }));
  return [...ended, ...turns].sort((a, b) => b.at - a.at).slice(0, limit);
}
