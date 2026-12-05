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
   teammate's own agent CLI. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const M = require('../shared/memory');
const T = require('../shared/memory-tool');

const { LIMITS } = M;
const newId = () => `mem_${crypto.randomBytes(6).toString('hex')}`;
const SESSION = /^[A-Za-z0-9_-]{4,128}$/;

function readFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { data: null, corrupt: false }; }
  try { return { data: JSON.parse(text), corrupt: false }; } catch { return { data: null, corrupt: true }; }
}

/* The file's contents, each entry checked: a hand-edited file loses the
   entry it broke, not the list. */
function readMemories(file, now = Date.now()) {
  const { data, corrupt } = readFile(file);
  const list = (Array.isArray(data?.memories) ? data.memories : []).map(M.normalize).filter(Boolean);
  const hidden = {};
  for (const [id, at] of Object.entries(data?.hidden || {})) {
    if (SESSION.test(id) && Number(at) > 0 && now - Number(at) < LIMITS.reviewsMs) hidden[id] = Number(at);
  }
  return {
    memories: M.mergeMemories(list, [], now),
    reviews: M.mergeReviews(data?.reviews || {}, {}, now),
    hidden,
    corrupt,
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

  // The file as it is now. Small (at most 100 short notes a teammate), so it
  // is read whole each time rather than cached and guessed at.
  function load() {
    const got = readMemories(file, now());
    if (got.corrupt && !setAside) {
      setAside = true;
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
    }
    return got;
  }

  /* One change: read, change, then merge with whatever another window wrote
     meanwhile, the newer of each entry winning. `change` mutates the state
     it is handed and answers what the caller should get back. */
  function save(change) {
    const state = load();
    const out = change(state);
    const fresh = load();
    const merged = {
      memories: M.mergeMemories(fresh.memories, state.memories, now()),
      reviews: M.mergeReviews(fresh.reviews, state.reviews, now()),
      hidden: { ...fresh.hidden, ...state.hidden },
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

  const list = (teammate) => M.order(live(load(), teammate));
  // Live notes and tombstones both: the window's lines read "undone" off a
  // tombstone, and a line under a turn needs it for the day it is kept.
  const entries = (teammate) => load().memories.filter((m) => m.teammate === teammate);
  const counts = () => {
    const out = {};
    for (const m of load().memories) if (!m.deleted) out[m.teammate] = (out[m.teammate] || 0) + 1;
    return out;
  };

  // ------------------------------------------------------------ writes

  /* A new note. `source` says where it came from. Refused with { error,
     code, id? } in the same words as the tool. */
  function add({ teammate, text, source = { kind: 'person' }, pinned = false } = {}) {
    if (!mateOf(teammate)) return { error: M.REFUSE.notTeammate(), code: 'teammate' };
    return save((state) => {
      const mine = live(state, teammate);
      const wrong = M.problems(text, mine);
      if (wrong) return { error: wrong.why, code: wrong.code, ...(wrong.id && { id: wrong.id }) };
      if (mine.length >= LIMITS.count) return { error: M.REFUSE.full(), code: 'full' };
      const t = now();
      const m = M.normalize({ id: newId(), teammate, text: M.tidy(text), pinned, source, createdAt: t, updatedAt: t });
      state.memories.push(m);
      return { memory: m, count: mine.length + 1 };
    });
  }

  /* A note changed. `by` is { kind, chat, session, item } for a tool or a
     review, which keeps the text before (prev) so the line's Undo can put it
     back; the person's own edit marks personAt, after which an earlier
     tool's Undo would throw the edit away and is not offered. */
  function update(id, { text } = {}, by = { kind: 'person' }, { teammate = null } = {}) {
    return save((state) => {
      const m = byId(state, id);
      if (!m || m.deleted || (teammate && m.teammate !== teammate)) return { error: M.REFUSE.unknown(id), code: 'unknown' };
      const wrong = M.problems(text, live(state, m.teammate), { except: id });
      if (wrong) return { error: wrong.why, code: wrong.code, ...(wrong.id && { id: wrong.id }) };
      const t = now();
      if (by.kind === 'person') Object.assign(m, { text: M.tidy(text), personAt: t, updatedAt: t });
      else Object.assign(m, { prev: m.text, text: M.tidy(text), changedBy: { ...by, at: t }, updatedAt: t });
      return { memory: { ...m } };
    });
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
        was: { text: m.text, pinned: m.pinned, source: m.source, changedBy: by.kind === 'person' ? m.changedBy : { ...by, at: t }, createdAt: m.createdAt },
        ...(by.item && { by: by.item }),
      });
      return { ok: true, memory: m };
    });
  }

  function pin(id, on = true) {
    return save((state) => {
      const m = byId(state, id);
      if (!m || m.deleted) return { error: M.REFUSE.unknown(id) };
      Object.assign(m, { pinned: !!on, updatedAt: now() });
      return { memory: { ...m } };
    });
  }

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
            id: m.id, teammate: m.teammate, text: m.was.text, pinned: m.was.pinned, source: m.was.source,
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

  // ------------------------------------------------------------ what it is told

  /* The memory note, the skills note and the <conn-memory> block, as one
     paragraph group for a session about to start, or '' with memory off.
     `prefix` names the tools the way this agent sees them. */
  function note(teammate, { prefix = '', native = false } = {}) {
    const mate = mateOf(teammate);
    if (!isOn(mate)) return '';
    const mine = skills ? skills.list(teammate) : [];
    return [
      T.memoryNote(prefix),
      T.skillsNote({ skills: mine, prefix, native: native && mine.length > 0 }),
      M.memoryBlock({ me: mate, memories: list(teammate) }),
    ].filter(Boolean).join('\n\n');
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

    if (which === T.LIST) return { text: T.listText(list(mate.id), { query: args.query || '' }) };

    if (which === T.REMEMBER) {
      const res = add({
        teammate: mate.id,
        text: args.text,
        source: { ...by, origin: ctx.origin || 'person', from: ctx.from || null },
      });
      if (res.error) return fail(res.error);
      changed(mate.id, [res.memory.id], { chat: ctx.chat });
      return { text: T.RESULT.remembered(res.memory, res.count), ids: [res.memory.id] };
    }

    if (which === T.UPDATE) {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (args.delete === true) {
        const res = remove(id, by, { teammate: mate.id });
        if (res.error) return fail(res.error);
        changed(mate.id, [id], { chat: ctx.chat });
        return { text: T.RESULT.forgot(id), ids: [id] };
      }
      if (args.text === undefined) return fail(M.REFUSE.nothing());
      const res = update(id, { text: args.text }, by, { teammate: mate.id });
      if (res.error) return fail(res.error);
      changed(mate.id, [id], { chat: ctx.chat });
      return { text: T.RESULT.updated(res.memory), ids: [id] };
    }

    if (which === T.SAVE_SKILL || which === T.READ_SKILL) {
      if (!skills) return fail('skills are not available here.');
      if (which === T.READ_SKILL) {
        const s = skills.read(mate.id, args.name);
        return s ? { text: s.text } : fail(T.SKILL_REFUSE.unknown(args.name));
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
    list, entries, counts, add, update, remove, pin, undo, forgetAll, note, tool, isOn,
    reviewMark, markReviewed, hideSession, hidden, changed,
    settings: settingsOf,
  };
}

module.exports = { createMemory, readMemories, FILE_NAME: 'memories.json' };
