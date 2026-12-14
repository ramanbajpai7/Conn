'use strict';
/* The phone's view of the team: who is on it and what each is doing, what
   waits on the person, what is working now, what finished lately, and the
   routines. The window works this out for itself from its own stores
   (teammate-status.js); the phone has only main, so main says it here, in
   the same words where it can.

   What main cannot read back later is followed as it goes past: the cards
   a chat is waiting on, the step a turn is on, and the turns that ended.
   Everything else is read from its own store each time a snapshot is made,
   which is at most once per DEBOUNCE_MS while things change. */
const path = require('path');

const { hexOf, colorOf, markOf } = require('../shared/teammate');
const R = require('../shared/routine');

const DEBOUNCE_MS = 500;
const DONE_KEEP = 20;
const DONE_SHOWN = 10;
const FAILED_FOR_MS = 24 * 60 * 60 * 1000;
const LINE_MAX = 160;
const TEXT_MAX = 2000;
const COMMAND_MAX = 600;

const one = (s, max = LINE_MAX) => {
  const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const base = (p) => (typeof p === 'string' && p ? path.basename(p) : '');

// What a tool call is doing, in the words the window's activity line uses.
function stepOf(name, input = {}) {
  const i = input && typeof input === 'object' ? input : {};
  const short = String(name || '').replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '');
  switch (name) {
    case 'Read': return `Reading ${base(i.file_path) || 'a file'}`;
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit':
      return `Editing ${base(i.file_path || i.notebook_path) || 'a file'}`;
    case 'Bash': return `Running ${one(i.command, 80) || 'a command'}`;
    case 'Grep': return `Searching ${one(i.pattern, 60) ? `"${one(i.pattern, 60)}"` : 'the code'}`;
    case 'Glob': return `Finding ${one(i.pattern, 60) || 'files'}`;
    case 'WebFetch': try { return `Reading ${new URL(i.url).host}`; } catch { return 'Reading a page'; }
    case 'WebSearch': return `Searching the web${i.query ? ` for "${one(i.query, 60)}"` : ''}`;
    case 'Task': case 'Agent': return one(i.description, 80) || 'Running a subagent';
    case 'TodoWrite': return 'Updating its plan';
    default:
      if (/browser_/.test(short)) return 'Using the browser';
      if (/^computer_/.test(short)) return 'Using its computer';
      return `Using ${short || 'a tool'}`;
  }
}

// What a permission card asks, as one line, and the command it would run.
function askOf(p) {
  const i = p.input && typeof p.input === 'object' ? p.input : {};
  const tool = String(p.tool || '');
  // The SDK's own title is often only the tool's name, so the line is made here.
  if (tool === 'Bash') return { title: i.command ? `Wants to run ${one(i.command, 80)}` : 'Wants to run a command', command: String(i.command || '').slice(0, COMMAND_MAX) };
  if (tool === 'AskUserQuestion') {
    const q = Array.isArray(i.questions) ? i.questions[0] : null;
    return { title: one(q?.question) || 'Has a question', command: '' };
  }
  const step = stepOf(tool, i);
  const verb = step.replace(/^(\w+?)ing\b/, (_, w) => ({ Read: 'read', Edit: 'edit', Runn: 'run', Search: 'search', Find: 'find', Us: 'use' }[w] || w.toLowerCase()));
  return { title: `Wants to ${verb}`, command: '' };
}

function createPhoneTeam(deps) {
  const perms = new Map();    // card id -> { chat, id, tool, input, title, reason, at }
  const steps = new Map();    // chat -> { line, at }
  const started = new Map();  // chat -> when its turn started
  const said = new Map();     // chat -> the last thing the agent wrote this turn
  const done = [];            // the turns that ended lately, newest last
  const dismissed = new Set();
  const clearedAt = new Map(); // teammate -> when the person put its failure away
  let timer = null;
  let push = () => {};

  function dirty() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      try { push(); } catch {}
    }, DEBOUNCE_MS);
    timer.unref?.();
  }

  /* Everything the window hears goes past here too. */
  function note(channel, payload) {
    const chat = payload?.chat;
    if (channel === 'agent:permission' && typeof payload?.id === 'string') {
      perms.set(payload.id, {
        chat, id: payload.id, tool: payload.tool, input: payload.input, title: payload.title || payload.displayName || '',
        reason: payload.reason || '', at: Date.now(),
      });
    } else if (channel === 'agent:decided' && typeof payload?.id === 'string') {
      perms.delete(payload.id);
    } else if (channel === 'agent:closed') {
      for (const [id, p] of perms) if (p.chat === chat) perms.delete(id);
      steps.delete(chat);
      started.delete(chat);
    } else if (channel === 'agent:message' && typeof chat === 'string') {
      const m = payload.msg;
      if (m?.type === 'assistant' && Array.isArray(m.message?.content)) {
        if (!started.has(chat)) started.set(chat, Date.now());
        for (const b of m.message.content) {
          if (b?.type === 'tool_use') steps.set(chat, { line: stepOf(b.name, b.input), at: Date.now() });
          else if (b?.type === 'text' && b.text?.trim()) {
            said.set(chat, b.text);
            steps.set(chat, { line: 'Writing', at: Date.now() });
          } else if (b?.type === 'thinking') steps.set(chat, { line: 'Thinking', at: Date.now() });
        }
      } else if (m?.type === 'result') {
        const failed = m.is_error === true || (m.subtype && m.subtype !== 'success');
        const who = deps.describe(chat);
        const text = typeof m.result === 'string' && m.result.trim() ? m.result : said.get(chat) || '';
        const line = failed ? one(m.turnError?.message) || 'Ended with an error' : one(text.split('\n').find((l) => l.trim())) || 'Finished';
        const at = Date.now();
        const prev = done.findIndex((d) => d.key === chat);
        if (prev >= 0) done.splice(prev, 1);
        done.push({ key: chat, ...who, line, failed: !!failed, at });
        if (done.length > DONE_KEEP) done.shift();
        steps.delete(chat);
        started.delete(chat);
        said.delete(chat);
      } else {
        // A stream chunk changes nothing a snapshot shows.
        return;
      }
    }
    if (channel !== 'agent:stderr') dirty();
  }

  // A turn started from here or the window, before any output: "Thinking".
  function began(chat) {
    started.set(chat, Date.now());
    steps.set(chat, { line: 'Thinking', at: Date.now() });
    said.delete(chat);
    dirty();
  }

  function teammateView(t) {
    return {
      id: t.id,
      name: t.name,
      role: t.role || '',
      color: hexOf(colorOf(t.color, t.id)),
      mark: markOf(t.mark, t.id),
      provider: t.provider || 'claude',
      model: t.model || '',
      mode: t.mode || 'ask',
      project: t.dir,
    };
  }

  function permissionNeeds() {
    const out = [];
    for (const p of perms.values()) {
      if (!deps.stillPending(p.chat, p.id)) {
        perms.delete(p.id);
        continue;
      }
      const who = deps.describe(p.chat);
      const { title, command } = askOf(p);
      const question = p.tool === 'AskUserQuestion';
      const q = question && Array.isArray(p.input?.questions) ? p.input.questions : null;
      out.push({
        id: `perm:${p.id}`,
        kind: question ? 'question' : 'permission',
        teammate: who.teammate,
        chat: who.chat,
        session: who.session,
        project: who.project,
        title,
        text: one(p.reason, TEXT_MAX),
        command,
        tool: String(p.tool || ''),
        options: question ? (q[0]?.options || []).map((o) => ({ label: String(o?.label || ''), detail: String(o?.description || '') })) : [],
        multi: question ? !!q[0]?.multiSelect : false,
        other: question,
        at: p.at,
        decide: { chat: who.chat, id: p.id },
        ...(question && { questions: q }),
      });
    }
    return out;
  }

  function cardNeeds() {
    return deps.openCards().map((c) => {
      const who = deps.describeSession(c.chat, c.session, c.teammate);
      return {
        id: `action:${c.id}`,
        kind: 'question',
        teammate: c.teammate,
        chat: who.chat,
        session: c.session || who.session,
        project: who.project,
        title: c.title,
        text: c.text || '',
        command: '',
        tool: 'ask_person',
        options: (c.options || []).map((o) => ({ label: o.label, detail: o.detail || '' })),
        multi: c.kind === 'multi',
        other: !!c.other,
        at: c.at,
        answer: { id: c.id },
      };
    });
  }

  function routineNeeds(list, now) {
    const out = [];
    for (const run of list.open || []) {
      if (run.state !== 'waiting') continue;
      const who = run.chat ? deps.describe(run.chat) : { chat: null, session: run.session || null, project: null };
      out.push({
        id: `run:${run.id}`, kind: 'routine', state: 'waiting', teammate: run.teammate, chat: who.chat, session: who.session,
        project: who.project, title: `${run.name || 'A routine'} is waiting for you`, text: '', command: '', tool: '',
        options: [], multi: false, other: false, at: run.startedAt || run.at, routine: run.routine, run: run.id,
      });
    }
    // A routine whose latest run failed in the last day, until it runs again
    // or the person dismisses it here.
    for (const r of list.routines || []) {
      const last = r.last;
      if (!last || last.state !== 'failed') continue;
      const at = last.startedAt || last.at || 0;
      if (at < now - FAILED_FOR_MS || dismissed.has(`failed:${last.id}`)) continue;
      const entry = deps.runById(last.id);
      const who = entry?.chat ? deps.describe(entry.chat) : null;
      out.push({
        id: `failed:${last.id}`, kind: 'routine', state: 'failed', teammate: r.teammate, chat: who?.chat || null,
        session: entry?.session || who?.session || null, project: who?.project || null, title: `${r.name} failed`, text: one(entry?.why, TEXT_MAX), command: '', tool: '',
        options: [], multi: false, other: false, at, routine: r.id, run: last.id,
      });
    }
    return out;
  }

  function routinesView(list) {
    const t = list.now || Date.now();
    return (list.routines || []).map((r) => {
      const entry = r.last ? deps.runById(r.last.id) : null;
      const state = r.last?.state || null;
      const line = !r.last ? '' : state === 'failed' || state === 'missed' || state === 'stopped'
        ? one(entry?.why) || state : one(entry?.reply) || state;
      const next = r.on && Array.isArray(r.next) && r.next[0] ? r.next[0] : null;
      let soon = '';
      try { soon = next ? R.soon(next, t, { zone: R.zoneOf(r.schedule?.timezone) }) : ''; } catch {}
      return {
        id: r.id,
        name: r.name,
        teammate: r.teammate,
        on: !!r.on,
        next,
        nextWords: soon,
        schedule: r.sentence || '',
        last: r.last ? { id: r.last.id, state, at: r.last.startedAt || r.last.at || 0, line } : null,
        going: !!r.going,
      };
    });
  }

  function snapshot() {
    const now = Date.now();
    const list = deps.routines();
    const mates = deps.teammates();
    const needs = [...permissionNeeds(), ...cardNeeds(), ...routineNeeds(list, now)].sort((a, b) => a.at - b.at);
    const live = deps.liveChats();
    const working = live.filter((c) => c.state === 'working').map((c) => ({
      chat: c.chat, session: c.session, teammate: c.teammate, project: c.project, provider: c.provider,
      title: c.title, step: steps.get(c.key)?.line || 'Working', at: started.get(c.key) || 0,
    }));
    const doneRows = done.slice().reverse().slice(0, DONE_SHOWN).map(({ key, ...d }) => d);
    const tags = deps.teammateTags();
    const routines = routinesView(list);

    const teammates = mates.map((t) => {
      const v = teammateView(t);
      // A failed run is listed with the needs, so it can be run again or put
      // away, but the teammate reads as failed, not as waiting on the person.
      const mine = needs.filter((n) => n.teammate === t.id && n.state !== 'failed');
      const busy = live.filter((c) => c.teammate === t.id);
      const runningChat = busy.find((c) => c.state === 'working');
      const tag = tags.filter((x) => x.teammate === t.id).sort((a, b) => (b.replyAt || b.at || 0) - (a.replyAt || a.at || 0))[0] || null;
      const ended = done.slice().reverse().find((d) => d.teammate === t.id) || null;
      const lastRun = routines.filter((r) => r.teammate === t.id && r.last).sort((a, b) => b.last.at - a.last.at)[0] || null;
      // A tag with no reply only says when the window filed the chat.
      const replyAt = tag?.reply ? tag.replyAt || tag.at || 0 : 0;
      const cleared = clearedAt.get(t.id) || 0;
      const failedTurn = ended && ended.failed && ended.at >= replyAt && ended.at > cleared ? ended : null;
      const failedRun = lastRun && lastRun.last.state === 'failed' && lastRun.last.at >= replyAt && lastRun.last.at > now - FAILED_FOR_MS
        && lastRun.last.at > cleared && !dismissed.has(`failed:${lastRun.last.id}`) ? lastRun : null;
      const latest = busy[0] ? { chat: busy[0].chat, session: busy[0].session } : tag ? deps.headChat(tag.head, t) : { chat: null, session: null };

      let state = 'idle';
      let line = '';
      let at = 0;
      let chat = latest;
      if (mine.length) {
        const n = mine[mine.length - 1];
        state = 'needs';
        line = n.answer ? `Asks: ${n.title}` : n.title;
        at = n.at;
        chat = { chat: n.chat, session: n.session };
      } else if (runningChat) {
        state = 'working';
        line = steps.get(runningChat.key)?.line || 'Working';
        at = started.get(runningChat.key) || 0;
        chat = { chat: runningChat.chat, session: runningChat.session };
      } else if (failedTurn || failedRun) {
        state = 'failed';
        const runFirst = failedRun && (!failedTurn || failedRun.last.at >= failedTurn.at);
        line = runFirst ? `${failedRun.name} failed${failedRun.last.line && failedRun.last.line !== 'failed' ? ` · ${failedRun.last.line}` : ''}` : failedTurn.line;
        at = runFirst ? failedRun.last.at : failedTurn.at;
        if (!runFirst) chat = { chat: failedTurn.chat, session: failedTurn.session };
      } else if (ended && ended.at >= replyAt && !ended.failed) {
        line = ended.line;
        at = ended.at;
        chat = { chat: ended.chat, session: ended.session };
      } else if (tag?.reply) {
        line = one(tag.reply);
        at = replyAt;
      } else {
        const next = routines.filter((r) => r.teammate === t.id && r.next).sort((a, b) => a.next - b.next)[0];
        line = next ? `Next: ${next.name} ${next.nextWords}`.trim() : 'No conversations yet';
      }
      return { ...v, state, line, at, needs: mine.length, chat: chat.chat || null, session: chat.session || null };
    });

    return {
      v: 1,
      at: now,
      teammates,
      needs,
      working,
      done: doneRows,
      routines,
      projects: deps.projects(live),
    };
  }

  return {
    note,
    began,
    dirty,
    snapshot,
    dismiss(id) {
      if (typeof id !== 'string' || !id.startsWith('failed:')) return { error: 'Only a failed routine run can be dismissed here.' };
      dismissed.add(id);
      const mate = deps.runById(id.slice('failed:'.length))?.teammate;
      if (mate) clearedAt.set(mate, Date.now());
      dirty();
      return { ok: true };
    },
    onPush(fn) { push = fn; },
    stop() { if (timer) clearTimeout(timer); timer = null; },
  };
}

module.exports = { createPhoneTeam, stepOf, askOf };
