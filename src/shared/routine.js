'use strict';
/* Routines: a teammate, a prompt and a schedule (teammates phase 4).

   One definition, read by main (main/routines.js, which keeps them and runs
   them), the tools on every path (shared/routine-tool.js) and the window (the
   routine dialog's live preview, the Schedule page). Plain data and pure
   functions, like team-message.js, so scripts/routines-check.mjs holds every
   rule here without an app.

   A schedule is written the way the form and the tool take it ({ repeat:
   'weekdays', at: ['09:00'] } and so on) and compiled to one internal form,
   { days, times, zone }: the weekdays it runs on and the wall-clock times on
   those days. An hourly routine is only a list of times, so every routine
   follows the same rules across a clock change. Times are wall-clock times in
   the routine's zone, worked out with Intl.DateTimeFormat (Electron and Node
   ship full ICU), so there is no date library and no new dependency. */
const { INSTRUCTIONS_MAX, escapeClose, unescapeClose } = require('./teammate');

// Sunday first, as Date.getDay counts; the form shows them in locale order.
const DAY_IDS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REPEATS = ['daily', 'weekdays', 'weekly', 'days', 'hourly'];
const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12];
const MODES = ['plan', 'ask', 'auto', 'bypass'];
const STATES = ['queued', 'running', 'waiting', 'done', 'failed', 'stopped', 'skipped', 'missed'];
// States a run is still in: it holds its routine, and its chat, until it ends.
const OPEN_STATES = new Set(['queued', 'running', 'waiting']);

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* The guard rails' numbers (spec section 6). */
const LIMITS = Object.freeze({
  name: 64,
  prompt: INSTRUCTIONS_MAX,
  times: 12,
  gapMinutes: 60,
  perTeammate: 10,
  total: 50,
  atOnce: 3,
  waitMs: 30 * MINUTE,
  fails: 3,
  graceMs: 10 * MINUTE,
  reply: 8000,
  replyKept: 2000,
});

const ID = /^rt_[0-9a-f]{12}$/;
const RUN_ID = /^rr_[0-9a-f]{6,16}$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

const minutesOf = (hhmm) => {
  const m = TIME.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const hhmmOf = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// "9:00", the way the sentences and the tools say a time.
const shortTime = (hhmm) => {
  const min = minutesOf(hhmm);
  return min === null ? String(hhmm) : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
};

// ------------------------------------------------------------- zones

// The zone this computer is in now: what 'local' means at the time of a run.
const localZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

function validZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const zoneOf = (tz) => (!tz || tz === 'local' ? localZone() : tz);
// "New York" for America/New_York: how the sentence names a pinned zone.
const zoneName = (tz) => String(tz || '').split('/').pop().replace(/_/g, ' ');

const formatters = new Map();
function formatter(zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    formatters.set(zone, f);
  }
  return f;
}

/* The wall clock in `zone` at an instant, to the minute: { y, mo, d, h, mi,
   wd } plus `wall`, the same as a UTC millisecond count, which is how the
   arithmetic below compares a wall time with an instant. */
function wallAt(ms, zone) {
  const parts = {};
  for (const p of formatter(zone).formatToParts(new Date(ms))) parts[p.type] = p.value;
  const y = Number(parts.year);
  const mo = Number(parts.month);
  const d = Number(parts.day);
  const h = Number(parts.hour) % 24;
  const mi = Number(parts.minute);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  return { y, mo, d, h, mi, wd: new Date(Date.UTC(y, mo - 1, d)).getUTCDay(), wall };
}

// The zone's offset from UTC at an instant, in ms, to the minute.
const offsetAt = (ms, zone) => wallAt(ms, zone).wall - Math.floor(ms / MINUTE) * MINUTE;

/* The instant a wall-clock time happens in `zone`, by the spec's DST rules: a
   time that happens twice (clocks going back) is the first of the two; a time
   that does not happen that day (clocks going forward) is the first minute
   after the gap. `wall` is the wall time as a UTC millisecond count. */
function instantOf(wall, zone) {
  // The offsets in force a day either side: a zone changes at most once in
  // that span, so the instant is wall minus one of them.
  const before = offsetAt(wall - DAY, zone);
  const after = offsetAt(wall + DAY, zone);
  const hits = [...new Set([before, after])]
    .map((o) => wall - o)
    .filter((t) => wallAt(t, zone).wall === wall)
    .sort((a, b) => a - b);
  if (hits.length) return hits[0];
  // In a gap. The change happened between the two readings; find its minute.
  let lo = Math.min(wall - before, wall - after);
  let hi = Math.max(wall - before, wall - after);
  while (hi - lo > MINUTE) {
    const mid = Math.floor((lo + hi) / 2 / MINUTE) * MINUTE;
    if (offsetAt(mid, zone) === after) hi = mid;
    else lo = mid;
  }
  return hi;
}

// ------------------------------------------------------------ schedules

const dayList = (v) => (Array.isArray(v) ? v : [])
  .map((d) => String(d || '').trim().toLowerCase().slice(0, 3))
  .filter((d) => DAY_IDS.includes(d));
const sortDays = (days) => [...new Set(days)].sort((a, b) => DAY_IDS.indexOf(a) - DAY_IDS.indexOf(b));

/* A schedule as given, tidied: strings trimmed, days lower case and in order,
   times in order. Nothing is judged here; problems() does that. */
function normalizeSchedule(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const repeat = String(s.repeat || '').trim().toLowerCase();
  const timezone = typeof s.timezone === 'string' && s.timezone.trim() && s.timezone.trim() !== 'local' ? s.timezone.trim() : 'local';
  if (repeat === 'hourly') {
    const out = {
      repeat,
      everyHours: Number(s.everyHours),
      from: typeof s.from === 'string' && s.from.trim() ? s.from.trim() : '00:00',
      until: typeof s.until === 'string' && s.until.trim() ? s.until.trim() : '23:59',
      timezone,
    };
    const days = sortDays(dayList(s.days));
    if (Array.isArray(s.days) && s.days.length) out.days = days;
    return out;
  }
  const at = (Array.isArray(s.at) ? s.at : typeof s.at === 'string' ? [s.at] : [])
    .map((t) => String(t ?? '').trim());
  const timeOrder = (a, b) => (minutesOf(a) ?? 9999) - (minutesOf(b) ?? 9999);
  const out = { repeat, at: [...new Set(at)].sort(timeOrder), timezone };
  if (repeat === 'weekly' || repeat === 'days') out.days = sortDays(dayList(s.days));
  return out;
}

/* The first thing wrong with a schedule, in the words a refusal uses after
   "Not saved: ", or null. */
function scheduleProblem(raw) {
  const s = normalizeSchedule(raw);
  if (!REPEATS.includes(s.repeat)) return 'say how it repeats: daily, weekdays, weekly, days or hourly.';
  if (s.timezone !== 'local' && !validZone(s.timezone)) return `"${s.timezone}" is not a time zone.`;
  if (s.repeat === 'hourly') {
    if (!EVERY_HOURS.includes(s.everyHours)) return `every ${raw?.everyHours ?? '?'} hours is not offered. Use 1, 2, 3, 4, 6, 8 or 12.`;
    for (const t of [s.from, s.until]) if (minutesOf(t) === null) return `"${t}" is not a time. Use HH:MM, 24-hour.`;
    if (minutesOf(s.from) > minutesOf(s.until)) return 'the hours must start before they end.';
    if (Array.isArray(raw?.days) && raw.days.length && !s.days?.length) return 'name the days as mon, tue, wed, thu, fri, sat or sun.';
  } else {
    if (!s.at.length) return 'give at least one time.';
    const bad = s.at.find((t) => minutesOf(t) === null);
    if (bad !== undefined) return `"${bad}" is not a time. Use HH:MM, 24-hour.`;
    if (s.at.length > LIMITS.times) return `a routine runs at most ${LIMITS.times} times a day.`;
    if ((s.repeat === 'weekly' || s.repeat === 'days') && !s.days.length) return 'pick at least one day.';
  }
  const c = compile(s);
  if (!c.times.length) return 'it never runs.';
  // An hour between runs, the last of one day and the first of the next too.
  const mins = c.times.map(minutesOf);
  for (let i = 1; i < mins.length; i++) {
    if (mins[i] - mins[i - 1] < LIMITS.gapMinutes) return 'runs of one routine must be at least an hour apart.';
  }
  const nextDay = [...c.days].some((d) => c.days.has((d + 1) % 7));
  if (nextDay && mins[0] + 1440 - mins[mins.length - 1] < LIMITS.gapMinutes) return 'runs of one routine must be at least an hour apart.';
  return null;
}

/* Every shape, as { days: Set<0..6>, times: ['HH:MM'], tz }. `tz` is 'local'
   or a zone name; occurrences() turns 'local' into this computer's zone at the
   time it is asked. */
function compile(raw) {
  const s = normalizeSchedule(raw);
  const all = [0, 1, 2, 3, 4, 5, 6];
  let days = all;
  if (s.repeat === 'weekdays') days = [1, 2, 3, 4, 5];
  else if (s.repeat === 'weekly' || s.repeat === 'days') days = (s.days || []).map((d) => DAY_IDS.indexOf(d));
  else if (s.repeat === 'hourly' && s.days?.length) days = s.days.map((d) => DAY_IDS.indexOf(d));
  let times = [];
  if (s.repeat === 'hourly') {
    const from = minutesOf(s.from);
    const until = minutesOf(s.until);
    const step = EVERY_HOURS.includes(s.everyHours) ? s.everyHours * 60 : 0;
    if (from !== null && until !== null && step) for (let m = from; m <= until; m += step) times.push(hhmmOf(m));
  } else {
    times = (s.at || []).filter((t) => minutesOf(t) !== null);
  }
  return { days: new Set(days), times, tz: s.timezone };
}

/* The instants a schedule runs at in (after, until], oldest first. The days
   are walked in the routine's zone, a day either side for safety, and each
   wall time is turned into an instant by instantOf's rules. Two wall times
   that land on the same instant (02:30 and 03:00 on the morning clocks go
   forward) run once. */
function occurrences(schedule, after, until, { zone } = {}) {
  const c = compile(schedule);
  const z = zone || zoneOf(c.tz);
  if (!(until > after) || !c.times.length || !c.days.size) return [];
  const start = wallAt(after, z);
  const end = wallAt(until, z);
  const out = new Set();
  const first = Date.UTC(start.y, start.mo - 1, start.d) - DAY;
  const last = Date.UTC(end.y, end.mo - 1, end.d) + DAY;
  for (let day = first; day <= last; day += DAY) {
    if (!c.days.has(new Date(day).getUTCDay())) continue;
    for (const t of c.times) {
      const at = instantOf(day + minutesOf(t) * MINUTE, z);
      if (at > after && at <= until) out.add(at);
    }
  }
  return [...out].sort((a, b) => a - b);
}

// The next `n` instants after `after`.
function next(schedule, after, n = 1, opts = {}) {
  const out = [];
  let from = after;
  for (let i = 0; i < 8 && out.length < n; i++) {
    const to = from + 8 * DAY;
    out.push(...occurrences(schedule, from, to, opts));
    from = to;
  }
  return out.slice(0, n);
}

// ------------------------------------------------------------- words

/* "Ada, Dex and Sam". */
function andList(words) {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function daysWords(days) {
  const set = new Set(days);
  if (set.size === 7) return 'daily';
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'weekdays';
  if (set.size === 2 && set.has(0) && set.has(6)) return 'weekends';
  // Monday first, the way people list a week.
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d));
  return andList(order.map((d) => DAY_PLURAL[d]));
}

/* The one sentence a routine is known by, everywhere: "Weekdays at 9:00",
   "Every 2 hours, 8:00 to 18:00", "Mondays and Thursdays at 8:15", "Daily at
   9:00 and 17:30 (New York time)". The zone is named only when it is not
   this computer's own. */
function sentence(schedule, { here = localZone() } = {}) {
  const s = normalizeSchedule(schedule);
  const c = compile(s);
  const zone = s.timezone !== 'local' && s.timezone !== here ? ` (${zoneName(s.timezone)} time)` : '';
  if (s.repeat === 'hourly') {
    const every = s.everyHours === 1 ? 'Every hour' : `Every ${s.everyHours} hours`;
    const span = s.from === '00:00' && s.until === '23:59' ? '' : `, ${shortTime(s.from)} to ${shortTime(s.until)}`;
    const days = c.days.size < 7 ? `, ${daysWords([...c.days]).replace(/^daily$/, 'every day')}` : '';
    return `${every}${span}${days}${zone}`;
  }
  const times = andList(c.times.map(shortTime));
  const days = daysWords([...c.days]);
  const lead = days.charAt(0).toUpperCase() + days.slice(1);
  return `${lead} at ${times}${zone}`;
}

// "this computer's time, Europe/London" or "New York time": the zone, said.
function zoneWords(schedule, { here = localZone() } = {}) {
  const tz = normalizeSchedule(schedule).timezone;
  return tz === 'local' ? `this computer's time, ${here}` : `${zoneName(tz)} time`;
}

/* "Mon 7 Dec 9:00" in a zone; without the date when `short` ("Mon 9:00"). */
function when(ms, { zone = localZone(), short = false } = {}) {
  const w = wallAt(ms, zone);
  const time = `${w.h}:${String(w.mi).padStart(2, '0')}`;
  return short ? `${DAY_SHORT[w.wd]} ${time}` : `${DAY_SHORT[w.wd]} ${w.d} ${MONTHS[w.mo - 1]} ${time}`;
}

/* A routine's next run in a few words, against now: "Mon 9:00" within the
   week, "Mon 14 Dec 9:00" further off. */
function soon(ms, now, opts = {}) {
  if (!Number.isFinite(ms)) return '';
  return when(ms, { ...opts, short: ms - now < 6 * DAY });
}

// "2026-12-07T09:00-05:00": a due time as the agent reads it, in its zone.
function isoIn(ms, zone = localZone()) {
  const w = wallAt(ms, zone);
  const off = Math.round((w.wall - Math.floor(ms / MINUTE) * MINUTE) / MINUTE);
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  const pad = (n) => String(n).padStart(2, '0');
  return `${w.y}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

// ----------------------------------------------------------- routines

const clip = (v, n) => Array.from(String(v ?? '')).slice(0, n).join('');
const length = (s) => Array.from(String(s ?? '')).length;
const isoList = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && !Number.isNaN(Date.parse(x)));

/* A routine as main keeps it, from whatever was given: the fields of spec
   section 1, each checked for shape. Judging (names, limits, who may) is
   problems(). */
function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const chat = r.chat && typeof r.chat === 'object' ? r.chat : { kind: r.chat };
  const out = {
    id: typeof r.id === 'string' ? r.id : '',
    teammate: typeof r.teammate === 'string' ? r.teammate : '',
    name: typeof r.name === 'string' ? r.name.trim() : '',
    prompt: typeof r.prompt === 'string' ? r.prompt : '',
    schedule: normalizeSchedule(r.schedule),
    chat: chat.kind === 'keep'
      ? { kind: 'keep', ...(typeof chat.session === 'string' && chat.session && { session: chat.session }), ...(typeof chat.chat === 'string' && chat.chat && { chat: chat.chat }) }
      : { kind: 'new' },
    on: r.on !== false,
    skips: isoList(r.skips),
    lastDue: Number.isFinite(r.lastDue) ? r.lastDue : 0,
    failStreak: Number.isInteger(r.failStreak) && r.failStreak > 0 ? r.failStreak : 0,
    createdAt: Number.isFinite(r.createdAt) ? r.createdAt : 0,
    updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
    createdBy: r.createdBy === 'teammate' ? 'teammate' : 'person',
  };
  if (MODES.includes(r.mode)) out.mode = r.mode;
  return out;
}

/* Everything wrong with a routine, each in the words a refusal uses after
   "Not saved: ". `others` is every routine kept now (this one's own copy is
   told apart by id); `origin` is who is saving it:
     { by: 'person' | 'teammate', mate: { id, name }, mode, routine, message }
   where `mode` is the calling chat's mode, `routine` says the turn was
   started by a routine run and `message` by a teammate's message. The form,
   the tools and main all ask this, so all three refuse the same things in
   the same words. */
function problems(raw, others = [], origin = {}) {
  const r = normalize(raw);
  const out = [];
  const by = origin.by === 'teammate' ? 'teammate' : 'person';
  const mateName = origin.mate?.name || 'This teammate';
  if (by === 'teammate') {
    if (origin.routine || origin.message) {
      out.push(`only the person can set up or change routines, and this turn was started by ${origin.routine ? 'a routine' : 'a teammate\'s message'}. Say in your reply what you would set up.`);
      return out;
    }
    if (origin.mode === 'plan') {
      out.push('plan mode does not set up routines.');
      return out;
    }
    // The mode this save asks for: an edit that leaves a person's Full bypass
    // as it was is not asking for it.
    const asked = Object.hasOwn(origin, 'setsMode') ? origin.setsMode : raw?.mode;
    if (asked === 'bypass') out.push('only the person can give a routine Full bypass, in the routine\'s settings.');
  }
  if (!r.name) out.push('give the routine a name.');
  else if (length(r.name) > LIMITS.name) out.push(`keep the name under ${LIMITS.name} characters.`);
  if (!r.prompt.trim()) out.push('say what the routine should do: the prompt is empty.');
  else if (length(r.prompt) > LIMITS.prompt) out.push(`keep the prompt under ${LIMITS.prompt} characters. Put long material in a file in the folder and name the file.`);
  if (raw?.mode !== undefined && raw.mode !== null && raw.mode !== '' && !MODES.includes(raw.mode)) out.push(`"${raw.mode}" is not a mode. Use plan, ask or auto.`);
  const bad = scheduleProblem(r.schedule);
  if (bad) out.push(bad);
  const live = (others || []).filter((o) => o && !o.deleted && o.id !== r.id);
  const mine = live.filter((o) => o.teammate === r.teammate);
  const folded = r.name.toLowerCase();
  if (folded && mine.some((o) => String(o.name || '').trim().toLowerCase() === folded)) {
    out.push(`${mateName} already has a routine called "${r.name}". Use update_routine to change it.`);
  }
  const isNew = !(others || []).some((o) => o && !o.deleted && o.id === r.id && r.id);
  if (isNew && mine.length >= LIMITS.perTeammate) out.push(`${mateName} already has ${LIMITS.perTeammate} routines. Turn one off or delete one first.`);
  else if (isNew && live.length >= LIMITS.total) out.push(`the team already has ${LIMITS.total} routines. Turn one off or delete one first.`);
  return out;
}

/* The mode a run uses: the routine's own, or the teammate's at run time. A
   routine a teammate made never runs past Auto, whatever the teammate's own
   mode is: Full bypass is only ever the person's choice, in the form. */
function runMode(routine, mateMode) {
  const own = MODES.includes(routine?.mode) ? routine.mode : null;
  const base = own || (MODES.includes(mateMode) ? mateMode : 'ask');
  if (routine?.createdBy === 'teammate' && base === 'bypass' && own !== 'bypass') return 'auto';
  return base;
}

/* Two copies of routines.json, one from disk and one in memory, merged by id
   (spec section 9): the newer updatedAt wins for what the person or a tool
   set, lastDue takes the later of the two, and a deletion is kept as a
   tombstone for a day so a stale copy elsewhere cannot bring it back. */
function mergeRoutines(a = [], b = [], now = Date.now()) {
  const by = new Map();
  for (const r of [...a, ...b]) {
    if (!r || typeof r.id !== 'string') continue;
    const had = by.get(r.id);
    if (!had) { by.set(r.id, r); continue; }
    const newer = (r.updatedAt || 0) >= (had.updatedAt || 0) ? r : had;
    const older = newer === r ? had : r;
    if (newer.deleted) { by.set(r.id, newer); continue; }
    by.set(r.id, { ...newer, lastDue: Math.max(newer.lastDue || 0, older.deleted ? 0 : older.lastDue || 0) });
  }
  return [...by.values()].filter((r) => !r.deleted || (r.updatedAt || 0) > now - DAY);
}

/* Which due times a routine has in (lastDue, now], and what each becomes:
   the newest starts a run if it is at most `grace` old; every older one, and
   a newest one past the grace, is missed. Pure, so the check can hold the
   rule (spec sections 3.1 and 5). { run: ms | null, missed: [ms], last }. */
function due(routine, lastDue, now, grace = LIMITS.graceMs, opts = {}) {
  const from = Number.isFinite(lastDue) ? lastDue : now;
  const all = occurrences(routine.schedule, from, now, opts);
  if (!all.length) return { run: null, missed: [], last: from };
  const newest = all[all.length - 1];
  const fresh = now - newest <= grace;
  return { run: fresh ? newest : null, missed: fresh ? all.slice(0, -1) : all, last: newest };
}

// ------------------------------------------------------------ the block

const OPEN = '<conn-routine';
const CLOSE = '</conn-routine>';
const HEAD = /^<conn-routine((?: [a-z]+="[^"]*")*)>\n/;
const ENT = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const attr = (v) => String(v ?? '').replace(/[&"<>]/g, (c) => ENT[c]);
const unattr = (v) => String(v ?? '').replace(/&(amp|quot|lt|gt);/g, (_, e) => ({ amp: '&', quot: '"', lt: '<', gt: '>' })[e]);

/* The prompt as the agent reads it at each run. No line of the preamble
   starts with a word the stand-in API reads as a step (say:, bash:, read,
   tool, wait), so a test prompt can carry steps. A closing tag inside the
   prompt is escaped as a teammate's instructions are. */
function wrapRoutine({ id, name, due: dueIso = '', at = '', schedule = '', manual = false, keep = false, last = '', text }) {
  const head = `${OPEN} id="${attr(id)}" name="${attr(name)}" due="${attr(dueIso)}" at="${attr(at)}" schedule="${attr(schedule)}"${manual ? ' manual="1"' : ''}${keep ? ' keep="1"' : ''}>`;
  const lead = manual
    ? `This is a run of your routine "${name}" that the person started by hand. They may not be watching.`
    : `This is a scheduled run of your routine "${name}". The person set it up and is probably not watching.`;
  const lines = [
    head,
    `${lead} Do the work, then end with a short summary of what you did and found, with anything that needs the person at the top. If a step needs their approval, ask; the run waits for them.`,
    ...(last ? [`Your last run was ${last}.`] : []),
    '---',
    escapeClose(String(text ?? '')),
    CLOSE,
  ];
  return lines.join('\n');
}

/* The block split back off a message: { routine, text, rest }, `routine` null
   for a message that does not open with one. */
function splitRoutine(message) {
  const s = typeof message === 'string' ? message : '';
  const lead = s.trimStart();
  const m = HEAD.exec(lead);
  if (!m) return { routine: null, text: s, rest: '' };
  const end = lead.indexOf(CLOSE, m[0].length);
  if (end < 0) return { routine: null, text: s, rest: '' };
  const attrs = {};
  for (const [, k, v] of m[1].matchAll(/ ([a-z]+)="([^"]*)"/g)) attrs[k] = unattr(v);
  const inner = lead.slice(m[0].length, end);
  const cut = inner.indexOf('\n---\n');
  const body = cut < 0 ? inner : inner.slice(cut + 5);
  return {
    routine: {
      id: attrs.id || '',
      name: attrs.name || '',
      due: attrs.due || '',
      at: attrs.at || '',
      schedule: attrs.schedule || '',
      ...(attrs.manual === '1' && { manual: true }),
      ...(attrs.keep === '1' && { keep: true }),
    },
    text: unescapeClose(body.replace(/\n$/, '')),
    rest: lead.slice(end + CLOSE.length).replace(/^\s+/, ''),
  };
}

/* What a run's chat is called: "Morning report · Mon 7 Dec" for a new chat
   each run, and the routine's own name for the one chat every run keeps.
   Read off the block, so a chat reopened from disk is named the same. The
   date is the due time's own, as the block wrote it in the routine's zone. */
function routineTitle(block) {
  if (!block) return '';
  if (block.keep) return block.name;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(block.due || block.at || '');
  if (!m) return block.name;
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${block.name} · ${DAY_SHORT[wd]} ${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
}

/* History rows: runs newest first, with the missed runs of one routine that
   sit next to each other folded into one row ({ ...newest, folded: [entries]
   }). */
function foldHistory(entries) {
  const out = [];
  for (const e of entries) {
    const prev = out[out.length - 1];
    if (e.state === 'missed' && prev?.state === 'missed' && prev.routine === e.routine) {
      prev.folded.push(e);
      continue;
    }
    out.push(e.state === 'missed' ? { ...e, folded: [e] } : e);
  }
  return out;
}

module.exports = {
  DAY_IDS, DAY_SHORT, REPEATS, EVERY_HOURS, MODES, STATES, OPEN_STATES, LIMITS, ID, RUN_ID,
  minutesOf, shortTime, localZone, validZone, zoneOf, zoneName, wallAt, instantOf,
  normalizeSchedule, scheduleProblem, compile, occurrences, next, sentence, zoneWords, when, soon, isoIn, andList,
  normalize, problems, runMode, mergeRoutines, due, clip,
  wrapRoutine, splitRoutine, routineTitle, foldHistory,
  ROUTINE_OPEN: OPEN, ROUTINE_CLOSE: CLOSE,
};
