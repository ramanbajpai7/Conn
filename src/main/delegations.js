'use strict';
/* Project work (teammates phase 6c, spec section 6): a teammate's
   start_project_work, the project session it runs in, and the report that
   goes back to the teammate when that session's turn ends.

   Main owns the end of a delegated turn, the way phase 4 owns a run's end:
   the `message` handler in ensureAgent hands every message of a chat to
   `message()`, which keeps the turn's text and the files it changed, and the
   `result` calls `turnEnded()`. No window round trip, so a hidden window
   cannot lose the report. The window owns the chats' queues, so a start is
   handed to it over a relay (work:deliver), as routines and teammate
   messages are, and a report goes back over the team relay.

   delegations.json sits beside team-messages.json and is kept the same way:
   reads never throw, temporary file and rename, a save keeps other windows'
   entries, and an entry left running by a process that is gone is marked
   failed when the file is read. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const W = require('../shared/work-tool');
const { matchModel } = require('./hire');

const KEEP = 500;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const STATES = new Set(['queued', 'starting', 'working', 'waiting', 'idle', 'failed', 'stopped', 'removed']);
const RUNNING = new Set(['starting', 'working', 'waiting']);
const OPEN = new Set(['queued', ...RUNNING]);
// What Claude, codex and the ACP agents call the tools that write files.
const WRITES = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit', 'write', 'apply_patch']);

const newId = () => `dlg_${crypto.randomBytes(4).toString('hex')}`;
const hhmm = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function readLedger(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const list = Array.isArray(raw?.work) ? raw.work : [];
  return prune(list.filter((e) => e && W.ID.test(String(e.id || '')) && STATES.has(e.state) && Number(e.at) > 0
    && e.project && typeof e.project.dir === 'string' && typeof e.teammate === 'string'), now);
}

function prune(list, now = Date.now()) {
  return list.filter((e) => OPEN.has(e.state) || e.at > now - KEEP_MS).sort((a, b) => a.at - b.at).slice(-KEEP);
}

/* The title the line shows: the one given, else the task's first words. */
function titleOf(args) {
  const given = String(args?.title || '').replace(/\s+/g, ' ').trim();
  if (given) return Array.from(given).slice(0, W.LIMITS.title).join('');
  const words = String(args?.task || '').replace(/\s+/g, ' ').trim().split(' ');
  let out = '';
  for (const w of words) {
    if ((out + ' ' + w).trim().length > 40) break;
    out = `${out} ${w}`.trim();
  }
  return out || 'Project work';
}

/* The agent, model and mode a piece of work runs on. `set` is what the person
   set up: the project's own choice, else the teammate's. The bot may name any
   installed agent and a model that agent lists. For the mode, work the person
   asked for in their own message (`origin` 'person') may run in any mode the
   person could pick in the composer themselves, bypass included: the bot is
   passing on their instruction. Work a routine or another teammate set going
   stays capped at `set.cap`, the mode the person set for the project or the
   teammate (auto when they set none), and never bypass unless they set it.
   `runs` names the choice back to the bot when it made one. */
function runOf({ args, set, provider, project, models, labelOf, agents = () => [], origin = 'person' }) {
  const run = { provider, model: set.model, mode: set.mode, runs: [] };
  const wantAgent = typeof args.agent === 'string' ? args.agent.trim().toLowerCase() : '';
  if (wantAgent && wantAgent !== provider) {
    const all = agents();
    const installed = all.filter((x) => x.installed).map((x) => x.id);
    if (all.length && !all.some((x) => x.id === wantAgent)) return { error: W.REFUSE.agent(args.agent, installed) };
    if (all.length && !installed.includes(wantAgent)) return { error: W.REFUSE.notInstalled(labelOf(wantAgent), installed) };
    run.provider = wantAgent;
    // The project's model belongs to its own agent; another starts on its default.
    run.model = '';
    run.runs.push(labelOf(wantAgent));
  }
  const wantModel = typeof args.model === 'string' ? args.model.trim() : '';
  if (wantModel) {
    const own = models().filter((m) => (m.provider || 'claude') === run.provider && m.value !== 'default');
    if (wantModel.toLowerCase() === 'default') {
      run.model = '';
      run.runs.push('its default model');
    } else {
      const hit = matchModel(own, wantModel);
      // An agent that lists nothing yet cannot be checked; its own CLI says
      // when the session starts whether it knows the name, as in hire.js.
      if (!hit && own.length) {
        return { error: W.REFUSE.model(wantModel, labelOf(run.provider), own.map((m) => (m.displayName && m.displayName !== m.value ? `${m.value} (${m.displayName})` : m.value))) };
      }
      run.model = hit ? hit.value : wantModel;
      run.runs.push(hit?.displayName || run.model);
    }
  }
  const wantMode = typeof args.mode === 'string' ? args.mode.trim().toLowerCase() : '';
  if (wantMode) {
    if (!W.WORK_MODES.includes(wantMode)) return { error: W.REFUSE.mode(args.mode) };
    if (origin !== 'person') {
      const most = Object.hasOwn(W.MODE_RANK, set.cap) ? set.cap : 'auto';
      if (W.MODE_RANK[wantMode] > W.MODE_RANK[most]) return { error: W.REFUSE.modeAbove(wantMode, most, project.name, origin) };
    }
    run.mode = wantMode;
    run.runs.push(`${wantMode} mode`);
  }
  return { ...run, runs: run.runs.join(', ') };
}

/* A file path a write tool named, relative to the project when inside it. */
function fileOf(dir, input) {
  const p = input?.file_path || input?.path || input?.notebook_path || '';
  if (typeof p !== 'string' || !p) return null;
  const rel = path.isAbsolute(p) ? path.relative(dir, p) : p;
  return rel && !rel.startsWith('..') ? rel : p;
}

function createDelegations({
  file, settings = () => ({}), teammates, teammateOf = () => null, modeOf = () => 'ask', sessionOf = () => null,
  originOf = () => null, relay, report = async () => ({ ok: true }), interrupt = async () => {}, isDir = (d) => {
    try { return fs.statSync(d).isDirectory(); } catch { return false; }
  }, emit = () => {}, now = Date.now, isAlive = alive, tag = () => {},
  // A teammate's projects, its own folder included when that is a repo.
  projectsOf = (mate) => mate?.projects || [],
  // Every agent's models, each with its `provider`, and an agent's name.
  models = () => [], labelOf = (id) => id,
  // Every agent Conn knows, each with `installed`, as create_teammate reads.
  agents = () => [],
} = {}) {
  let ledger = readLedger(file, now());
  const touched = new Set();
  const notices = new Map();   // teammate -> [line]
  // Entries left running by a window that is gone: their sessions went with it.
  const stale = ledger.filter((e) => OPEN.has(e.state) && e.pid !== process.pid && !isAlive(e.pid));
  for (const e of stale) {
    Object.assign(e, { state: 'failed', reason: 'Conn closed before it finished.' });
    notice(e.teammate, `- work ${e.id} in ${e.project.name} stopped when Conn closed`);
    touched.add(e.id);
  }
  if (stale.length) save();

  // chat key -> { id, text, files:Set, by } for the turn a work item is running there.
  const turns = new Map();
  // Reports that could not be handed to the window yet, retried when it is back.
  const owedReports = new Map(); // id -> payload

  const byId = (id) => (id ? ledger.find((e) => e.id === id) || null : null);

  function notice(teammate, line) {
    const list = notices.get(teammate) || [];
    list.push(line);
    notices.set(teammate, list);
  }

  function save() {
    const theirs = readLedger(file, now()).filter((e) => !touched.has(e.id) && !ledger.some((x) => x.id === e.id));
    ledger = prune([...ledger, ...theirs], now());
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ work: ledger }, null, 1));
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

  const limits = () => {
    const s = settings() || {};
    return {
      on: s.on !== false,
      perBot: Number.isInteger(s.perBot) ? s.perBot : W.LIMITS.perBot,
      perHour: Number.isInteger(s.perHour) ? s.perHour : W.LIMITS.perHour,
    };
  };

  const mine = (e) => e.pid === process.pid;
  const runningOf = (teammate) => ledger.filter((e) => mine(e) && e.teammate === teammate && RUNNING.has(e.state)).length;
  const runningAll = () => ledger.filter((e) => mine(e) && RUNNING.has(e.state)).length;

  /* Hand a piece of work to the window, which puts its message in a project
     chat's queue (a new chat for new work, the same chat for a follow-up). */
  async function deliver(e, text, { follow = false } = {}) {
    e.state = RUNNING.has(e.state) ? e.state : 'starting';
    changed(e);
    const res = await relay.forward({
      id: e.id,
      dir: e.project.dir,
      provider: e.provider,
      model: e.model,
      mode: e.mode,
      effort: e.effort,
      text,
      work: { id: e.id, teammate: e.teammate, title: e.title, name: e.name },
      ...(follow && (e.chat || e.session) && { chat: e.chat, session: e.session }),
    });
    if (res?.error) {
      if (!follow) {
        Object.assign(e, { state: 'failed', reason: res.error });
        changed(e);
        pump();
      }
      return { error: res.error };
    }
    e.chat = res.chat || e.chat;
    e.session = res.session || e.session;
    changed(e);
    return res;
  }

  function taskText(e, task) {
    return W.wrapTask({ id: e.id, from: e.name, title: e.title, task });
  }

  /* Start what waits in the queue while there is room, oldest first. Work
     that waited too long is refused back to its teammate as a report. */
  function pump() {
    const { perBot } = limits();
    for (const e of ledger.filter((x) => mine(x) && x.state === 'queued').sort((a, b) => a.at - b.at)) {
      if (e.resume) { resume(e); continue; }
      if (now() - e.at > W.LIMITS.waitMs) {
        Object.assign(e, { state: 'failed', reason: 'It waited too long to start.' });
        changed(e);
        sendReport(e, { state: 'failed', error: 'it waited too long to start' });
        continue;
      }
      if (runningOf(e.teammate) >= perBot || runningAll() >= W.LIMITS.across) continue;
      deliver(e, taskText(e, e.fullTask || e.task)).then(() => { delete e.fullTask; });
    }
  }

  /* Work whose session the window's reload stopped is taken up again in the
     same session, once the window is back to take it. A window that does not
     answer leaves it queued for the next try; one that never comes back
     within the wait fails it as any queued work would. */
  function resume(e) {
    if (e.resuming) return;
    if (now() - e.resume > W.LIMITS.waitMs) {
      delete e.resume;
      Object.assign(e, { state: 'failed', reason: 'Conn stopped the session before it finished.' });
      changed(e);
      sendReport(e, { state: 'failed', error: 'Conn stopped the session before it finished' });
      return;
    }
    e.resuming = true;
    const text = taskText(e, `Conn reloaded while you were working on this. Carry on from where you were.\n\n${e.fullTask || e.task}`);
    deliver(e, text, { follow: true }).then((res) => {
      delete e.resuming;
      if (res?.error) {
        e.state = 'queued';
        changed(e);
        return;
      }
      delete e.resume;
      changed(e);
    });
  }

  /* The report the teammate gets in its chat, through the team relay. A
     window that does not take it (reloading) gets it again once it is back. */
  async function sendReport(e, { state, text = '', files = [], error = '', by = 'person' }) {
    const body = W.reportBody({ state, project: e.project.name, text, files, error, by });
    const payload = {
      kind: 'work',
      to: { teammate: e.teammate, chat: e.from?.chat || null, session: e.from?.session || null },
      text: W.wrapReport({ id: e.id, project: e.project.name, title: e.title, state, body }),
      team: { id: e.id, kind: 'work', from: e.project.name, teammate: e.teammate, title: e.title },
    };
    e.report = 'pending';
    changed(e);
    const res = await report(payload);
    if (res?.error) {
      owedReports.set(e.id, payload);
      return;
    }
    owedReports.delete(e.id);
    if (res?.chat) e.from = { ...e.from, chat: res.chat };
    e.report = 'delivered';
    changed(e);
  }

  function refuse(text) { return { text, isError: true }; }

  function personal(chat) {
    const mate = chat ? teammateOf(chat) : null;
    return mate;
  }

  return {
    /* start_project_work, from a teammate's chat. */
    async start({ chat = null, args = {} } = {}) {
      if (!chat) return refuse(W.REFUSE.terminal());
      const mate = personal(chat);
      if (!mate) return refuse(W.REFUSE.notTeammate());
      const lim = limits();
      if (!lim.on) return refuse(W.REFUSE.off());
      if (modeOf(chat) === 'plan') return refuse(W.REFUSE.plan());
      const task = typeof args.task === 'string' ? args.task : '';
      if (!task.trim()) return refuse(W.REFUSE.empty());
      if (Array.from(task).length > W.LIMITS.task) return refuse(W.REFUSE.tooLong());

      // A follow-up to work already under way or finished.
      const workId = typeof args.work === 'string' ? args.work.trim() : '';
      if (workId) {
        const e = byId(workId);
        if (!e || e.teammate !== mate.id) return refuse(W.REFUSE.unknownWork(workId));
        if (e.state === 'removed' || e.chatGone || !e.chat) return refuse(W.REFUSE.chatGone());
        // The session is already running on its model and in its mode.
        if (args.model || args.mode || args.agent) return refuse(W.REFUSE.setAtStart());
        const mine = projectsOf(mate);
        const project = W.matchProject(mine, e.project.name) || mine.find((p) => p.dir === e.project.dir);
        if (!project) return refuse(W.REFUSE.unknown(e.project.name, mine));
        if ((e.followUps || 0) >= W.LIMITS.followUps) return refuse(W.REFUSE.followUps(e.followUps));
        e.followUps = (e.followUps || 0) + 1;
        e.from = { chat, session: sessionOf(chat) };
        const res = await deliver(e, taskText(e, task), { follow: true });
        if (res?.error) return refuse(W.REFUSE.undelivered(e.project.name, res.error));
        return { text: W.continuedText({ id: e.id, project: e.project.name, title: e.title, busy: !!res.busy || res.ahead > 0 }) };
      }

      const list = projectsOf(mate);
      if (!list.length) return refuse(W.REFUSE.none());
      const name = typeof args.project === 'string' ? args.project.trim() : '';
      const project = W.matchProject(list, name);
      if (!project) return refuse(W.REFUSE.unknown(name || '(none)', list));
      if (!isDir(project.dir)) return refuse(W.REFUSE.gone(project));

      const o = originOf(chat) || {};
      const origin = o.routine ? 'routine' : o.request ? 'teammate' : 'person';
      const provider = project.provider || mate.provider || 'claude';
      const run = runOf({
        args,
        provider,
        project,
        models,
        labelOf,
        agents,
        origin,
        set: {
          model: project.model || (project.provider && project.provider !== mate.provider ? '' : mate.model || ''),
          mode: project.mode || modeOf(chat) || mate.mode || 'ask',
          cap: project.mode || mate.mode || 'auto',
        },
      });
      if (run.error) return refuse(run.error);

      const t = now();
      const hour = ledger.filter((e) => e.teammate === mate.id && e.at > t - HOUR && e.state !== 'removed').sort((a, b) => a.at - b.at);
      if (hour.length >= lim.perHour) {
        const frees = hour[hour.length - lim.perHour];
        return refuse(W.REFUSE.hour(lim.perHour, frees ? hhmm(frees.at + HOUR) : ''));
      }

      const e = {
        id: newId(),
        at: t,
        teammate: mate.id,
        name: mate.name,
        from: { chat, session: sessionOf(chat) },
        chain: o.chain || null,
        depth: o.depth || 0,
        request: o.request || null,
        origin,
        ...(o.routine && { run: o.routine }),
        project: { dir: project.dir, name: project.name },
        title: titleOf(args),
        task: task.slice(0, 200),
        provider: run.provider,
        model: run.model,
        mode: run.mode,
        effort: project.effort || mate.effort || '',
        chat: null,
        session: null,
        state: 'queued',
        reason: '',
        turns: [],
        followUps: 0,
        lastText: '',
        files: [],
        pid: process.pid,
      };
      ledger.push(e);
      if (runningOf(mate.id) >= lim.perBot || runningAll() >= W.LIMITS.across) {
        e.fullTask = task;
        changed(e);
        return { text: W.queuedText({ id: e.id, project: project.name, title: e.title, running: runningOf(mate.id), runs: run.runs }) };
      }
      changed(e);
      const res = await deliver(e, taskText(e, task));
      if (res?.error) return refuse(W.REFUSE.undelivered(project.name, res.error));
      return { text: W.startedText({ id: e.id, project: project.name, title: e.title, runs: run.runs }) };
    },

    status({ chat = null, args = {} } = {}) {
      const mate = personal(chat);
      if (!mate) return refuse('Not found: only a teammate\'s chat has project work.');
      const id = typeof args.work === 'string' ? args.work.trim() : '';
      if (id) {
        const e = byId(id);
        if (!e || e.teammate !== mate.id) return refuse(`Not found: there is no work ${id} of yours.`);
        return { text: W.statusText([e], now()) };
      }
      const t = now();
      const list = ledger.filter((e) => e.teammate === mate.id && (OPEN.has(e.state) || e.at > t - 24 * HOUR));
      return { text: W.statusText(list, t) };
    },

    async stop({ chat = null, args = {} } = {}) {
      const mate = personal(chat);
      if (!mate) return refuse('Not stopped: only a teammate\'s chat has project work.');
      const id = typeof args.work === 'string' ? args.work.trim() : '';
      const e = byId(id);
      if (!e || e.teammate !== mate.id) return refuse(`Not stopped: there is no work ${id || '(no id)'} of yours.`);
      if (e.state === 'queued') {
        Object.assign(e, { state: 'removed', reason: 'Taken out of the queue.' });
        changed(e);
        return { text: `Took "${e.title}" in ${e.project.name} out of the queue [${e.id}].` };
      }
      if (!RUNNING.has(e.state)) return { text: `"${e.title}" in ${e.project.name} is not running [${e.id}].` };
      e.stopBy = 'bot';
      changed(e);
      await interrupt(e.chat);
      return { text: `Stopped "${e.title}" in ${e.project.name} [${e.id}]. Its report comes back to you as a new message.` };
    },

    /* deliverTurn sent a turn into a chat. `work` is the work item it is for;
       none is the person typing in a project chat, which is not reported. */
    started({ chat, work = null } = {}) {
      if (!chat) return;
      const e = work?.id ? byId(work.id) : null;
      if (e) {
        e.chat = chat;
        e.session = e.session || sessionOf(chat);
        e.state = 'working';
        e.turns.push({ at: now(), by: 'bot' });
        turns.set(chat, { id: e.id, text: '', files: new Set() });
        changed(e);
        return;
      }
      // The person in a project chat a teammate started: recorded, not reported.
      const owner = [...ledger].reverse().find((x) => x.chat === chat && mine(x));
      if (owner && !turns.has(chat)) {
        owner.turns.push({ at: now(), by: 'person' });
        changed(owner);
      }
    },

    /* Every message of a chat's session, from ensureAgent. Keeps the running
       work turn's last text and the files it wrote. */
    message(chat, m) {
      const t = turns.get(chat);
      if (!t) return;
      const e = byId(t.id);
      if (e && !e.session && sessionOf(chat)) {
        e.session = sessionOf(chat);
        tag(e);
      }
      if (!Array.isArray(m?.message?.content)) return;
      // A write counts once its result came back without an error: a denied
      // or failed edit changed nothing, and the report must not say it did.
      if (m.type === 'user') {
        for (const b of m.message.content) {
          if (b?.type !== 'tool_result' || !t.pending?.has(b.tool_use_id)) continue;
          if (!b.is_error) t.files.add(t.pending.get(b.tool_use_id));
          t.pending.delete(b.tool_use_id);
        }
        return;
      }
      if (m.type !== 'assistant') return;
      const said = m.message.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim();
      if (said) t.text = said.slice(0, W.LIMITS.report + 200);
      for (const b of m.message.content) {
        if (b?.type === 'tool_use' && WRITES.has(b.name) && e) {
          const f = fileOf(e.project.dir, b.input);
          if (f) (t.pending ||= new Map()).set(b.id, f);
        }
      }
    },

    /* The turn a work item started has ended. The teammate gets its report. */
    turnEnded({ chat, failed = false, stopped = false, error = '' } = {}) {
      const t = turns.get(chat);
      if (!t) return;
      turns.delete(chat);
      const e = byId(t.id);
      if (!e) return;
      const last = e.turns[e.turns.length - 1];
      if (last) Object.assign(last, { ended: now(), ...(failed && { failed: true }) });
      const halted = stopped || !!e.stopBy;
      const state = halted ? 'stopped' : failed ? 'failed' : 'idle';
      const files = [...t.files];
      Object.assign(e, {
        state,
        reason: halted ? (e.stopBy === 'bot' ? 'Stopped by its teammate.' : 'Stopped by the person.') : failed ? String(error || 'The turn ended with an error.') : '',
        lastText: t.text.slice(0, W.LIMITS.last),
        files: [...new Set([...(e.files || []), ...files])].slice(0, 50),
      });
      const by = e.stopBy || 'person';
      delete e.stopBy;
      changed(e);
      sendReport(e, { state: halted ? 'stopped' : failed ? 'failed' : 'done', text: t.text, files, error, by });
      pump();
    },

    /* A project session is waiting on the person (a card), or no longer is. */
    waiting(chat, on) {
      const e = turns.has(chat) ? byId(turns.get(chat).id) : null;
      if (!e) return null;
      const want = on ? 'waiting' : 'working';
      if (RUNNING.has(e.state) && e.state !== want) {
        e.state = want;
        changed(e);
      }
      return { ...e };
    },

    /* The report's turn started in the teammate's chat: it is handled. */
    reportStarted(id) {
      const e = byId(id);
      if (!e) return null;
      e.report = 'handled';
      changed(e);
      return { chain: e.chain, depth: e.depth, request: e.request, ...(e.run && { routine: e.run }) };
    },

    // The window is back: reports it could not take go again, and work its
    // reload stopped is taken up again.
    retryReports() {
      pump();
      for (const [id, payload] of [...owedReports]) {
        const e = byId(id);
        if (!e) { owedReports.delete(id); continue; }
        report(payload).then((res) => {
          if (res?.error) return;
          owedReports.delete(id);
          e.report = 'delivered';
          changed(e);
        });
      }
    },

    /* The window is reloading and every session is about to stop. Work that
       was running is put back to be taken up again in its own session, so the
       teammate gets the work's real result rather than a failure. */
    reloading() {
      for (const [chat, t] of [...turns]) {
        turns.delete(chat);
        const e = byId(t.id);
        if (!e || !mine(e)) continue;
        const last = e.turns[e.turns.length - 1];
        if (last && !last.ended) last.ended = now();
        if (e.stopBy) {
          // Stopped on purpose just before: that is its end.
          const by = e.stopBy;
          delete e.stopBy;
          Object.assign(e, { state: 'stopped', reason: by === 'bot' ? 'Stopped by its teammate.' : 'Stopped by the person.' });
          changed(e);
          sendReport(e, { state: 'stopped', text: t.text, files: [...t.files], by });
          continue;
        }
        Object.assign(e, { state: 'queued', resume: now(), chat: null });
        changed(e);
      }
      // Starting work went to a window that is going: it goes again too.
      for (const e of ledger.filter((x) => mine(x) && x.state === 'starting')) {
        Object.assign(e, { state: 'queued', ...(e.session ? { resume: now(), chat: null } : {}) });
        changed(e);
      }
    },

    /* A chat closed or reloaded with a work turn in it: the turn is gone. */
    chatClosed(chat, why = 'Conn stopped the session before it finished.') {
      if (turns.has(chat)) this.turnEnded({ chat, failed: true, error: why });
    },

    /* The person pressed Stop in a project chat with a work turn running. */
    stopping(chat) {
      const t = turns.get(chat);
      const e = t ? byId(t.id) : null;
      if (e && !e.stopBy) e.stopBy = 'person';
    },

    /* The person stopped a piece of work from its line in the teammate's chat. */
    async personStop(id) {
      const e = byId(id);
      if (!e) return { error: 'That work is gone.' };
      if (e.state === 'queued') {
        Object.assign(e, { state: 'removed', reason: 'The person took it out of the queue.' });
        changed(e);
        return { ok: true };
      }
      if (!RUNNING.has(e.state) || !e.chat) return { ok: true };
      e.stopBy = 'person';
      await interrupt(e.chat);
      return { ok: true };
    },

    /* The person deleted a project chat: its work cannot be continued. */
    forgetChat(chat, session = null) {
      turns.delete(chat);
      const gone = ledger.filter((e) => mine(e) && ((chat && e.chat === chat) || (session && e.session === session)));
      for (const e of gone) {
        e.chatGone = true;
        if (OPEN.has(e.state)) Object.assign(e, { state: 'removed', reason: 'Its chat was deleted.' });
      }
      if (gone.length) changed(...gone);
    },

    // The person wrote in the teammate's chat: follow-ups count from zero.
    personWrote(teammate) {
      const list = ledger.filter((e) => e.teammate === teammate && e.followUps);
      for (const e of list) e.followUps = 0;
      if (list.length) changed(...list);
    },

    /* Stop teammate messages: queued work leaves the queue too. */
    stopQueued() {
      const gone = ledger.filter((e) => mine(e) && e.state === 'queued');
      for (const e of gone) Object.assign(e, { state: 'removed', reason: 'Teammate messages were stopped.' });
      if (gone.length) changed(...gone);
      return gone.map((e) => e.id);
    },

    /* Whether work a chat started is still out: not finished, or its report
       not yet handled. A routine run ends only once nothing is. */
    owed(chat) {
      return ledger.some((e) => mine(e) && e.from?.chat === chat
        && (OPEN.has(e.state) || (e.report && e.report !== 'handled' && e.state !== 'removed')));
    },

    // Work started while answering a teammate's request, not yet reported back.
    owedFor(request) {
      if (!request) return false;
      return ledger.some((e) => mine(e) && e.request === request
        && (OPEN.has(e.state) || e.report === 'pending' || e.report === 'delivered'));
    },

    // The request a report turn answers (phase 3's held reply).
    requestOf: (id) => byId(id)?.request || null,

    list({ teammate = null } = {}) {
      return ledger.filter((e) => !teammate || e.teammate === teammate).map((e) => ({ ...e }));
    },
    get: (id) => (byId(id) ? { ...byId(id) } : null),
    ofChat: (chat) => {
      const e = [...ledger].reverse().find((x) => x.chat === chat);
      return e ? { ...e } : null;
    },
    runningIn: (chat) => (turns.has(chat) ? turns.get(chat).id : null),
    noticesFor(teammate) {
      const list = notices.get(teammate) || [];
      notices.delete(teammate);
      return list;
    },
    // A teammate that was deleted: its entries stay for usage, its queue goes.
    forgetTeammate(teammate) {
      const gone = ledger.filter((e) => mine(e) && e.teammate === teammate && e.state === 'queued');
      for (const e of gone) Object.assign(e, { state: 'removed', reason: 'Its teammate was deleted.' });
      if (gone.length) changed(...gone);
    },
    teammates,
  };
}

module.exports = { createDelegations, readLedger, titleOf, FILE_NAME: 'delegations.json' };
