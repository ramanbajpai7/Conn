'use strict';
/* Action cards (teammates phase 6c, spec section 5): what a teammate asked
   the person with ask_person, and how the person answered.

   The tool call in the transcript is the card's anchor; this store says what
   state it is in, so a card answered on Home, after a reload or in another
   window reads the same everywhere. Answering goes through here whatever
   surface it came from, then main relays the answer to the window, which
   queues it into the teammate's chat as a <conn-answer> message.

   actions.json sits beside team-messages.json and is kept the same way:
   reads never throw, writes go to a temporary file and are renamed, a save
   reads the file first and keeps other windows' entries. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const A = require('../shared/action-tool');
const { takeLock, releaseLock } = require('./file-lock');

const KEEP = 500;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const STATES = new Set(['open', 'answered', 'dismissed', 'expired']);

function readCards(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const list = Array.isArray(raw?.actions) ? raw.actions : [];
  return prune(list.filter((e) => e && A.ID.test(String(e.id || '')) && STATES.has(e.state) && Number(e.at) > 0
    && typeof e.title === 'string' && Array.isArray(e.options)), now);
}

function prune(list, now = Date.now()) {
  return list.filter((e) => e.state === 'open' || e.at > now - KEEP_MS).sort((a, b) => a.at - b.at).slice(-KEEP);
}

function createActions({ file, relay, emit = () => {}, now = Date.now, teammateOf = () => null, sessionOf = () => null, messengerOn = () => true } = {}) {
  let cards = readCards(file, now());
  const touched = new Set();
  // Notices owed to a teammate's next message, by teammate: cards that
  // expired unanswered (spec section 5.4).
  const owed = new Map();

  const byId = (id) => cards.find((c) => c.id === id) || null;

  function save() {
    const disk = readCards(file, now());
    const theirs = disk.filter((e) => !touched.has(e.id) && !cards.some((x) => x.id === e.id));
    // Another window's answer to a card this process also holds wins: the
    // newer state is the one that moved off `open`.
    for (const e of disk) {
      const mine = byId(e.id);
      if (mine && mine.state === 'open' && e.state !== 'open') Object.assign(mine, e);
    }
    cards = prune([...cards, ...theirs], now());
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ actions: cards }, null, 1));
      fs.renameSync(tmp, file);
      return true;
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
      return false;
    }
  }

  function changed(...list) {
    for (const c of list) if (c) touched.add(c.id);
    const saved = save();
    if (saved) emit('changed', list.filter(Boolean).map((c) => ({ ...c })));
    return saved;
  }

  /* Open cards past their week are marked expired as the store is read; the
     teammate hears of it on its next message, not by being woken. */
  function expire() {
    const t = now();
    const gone = cards.filter((c) => c.state === 'open' && c.at < t - A.LIMITS.expireMs);
    for (const c of gone) {
      c.state = 'expired';
      note(c);
    }
    if (gone.length) changed(...gone);
    return gone.length;
  }

  function note(c) {
    if (!c.teammate) return;
    const list = owed.get(c.teammate) || [];
    const title = c.title.length > 40 ? `${c.title.slice(0, 40)}…` : c.title;
    list.push(`- card ${c.id} "${title}" expired unanswered`);
    owed.set(c.teammate, list);
  }

  // Pick up what another window wrote since: answers and new cards.
  function refresh() {
    const before = JSON.stringify(cards.map((c) => [c.id, c.state]));
    save();
    expire();
    if (JSON.stringify(cards.map((c) => [c.id, c.state])) !== before) emit('changed', []);
  }

  expire();

  return {
    /* The tool: a card from a teammate's chat. Returns the agent's text. */
    open({ chat = null, args, toolUseId = null, origin = 'person' } = {}) {
      const fail = (why) => ({ text: A.notShown(why), isError: true });
      if (!chat) return fail(A.REFUSE.terminal());
      const mate = teammateOf(chat);
      if (!mate) return fail(A.REFUSE.notTeammate());
      if (!messengerOn()) return fail(A.REFUSE.off());
      const { card, problem } = A.problems(args);
      if (problem) return fail(problem);
      expire();
      const mine = cards.filter((c) => c.teammate === mate.id && c.state === 'open');
      const same = mine.find((c) => c.title === card.title && JSON.stringify(c.options) === JSON.stringify(card.options));
      if (same) return fail(A.REFUSE.duplicate(same.id));
      if (mine.length >= A.LIMITS.open) return fail(A.REFUSE.open(mine.length));
      let id;
      do id = `act_${crypto.randomBytes(3).toString('hex')}`; while (byId(id));
      const c = {
        id,
        at: now(),
        teammate: mate.id,
        name: mate.name,
        chat,
        session: sessionOf(chat),
        toolUseId: typeof toolUseId === 'string' ? toolUseId : null,
        ...card,
        work: card.work || null,
        origin,
        state: 'open',
        answer: null,
        answeredAt: null,
        by: null,
        pid: process.pid,
      };
      const before = cards.slice();
      cards.push(c);
      if (!changed(c)) {
        // The tool must not promise an unsaved card, nor let a failed attempt
        // consume a slot or reappear on the next unrelated save.
        cards = before;
        touched.delete(c.id);
        return fail('could not save that card. Try again.');
      }
      return { text: A.shownText(id), card: { ...c } };
    },

    /* The person answered, from whichever surface. Recorded first, then the
       answer goes to the window as a message into the card's chat. */
    async answer(id, { labels = [], other = '', dismissed = false, by = 'chat' } = {}) {
      const lock = `${file}.lock`;
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch {
        return { error: 'Could not save that answer. Try again.' };
      }
      if (!takeLock(lock, { pid: process.pid })) return { error: 'Another window is saving an answer. Try again.' };
      let c;
      let picked;
      let wrote;
      try {
        // Refresh and persist under one claim: a stale window cannot overwrite
        // a decision made elsewhere between its last list read and this click.
        cards = readCards(file, now());
        expire();
        c = byId(id);
        if (!c) return { error: 'That card is gone.' };
        if (c.state !== 'open') return { error: c.state === 'expired' ? 'That card expired.' : 'That card was already answered.' };
        const allowed = new Set(c.options.map((o) => o.label));
        picked = dismissed ? [] : (Array.isArray(labels) ? labels : [labels]).filter((l) => allowed.has(l));
        wrote = dismissed || !c.other ? '' : String(other || '').trim().slice(0, A.LIMITS.other);
        if (!dismissed && !picked.length && !wrote) return { error: 'Pick an option.' };
        if (!dismissed && c.kind !== 'multi' && picked.length > 1) picked.length = 1;
        const before = { ...c };
        const wasTouched = touched.has(c.id);
        Object.assign(c, {
          state: dismissed ? 'dismissed' : 'answered',
          answer: dismissed ? null : { labels: picked, other: wrote },
          answeredAt: now(),
          by: ['chat', 'home', 'phone'].includes(by) ? by : 'chat',
        });
        if (!changed(c)) {
          Object.assign(c, before);
          if (!wasTouched) touched.delete(c.id);
          return { error: 'Could not save that answer. Try again.' };
        }
      } finally { releaseLock(lock); }
      // Delivery can wait on another window. The saved terminal state keeps
      // the decision once-only; the filesystem claim need not wait with it.
      const body = A.answerBody({ labels: picked, other: wrote, dismissed }, c.kind);
      const res = await relay.forward({
        to: { teammate: c.teammate, chat: c.chat, session: c.session },
        text: A.wrapAnswer({ id: c.id, title: c.title, body }),
        action: { id: c.id, title: c.title, body },
      });
      if (res?.error) return { ok: true, delivered: false, error: res.error };
      return { ok: true, delivered: true, chat: res.chat || c.chat };
    },

    list({ teammate = null, state = null, chat = null } = {}) {
      expire();
      return cards.filter((c) => (!teammate || c.teammate === teammate) && (!state || c.state === state) && (!chat || c.chat === chat))
        .map((c) => ({ ...c }));
    },

    get: (id) => (byId(id) ? { ...byId(id) } : null),
    expire,
    refresh,

    // A chat the person deleted: its open cards can no longer be answered there.
    forgetChat(chat, session = null) {
      const gone = cards.filter((c) => c.state === 'open' && ((chat && c.chat === chat) || (session && c.session === session)));
      for (const c of gone) { c.state = 'expired'; note(c); }
      if (gone.length) changed(...gone);
    },

    // A teammate that was deleted: nobody is left to read the answers.
    forgetTeammate(teammate) {
      const gone = cards.filter((c) => c.teammate === teammate && c.state === 'open');
      for (const c of gone) c.state = 'expired';
      if (gone.length) changed(...gone);
      owed.delete(teammate);
    },

    // The notices owed to this teammate's next message, taken once.
    noticesFor(teammate) {
      const list = owed.get(teammate) || [];
      owed.delete(teammate);
      return list;
    },

    openCount: (teammate) => cards.filter((c) => c.teammate === teammate && c.state === 'open').length,
  };
}

module.exports = { createActions, readCards, FILE_NAME: 'actions.json' };
