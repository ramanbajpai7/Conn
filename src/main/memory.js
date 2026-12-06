'use strict';
/* Each teammate's memory (teammates phase 5): the notes, the review marks and
   the review sessions Conn's history views hide, in memories.json in the
   data dir.

   Kept like routines.json: reads never throw, a corrupt file is set aside
   before the first save, writes go to a temporary file (mode 600) and are
   renamed. Every window is its own process and any may write, so each save
   reads the file again and merges by id, the newer updatedAt winning; a
   deleted note stays a day as a tombstone, so another window's stale copy
   cannot bring it back.

   The notes never leave this machine except as part of the teammate's own
   standing instructions (note() below) and its review pass, both on the
   teammate's own agent CLI.

   Version 2 (phase 5b) splits the notes into essential ones, which ride
   every session, and searchable ones, found by search_history; gives them
   dates and end dates that archive them; keeps an open-work list apart;
   records what each session was told, so a live session hears only what
   changed; and keeps the review's cursor per chat. A file read without
   `version: 2` is migrated once, after a copy to memories.v1.json. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const M = require('../shared/memory');
const T = require('../shared/memory-tool');
const RT = require('../shared/recall-tool');
const X = require('../shared/recall-text');

const { LIMITS } = M;
const newId = () => `mem_${crypto.randomBytes(6).toString('hex')}`;
const SESSION = /^[A-Za-z0-9_-]{4,128}$/;

function readFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { data: null, corrupt: false }; }
  try { return { data: JSON.parse(text), corrupt: false }; } catch { return { data: null, corrupt: true }; }
}

/* The file's contents, each entry checked: a hand-edited file loses the
   entry it broke, not the list. A phase 5 file comes back migrated
   (`migrated` true) and is copied aside before the first save. */
function readMemories(file, now = Date.now()) {
  const { data: raw, corrupt } = readFile(file);
  const { data, migrated } = raw && !corrupt ? M.migrate(raw, now) : { data: raw, migrated: false };
  const list = (Array.isArray(data?.memories) ? data.memories : []).map(M.normalize).filter(Boolean);
  const hidden = {};
  for (const [id, at] of Object.entries(data?.hidden || {})) {
    if (SESSION.test(id) && Number(at) > 0 && now - Number(at) < LIMITS.reviewsMs) hidden[id] = Number(at);
  }
  // Phase 5's per-session review marks are kept for a day after the upgrade.
  const keepReviews = !data?.reviewsUntil || now < data.reviewsUntil;
  return {
    memories: M.mergeMemories(list, [], now),
    reviews: keepReviews ? M.mergeReviews(data?.reviews || {}, {}, now) : {},
    reviewsUntil: Number(data?.reviewsUntil) || 0,
    hidden,
    work: M.mergeWork((Array.isArray(data?.work) ? data.work : []).map(M.normalizeWork).filter(Boolean), [], now),
    told: M.mergeTold(data?.told || {}, {}, now),
    cursors: M.mergeCursors(data?.cursors || {}, {}),
    corrupt,
    migrated: migrated && !!raw,
    raw: migrated ? raw : null,
  };
}

function writeAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
    // A file made before this build, or by hand, keeps its own mode on rename.
    try { fs.chmodSync(file, 0o600); } catch {}
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}

function createMemory({
  file,
  teammates,
  settings = () => ({}),
  skills = null,
  now = Date.now,
  emit = () => {},
} = {}) {
  let setAside = false;

  // The file as it is now, read whole each time rather than cached and
  // guessed at: another window may have written it.
  function load() {
    const got = readMemories(file, now());
    if (got.corrupt && !setAside) {
      setAside = true;
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
    }
    // The phase 5 file, kept as it was written, once.
    if (got.migrated) {
      const v1 = path.join(path.dirname(file), 'memories.v1.json');
      if (!fs.existsSync(v1)) {
        try { fs.writeFileSync(v1, JSON.stringify(got.raw, null, 1), { mode: 0o600 }); } catch {}
      }
    }
    return got;
  }

  // A file read without version 2 is written back migrated at once, so an
  // older Conn's next save is the only way back to version 1.
  const migrateNow = () => { read(); };

  /* One change: read, change, then merge with whatever another window wrote
     meanwhile, the newer of each entry winning. `change` mutates the state
     it is handed and answers what the caller should get back. */
  function save(change) {
    const state = load();
    const out = change(state);
    const fresh = load();
    const merged = {
      version: 2,
      memories: M.mergeMemories(fresh.memories, state.memories, now()),
      reviews: M.mergeReviews(fresh.reviews, state.reviews, now()),
      ...(Math.max(fresh.reviewsUntil, state.reviewsUntil) && { reviewsUntil: Math.max(fresh.reviewsUntil, state.reviewsUntil) }),
      hidden: { ...fresh.hidden, ...state.hidden },
      work: M.mergeWork(fresh.work, state.work, now()),
      told: M.mergeTold(fresh.told, state.told, now()),
      cursors: M.mergeCursors(fresh.cursors, state.cursors),
    };
    writeAtomic(file, merged);
    return out;
  }

  const settingsOf = () => ({ on: true, every: LIMITS.every, ...(settings() || {}) });
  const mateOf = (id) => (id ? teammates.get(id) : null);
  // Whether a teammate keeps notes now: memory on for everyone, and not
  // turned off for this teammate alone.
  const isOn = (mate) => !!mate && settingsOf().on !== false && mate.memory !== false;

  const live = (state, teammate) => state.memories.filter((m) => !m.deleted && m.teammate === teammate);
  const byId = (state, id) => state.memories.find((m) => m.id === id) || null;

  function changed(teammate, ids = [], extra = {}) {
    emit('changed', { teammate, ids, ...extra });
  }

  // ------------------------------------------------------------ reads

  /* The file for reading. One written by phase 5 (or by hand without a
     version) is migrated and written back the first time it is read, so
     what the Profile shows and what is on disk agree. */
  function read() {
    const got = load();
    if (!got.migrated) return got;
    save(() => null);
    return load();
  }

  // Every live note, essential first. Ended (archived) notes are included,
  // tagged; the block leaves them out.
  const list = (teammate) => M.order(live(read(), teammate));
  // Live notes and tombstones both: the window's lines read "undone" off a
  // tombstone, and a line under a turn needs it for the day it is kept.
  const entries = (teammate) => read().memories.filter((m) => m.teammate === teammate);
  const counts = () => {
    const out = {};
    for (const m of read().memories) if (!m.deleted) out[m.teammate] = (out[m.teammate] || 0) + 1;
    return out;
  };
  // What search_history searches: the searchable notes and the ended ones.
  const searchable = (teammate) => list(teammate).filter((m) => m.tier === 'searchable' || m.archived);
  const essentialUsed = (teammate) => M.essentialUsed(list(teammate));

  // ------------------------------------------------------------ writes

  const searchableCount = (mine) => mine.filter((m) => m.tier === 'searchable' && !m.archived).length;

  // An end date as given: a day, or '' / null to clear it.
  const untilOf = (v) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    return M.DATE.test(String(v)) ? String(v) : false;
  };

  /* A new note. `source` says where it came from. Essential only while there
     is room in the block: past it the note is saved as searchable and the
     answer says so (`demoted`). Refused with { error, code, id? } in the
     same words as the tool. */
  function add({ teammate, text, source = { kind: 'person' }, pinned = false, essential = false, until = undefined, locked = null } = {}) {
    if (!mateOf(teammate)) return { error: M.REFUSE.notTeammate(), code: 'teammate' };
    const end = untilOf(until);
    if (end === false) return { error: M.REFUSE.until(), code: 'until' };
    return save((state) => {
      const mine = live(state, teammate);
      const wrong = M.problems(text, mine);
      if (wrong) return { error: wrong.why, code: wrong.code, ...(wrong.id && { id: wrong.id }) };
      const t = now();
      let tier = essential || pinned ? 'essential' : 'searchable';
      let demoted = false;
      if (tier === 'essential') {
        const trial = M.normalize({ id: newId(), teammate, text: M.tidy(text), tier, createdAt: t, updatedAt: t, until: end || null });
        if (M.essentialUsed([...mine, trial]) > LIMITS.block) { tier = 'searchable'; demoted = true; }
      }
      if (tier === 'searchable' && searchableCount(mine) >= LIMITS.count) return { error: M.REFUSE.full(), code: 'full' };
      // An end date already past ends the note at once.
      const ended = !!end && end < M.today(t);
      const m = M.normalize({
        id: newId(), teammate, text: M.tidy(text), tier, locked: pinned ? 'person' : locked, source, createdAt: t, updatedAt: t,
        ...(end && { until: end }), ...(ended && { archived: true, archivedAt: t }),
      });
      state.memories.push(m);
      return { memory: m, count: mine.length + 1, demoted, used: M.essentialUsed([...mine, m]) };
    });
  }

  /* A note changed. `by` is { kind, chat, session, item } for a tool or a
     review, which keeps the text before (prev) so the line's Undo can put it
     back; the person's own edit marks personAt, after which an earlier
     tool's Undo would throw the edit away and is not offered. `essential`
     moves it between tiers; the person's move locks it there, and a tool or
     review cannot move a locked note. `until` sets or clears its end date. */
  function update(id, { text, essential, until } = {}, by = { kind: 'person' }, { teammate = null } = {}) {
    const end = untilOf(until);
    if (end === false) return { error: M.REFUSE.until(), code: 'until' };
    return save((state) => {
      const m = byId(state, id);
      if (!m || m.deleted || (teammate && m.teammate !== teammate)) return { error: M.REFUSE.unknown(id), code: 'unknown' };
      const t = now();
      if (essential !== undefined) {
        const want = essential ? 'essential' : 'searchable';
        if (want !== m.tier) {
          if (m.locked === 'person' && by.kind !== 'person') return { error: M.REFUSE.locked(id), code: 'locked' };
          if (want === 'essential') {
            const others = live(state, m.teammate).filter((x) => x.id !== id);
            if (M.essentialUsed([...others, { ...m, tier: 'essential', archived: false }]) > LIMITS.block) {
              return { error: `your essential notes are full (${M.essentialUsed(others)} of ${LIMITS.block} characters). Make another searchable first.`, code: 'full' };
            }
          }
          m.tier = want;
          if (by.kind === 'person') m.locked = 'person';
        }
      }
      if (end !== undefined) {
        m.until = end;
        // An end date moved past today brings an ended note back; one set
        // before today ends it now.
        if (m.archived && (!end || end >= M.today(t))) { m.archived = false; m.archivedAt = 0; }
        if (!m.archived && end && end < M.today(t)) { m.archived = true; m.archivedAt = t; }
      }
      if (text !== undefined) {
        const wrong = M.problems(text, live(state, m.teammate), { except: id });
        if (wrong) return { error: wrong.why, code: wrong.code, ...(wrong.id && { id: wrong.id }) };
        if (by.kind === 'person') Object.assign(m, { text: M.tidy(text), personAt: t });
        else Object.assign(m, { prev: m.text, text: M.tidy(text), changedBy: { ...by, at: t } });
      } else if (by.kind === 'person') m.personAt = t;
      m.pinned = m.tier === 'essential' && m.locked === 'person';
      m.updatedAt = t;
      return { memory: { ...m } };
    });
  }

  // The Profile's Make essential / Make searchable: the person's choice, locked.
  const setTier = (id, tier) => update(id, { essential: tier === 'essential' }, { kind: 'person' });
  const setUntil = (id, until) => update(id, { until: until || null }, { kind: 'person' });
  // An ended note restored: no end date, back where it was.
  const restore = (id) => update(id, { until: null }, { kind: 'person' });

  /* Notes whose end date has passed, archived: at every block (a session
     start) and once a day in the lock holder. */
  function archiveAll() {
    const ids = [];
    const touched = new Set();
    const state = load();
    const due = state.memories.some((m) => !m.deleted && !m.archived && m.until && m.until < M.today(now()));
    if (!due) return [];
    save((st) => {
      for (const id of M.archiveEnded(st.memories, now())) {
        ids.push(id);
        touched.add(st.memories.find((m) => m.id === id)?.teammate);
      }
    });
    for (const tm of touched) if (tm) changed(tm, ids, { archived: true });
    return ids;
  }

  /* A note forgotten. The tombstone keeps what it was for its day, so Undo
     (the line's, or the Profile's toast) can bring it back. */
  function remove(id, by = { kind: 'person' }, { teammate = null } = {}) {
    return save((state) => {
      const m = byId(state, id);
      if (!m || m.deleted || (teammate && m.teammate !== teammate)) return { error: M.REFUSE.unknown(id), code: 'unknown' };
      const at = state.memories.indexOf(m);
      const t = now();
      state.memories[at] = M.normalize({
        id: m.id, teammate: m.teammate, deleted: true, updatedAt: t,
        was: { text: m.text, pinned: m.pinned, tier: m.tier, source: m.source, changedBy: by.kind === 'person' ? m.changedBy : { ...by, at: t }, createdAt: m.createdAt },
        ...(by.item && { by: by.item }),
      });
      return { ok: true, memory: m };
    });
  }

  // Phase 5's Pin is Make essential plus the lock.
  const pin = (id, on = true) => setTier(id, on ? 'essential' : 'searchable');

  /* Undo, from a Memory line or the Profile's toast. Each id is put back the
     way the change that named it went: a note a turn added is deleted, one
     it changed gets its text back, one it forgot comes back. A note the
     person has edited since is left as it is ("Changed since"). */
  function undo(items = []) {
    const done = [];
    const teammatesTouched = new Set();
    save((state) => {
      for (const raw of items) {
        const { id, action = null } = typeof raw === 'string' ? { id: raw } : raw || {};
        const m = byId(state, id);
        if (!m) continue;
        const t = now();
        const did = () => { done.push(id); teammatesTouched.add(m.teammate); };
        if (m.deleted) {
          if (!m.was?.text || (action && action !== 'forgotten')) continue;
          state.memories[state.memories.indexOf(m)] = M.normalize({
            id: m.id, teammate: m.teammate, text: m.was.text, pinned: m.was.pinned, ...(m.was.tier && { tier: m.was.tier, locked: m.was.pinned ? 'person' : null }), source: m.was.source,
            createdAt: m.was.createdAt || t, updatedAt: t,
          });
          did();
          continue;
        }
        const change = m.changedBy;
        const revert = change && m.prev && !(m.personAt > change.at);
        if (revert && (action === 'updated' || !action)) {
          Object.assign(m, { text: m.prev, prev: null, changedBy: null, updatedAt: t });
          did();
          continue;
        }
        if ((action === 'added' || !action) && m.source.kind !== 'person' && !(m.personAt > m.createdAt)) {
          state.memories[state.memories.indexOf(m)] = M.normalize({
            id: m.id, teammate: m.teammate, deleted: true, updatedAt: t,
            was: { pinned: m.pinned, source: m.source, changedBy: m.changedBy, createdAt: m.createdAt },
          });
          did();
        }
      }
    });
    for (const tm of teammatesTouched) changed(tm, done);
    return { undone: done };
  }

  /* Every note of one teammate, for good: Forget everything, and deleting
     the teammate. The tombstones keep where each came from but not its
     text, so the lines in old chats read "undone" and nothing comes back. */
  function forgetAll(teammate) {
    const gone = save((state) => {
      const t = now();
      const ids = [];
      state.memories = state.memories.map((m) => {
        if (m.teammate !== teammate || m.deleted) return m;
        ids.push(m.id);
        return M.normalize({ id: m.id, teammate, deleted: true, updatedAt: t, was: { pinned: m.pinned, source: m.source, changedBy: m.changedBy, createdAt: m.createdAt } });
      });
      return ids;
    });
    if (gone.length) changed(teammate, gone);
    return { forgotten: gone.length };
  }

  // ------------------------------------------------------------ review marks

  const reviewMark = (session) => (session ? load().reviews[session] || null : null);
  function markReviewed(session, item) {
    if (!session) return;
    save((state) => { state.reviews[session] = { item: item || null, at: now() }; });
  }

  /* A review that ran as a separate session on an ACP agent's own history:
     Conn's rail and Sessions leave it out. */
  function hideSession(id) {
    if (!id || !SESSION.test(id)) return;
    save((state) => { state.hidden[id] = now(); });
  }
  const hidden = () => load().hidden;

  // ------------------------------------------------------------ open work

  const newWorkId = () => `wrk_${crypto.randomBytes(3).toString('hex')}`;
  const workOf = (state, teammate) => state.work.filter((w) => w.teammate === teammate);

  // The list, newest first, with which items are set aside (14 days untouched).
  const work = (teammate) => workOf(load(), teammate)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .map((w) => ({ ...w, setAside: M.setAside(w, now()) }));

  /* One change to the open-work list, by the teammate's tool, the review or
     the person. Refused with { error } in the tool's words. */
  function workDo(teammate, action, { id = null, text = null, source = { kind: 'person' } } = {}) {
    if (!mateOf(teammate)) return { error: M.REFUSE.notTeammate() };
    const t = now();
    const res = save((state) => {
      const mine = workOf(state, teammate);
      if (action === 'add') {
        const said = M.tidy(text);
        if (!said) return { error: RT.WORK_REFUSE.empty() };
        if (M.length(said) > LIMITS.work) return { error: RT.WORK_REFUSE.long() };
        const secret = M.looksSecret(said);
        if (secret) return { error: M.REFUSE.secret(secret) };
        const open = mine.filter((w) => w.state === 'open');
        if (open.length >= LIMITS.workOpen) return { error: RT.WORK_REFUSE.full(open.length) };
        const same = open.find((w) => M.fold(w.text) === M.fold(said));
        if (same) return { error: `you already have that item as ${same.id}.` };
        const item = M.normalizeWork({ id: newWorkId(), teammate, text: said, state: 'open', createdAt: t, updatedAt: t, source });
        state.work.push(item);
        return { item, open: open.length + 1 };
      }
      const w = mine.find((x) => x.id === String(id || '').trim());
      if (!w || (w.state !== 'open' && action !== 'reopen')) return { error: RT.WORK_REFUSE.unknown(id) };
      if (action === 'done' || action === 'drop') Object.assign(w, { state: action === 'done' ? 'done' : 'dropped', updatedAt: t });
      else if (action === 'reopen') Object.assign(w, { state: 'open', updatedAt: t });
      else if (action === 'edit') {
        const said = M.tidy(text);
        if (!said) return { error: RT.WORK_REFUSE.empty() };
        if (M.length(said) > LIMITS.work) return { error: RT.WORK_REFUSE.long() };
        const secret = M.looksSecret(said);
        if (secret) return { error: M.REFUSE.secret(secret) };
        Object.assign(w, { text: said, updatedAt: t });
      } else return { error: RT.WORK_REFUSE.one() };
      return { item: { ...w } };
    });
    if (res.item) changed(teammate, [res.item.id], { work: true });
    return res;
  }

  /* The work tool, as the calling chat's teammate: exactly one of add, done,
     drop or edit. */
  function workTool({ args = {}, ctx = {} } = {}) {
    const mate = ctx.mate;
    const fail = (why) => ({ text: RT.notSaved(why), isError: true });
    if (!mate) return fail(M.REFUSE.notTeammate());
    if (!isOn(mate)) return fail(M.REFUSE.off(mate.name));
    const keys = ['add', 'done', 'drop', 'edit'].filter((k) => args[k] !== undefined && args[k] !== null && args[k] !== '');
    if (keys.length !== 1) return fail(RT.WORK_REFUSE.one());
    const source = { kind: 'tool', chat: ctx.chat || null, session: ctx.session || null, item: ctx.item || null };
    const k = keys[0];
    const res = k === 'add' ? workDo(mate.id, 'add', { text: args.add, source })
      : k === 'edit' ? workDo(mate.id, 'edit', { id: args.edit?.id, text: args.edit?.text, source })
      : workDo(mate.id, k, { id: args[k], source });
    if (res.error) return fail(res.error);
    if (k === 'add') return { text: RT.RESULT.added(res.item, res.open), ids: [res.item.id] };
    if (k === 'done') return { text: RT.RESULT.done(res.item.id), ids: [res.item.id] };
    if (k === 'drop') return { text: RT.RESULT.dropped(res.item.id), ids: [res.item.id] };
    return { text: RT.RESULT.edited(res.item), ids: [res.item.id] };
  }

  // ------------------------------------------------------------ review cursors

  const cursors = (teammate) => load().cursors[teammate] || {};
  function setCursors(teammate, upTo = {}) {
    if (!teammate) return;
    save((state) => {
      const into = (state.cursors[teammate] ||= {});
      for (const [head, rec] of Object.entries(upTo)) into[head] = { rec, at: now() };
    });
  }
  function clearCursors(teammate) {
    save((state) => { state.cursors[teammate] = {}; });
  }

  // ------------------------------------------------------------ what it is told

  /* The memory note, the skills note and the recall note (stable: they
     change only when a feature is turned on or off, or a skill is added),
     and apart from them the essential <conn-memory> block and the
     <conn-work> list (volatile), so the caller can put the teammate's own
     instructions between the two (section 6.1): the prompt cache hashes from
     the start, so what changes most goes last. */
  function parts(teammate, { prefix = '', native = false, recall = false } = {}) {
    const mate = mateOf(teammate);
    if (!isOn(mate)) return { notes: recall ? RT.recallNote(prefix) : '', blocks: '' };
    archiveAll();
    const mine = skills ? skills.list(teammate) : [];
    const notes = list(teammate);
    return {
      notes: [
        T.memoryNote(prefix),
        recall ? RT.recallNote(prefix) : '',
        T.skillsNote({ skills: mine, prefix, native: native && mine.length > 0 }),
      ].filter(Boolean).join('\n\n'),
      blocks: [
        M.memoryBlock({ me: mate, memories: notes }),
        M.workBlock({ me: mate, work: workOf(load(), teammate), now: now() }),
      ].filter(Boolean).join('\n\n'),
    };
  }

  // Both halves joined, for a caller that has nothing to put between them.
  function note(teammate, opts = {}) {
    const p = parts(teammate, opts);
    return [p.notes, p.blocks].filter(Boolean).join('\n\n');
  }

  /* What a session was told of the essential notes and open work, recorded
     when it starts (or, for an ACP agent, when its preamble went), so a
     resumed or live session later hears only what changed. */
  function markTold(session, teammate) {
    if (!session || !SESSION.test(session) || !mateOf(teammate)) return;
    const state = load();
    const record = M.toldNow({ memories: live(state, teammate), work: workOf(state, teammate), now: now() });
    save((st) => { st.told[session] = record; });
  }

  /* The <conn-memory-update> block owed to a session, or ''. Recorded as
     told once sent, so the next message carries only what changed after. */
  function deltaFor(session, teammate) {
    if (!session || !SESSION.test(session)) return '';
    const mate = mateOf(teammate);
    if (!isOn(mate)) return '';
    const state = load();
    const told = state.told[session];
    if (!told) return '';
    archiveAll();
    const fresh = load();
    const memories = live(fresh, teammate);
    const items = workOf(fresh, teammate);
    const whole = [M.memoryBlock({ me: mate, memories }), M.workBlock({ me: mate, work: items, now: now() })].filter(Boolean).join('\n');
    const delta = M.memoryDelta({ told, memories, work: items, now: now(), whole });
    if (delta) save((st) => { st.told[session] = M.toldNow({ memories, work: items, now: now() }); });
    return delta;
  }

  // The whole block again, as a delta: after an ACP agent's own compaction.
  function wholeFor(session, teammate) {
    const mate = mateOf(teammate);
    if (!isOn(mate)) return '';
    const st = load();
    const memories = live(st, teammate);
    const items = workOf(st, teammate);
    const whole = [M.memoryBlock({ me: mate, memories }), M.workBlock({ me: mate, work: items, now: now() })].filter(Boolean).join('\n');
    if (!whole) return '';
    if (session && SESSION.test(session)) save((s2) => { s2.told[session] = M.toldNow({ memories, work: items, now: now() }); });
    return `<conn-memory-update>\n${whole.split('\n').map((l) => (l.startsWith('- ') || l.startsWith('<') ? l : `- ${l}`)).join('\n')}\n</conn-memory-update>`;
  }

  // ------------------------------------------------------------ the tools

  /* One memory tool call, as the calling chat's teammate: nothing in the
     arguments can reach another teammate's notes. `ctx` is { mate, chat,
     session, item, origin, from, mode }. Answers { text, isError?, ids }. */
  function tool({ name, args = {}, ctx = {} } = {}) {
    const which = T.memoryTool(name);
    const fail = (why) => ({ text: T.notSaved(why), isError: true });
    const mate = ctx.mate;
    if (!mate) return fail(M.REFUSE.notTeammate());
    if (!isOn(mate)) return fail(M.REFUSE.off(mate.name));
    const by = { kind: 'tool', chat: ctx.chat || null, session: ctx.session || null, item: ctx.item || null };

    if (which === T.LIST) {
      const all = list(mate.id);
      if (!args.query) {
        const ess = all.filter((m) => m.tier === 'essential' && !m.archived);
        const rest = all.filter((m) => !(m.tier === 'essential' && !m.archived)).slice(0, 50);
        return { text: T.listText([...ess, ...rest], { max: ess.length + 50 }) };
      }
      // A query ranks the way search_history ranks notes; words that match
      // no note fall back to the plain contains-these-words list.
      const ranked = X.memoryIndex(all.map((m) => ({ id: m.id, text: m.text }))).search(args.query, 50);
      if (ranked.length) {
        const byId = new Map(all.map((m) => [m.id, m]));
        return { text: T.listText(ranked.map((h) => byId.get(h.id)), { max: 50 }) };
      }
      return { text: T.listText(all, { query: args.query || '' }) };
    }

    if (which === T.REMEMBER) {
      const res = add({
        teammate: mate.id,
        text: args.text,
        essential: args.essential === true,
        until: args.until,
        source: { ...by, origin: ctx.origin || 'person', from: ctx.from || null },
      });
      if (res.error) return fail(res.error);
      changed(mate.id, [res.memory.id], { chat: ctx.chat });
      const text = res.demoted ? T.RESULT.demoted(res.memory, M.essentialUsed(list(mate.id))) : T.RESULT.remembered(res.memory, res.count, res.used);
      return { text, ids: [res.memory.id] };
    }

    if (which === T.UPDATE) {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (args.delete === true) {
        const res = remove(id, by, { teammate: mate.id });
        if (res.error) return fail(res.error);
        changed(mate.id, [id], { chat: ctx.chat });
        return { text: T.RESULT.forgot(id), ids: [id] };
      }
      if (args.text === undefined && args.essential === undefined && args.until === undefined) return fail(M.REFUSE.nothing());
      const res = update(id, { text: args.text, essential: args.essential, until: args.until }, by, { teammate: mate.id });
      if (res.error) return fail(res.error);
      changed(mate.id, [id], { chat: ctx.chat });
      return { text: T.RESULT.updated(res.memory), ids: [id] };
    }

    if (which === T.SAVE_SKILL || which === T.READ_SKILL) {
      if (!skills) return fail('skills are not available here.');
      if (which === T.READ_SKILL) {
        const sk = skills.read(mate.id, args.name);
        return sk ? { text: sk.text } : fail(T.SKILL_REFUSE.unknown(args.name));
      }
      if (ctx.mode === 'plan') return fail(T.SKILL_REFUSE.plan());
      const res = skills.save(mate.id, args);
      if (res.error) return fail(res.error);
      emit('skills', { teammate: mate.id, name: res.name });
      return { text: T.skillSaved(res.name, res.replaced) };
    }

    return fail(`there is no memory tool called ${name}.`);
  }

  return {
    list, entries, counts, searchable, essentialUsed, add, update, remove, pin, setTier, setUntil, restore, archiveAll, undo, forgetAll,
    note, parts, tool, isOn, work, workDo, workTool, cursors, setCursors, clearCursors, markTold, deltaFor, wholeFor, migrateNow,
    reviewMark, markReviewed, hideSession, hidden, changed,
    settings: settingsOf,
  };
}

module.exports = { createMemory, readMemories, FILE_NAME: 'memories.json' };
