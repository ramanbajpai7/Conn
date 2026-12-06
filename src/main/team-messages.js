'use strict';
/* Teammates messaging each other (teammates phase 3): who may send what to
   whom, the ledger of every message, and the replies that go back on their
   own.

   Every path reaches `send`: Claude's in-process tool, the bridge route that
   codex, the ACP agents and a terminal call, and `conn message`. Main does
   not own the chats' queues, the window does, so a message is handed to the
   window over a relay (window-relay.js, as the phone's are) and is only "sent"
   once the window says it is in a queue.

   Main does own what each turn is for. A turn the person started opens a new
   chain at depth 0; a request delivered from a turn at depth d runs at d + 1;
   a reply runs at the depth of the turn that asked. The guard rails read that
   and the ledger, in one pure function, `judge`, so a fast check can hold the
   numbers (scripts/team-messages-check.mjs).

   The ledger is a file beside teammates.json, kept the same way: reads never
   throw, writes go to a temporary file and are renamed. Another window is
   another process with its own ledger in memory, so a save reads the file
   first and keeps whatever entries this process has not touched. An entry
   left queued or working by a process that is gone is marked failed when the
   file is read, since its queue went with that window. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
  LIMITS, TEXT_MAX, PREVIEW_MAX, REFUSE, notSent, ago, sentText, wrapTeamMessage, replyBody, signature,
} = require('../shared/team-message');

const KEEP = 1000;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const TERMINAL = 'a terminal agent';

const STATES = new Set(['queued', 'working', 'answered', 'removed', 'failed', 'refused']);
const OPEN = new Set(['queued', 'working']);
// What a message costs once it was really handed over: one never delivered,
// refused or taken out of a queue ran no turn.
const counts = (e) => e.state === 'queued' || e.state === 'working' || e.state === 'answered';

const length = (s) => Array.from(s).length;
const preview = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_MAX);
const newId = () => `tmsg_${crypto.randomBytes(4).toString('hex')}`;
const newChain = () => `ch_${crypto.randomBytes(5).toString('hex')}`;
const hhmm = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/* The requests a request came through, oldest first, by their senders: the
   path a hop refusal names. */
function pathOf(ledger, requestId) {
  const byId = new Map(ledger.map((e) => [e.id, e]));
  const out = [];
  const seen = new Set();
  for (let e = byId.get(requestId); e && !seen.has(e.id); e = byId.get(e.parent)) {
    seen.add(e.id);
    if (e.kind === 'request') out.unshift(e.from?.label || TERMINAL);
  }
  return out;
}

/* Whether a message may go, and if not why not and whether the person is
   asked about it. Pure: the ledger as it stands, the sending turn's origin
   ({ chain, depth, request }), the attempt ({ from, to, toName, sig }: the
   teammates' ids, the receiver's name and the text's signature), the time,
   the limits and what the person has let carry on. Null to send; otherwise
   { rule, why, pause }. */
function judge(ledger, origin, attempt, now, limits = LIMITS, forgiven = {}) {
  const depth = origin?.depth || 0;
  if (depth >= limits.hops) {
    return { rule: 'hops', why: REFUSE.hops(depth, pathOf(ledger, origin.request)) };
  }

  const waiting = ledger.filter((e) => e.kind === 'request' && e.to?.teammate === attempt.to && e.state === 'queued').length;
  if (waiting >= limits.queue) return { rule: 'queue', why: REFUSE.queue(attempt.toName, waiting) };

  const chain = origin?.chain ? ledger.filter((e) => e.chain === origin.chain && counts(e)) : [];
  const spared = (origin?.chain && forgiven.chains?.[origin.chain]) || {};
  if (chain.length - (spared.turns || 0) >= limits.perRequest) {
    return { rule: 'turns', why: REFUSE.turns(limits.perRequest), pause: true };
  }

  // Replies count here but are never refused by it: they close work.
  const hour = ledger.filter((e) => counts(e) && e.at > now - HOUR).sort((a, b) => a.at - b.at);
  if (hour.length >= limits.perHour) {
    const frees = hour[hour.length - limits.perHour];
    return { rule: 'hour', why: REFUSE.hour(limits.perHour, frees ? hhmm(frees.at + HOUR) : '') };
  }

  const key = `${attempt.from || ''}>${attempt.to}>${attempt.sig}`;
  const after = Math.max(now - limits.repeatMs, forgiven.repeat?.[key] || 0);
  const same = ledger.filter((e) => e.kind === 'request' && counts(e) && (e.from?.teammate || '') === (attempt.from || '')
    && e.to?.teammate === attempt.to && e.sig === attempt.sig && e.at > after).pop();
  if (same) return { rule: 'repeat', why: REFUSE.repeat(attempt.toName, ago(now - same.at)), pause: true, key };

  const pair = [attempt.from || '', attempt.to].sort().join('|');
  const between = chain.filter((e) => e.kind === 'request'
    && [e.from?.teammate || '', e.to?.teammate].sort().join('|') === pair).length;
  if (between - (spared.loops?.[pair] || 0) >= limits.loop) {
    return { rule: 'loop', why: REFUSE.loop(attempt.toName, between), pause: true, pair };
  }
  return null;
}

/* The entries a file holds, each checked, the newest KEEP and none older than
   KEEP_MS. */
function readLedger(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const list = Array.isArray(raw?.messages) ? raw.messages : Array.isArray(raw) ? raw : [];
  return prune(list.filter((e) => e && typeof e.id === 'string' && /^tmsg_[a-z0-9]+$/.test(e.id)
    && (e.kind === 'request' || e.kind === 'reply') && STATES.has(e.state) && Number(e.at) > 0
    && e.from && typeof e.from === 'object' && e.to && typeof e.to === 'object'), now);
}

function prune(list, now = Date.now()) {
  return list.filter((e) => e.at > now - KEEP_MS).sort((a, b) => a.at - b.at).slice(-KEEP);
}

function createTeamMessages({
  teammates, settings, setMessaging = () => {}, relay, file, now = Date.now,
  teammateOf = () => null, sessionOf = () => null, dirOf = () => null, modeOf = () => 'ask',
  elsewhere = async () => [], emit = () => {}, isAlive = alive,
  // Project work (phase 6c): whether work started while answering a request
  // is still out, and which request a work report's turn answers.
  workOwedFor = () => false, workRequestOf = () => null,
} = {}) {
  let ledger = readLedger(file, now());
  // Ours to settle no longer: their window is gone, and its queues with it.
  const stale = ledger.filter((e) => OPEN.has(e.state) && e.pid !== process.pid && !isAlive(e.pid));
  for (const e of stale) Object.assign(e, { state: 'failed', reason: 'Conn closed before it was answered.' });
  const touched = new Set(stale.map((e) => e.id));
  if (stale.length) save();

  const origins = new Map();   // chat -> { chain, depth, request }
  const held = new Map();      // request id -> { text, turn }
  const pauses = new Map();    // pause id -> { id, chat, chain, rule, key, pair, from, to }
  const forgiven = { chains: {}, repeat: {} };

  const byId = (id) => (id ? ledger.find((e) => e.id === id) || null : null);

  function save() {
    // What another window wrote since, kept, with this process's own entries
    // as this process has them.
    const theirs = readLedger(file, now()).filter((e) => !touched.has(e.id) && !ledger.some((x) => x.id === e.id));
    ledger = prune([...ledger, ...theirs], now());
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ messages: ledger }, null, 1));
      fs.renameSync(tmp, file);
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }

  function changed(...entries) {
    for (const e of entries) if (e) touched.add(e.id);
    save();
    emit('changed', entries.filter(Boolean).map((e) => ({ ...e })));
  }

  function add(entry) {
    ledger.push(entry);
    changed(entry);
    return entry;
  }

  const limits = () => {
    const s = settings() || {};
    const perHour = Number.isInteger(s.perHour) ? s.perHour : LIMITS.perHour;
    return { ...LIMITS, perHour };
  };

  // Anything still out on behalf of a request: a message sent while working
  // on it, or the reply to one, not yet answered, removed or failed.
  function open(requestId) {
    if (workOwedFor(requestId)) return true;
    return ledger.some((e) => OPEN.has(e.state) && (
      (e.kind === 'request' && e.parent === requestId)
      || (e.kind === 'reply' && byId(e.parent)?.parent === requestId)));
  }

  /* A request whose reply was held for work it handed on, now that nothing
     will come back for it: the last of that work was removed or failed, so
     no turn will end to send it. */
  function settle(requestId) {
    const r = byId(requestId);
    if (r && r.held && held.has(r.id) && !open(r.id)) answer(r);
  }

  function answer(r) {
    const h = held.get(r.id) || { text: replyBody({ name: r.to.label, text: '' }), turn: null };
    held.delete(r.id);
    r.held = false;
    // A terminal has no chat for the answer to go back to.
    if (!r.from.chat) {
      r.state = 'answered';
      changed(r);
      return;
    }
    // Stopped: nothing more goes between teammates, replies included.
    if (!settings()?.messaging) {
      Object.assign(r, { state: 'removed', reason: 'Teammate messages were stopped.' });
      changed(r);
      settle(r.parent);
      return;
    }
    r.state = 'answered';
    const reply = {
      id: newId(),
      at: now(),
      kind: 'reply',
      ...(r.run && { source: 'routine', run: r.run }),
      chain: r.chain,
      depth: Math.max(0, r.depth - 1),
      parent: r.id,
      from: { ...r.to },
      to: { ...r.from },
      turn: h.turn,
      text: preview(h.text),
      sig: signature(h.text),
      state: 'queued',
      reason: '',
      pid: process.pid,
    };
    ledger.push(reply);
    changed(r, reply);
    relay.forward({
      kind: 'reply',
      to: { teammate: r.from.teammate, chat: r.from.chat, session: r.from.session, dir: r.from.dir },
      text: wrapTeamMessage({ id: reply.id, from: r.to.label, kind: 'reply', text: h.text }),
      team: { id: reply.id, kind: 'reply', from: r.to.label, teammate: r.to.teammate },
    }).then((res) => {
      if (res?.error) {
        Object.assign(reply, { state: 'failed', reason: res.error });
        changed(reply);
        settle(r.parent);
        return;
      }
      reply.to = { ...reply.to, chat: res.chat || reply.to.chat, session: res.session || reply.to.session };
      changed(reply);
    });
  }

  function pause(chat, origin, verdict, me, to) {
    if (!chat) return;
    for (const p of pauses.values()) if (p.chat === chat && p.chain === origin.chain && p.rule === verdict.rule) return;
    const p = { id: `tp_${crypto.randomBytes(4).toString('hex')}`, chat, chain: origin.chain, rule: verdict.rule, key: verdict.key, pair: verdict.pair, from: me.name, to: to.name };
    pauses.set(p.id, p);
    emit('pause', {
      id: p.id,
      chat,
      title: `${me.name} and ${to.name} keep messaging each other on this request`,
      why: verdict.why,
    });
  }

  return {
    judge,

    ledger: () => ledger.map((e) => ({ ...e })),

    async send({ chat = null, args } = {}) {
      const t = now();
      const fail = (why) => ({ text: notSent(why), isError: true });
      if (!settings()?.messaging) return fail(REFUSE.off());
      const me = chat ? teammateOf(chat) : null;
      if (chat && !me) return fail(REFUSE.notTeammate());
      if (chat && modeOf(chat) === 'plan') return fail(REFUSE.plan());
      const name = typeof args?.to === 'string' ? args.to.trim() : '';
      const text = typeof args?.text === 'string' ? args.text : '';
      if (!name) return fail(REFUSE.noName());
      if (!text.trim()) return fail(REFUSE.empty());
      if (length(text) > TEXT_MAX) return fail(REFUSE.tooLong());
      const team = teammates.list();
      const to = team.find((x) => x.id === name) || team.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
      if (!to) return fail(REFUSE.unknown(name, team.filter((x) => x.id !== me?.id)));
      if (me && to.id === me.id) return fail(REFUSE.self());

      const origin = (chat && origins.get(chat)) || { chain: null, depth: 0, request: null };
      if (!origin.chain) {
        origin.chain = newChain();
        if (chat) origins.set(chat, origin);
      }
      const sig = signature(text);
      const verdict = judge(ledger, origin, { from: me?.id || null, to: to.id, toName: to.name, sig }, t, limits(), forgiven);
      const from = {
        teammate: me?.id || null,
        chat,
        session: chat ? sessionOf(chat) : null,
        label: me ? me.name : TERMINAL,
        dir: chat ? dirOf(chat) : null,
      };
      const entry = {
        id: newId(),
        at: t,
        kind: 'request',
        // A chain a routine run started is marked, so a held reply still
        // finds its way and phase 8 can count what routines cost.
        ...(origin.routine && { source: 'routine', run: origin.routine }),
        chain: origin.chain,
        depth: (origin.depth || 0) + 1,
        parent: origin.request || null,
        from,
        to: { teammate: to.id, chat: null, session: null, label: to.name, dir: to.dir },
        text: preview(text),
        sig,
        state: verdict ? 'refused' : 'queued',
        reason: verdict ? verdict.why : '',
        pid: process.pid,
      };
      add(entry);
      if (verdict) {
        if (verdict.pause && me) pause(chat, origin, verdict, me, to);
        return fail(verdict.why);
      }

      // A chat of the receiver's that another window is running is not
      // resumed here a second time; the window starts a new one instead.
      const busyElsewhere = await Promise.race([
        Promise.resolve().then(elsewhere).catch(() => []),
        new Promise((r) => setTimeout(() => r([]), 1500)),
      ]);
      const res = await relay.forward({
        kind: 'request',
        to: { teammate: to.id },
        elsewhere: Array.isArray(busyElsewhere) ? busyElsewhere : [],
        text: wrapTeamMessage({ id: entry.id, from: from.label, kind: 'request', terminal: !chat, text }),
        team: { id: entry.id, kind: 'request', from: from.label, teammate: from.teammate, ...(!chat && { terminal: true }) },
      });
      if (res?.error) {
        Object.assign(entry, { state: 'failed', reason: res.error });
        changed(entry);
        settle(entry.parent);
        return fail(REFUSE.undelivered(to.name, res.error));
      }
      entry.to = { ...entry.to, chat: res.chat || null, session: res.session || null };
      changed(entry);
      const ahead = Number.isInteger(res.ahead) ? res.ahead : 0;
      return { text: sentText({ to, started: !res.busy && !ahead, ahead, terminal: !chat, id: entry.id }) };
    },

    /* The window sent a turn: the person's own message (no team), a routine
       run's (`routine`, its run id: a new chain at depth 0 like the person's,
       marked as the run's), or the message or reply with this id. */
    started({ chat, team, routine = null } = {}) {
      if (!chat) return;
      const e = byId(team?.id);
      if (!e) {
        origins.set(chat, { chain: newChain(), depth: 0, request: null, ...(routine && { routine }) });
        return;
      }
      e.to = { ...e.to, chat, session: e.to.session || sessionOf(chat) };
      const run = e.run ? { routine: e.run } : {};
      if (e.kind === 'request') origins.set(chat, { chain: e.chain, depth: e.depth, request: e.id, ...run });
      else origins.set(chat, { chain: e.chain, depth: e.depth, request: byId(e.parent)?.parent || null, ...run });
      if (e.state === 'queued') e.state = 'working';
      changed(e);
    },

    /* A turn a message or a reply started has ended. Its last text answers
       the request the turn was working on, unless that request handed work
       on that has not come back yet: then the answer waits for the turn that
       handles the last of it. */
    turnEnded({ chat, id, text = '', failed = false, stopped = false, error = '' } = {}) {
      const e = byId(id);
      if (!e) {
        // A project work report's turn (phase 6c): if the work was started
        // while answering a teammate's request, this turn may be the one
        // whose words go back, once nothing else is out.
        const r = byId(workRequestOf(id));
        if (!r || !OPEN.has(r.state)) return;
        held.set(r.id, { text: replyBody({ name: r.to.label, text, failed, stopped, error }), turn: null });
        if (open(r.id)) {
          r.held = true;
          changed(r);
          return;
        }
        answer(r);
        return;
      }
      e.to = { ...e.to, session: e.to.session || sessionOf(chat) };
      let r = e;
      if (e.kind === 'reply') {
        if (OPEN.has(e.state)) e.state = 'answered';
        r = byId(byId(e.parent)?.parent);
      }
      changed(e);
      if (!r || !OPEN.has(r.state)) return;
      held.set(r.id, { text: replyBody({ name: r.to.label, text, failed, stopped, error }), turn: e.id });
      if (open(r.id)) {
        r.held = true;
        changed(r);
        return;
      }
      answer(r);
    },

    // The person took a message out of a queue, or its chat went.
    removed(id) {
      const e = byId(id);
      if (!e || e.state !== 'queued') return false;
      Object.assign(e, { state: 'removed', reason: 'Taken out of the queue.' });
      changed(e);
      settle(e.kind === 'request' ? e.parent : byId(e.parent)?.parent);
      return true;
    },

    // Let them carry on, or stop here. Carrying on forgives the rule that
    // tripped for that request; the window sends the person's "Carry on."
    carryOn(id, go = true) {
      const p = pauses.get(id);
      if (!p) return { error: 'That question was already answered.' };
      pauses.delete(id);
      if (go) {
        const chain = (forgiven.chains[p.chain] ||= { turns: 0, loops: {} });
        const live = ledger.filter((e) => e.chain === p.chain && counts(e));
        if (p.rule === 'turns') chain.turns = live.length;
        if (p.rule === 'loop') chain.loops[p.pair] = live.filter((e) => e.kind === 'request' && [e.from?.teammate || '', e.to?.teammate].sort().join('|') === p.pair).length;
        if (p.rule === 'repeat') forgiven.repeat[p.key] = now();
      }
      return { ok: true, chat: p.chat };
    },

    /* Stop teammate messages: the setting goes off, and every message still
       waiting is taken out (the window empties its queues; this marks them).
       Turns already running go on. */
    stopAll() {
      setMessaging(false);
      const gone = ledger.filter((e) => e.state === 'queued');
      for (const e of gone) Object.assign(e, { state: 'removed', reason: 'Teammate messages were stopped.' });
      if (gone.length) changed(...gone);
      for (const p of pauses.values()) emit('pauseGone', { id: p.id, chat: p.chat });
      pauses.clear();
      return { ok: true, removed: gone.map((e) => e.id) };
    },

    // A chat this window closed or deleted: nothing runs in it any more.
    forgetChat(chat) { origins.delete(chat); },

    /* A project work report's turn (phase 6c) runs at the chain and depth of
       the turn that started the work, as a reply does. */
    adopt(chat, origin) {
      if (!chat || !origin) return;
      origins.set(chat, {
        chain: origin.chain || newChain(), depth: origin.depth || 0, request: origin.request || null, ...(origin.routine && { routine: origin.routine }),
      });
    },
    // A held reply whose last work came back with nothing to say.
    settleWork(requestId) { settle(requestId); },

    /* Whether work a chat handed to teammates is still out: a message it
       sent not yet answered, or a reply to it not yet handled. A routine run
       ends only once nothing is (phase 3's delegation rule). */
    owed(chat) {
      // A reply already working is the turn now ending, so it is not owed.
      return ledger.some((e) => e.pid === process.pid
        && ((e.kind === 'request' && e.from?.chat === chat && OPEN.has(e.state))
          || (e.kind === 'reply' && e.to?.chat === chat && e.state === 'queued')));
    },

    // What the turn running in a chat is for. The routine tools read it.
    originOf: (chat) => origins.get(chat) || null,
    // One ledger entry, copied: the memory tools name the sender of the
    // message a note was saved in answer to.
    entry: (id) => (byId(id) ? { ...byId(id) } : null),
    pauses: () => [...pauses.values()],
  };
}

module.exports = { createTeamMessages, judge, pathOf, readLedger, FILE_NAME: 'team-messages.json', TERMINAL };
