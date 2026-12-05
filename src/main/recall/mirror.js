'use strict';
/* The history mirror (teammates phase 5b, section 2): Conn's own copy of
   every teammate chat, on every CLI, so no CLI's cleanup can lose it.

   The turn tap listens where every teammate turn already passes through
   main: deliverTurn sees the prompt (prompt below) and the session's
   message stream sees the reply (message). A turn is assembled in memory and
   appended to chats/<head>.jsonl in one appendFileSync at its result. A chat
   lives in one process at a time, so each file has one writer. This was
   chosen over reading each CLI's store after every turn, which for an ACP
   agent means replaying the whole session; the tap is one path for all six
   CLIs and costs nothing per turn. The stores are read only for the
   backfill of chats from before mirroring, and to repair a gap.

   chats.json per teammate is the list of chats: head, ref tag, title,
   agents, folder, first and last turn, turns, bytes, and the backfill
   state. Turns are numbered from 1 across the chat: the backfilled ones
   (chats/<head>.pre.jsonl) first, then the live ones. A chat that existed
   before mirroring has its finished turns held in memory until its backfill
   has read the store, so the numbers never shift once written. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const R = require('../../shared/recall-record');
const F = require('./files');

const IDLE_GZ_MS = 30 * 24 * 60 * 60 * 1000;
const REPAIR_MS = 60 * 60 * 1000;
const CHATS_VERSION = 1;

function createMirror({
  root,                              // ~/.conn/teammates
  teammates,                         // { get(id), list() }
  on = () => true,                   // (mate) => whether to mirror this teammate now
  readStore = async () => null,      // ({ head, dir, teammate }) => { items, provider, providerAt? } | null
  allChats = () => [],               // () => [{ head, teammate, dir, at }], every teammate chat Conn knows of
  titleOf = () => '',                // (head) => the chat's title
  now = Date.now,
  log = () => {},
  emit = () => {},                   // ('appended' | 'removed' | 'wiped' | 'backfill', payload)
} = {}) {
  const live = new Map();     // chat key -> { turn, teammate, head, provider, cwd, session, fresh }
  const heads = new Map();    // chat key -> head, once known
  const lists = new Map();    // teammate -> chats.json, cached
  const held = new Map();     // `${teammate}/${head}` -> [records[]] waiting for the backfill
  const repaired = new Map(); // head -> when it was last repaired
  let backfilling = null;

  // ------------------------------------------------------------ chats.json

  const listFile = (teammate) => path.join(F.historyDir(root, teammate), 'chats.json');

  function list(teammate) {
    if (!F.TEAMMATE.test(String(teammate || ''))) return { version: CHATS_VERSION, since: 0, chats: {} };
    if (!lists.has(teammate)) {
      const data = F.readJson(listFile(teammate));
      lists.set(teammate, data && typeof data.chats === 'object' ? data : { version: CHATS_VERSION, since: 0, chats: {} });
    }
    return lists.get(teammate);
  }

  // Another process may have written it (a second window's chats).
  function reload(teammate) {
    lists.delete(teammate);
    return list(teammate);
  }

  function saveList(teammate) {
    const data = list(teammate);
    if (!F.ensurePrivate(F.historyDir(root, teammate))) return false;
    return F.writeAtomic(listFile(teammate), JSON.stringify(data, null, 1));
  }

  function entryOf(teammate, head, { create = false, dir = null } = {}) {
    const data = list(teammate);
    let e = data.chats[head];
    if (!e && create) {
      const taken = new Set(Object.values(data.chats).map((c) => c.tag));
      e = {
        head, tag: F.tagFor(head, taken), title: '', providers: [], dir: dir || null,
        firstAt: 0, lastAt: 0, turns: 0, pre: 0, bytes: 0, backfill: 'none', lost: false,
      };
      data.chats[head] = e;
      if (!data.since) data.since = now();
    }
    return e || null;
  }

  // ------------------------------------------------------------ writing

  function ensureDirs(teammate) {
    return F.ensurePrivate(F.historyDir(root, teammate)) && F.ensurePrivate(F.chatsDir(root, teammate));
  }

  // A gzipped chat that gets a new turn is unpacked first: appends go to plain text.
  function unpack(teammate, head) {
    const gz = F.gzFile(root, teammate, head);
    if (!fs.existsSync(gz)) return;
    try {
      fs.writeFileSync(F.liveFile(root, teammate, head), zlib.gunzipSync(fs.readFileSync(gz)), { mode: 0o600 });
      fs.unlinkSync(gz);
    } catch (e) {
      log(`[conn] recall: could not unpack ${head}: ${e.message}`);
    }
  }

  /* Turns appended to a chat's live file, numbered after what it has. One
     appendFileSync for all of them, so a turn is never half written by us. */
  function append(teammate, head, turns, { provider = null, dir = null, file = 'live' } = {}) {
    if (!turns.length || !ensureDirs(teammate)) return 0;
    const e = entryOf(teammate, head, { create: true, dir });
    let n = e.turns;
    const lines = [];
    for (const recs of turns) {
      if (!recs.length) continue;
      n += 1;
      R.numberTurn(recs, n);
      for (const r of recs) {
        const { _off, _len, _file, ...plain } = r;
        lines.push(JSON.stringify(plain));
      }
      const at = recs[0].at || now();
      if (!e.firstAt || at < e.firstAt) e.firstAt = at;
      e.lastAt = Math.max(e.lastAt || 0, recs[recs.length - 1].at || at);
      for (const r of recs) if (r.provider && !e.providers.includes(r.provider)) e.providers.push(r.provider);
    }
    if (!lines.length) return 0;
    const text = `${lines.join('\n')}\n`;
    const target = file === 'pre' ? F.preFile(root, teammate, head) : F.liveFile(root, teammate, head);
    if (file !== 'pre') unpack(teammate, head);
    try {
      fs.appendFileSync(target, text, { mode: 0o600 });
    } catch (err) {
      log(`[conn] recall: could not write ${head}: ${err.message}`);
      return 0;
    }
    const added = n - e.turns;
    e.turns = n;
    if (file === 'pre') e.pre = n;
    e.bytes += Buffer.byteLength(text);
    if (provider && !e.providers.includes(provider)) e.providers.push(provider);
    if (dir && !e.dir) e.dir = dir;
    const title = titleOf(head);
    if (title) e.title = String(title).slice(0, 200);
    saveList(teammate);
    emit('appended', { teammate, head, turns: added });
    return added;
  }

  // ------------------------------------------------------------ the tap

  const mateOf = (id) => (id ? teammates.get(id) : null);

  /* A prompt going to a chat. `mate` is the chat's teammate as main resolved
     it; `joins` is a message the person added to a turn already running;
     `resumes` says the chat had a session before this message (so it may
     hold turns from before mirroring). */
  function prompt(chat, text, { mate, origin = 'person', provider = 'claude', cwd = '', session = null, joins = false, resumes = false } = {}) {
    if (!chat || !mate || !on(mate)) return;
    let cur = live.get(chat);
    if (cur && joins) {
      cur.turn.prompt(text, { origin, at: now() });
      return;
    }
    if (cur && !cur.turn.empty) finishTurn(chat, { ok: false });
    cur = {
      teammate: mate.id, provider, cwd, session, fresh: !resumes,
      turn: R.createTurn({ chat, session, provider, teammate: mate.id, cwd, now }),
    };
    cur.turn.prompt(text, { origin, at: now() });
    live.set(chat, cur);
  }

  /* One message of a chat's stream. A result ends the turn. A result with no
     prompt the tap saw (Conn restarted mid-turn) is a gap to repair. */
  function message(chat, m, { session = null, head = null, mate = null } = {}) {
    if (!chat || !m) return;
    let cur = live.get(chat);
    if (!cur) {
      if (m.type === 'result' && mate && on(mate) && head) gap(mate.id, head);
      return;
    }
    if (session) cur.session = session;
    if (head) cur.head = head;
    if (m.type === 'result') {
      const failed = m.is_error === true || (m.subtype && m.subtype !== 'success');
      finishTurn(chat, { ok: !failed, ms: m.duration_ms ?? null });
      return;
    }
    cur.turn.message(m);
  }

  // A session closed mid-turn (stopped, quit, the CLI crashed): what it had.
  function closed(chat) {
    const cur = live.get(chat);
    if (cur && !cur.turn.empty) finishTurn(chat, { ok: false });
    live.delete(chat);
  }

  function finishTurn(chat, { ok, ms = null }) {
    const cur = live.get(chat);
    live.delete(chat);
    if (!cur) return;
    const recs = cur.turn.finish({ ok, ms });
    if (!recs.length || !cur.turn.hasPrompt) return;
    const head = cur.head || heads.get(chat) || cur.turn.session || cur.session;
    if (!head || !F.HEAD.test(head)) return;
    heads.set(chat, head);
    const data = list(cur.teammate);
    const e = data.chats[head];
    // A chat seen for the first time that had a session before this turn may
    // hold turns from before mirroring: they are read first, so the numbers
    // never shift once written.
    if (!e && !cur.fresh) {
      const key = `${cur.teammate}/${head}`;
      if (!held.has(key)) held.set(key, []);
      held.get(key).push(recs);
      backfillOne({ teammate: cur.teammate, head, dir: cur.cwd }).catch(() => {});
      return;
    }
    if (e && e.backfill === 'pending') {
      const key = `${cur.teammate}/${head}`;
      if (!held.has(key)) held.set(key, []);
      held.get(key).push(recs);
      return;
    }
    if (!e) {
      entryOf(cur.teammate, head, { create: true, dir: cur.cwd }).backfill = 'done';
    }
    append(cur.teammate, head, [recs], { provider: cur.provider, dir: cur.cwd });
  }

  // The chat key's head, when the caller knows it better (a rollover keeps it).
  function setHead(chat, head) {
    if (chat && head) heads.set(chat, head);
  }
  const headFor = (chat) => heads.get(chat) || null;

  // ------------------------------------------------------------ backfill

  const promptText = (recs) => R.normalizeTurn(recs.find(R.isPrompt)?.text || '').text.replace(/\s+/g, ' ').trim();

  /* One chat read from its CLI's store into chats/<head>.pre.jsonl. Turns
     the tap is holding for it are matched by their prompt and left to the
     live file; everything before them is written as backfill. */
  async function backfillOne({ teammate, head, dir = null }) {
    const mate = mateOf(teammate);
    if (!mate || !F.HEAD.test(String(head || ''))) return { skipped: true };
    const key = `${teammate}/${head}`;
    let e = entryOf(teammate, head, { create: true, dir });
    if (e.backfill === 'done' || e.backfill === 'lost') return { skipped: true };
    if (e.backfill === 'reading') return { skipped: true };
    e.backfill = 'reading';
    let got = null;
    try {
      got = await readStore({ head, dir: e.dir || dir, teammate });
    } catch (err) {
      log(`[conn] recall: could not read ${head}: ${err.message}`);
    }
    e = entryOf(teammate, head, { create: true, dir });
    const waiting = held.get(key) || [];
    held.delete(key);
    let turns = [];
    if (got?.items?.length) {
      turns = R.recordsFromItems(got.items, { chat: head, session: head, provider: got.provider || mate.provider, teammate, cwd: e.dir || '', providerAt: got.providerAt || null });
    }
    // The held turns are also in the store by now; the live copy is kept.
    if (waiting.length && turns.length) {
      const want = waiting.map(promptText);
      let k = turns.length;
      for (let w = want.length - 1; w >= 0 && k > 0; w--) {
        const j = turns.slice(Math.max(0, k - 3), k).map(promptText).lastIndexOf(want[w]);
        if (j >= 0) k = Math.max(0, k - 3) + j;
      }
      turns = turns.slice(0, k);
    }
    if (!got) e.lost = true;
    if (turns.length) append(teammate, head, turns, { provider: got?.provider || mate.provider, dir: e.dir || dir, file: 'pre' });
    e.backfill = got ? 'done' : 'lost';
    if (waiting.length) append(teammate, head, waiting, { provider: mate.provider, dir: e.dir || dir });
    else saveList(teammate);
    emit('backfill', { teammate, head, turns: turns.length });
    return { turns: turns.length };
  }

  /* Every teammate chat Conn knows of, across all folders, newest first,
     one at a time; a restart carries on where this stopped. `pause` is
     asked between chats. */
  function backfill({ pause = () => false } = {}) {
    if (backfilling) return backfilling;
    backfilling = (async () => {
      const chats = allChats().filter((c) => c && F.HEAD.test(String(c.head || ''))).sort((a, b) => (b.at || 0) - (a.at || 0));
      let done = 0;
      for (const c of chats) {
        const mate = mateOf(c.teammate);
        if (!mate || !on(mate)) continue;
        const e = list(c.teammate).chats[c.head];
        if (e && (e.backfill === 'done' || e.backfill === 'lost')) continue;
        while (pause()) await new Promise((r) => setTimeout(r, 2000));
        await backfillOne({ teammate: c.teammate, head: c.head, dir: c.dir });
        done += 1;
      }
      return { done };
    })().finally(() => { backfilling = null; });
    return backfilling;
  }

  // How many chats are still to read, for "Reading 12 older chats…".
  function pendingBackfill(teammate = null) {
    let n = 0;
    for (const c of allChats()) {
      if (teammate && c.teammate !== teammate) continue;
      const mate = mateOf(c.teammate);
      if (!mate || !on(mate)) continue;
      const e = list(c.teammate).chats[c.head];
      if (!e || e.backfill === 'none' || e.backfill === 'pending' || e.backfill === 'reading') n += 1;
    }
    return n;
  }

  // ------------------------------------------------------------ gap repair

  function gap(teammate, head) {
    repair({ teammate, head }).catch(() => {});
  }

  /* A chat whose mirror missed turns (Conn restarted mid-turn, or the
     transcript has more turns than the mirror): its store is read again and
     the turns after the last mirrored prompt are appended. At most once per
     chat per hour. */
  async function repair({ teammate, head, force = false }) {
    const e = list(teammate).chats[head];
    if (!e || e.backfill !== 'done') return { skipped: true };
    if (!force && now() - (repaired.get(head) || 0) < REPAIR_MS) return { skipped: true };
    repaired.set(head, now());
    let got = null;
    try { got = await readStore({ head, dir: e.dir, teammate }); } catch {}
    if (!got?.items?.length) return { turns: 0 };
    const mate = mateOf(teammate);
    const turns = R.recordsFromItems(got.items, { chat: head, session: head, provider: got.provider || mate?.provider, teammate, cwd: e.dir || '', providerAt: got.providerAt || null });
    const have = F.chatRecords(root, teammate, head).filter(R.isPrompt);
    const lastHave = have.length ? have[have.length - 1] : null;
    if (!lastHave) return { turns: 0 };
    const lastText = R.normalizeTurn(lastHave.text).text.replace(/\s+/g, ' ').trim();
    let k = -1;
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      const p = t.find(R.isPrompt);
      // The same prompt, said within two seconds where both copies say when.
      const close = !p?.at || !lastHave.at || Math.abs(p.at - lastHave.at) <= 2000;
      if (promptText(t) === lastText && close) { k = i; break; }
      if (promptText(t) === lastText && k < 0) k = i;
    }
    if (k < 0) return { turns: 0 };
    const missing = turns.slice(k + 1);
    if (!missing.length) return { turns: 0 };
    return { turns: append(teammate, head, missing, { provider: got.provider, dir: e.dir }) };
  }

  // ------------------------------------------------------------ reading

  function chats(teammate) {
    const data = reload(teammate);
    return Object.values(data.chats).filter((c) => c.turns > 0).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  }

  const records = (teammate, head) => F.chatRecords(root, teammate, head).map(F.clean);
  const byTag = (teammate, tag) => Object.values(reload(teammate).chats).find((c) => c.tag === tag) || null;

  /* Where a teammate's history stands: chats, bytes on disk, since when. */
  function summary(teammate) {
    const data = reload(teammate);
    const all = Object.values(data.chats);
    let bytes = 0;
    try {
      const walk = (d) => {
        for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, ent.name);
          if (ent.isDirectory()) walk(p);
          else if (ent.isFile()) bytes += fs.statSync(p).size;
        }
      };
      walk(F.historyDir(root, teammate));
    } catch {}
    return {
      chats: all.filter((c) => c.turns > 0).length,
      turns: all.reduce((n, c) => n + (c.turns || 0), 0),
      bytes,
      since: data.since || 0,
      first: all.reduce((n, c) => (c.firstAt && (!n || c.firstAt < n) ? c.firstAt : n), 0),
    };
  }

  // ------------------------------------------------------------ deletion

  /* A chat deleted in Conn: its mirror goes too, even when a CLI could not
     delete its own part, because the person asked for the chat to go. */
  function removeChat(head) {
    if (!F.HEAD.test(String(head || ''))) return { removed: 0 };
    let removed = 0;
    for (const mate of teammates.list()) {
      const data = reload(mate.id);
      if (!data.chats[head]) continue;
      for (const f of [F.liveFile(root, mate.id, head), F.gzFile(root, mate.id, head), F.preFile(root, mate.id, head)]) {
        try { fs.unlinkSync(f); } catch {}
      }
      delete data.chats[head];
      saveList(mate.id);
      removed += 1;
      emit('removed', { teammate: mate.id, head });
    }
    for (const [k, h] of heads) if (h === head) heads.delete(k);
    return { removed };
  }

  // Delete Ada's history, and deleting Ada: the whole history folder.
  function wipe(teammate) {
    if (!F.TEAMMATE.test(String(teammate || ''))) return { ok: false };
    const s = summary(teammate);
    try { fs.rmSync(F.historyDir(root, teammate), { recursive: true, force: true }); } catch {}
    lists.delete(teammate);
    for (const [k, v] of live) if (v.teammate === teammate) live.delete(k);
    emit('wiped', { teammate });
    return { ok: true, chats: s.chats, bytes: s.bytes };
  }

  // ------------------------------------------------------------ compression

  /* Chats untouched for 30 days are gzipped (zlib, built in): about a
     quarter of the size. Only once the index has read them to the end,
     which `indexedTo(teammate, head)` answers in bytes. */
  function gzipIdle({ indexedTo = () => Infinity } = {}) {
    let n = 0;
    for (const mate of teammates.list()) {
      const data = list(mate.id);
      for (const c of Object.values(data.chats)) {
        if (!c.lastAt || now() - c.lastAt < IDLE_GZ_MS) continue;
        const file = F.liveFile(root, mate.id, c.head);
        let size;
        try { size = fs.statSync(file).size; } catch { continue; }
        if (indexedTo(mate.id, c.head) < size) continue;
        try {
          fs.writeFileSync(`${file}.gz`, zlib.gzipSync(fs.readFileSync(file)), { mode: 0o600 });
          fs.unlinkSync(file);
          n += 1;
        } catch {}
      }
    }
    return n;
  }

  return {
    prompt, message, closed, setHead, headFor, append, backfill, backfillOne, pendingBackfill, repair,
    chats, records, byTag, summary, removeChat, wipe, gzipIdle, list: reload,
    busy: () => [...live.values()].some((v) => !v.turn.empty),
    // For the fast check: what the tap holds.
    state: () => ({ live: [...live.keys()], held: [...held.keys()] }),
  };
}

module.exports = { createMirror };
