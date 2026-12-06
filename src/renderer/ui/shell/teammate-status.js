/* What one teammate is up to, in one line, and everything the team is
   waiting on you for: read by Home's cards and strip and by the list's
   teammate rows, so a teammate never says one thing on Home and another in
   the list.

   Nothing is kept here. It reads the stores that already follow each part
   (the rail's chats with their live half, the teammates' messages, the
   routines, the computers, the skills) every time it is asked, the way the
   Board reads the rail. */
'use strict';
import { teammateChats, teammateLatest, teammateState } from './rail-store';
import { waitingFor, waitingOn } from './team-store.js';
import { routinesState, runOfChat } from './routines-store.js';
import { computerOf } from './computers-store.js';
import { openProposals } from './skills-store.js';
import { teammateById, teammatesState } from './teammates-store.js';
import { andList } from '../../../shared/team-message.js';
import { countdown } from '@/lib/home';

// A computer's state as a person says it, the Profile's Computer card's words.
const COMPUTER_WORD = {
  running: 'Awake',
  sleeping: 'Asleep',
  starting: 'Starting',
  building: 'Starting',
  unavailable: 'Unavailable',
  error: 'Stopped',
  absent: 'Asleep',
};

/* The next run of any of a teammate's routines that are on, by the
   scheduler's list of upcoming runs (skipped ones left out), or null. */
export function nextRunOf(teammateId) {
  const data = routinesState().data;
  if (!data) return null;
  const mine = new Map((data.routines || []).filter((r) => r.teammate === teammateId && r.on).map((r) => [r.id, r]));
  const u = (data.upcoming || []).find((x) => mine.has(x.routine) && !x.skipped);
  if (u) return { routine: mine.get(u.routine), at: u.at };
  // Further off than the ten the page lists: the routine's own next time.
  let best = null;
  for (const r of mine.values()) {
    const at = r.next?.[0];
    if (Number.isFinite(at) && (!best || at < best.at)) best = { routine: r, at };
  }
  return best;
}

/**
 * One teammate, now: `state` is the rail's word (working, waiting, failed,
 * finished, idle); `line` what it is doing, or failing that what it last
 * said, or failing that what it does next; `kind` which of those the line
 * is; `at` when the line happened, for a result; `chat` the chat to open.
 */
export function teammateStatus(teammate, now = Date.now()) {
  const chats = teammateChats(teammate.id);
  // Main's record covers a chat in a folder this window has not got open.
  const stored = teammateLatest(teammate.id);
  const latest = chats[0] || (stored ? { ...stored, project: stored.dir } : null);
  const { state, chat: loud } = teammateState(chats);
  const next = nextRunOf(teammate.id);
  const comp = teammate.computer ? computerOf(teammate.id) : null;
  const computer = teammate.computer ? (COMPUTER_WORD[comp?.state] || 'Asleep') : null;
  const needs = needsNow().filter((n) => n.teammate.id === teammate.id).length;
  const base = { state, next, computer, needs, chat: loud || latest };

  // A routine run going in one of its chats, said before the first output.
  const run = chats.map((c) => runOfChat(c.key)).find(Boolean) || null;

  if ((state === 'working' || state === 'waiting') && loud?.activity?.line) {
    // "for Milo": the turn is answering another teammate's message.
    const forWho = state === 'working' && loud.forWho ? ` · for ${loud.forWho}` : '';
    const routine = state === 'working' && !forWho && run ? ` · ${run.name}` : '';
    return { ...base, kind: 'live', line: `${loud.activity.line}${forWho}${routine}`, at: loud.startedAt || 0 };
  }
  if (run) return { ...base, kind: 'routine', line: `Routine: ${run.name}`, at: run.startedAt || run.at || 0 };

  /* Its messages say where it is when nothing else does: idle while a
     message it sent is unanswered ("Waiting on Ada", not amber: nothing is
     needed from the person), or a message for it that has not started yet. */
  const idle = state !== 'working' && state !== 'waiting';
  const owed = idle ? waitingOn(teammate.id) : [];
  const incoming = idle ? waitingFor(teammate.id) : null;
  if (owed.length) return { ...base, kind: 'team', team: 'waiting-on', line: `Waiting on ${andList(owed)}`, at: 0 };
  if (incoming) {
    return {
      ...base, kind: 'team', team: 'message-from', at: 0,
      line: `${incoming.kind === 'reply' ? 'Reply from' : 'Message from'} ${incoming.from?.label || 'a teammate'}`,
    };
  }

  const said = latest?.reply || latest?.title;
  if (said) return { ...base, kind: 'result', line: said, at: latest.at || 0 };
  if (next) return { ...base, kind: 'next', line: `First run: ${next.routine.name} ${countdown(next.at, routinesState().data?.now || now)}`, at: 0 };
  return { ...base, kind: 'new', line: 'No conversations yet', at: 0 };
}

/**
 * Everything the team is waiting on you for, oldest first: open permission
 * cards, questions and pauses in its chats here, skill suggestions, and
 * routine runs waiting in a chat this window has not got open.
 */
export function needsNow() {
  const out = [];
  const listed = new Set();
  for (const t of teammatesState().list) {
    for (const chat of teammateChats(t.id)) {
      for (const ask of chat.asks || []) {
        listed.add(chat.key);
        out.push({ id: `${chat.key}:${ask.id}`, kind: ask.kind, teammate: t, chat, ask, at: ask.at || chat.at || 0 });
      }
    }
  }
  for (const p of openProposals()) {
    const t = teammateById(p.teammate);
    if (t) out.push({ id: `skill:${p.id}`, kind: 'skill', teammate: t, proposal: p, at: p.at || 0 });
  }
  for (const run of routinesState().data?.open || []) {
    if (run.state !== 'waiting' || (run.chat && listed.has(run.chat))) continue;
    const t = teammateById(run.teammate);
    if (t) out.push({ id: `run:${run.id}`, kind: 'routine', teammate: t, run, at: run.startedAt || run.at || 0 });
  }
  return out.sort((a, b) => a.at - b.at);
}

// The line's ink: live states in their colours, a result in the second grey,
// what comes next quieter still. Home's card and the list's row both use it.
const STATE_TONE = {
  working: 'text-working',
  waiting: 'text-needs',
  failed: 'text-failed',
};

export function statusTone(status) {
  if (STATE_TONE[status.state]) return STATE_TONE[status.state];
  if (status.kind === 'next' || status.kind === 'new') return 'text-fg-3';
  return status.state === 'finished' ? 'text-fg' : 'text-fg-2';
}
