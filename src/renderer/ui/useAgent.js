import { chatTitle, TITLE_MAX, RENAME_MAX } from '../../shared/chat-title';
import { classify } from '../../shared/turn-error';
import { newCanvasId } from '../../shared/canvas';
import { followsWindowProvider, shownModel } from '../../shared/run-choice';
import { isInternalAnswerArtifact } from '../../shared/assistant-output.js';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { chatActivity, pendingAsks } from '@/lib/activity';
import { lastTurnFailed } from '@/lib/board';
import { chatCovered, subscribeBoard } from './shell/board-store.js';
import { chatsGone, onTurnEnd, turnEnded } from '@/lib/turn-events';
import { moveDraft, ownedStorageKey } from '@/lib/drafts';
import { planOf, withPlan } from '@/lib/plan';
import { settle } from '@/lib/reasoning';
import { rewindow, storedOf, storedWindow, widerLimit } from '@/lib/stored';
import { bucketOf } from '@/lib/tools';
import { account, blankUsage, byModel, storedContext, totals, withStop } from '@/lib/usage';
import { hasOpenProposal, hasUndecidedPerm } from './shell/chat-attention.js';
import { getSkillsVersion, openProposals, subscribeSkills } from './shell/skills-store.js';
import { toast } from './shell/toast';
import { buildHandoff, handoffItems, labelOf, windowFor } from '../../shared/handoff';
import { owedAfter, rowDelivered } from '../../shared/handoff-delivery';
import { readThread, replay, replayStored } from '../../shared/replay';
import { seamItem } from '../../shared/context-policy';
import { NAME as THREAD_TOOL } from '../../shared/thread-tool';
import { cutFor, headOf, persistable, providerAt, switchChat, withSession } from '../../shared/chat-segments';
import { createSerial, modelEntry } from '../../shared/model-pick';
import { deleteNote } from '../../shared/delete-note';
import { splitInstructions, takesInstructions, withInstructions } from '../../shared/teammate';
import { computerInstructions } from '../../shared/computer-tools';
import { dockerAvailable } from './shell/computers-store.js';
import { lastReply, lastReplyAt, sentTo } from '@/lib/turn-fold';
import { subscribeTeammates, teammateById, teammatesState } from './shell/teammates-store.js';
import { listedAt, refreshRail, sessionRunning, teammateChats, teammateLatest } from './shell/rail-store.js';
import { delegatedBy as delegatedByOf } from './shell/work-store.js';
import { splitTeamMessage, teamInstructions } from '../../shared/team-message';
import { messengerNote } from '../../shared/action-tool';
import { workNote } from '../../shared/work-tool';
import { splitRoutine } from '../../shared/routine';
import { routinesNote } from '../../shared/routine-tool';
import { hireNote } from '../../shared/hire-tool';

const conn = () => window.conn;

const LONG_TURN_MS = 5000;
// Enough messages to read any one transcript whole.
const WHOLE = 1000000;

// A model as the picker names it, for the handoff row.
const modelName = (models, value, provider) => (modelEntry(models, value, provider)?.displayName || value)
  .replace(/\s*\((recommended|default|1M context)\)\s*$/i, '');


const uid = (p) => `${p}${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
// An agent or background shell that has not reported back.
const isRunning = (it) => (it.kind === 'agent' || it.taskId) && it.status === 'running';
// What keeps going once the turn that started it has ended.
const outlivesTurn = (it) => isRunning(it) && it.background;

const openChat = (chat) => window.connChat?.open({ key: chat.key, id: chat.session, project: chat.project, title: chat.title });

const toastEnd = (chat, failed) => toast(`${chat.title} ${failed ? 'ended with an error' : 'is done'}`, null, [{
  label: 'Open',
  primary: true,
  run: () => openChat(chat),
}], { duration: 10000 });

const OPEN_CALL = new Set(['input-streaming', 'input-available']);

/* A teammate's message riding in a queue or on a user row: { id, kind, from,
   teammate } for one the window was handed, or read back off the wrapped
   text of a row replayed from disk. */
const teamOf = (it) => it?.team || (it?.kind === 'user' && it.text ? splitTeamMessage(splitInstructions(it.text).text).team : null) || null;

/* The last thing the agent said in the turn a teammate's message started: the
   newest top-level reply after that message's row, whole. */
function teamTurnText(items, id) {
  const at = items.findLastIndex((it) => it.kind === 'user' && !it.parent && teamOf(it)?.id === id);
  if (at < 0) return '';
  const said = items.slice(at + 1).findLast((it) => it.kind === 'assistant' && !it.parent && it.text && !isInternalAnswerArtifact(it.text));
  return said?.text || '';
}

/* What a routine run answered: the newest top-level reply after the run's
   row, whole. A run that handed work to teammates ends after their replies
   came back, so this is the turn that handled the last of them. */
function routineTurnText(items, run) {
  const at = items.findLastIndex((it) => it.kind === 'user' && !it.parent
    && (it.routine?.id === run || (it.text && splitRoutine(splitInstructions(it.text).text).routine?.id === run)));
  const said = items.slice(at + 1).findLast((it) => it.kind === 'assistant' && !it.parent && it.text && !isInternalAnswerArtifact(it.text));
  return said?.text || '';
}

// Every teammate message still waiting in these chats' queues, told to main
// as taken out: the chats are going and their queues with them.
function dropTeamQueues(chats) {
  for (const c of chats) {
    for (const m of c.queued || []) {
      if (m.team?.id) conn().team?.removed(m.team.id);
      // A routine run still waiting in a chat that goes is stopped with it.
      if (m.routine?.id) conn().routines?.unqueued(m.routine.id);
    }
  }
}

function outlivingIds(items) {
  const out = new Set();
  for (const it of items) if (outlivesTurn(it) || out.has(it.parent)) out.add(it.id);
  return out;
}

// A blocking agent ends with the turn that was waiting on it, as `agentEnd`.
function endTurn(items, agentEnd) {
  const outlives = outlivingIds(items);
  const now = Date.now();
  return items.map((it) => {
    if (outlives.has(it.id)) return it;
    if (it.kind === 'agent' && it.status === 'running') return { ...it, status: agentEnd, waiting: false };
    if (it.kind === 'tool' && OPEN_CALL.has(it.state)) return { ...it, state: 'output-error', output: 'interrupted' };
    return settle(it, now);
  });
}

// A stopped turn's transcript. Its open permission cards are a deny and the
// agents that were waiting on them are not waiting any more.
function interrupted(items) {
  const waitingIds = new Set(
    items
      .filter((it) => it.kind === 'perm' && !it.decided && it.agent?.toolUseId)
      .map((it) => it.agent.toolUseId),
  );
  return [...endTurn(items, 'stopped').map((it) => {
    if (it.kind === 'perm' && !it.decided) return { ...it, decided: 'deny' };
    if (waitingIds.has(it.id)) return { ...it, waiting: false };
    return it;
  }), { id: uid('i'), kind: 'note', text: 'interrupted' }];
}

const editedAfter = (items, at) =>
  items.slice(at + 1).some((it) => it.kind === 'agent' || (it.kind === 'tool' && bucketOf(it) === 'edit'));

// The chat as it stood before item `id`, for a fork cut there. A kept Agent row
// keeps the rows under it, even ones written after the cut. The fork renamed
// every message, so each kept one takes its new id from `uuids`.
function before(items, id, uuids) {
  const cut = items.findIndex((it) => it.id === id);
  if (cut < 0) return items;
  const kept = new Set();
  return items.filter((it, i) => {
    if (i >= cut && !kept.has(it.parent)) return false;
    kept.add(it.id);
    return true;
  }).map((it) => (it.forkAt ? { ...it, forkAt: uuids[it.forkAt] } : it));
}

// The chat with no session for its newest stretch, so the next message starts
// one rather than resuming the thread it was on.
const withoutSession = (c) => ({
  session: null,
  ...(c.segments?.length && { segments: c.segments.map((x, i) => (i === c.segments.length - 1 ? { ...x, session: null, cut: 0 } : x)) }),
});

// The segments with the newest one's start counted off the chat's items.
const recut = (c) => c.segments.map((x, i) => (i === c.segments.length - 1 ? { ...x, cut: cutFor(c.items, c.segments) } : x));

// The chat with a wider stretch of its stored transcript read in. Rows read in
// ahead push every later one along, so a switch made since opening, which
// counts where it starts from the front, moves with them.
function widened(c, fresh, span, session) {
  if (!c.stored) return c;
  const more = fresh.length - c.stored.count;
  return {
    ...c,
    items: rewindow(c.items, c.stored.count, fresh),
    stored: storedOf(session, span, fresh.length),
    segments: (c.segments || []).map((x, i) => (i ? { ...x, from: x.from + more } : x)),
    handoff: c.handoff?.since ? { ...c.handoff, since: c.handoff.since + more } : c.handoff,
  };
}

// The handoff a chat's next message carries, sized against the model it is
// going to. A fork names the segments of the chat it was copied from, so the
// items it carries still say which agent did them.
/* `thread` is the chat as it stands on disk (see threadOnDisk), whose ids are
   the ones conn_thread_read finds again later, and `reader` that tool's name
   when the agent the chat goes to has it. Without a thread the handoff is
   built from the window's own items, whose ids nothing could read back, so it
   names no tool. `whole` builds it as though the agent had never been in the
   chat, for a thread that turns out to hold none of it. */
function handoffFor(chat, text, images = [], { thread = null, reader = null, whole = false } = {}) {
  const h = whole ? { ...chat.handoff, since: 0, used: 0 } : chat.handoff;
  // The row's own name for the model goes in the header, so the row reads the
  // same after a reopen as it does now.
  const row = chat.items.find((it) => it.id === h.marker);
  let items = chat.items;
  let since = h.since;
  let by = h.segments || chat.segments;
  if (thread) {
    // Where the agent left off, in the thread's own count: the start of the
    // segment that followed it.
    const k = h.since ? chat.segments.findIndex((x) => x.from === h.since) : -1;
    since = h.since ? (thread.segments[k]?.from ?? thread.items.length) : 0;
    ({ items } = thread);
    by = thread.segments;
  }
  return buildHandoff({
    items,
    since,
    from: h.from,
    to: chat.provider,
    model: row?.model || chat.usage?.model || undefined,
    fork: !!row?.fork,
    providerAt: by?.length ? (i) => providerAt(by, i) : undefined,
    window: windowFor(chat.usage?.model),
    used: h.used || 0,
    message: text,
    images: images.length,
    reader: thread ? reader : null,
  });
}

/* A switched chat as it stands on disk, every session before the one it is
   going to, read by the same replay main answers conn_thread_read with. Null
   for a fork, whose history belongs to the chat it was forked from, and when
   there is nothing on disk or it cannot be read. */
async function threadOnDisk(chat) {
  if (chat.handoff?.segments) return null;
  const segs = (chat.segments || []).slice(0, -1).filter((x) => x.session);
  if (!segs.length) return null;
  try {
    // Read as stored, not the lighter window the chat is drawn from: the
    // handoff copies the history word for word.
    return await readThread(segs, (session, provider) =>
      conn().agent.transcript(session, chat.project, { whole: true, provider }));
  } catch {
    return null;
  }
}

// One conversation. `key` is ours and outlives the session under it: a chat
// parked while idle keeps its transcript here and is resumed on the next
// message, so switching chats never interrupts one that is working.
// Items stay one flat list even though subagents nest. An item spawned inside
// an agent carries that agent's Agent-call id as `parent`, and the tree is put
// back together at render time. Patching a tool result by id then works the
// same whoever ran it.
const blankChat = (project = null, provider = 'claude', mode = 'ask') => ({
  key: uid('c'),
  // The Canvas board this chat draws on, for life. It is minted here because
  // the first $canvas brief has to name the folder before any session exists;
  // main writes it down against the session id once there is one, and the rail
  // hands it back when the chat is reopened.
  canvas: newCanvasId(),
  // Which CLI this chat runs on now. A thread belongs to the binary that made
  // it, so changing CLI starts or resumes another session under the same chat
  // and the turns it missed go across as a handoff. See changeModel.
  provider,
  // The folder this chat runs in. A chat keeps it for life: you can open a
  // second project, read it, come back, and this one is still working where it
  // started. Null only until the window has told us which folders are open.
  project,
  session: null,
  // The teammate this chat is with, by id, or null for a plain chat. It says
  // whose name and face the chat wears and whose instructions its sessions
  // start with. Written against the first session once there is one.
  teammate: null,
  // The teammate that started this project chat for its work (phase 6c), by
  // id, or null. Its row wears the teammate's badge and its header links back.
  delegatedBy: null,
  // One per stretch on one CLI, once the chat has changed CLI. Empty for a
  // chat that never has. See shared/chat-segments.
  segments: [],
  // The handoff the next message carries, from a switch or a fork.
  handoff: null,
  title: 'New chat',
  items: [],
  // A chat opened off disk with more stored than was replayed: where on disk
  // its first items came from. See lib/stored.
  stored: null,
  busy: false,
  endedUnseen: false,
  // A turn that ended away from the screen, as 'done' or 'error'. Its toast
  // waits until no background work it started is still running.
  toastDue: null,
  // When the turn on this chat started, so the header can count it. Per chat,
  // because the fleet runs several at once and switching chats mid-turn must
  // not hand the other one's clock to this one.
  startedAt: 0,
  queued: [],
  mode,
  effort: '',
  // task id -> Agent tool_use id. The live-task feed talks in task ids and
  // everything else talks in tool_use ids.
  tasks: {},
  // What this chat has spent, kept per chat because the fleet runs several at
  // once and one shared counter would blend them.
  usage: blankUsage(),
});

// Everything the panel shows is derived from the SDK message stream. This hook
// turns that stream into a flat list of items per chat, and hands back the
// actions the composer needs for whichever chat is on screen.
export function useAgent() {
  // Which folder a chat started now would belong to. Read through a ref because
  // the IPC listeners are registered once and would otherwise close over the
  // project that was focused on the first render.
  const focusedProject = useRef(null);
  // The mode a new chat starts on: the one chosen in Settings, not whatever the
  // last chat was switched to. Read up front so the composer shows it before a
  // session has started and said which mode it is in.
  const startMode = useRef(conn().settings.snapshot()?.agent?.mode || 'ask');
  useEffect(() => conn().settings.onChanged((next) => {
    if (next?.agent?.mode) startMode.current = next.agent.mode;
  }), []);
  // The folder main runs chats with no project in. It is never one of the open
  // projects, so it has to be named to survive the sweep below.
  const chatsDir = useRef(null);
  useEffect(() => {
    const apply = (info) => {
      const dir = info?.focused || info?.dir || null;
      focusedProject.current = dir;
      chatsDir.current = info?.chats || null;
      // The window opens with a chat in it before it knows which folders it
      // has, so that first chat is rooted by the first answer and not by
      // whichever folder happens to be focused when it is finally used.
      if (dir) setChats((all) => (all.some((c) => !c.project)
        ? all.map((c) => (c.project ? c : { ...c, project: dir }))
        : all));

      // A folder that has been closed takes its chats with it. Main has already
      // stopped their sessions; what is left is the copies here, and a chat
      // pointing at a folder the window no longer holds has nowhere to send.
      const dirs = new Set((info?.projects || []).map((p) => p.dir));
      if (dirs.size) dropChatsOutside(dirs.add(info.chats), dir);
    };
    conn().project.info().then(apply).catch(() => {});
    return conn().project.onChanged(apply);
  }, []);

  // Declared before the effect above runs, and reading its state through the
  // refs, so it does not have to be a dependency of anything.
  const dropChatsOutside = (dirs, fallback) => {
    const all = chatsRef.current;
    const keep = all.filter((c) => !c.project || dirs.has(c.project));
    if (keep.length === all.length) return;

    const gone = new Set(all.filter((c) => !keep.includes(c)).map((c) => c.key));
    dropTeamQueues(all.filter((c) => gone.has(c.key)));
    chatsGone([...gone]);
    for (const [k, st] of streams.current) {
      if (!gone.has(k.split('\0')[0])) continue;
      if (st.raf) cancelAnimationFrame(st.raf);
      streams.current.delete(k);
    }

    const next = keep.length ? keep : [blankChat(fallback, undefined, startMode.current)];
    chatsRef.current = next;
    setChats(next);
    if (!next.some((c) => c.key === activeRef.current)) {
      activeRef.current = next[0].key;
      setActiveKey(next[0].key);
    }
  };

  const first = useRef(null);
  if (!first.current) first.current = blankChat(null, undefined, startMode.current);
  const [chats, setChats] = useState(() => [first.current]);
  const [activeKey, setActiveKey] = useState(first.current.key);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState('');
  const [driver, setDriver] = useState(null);
  // The Settings re-check button's spinner. The result itself arrives on
  // 'agent:driver' like every other refresh; this only tracks the round trip.
  const [checking, setChecking] = useState(false);
  // Which CLI the panel is driving. Kept beside the model list because the two
  // move together: switching provider replaces the list under the picker.
  const [provider, setProvider] = useState('claude');
  // Both CLIs and whether each is installed, so the picker can draw a locked
  // row for one that is missing instead of leaving it off the list.
  const [providers, setProviders] = useState([]);
  // Read when a handoff is built, which happens outside any render.
  const providersRef = useRef(providers);
  providersRef.current = providers;
  // How hard the model thinks, and which levels this build of the CLI takes.
  // Empty means the CLI's own default rather than a level we picked for it.
  const [effort, setEffort] = useState('');
  const [efforts, setEfforts] = useState([]);
  // Whether the chosen model is the long-context half of a pair, and whether it
  // has one at all. Haiku does not.
  const [longContext, setLongContext] = useState({ on: false, capable: false });

  // Read inside the IPC listeners, which are registered once and would
  // otherwise close over the first render's chats.
  const chatsRef = useRef(chats);
  const covered = useSyncExternalStore(subscribeBoard, chatCovered, chatCovered);
  const activeRef = useRef(activeKey);
  useEffect(() => { chatsRef.current = chats; }, [chats]);
  /* A teammate deleted while its chats are open leaves them as plain chats,
     here as on disk. Kept, the tag would be written straight back the next
     time a turn ended, filing the chat under a teammate nobody has. */
  useEffect(() => subscribeTeammates(() => {
    if (!teammatesState().loaded) return;
    const orphans = chatsRef.current.filter((c) => c.teammate && !teammateById(c.teammate));
    if (!orphans.length) return;
    const keys = new Set(orphans.map((c) => c.key));
    for (const key of keys) conn().agent.prefs?.(key, { teammate: null }).catch(() => {});
    setChats((cur) => cur.map((c) => (keys.has(c.key) ? { ...c, teammate: null } : c)));
  }), []);

  // Chats being moved to another CLI right now, and the CLI each chat's last
  // pick put it on. Both are read before state has caught up, which is the
  // point: a message or a second pick in that gap must see the switch.
  // `switching` holds each chat mid-switch until the switched chat has been
  // committed; `reading` each chat whose stored transcript is being read in
  // ahead of a handoff; `carried` the handoff rows whose handoff has gone, so
  // two quick sends cannot both carry it.
  const switching = useRef(new Map());
  const reading = useRef(new Set());
  const carried = useRef(new Set());
  const intended = useRef(new Map());
  // Phone sends this window has taken, by the id the phone gave each one.
  const phoneTaken = useRef(new Set());
  const serial = useRef(null);
  if (!serial.current) serial.current = createSerial();

  /* What a chat's sessions mean outside this window, written from committed
     state so no update still pending can hide one: the run of sessions a
     switched chat is made of, which keeps it one row in the rail; a name given
     before the first session existed; and the board, which belongs to the
     chat's first session only. Each is sent again only when it changes. */
  const written = useRef({ segments: new Map(), titles: new Map(), boards: new Map(), started: new Set(), tags: new Map() });
  // The sessions each chat here ran on, the one it is on now included, for
  // conn_thread_read: a switch not yet written to disk is still this chat's.
  const threadSent = useRef(null);
  useEffect(() => {
    const list = chats.map((c) => ({
      key: c.key,
      segments: (c.segments?.length ? c.segments : [{ provider: c.provider, session: c.session }])
        .filter((x) => x.session)
        .map(({ provider: p, session, cut }) => ({ provider: p, session, ...(Number.isInteger(cut) && { cut }) })),
    })).filter((t) => t.segments.length);
    const json = JSON.stringify(list);
    if (threadSent.current === json) return;
    threadSent.current = json;
    conn().agent.threadSegments?.(list);
  }, [chats]);

  // Which chats have a handoff waiting on their next message, by the session
  // the phone knows them by. Main hands a phone message for one of these to
  // this window rather than to the session the chat is leaving.
  const pendingSent = useRef(null);
  useEffect(() => {
    const pending = chats.filter((c) => c.handoff && headOf(c)).map((c) => ({ head: headOf(c), key: c.key }));
    const json = JSON.stringify(pending);
    if (pendingSent.current === json) return;
    pendingSent.current = json;
    conn().agent.pendingHandoffs?.(pending);
  }, [chats]);

  useEffect(() => {
    const { segments, titles, boards, started, tags } = written.current;
    for (const c of chats) {
      const head = headOf(c);
      if (!head) continue;
      const segs = persistable(c.segments);
      const json = segs && JSON.stringify(segs);
      if (json && segments.get(c.key) !== json) {
        segments.set(c.key, json);
        conn().agent.setSegments(head, segs)
          .then((res) => (res?.error ? segments.delete(c.key) : window.connRail?.refresh()))
          .catch(() => segments.delete(c.key));
      }
      const title = c.renamed && c.title ? `${head}\0${c.title}` : null;
      if (title && titles.get(c.key) !== title) {
        titles.set(c.key, title);
        conn().agent.rename(head, c.title).catch(() => titles.delete(c.key));
      }
      // Only once a session has started here: a chat merely opened off disk
      // keeps whatever board it had on record, or none.
      if (c.canvas && started.has(c.key) && boards.get(c.key) !== `${head}\0${c.canvas}`) {
        boards.set(c.key, `${head}\0${c.canvas}`);
        conn().canvas.bind(head, c.canvas);
      }
      // A teammate's chat is filed under it by its first session, with the
      // latest reply beside it for the rail. Written between turns only: mid
      // turn the reply is still being written.
      if (c.teammate && !c.busy && teammateById(c.teammate)) {
        const reply = lastReply(c.items);
        const at = lastReplyAt(c.items);
        const tag = `${head}\0${c.teammate}\0${reply}\0${at}`;
        if (tags.get(c.key) !== tag) {
          tags.set(c.key, tag);
          conn().teammates?.tag(head, c.teammate, reply, c.project, at)
            .then((res) => { if (res?.error) tags.delete(c.key); })
            .catch(() => tags.delete(c.key));
        }
      }
    }
  }, [chats]);

  // Each chat's totals go to the ledger behind the Usage page whenever the
  // counted part changes, which is once per result or Stop, not per request.
  const recorded = useRef(new Map());
  useEffect(() => {
    for (const c of chats) {
      const { banked, live } = c.usage;
      const seen = recorded.current.get(c.key);
      if (seen?.banked === banked && seen?.live === live) continue;
      recorded.current.set(c.key, { banked, live });
      const models = byModel(c.usage);
      if (Object.keys(models).length) conn().agent.recordUsage?.(c.key, c.provider, models)?.catch?.(() => {});
    }
  }, [chats]);
  // Same reason: the callbacks that open a new chat are memoised on other
  // things and would otherwise hand it the CLI that was picked on first render.
  const providerRef = useRef(provider);
  useEffect(() => { providerRef.current = provider; }, [provider]);
  useEffect(() => { activeRef.current = activeKey; }, [activeKey]);

  // Text deltas arrive per token, and two chats can be streaming at once, so
  // each keeps its own buffer: the block being written to, the chunk waiting
  // for the next frame, and the text already rendered from a non-streamed
  // block. A subagent streams alongside the thread that spawned it, so the
  // buffer is per chat and per agent, not per chat.
  const streams = useRef(new Map());
  const streamKey = (chat, parent) => `${chat}\0${parent || ''}`;
  const streamOf = useCallback((chat, parent) => {
    const k = streamKey(chat, parent);
    let st = streams.current.get(k);
    if (!st) { st = { chat, parent: parent || null, open: null, pending: '', raf: 0, seen: new Set() }; streams.current.set(k, st); }
    return st;
  }, []);

  const edit = useCallback((key, fn) => {
    setChats((cur) => cur.map((c) => (c.key === key ? fn(c) : c)));
  }, []);

  /* A new chat joins the list. The ref moves at once, so code right after can
     find it; the state moves by an updater, so an update already queued for
     another chat is kept. Setting the state to a copy of the ref instead lost
     whatever had been queued since the last render: a permission card that
     had just arrived for the chat being left went with it, and that chat sat
     on "working" with nothing to answer. */
  const addChat = useCallback((chat) => {
    chatsRef.current = [...chatsRef.current, chat];
    setChats((cur) => (cur.some((c) => c.key === chat.key) ? cur : [...cur, chat]));
  }, []);

  const push = useCallback((key, item) => {
    edit(key, (c) => ({ ...c, items: [...c.items, item] }));
  }, [edit]);

  const patch = useCallback((key, id, changes) => {
    edit(key, (c) => ({ ...c, items: c.items.map((it) => (it.id === id ? { ...it, ...changes } : it)) }));
  }, [edit]);

  const flushStream = useCallback((key, parent) => {
    const st = streamOf(key, parent);
    st.raf = 0;
    const chunk = st.pending;
    const id = st.open?.id;
    st.pending = '';
    if (!chunk || !id) return;
    edit(key, (c) => ({
      ...c,
      items: c.items.map((it) => (it.id === id ? { ...it, text: it.text + chunk } : it)),
    }));
  }, [edit, streamOf]);

  const appendStream = useCallback((key, parent, text) => {
    const st = streamOf(key, parent);
    st.pending += text;
    if (!st.raf) st.raf = requestAnimationFrame(() => flushStream(key, parent));
  }, [flushStream, streamOf]);

  // A thought is over once anything else takes its slot, whether or not its
  // stop ever arrives.
  const endThought = useCallback((key, parent) => {
    const st = streamOf(key, parent);
    const open = st.open;
    if (open?.kind !== 'reasoning') return;
    flushStream(key, parent);
    st.open = null;
    if (!open.pushed) return;
    const now = Date.now();
    edit(key, (c) => ({ ...c, items: c.items.map((it) => (it.id === open.id ? settle(it, now) : it)) }));
  }, [edit, flushStream, streamOf]);

  // Ends the chat's thoughts with its turn, so a delta that lands late cannot
  // grow a row that already folded. A background agent outlives the turn, and
  // so does its thought.
  const dropThoughts = useCallback((key) => {
    const live = outlivingIds(chatsRef.current.find((c) => c.key === key)?.items || []);
    for (const st of streams.current.values()) {
      if (st.chat === key && !live.has(st.parent)) endThought(key, st.parent);
    }
  }, [endThought]);

  useEffect(() => {
    const offs = [];

    const notify = (key, body) => {
      const title = chatsRef.current.find((c) => c.key === key)?.title || 'Conn';
      conn().agent.notify({ chat: key, title, body });
    };

    offs.push(conn().agent.onMessage(({ chat, msg }) => {
      if (!chat || !msg) return;
      // Everything a subagent does carries the Agent call that started it.
      const parent = msg.parent_tool_use_id || null;
      /* Conn's own compaction (phase 5b) runs as a turn the person never
         typed: it draws no prompt, no reply and no turn end, only its seam
         line when main says it is done. What it spent still counts. */
      if (chatsRef.current.find((c) => c.key === chat)?.compacting) {
        if (msg.type === 'result' || (msg.type === 'stream_event' && msg.event?.type?.startsWith('message_'))) {
          edit(chat, (c) => ({ ...c, usage: account(c.usage, msg) }));
        } else if (msg.type === 'system' && msg.subtype === 'compact_boundary') {
          const post = msg.compact_metadata?.post_tokens;
          if (post) edit(chat, (c) => ({ ...c, usage: { ...c.usage, context: post } }));
        }
        return;
      }
      const st = streamOf(chat, parent);

      if (msg.type === 'stream_event') {
        const ev = msg.event;
        if (ev?.type?.startsWith('message_')) edit(chat, (c) => ({ ...c, usage: account(c.usage, msg) }));
        const block = ev?.content_block?.type;
        if (ev?.type === 'content_block_start' && block === 'text') {
          endThought(chat, parent);
          flushStream(chat, parent);
          st.open = { id: uid('a'), kind: 'assistant' };
          push(chat, { id: st.open.id, kind: 'assistant', text: '', streaming: true, parent, sentAt: Date.now() });
        } else if (ev?.type === 'content_block_start' && block === 'thinking') {
          endThought(chat, parent);
          flushStream(chat, parent);
          st.open = { id: uid('r'), kind: 'reasoning', at: Date.now(), pushed: false };
        } else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && st.open?.kind === 'assistant') {
          appendStream(chat, parent, ev.delta.text);
        } else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'thinking_delta' && st.open?.kind === 'reasoning' && ev.delta.thinking
          && (st.open.pushed || ev.delta.thinking.trim())) {
          if (!st.open.pushed) {
            st.open.pushed = true;
            push(chat, { id: st.open.id, kind: 'reasoning', parent, text: '', streaming: true, at: st.open.at });
          }
          appendStream(chat, parent, ev.delta.thinking);
        } else if (ev?.type === 'content_block_stop' && st.open) {
          // Land the tail before the block closes, or the last few tokens of
          // every message go missing.
          flushStream(chat, parent);
          if (st.open.kind === 'assistant') {
            patch(chat, st.open.id, { streaming: false });
            st.open = null;
          } else endThought(chat, parent);
        }
        return;
      }

      // A turn the SDK starts on its own has no send behind it, only this.
      if (msg.type === 'system' && msg.subtype === 'init' && !parent) {
        edit(chat, (c) => ({ ...c, busy: true, startedAt: c.busy ? c.startedAt : Date.now() }));
        return;
      }

      // The live set of background work, sent whole every time it changes. Swap
      // for it rather than pairing start and stop events, so a missed edge
      // cannot leave a spinner running forever.
      if (msg.type === 'system' && msg.subtype === 'background_tasks_changed') {
        const live = new Set((msg.tasks || []).map((t) => t.task_id));
        edit(chat, (c) => ({
          ...c,
          items: c.items.map((it) => (it.kind === 'agent' && it.background && it.status === 'running' && it.taskId && !live.has(it.taskId)
            ? { ...it, status: 'done' }
            : it)),
        }));
        return;
      }

      // Compaction is the one moment the window empties out. Say so in the
      // transcript and drop the meter now rather than leaving it pinned until
      // the next reply arrives with a smaller request behind it.
      if (msg.type === 'system' && msg.subtype === 'compact_boundary') {
        const { pre_tokens: pre, post_tokens: post, trigger } = msg.compact_metadata || {};
        edit(chat, (c) => ({
          ...c,
          usage: post ? { ...c.usage, context: post } : c.usage,
          items: [...c.items, {
            id: uid('k'),
            kind: 'note',
            text: pre && post
              ? `context compacted${trigger === 'auto' ? ` automatically by ${labelOf(c.provider)}` : ''}, ${Math.round(pre / 1000)}k down to ${Math.round(post / 1000)}k`
              : `context compacted${trigger === 'manual' ? '' : ` automatically by ${labelOf(c.provider)}`}`,
          }],
        }));
        return;
      }

      if (msg.type === 'system' && (msg.subtype === 'task_started' || msg.subtype === 'task_progress')) {
        const id = msg.tool_use_id;
        if (!id) return;
        edit(chat, (c) => ({
          ...c,
          tasks: { ...c.tasks, [msg.task_id]: id },
          items: c.items.map((it) => {
            if (it.id !== id) return it;
            // A shell started with run_in_background reports as a task too.
            // It is still a command, so it keeps its Bash row and gets the
            // task id it can be stopped by.
            if (it.kind !== 'agent') return { ...it, taskId: msg.task_id, status: 'running', background: true };
            return {
              ...it,
              taskId: msg.task_id,
              agentType: msg.subagent_type || it.agentType || 'agent',
              // Only what it was asked to do, which does not change. Progress
              // messages carry a live "Running <whatever>" line instead, and
              // letting that win makes the row rename itself every few seconds.
              description: msg.subtype === 'task_started'
                ? (msg.description || it.description)
                : it.description,
              status: 'running',
              background: msg.subtype === 'task_started' ? !!msg.is_backgrounded : it.background,
              depth: msg.spawn_depth || it.depth || 1,
              tools: msg.usage?.tool_uses ?? it.tools ?? 0,
              ms: msg.usage?.duration_ms ?? it.ms ?? 0,
              lastTool: msg.last_tool_name || it.lastTool || null,
            };
          }),
        }));
        return;
      }

      if (msg.type === 'system' && msg.subtype === 'task_notification') {
        const chatNow = chatsRef.current.find((c) => c.key === chat);
        const id = msg.tool_use_id || chatNow?.tasks[msg.task_id];
        if (!id) return;
        patch(chat, id, {
          status: msg.status === 'completed' ? 'done' : msg.status,
          summary: msg.summary || null,
          tools: msg.usage?.tool_uses ?? undefined,
          ms: msg.usage?.duration_ms ?? undefined,
        });
        return;
      }

      if (msg.type === 'tool_input' && msg.tool_use_id && msg.input && typeof msg.input === 'object') {
        // A path that shows up a beat after the row does. Merge it in so the
        // line can name the file instead of staying a bare "Edit".
        edit(chat, (c) => ({
          ...c,
          items: c.items.map((it) => (it.id === msg.tool_use_id
            ? { ...it, input: { ...(it.input || {}), ...msg.input } }
            : it)),
        }));
        return;
      }

      if (msg.type === 'rate_limit_event' && !parent) {
        edit(chat, (c) => ({ ...c, failure: { ...c.failure, limit: msg.rate_limit_info } }));
        return;
      }

      if (msg.type === 'assistant' && msg.error && !parent) {
        const text = (msg.message?.content || []).map((b) => b.text || '').join('\n');
        edit(chat, (c) => ({ ...c, failure: { ...c.failure, error: msg.error, text } }));
        return;
      }

      if (msg.type === 'assistant') {
        // How full the window is, which is the size of the request this reply
        // came back from. A subagent has a window of its own, so only the main
        // thread says anything about this conversation.
        if (!parent && msg.message?.usage) edit(chat, (c) => ({ ...c, usage: account(c.usage, msg) }));
        if ((msg.message?.content || []).some((b) => b.type === 'tool_use' || b.type === 'text')) endThought(chat, parent);
        for (const b of msg.message?.content || []) {
          const plan = b.type === 'tool_use' && b.name === 'TodoWrite' ? planOf(b.input) : null;
          if (plan) {
            edit(chat, (c) => ({ ...c, items: withPlan(c.items, { parent, ...plan }) }));
          } else if (b.type === 'tool_use') {
            // An Agent call is a container, not a step: its own rows arrive
            // later carrying its id as their parent.
            const agent = b.name === 'Agent' || b.name === 'Task';
            push(chat, {
              id: b.id,
              kind: agent ? 'agent' : 'tool',
              name: b.name,
              input: b.input,
              state: 'input-available',
              parent,
              // When the call went out. An agent needed this for its elapsed
              // line; a plain tool row needs it too, because a Bash step that
              // takes a minute is the most common reason the screen looks
              // frozen and the row had no way to say how long it had been out.
              at: Date.now(),
              ...(agent ? {
                agentType: b.input?.subagent_type || 'agent',
                description: b.input?.description || '',
                status: 'running',
                tools: 0,
                ms: 0,
              } : {}),
            });
          } else if (b.type === 'text' && st.open?.kind !== 'assistant' && !isInternalAnswerArtifact(b.text)) {
            // Only render text that did not already arrive as deltas.
            const key = (b.text || '').slice(0, 80);
            if (!st.seen.has(key)) {
              // Guards one turn against a duplicate, so it does not need to
              // remember the whole conversation.
              if (st.seen.size >= 200) st.seen.clear();
              st.seen.add(key);
              push(chat, { id: uid('t'), kind: 'assistant', text: b.text, parent, sentAt: Date.now() });
            }
          }
        }
        return;
      }

      if (msg.type === 'user') {
        // The structured result of an Agent call: what it did, in numbers, plus
        // the report itself. Better than parsing it back out of the text.
        const done = msg.tool_use_result;
        for (const b of msg.message?.content || []) {
          if (b.type !== 'tool_result') continue;
          const extra = done?.agentId && done.status === 'completed' ? {
            kind: 'agent',
            status: 'done',
            tools: done.totalToolUseCount ?? undefined,
            ms: done.totalDurationMs ?? undefined,
            tokens: done.totalTokens ?? undefined,
            stats: done.toolStats || null,
            report: (done.content || []).map((p) => p.text || '').join('\n').trim() || null,
          } : done?.status === 'async_launched' ? { kind: 'agent', background: true, status: 'running' } : null;
          patch(chat, b.tool_use_id, {
            state: b.is_error ? 'output-error' : 'output-available',
            output: b.content,
            end: Date.now(),
            ...(extra || {}),
          });
        }
        return;
      }

      if (msg.type === 'result') {
        const secs = msg.duration_ms ? `${(msg.duration_ms / 1000).toFixed(1)}s` : '';
        const failed = msg.is_error === true || (msg.subtype && msg.subtype !== 'success');
        const away = chat !== activeRef.current || chatCovered();
        edit(chat, (c) => {
          const turnError = failed && !c.stopped
            ? msg.turnError ?? (!c.provider || c.provider === 'claude' ? classify.claude({ ...c.failure, result: msg }) : classify.stopped(c.provider, msg.subtype))
            : null;
          return {
            ...c,
            failure: null,
            stopped: false,
            busy: false,
            endedUnseen: away,
            // A turn a teammate's message started ends quietly: the reply line
            // in the sender's chat is the signal. A failure still says so.
            // A routine run's end is quiet too: the Schedule page is its
            // record, and a failure is told by main.
            // Project work a teammate started is quiet too: its report back is.
            toastDue: away && (failed || (!c.teamTurn && !c.routineRun && !c.workTurn)) ? (failed ? 'error' : 'done') : null,
            usage: account(c.usage, msg),
            // A blocking agent cannot outlive the turn that was waiting on it. If
            // its notification went missing, the turn ending says the same thing,
            // and a row that spins forever is worse than one that stops early.
            items: [...endTurn(c.items, 'done'), {
              id: uid('r'),
              kind: 'note',
              ended: true,
              error: !!failed,
              text: turnError ? turnError.message : failed ? `turn ended: ${msg.subtype} ${secs}` : `done in ${secs}`,
              // The Session tab adds these up into the chat's active time.
              ms: msg.duration_ms || 0,
              ...(turnError && { turnError }),
            }],
          };
        });
        window.connRail?.refresh();
        const ended = chatsRef.current.find((c) => c.key === chat);
        // A teammate in the messenger says what it said, as a messenger does
        // (phase 6c), whatever the turn took; a turn whose only output was a
        // card is quiet, since the card had its own notification.
        const bot = ended?.teammate && conn().settings.snapshot?.()?.messenger?.on !== false ? teammateById(ended.teammate) : null;
        const said = bot && !failed ? lastReply(ended.items) : '';
        if (bot && !ended?.quiet && !ended?.routineRun && (!ended?.teamTurn || ended.teamTurn.kind === 'work')) {
          if (failed) notify(chat, `${bot.name} could not reply`);
          else if (said) conn().agent.notify({ chat, title: bot.name, body: said.split('\n')[0].slice(0, 200) });
        } else if (!bot && msg.duration_ms >= LONG_TURN_MS && !ended?.quiet && !ended?.routineRun && !ended?.workTurn && (failed || !ended?.teamTurn)) notify(chat, failed ? 'Ended with an error' : `Done in ${secs}`);
        turnEnded({ chat, failed, error: failed ? (msg.turnError?.message || (msg.subtype === 'error_during_execution' ? 'The turn was stopped or broke off.' : 'The turn ended with an error.')) : null });
      }
    }));

    offs.push(conn().agent.onReady(({ chat, sessionId, model: m, modelChoice, mode: sessionMode, provider: on }) => {
      if (!chat) return;
      const unsent = chatsRef.current.find((c) => c.key === chat && !headOf(c) && (!on || c.provider === on));
      if (sessionId && unsent) moveDraft(ownedStorageKey(chatsRef.current, unsent), sessionId);
      // What the session id means for the rail, the board and the name is
      // written down by the effect that watches committed chats, below. Read
      // here, inside or after this update, it would be whatever React had
      // applied so far, which under a pending update is not this one.
      if (sessionId) written.current.started.add(chat);
      edit(chat, (c) => ({
        ...withSession(c, sessionId, on),
        // One of ours, not one of the SDK's four: the session is the one
        // holding the answer after a resume.
        mode: sessionMode || c.mode,
        // Which model the window size and the prices are read against.
        usage: m ? { ...c.usage, model: m } : c.usage,
      }));
      if (modelChoice && chat === activeRef.current) setModel(modelChoice);
      else if (m) setModel((cur) => shownModel(cur, m, chat === activeRef.current));
      window.connRail?.refresh();
    }));

    // A permission card stays at the bottom of the transcript, because it is
    // blocking the whole chat wherever it came from. `agent` says who asked, so
    // it does not read as the main thread when it was a subagent.
    offs.push(conn().agent.onPermission(({ chat, ...p }) => {
      push(chat, { ...p, id: p.id, kind: 'perm' });
      if (p.agent?.toolUseId) patch(chat, p.agent.toolUseId, { waiting: true });
      notify(chat, `${p.tool} needs your permission`);
    }));

    offs.push(conn().agent.onReveal(({ chat }) => {
      const found = chatsRef.current.find((c) => c.key === chat);
      if (found) openChat(found);
    }));

    // The session can move the mode on its own: approving a plan leaves plan
    // mode whether or not anyone touched the picker.
    offs.push(conn().agent.onMode?.(({ chat, mode: m }) => edit(chat, (c) => ({ ...c, mode: m }))) ?? (() => {}));

    offs.push(conn().agent.onDecided?.(({ chat, id, decision }) =>
      patch(chat || activeRef.current, id, { decided: decision })) ?? (() => {}));

    offs.push(conn().agent.onError(({ chat, error }) => {
      const key = chat || activeRef.current;
      const away = key !== activeRef.current || chatCovered();
      const now = Date.now();
      dropThoughts(key);
      edit(key, (c) => {
        const turnError = classify.text(c.provider, error);
        return {
          ...c,
          busy: false,
          endedUnseen: away,
          items: [...c.items.map((it) => settle(it, now)), { id: uid('e'), kind: 'note', ended: true, error: true, text: turnError.message, turnError }],
        };
      });
      turnEnded({ chat: key, failed: true, error: classify.text(chatsRef.current.find((c) => c.key === key)?.provider, error).message });
      const finished = away && chatsRef.current.find((c) => c.key === key);
      if (finished) toastEnd(finished, true);
    }));

    // A session ending is not the chat ending: a parked chat is stopped on
    // purpose and its transcript stays on screen.
    // The process is gone, and every agent and background shell it was running
    // went with it. A row left saying running would count up forever.
    offs.push(conn().agent.onClosed(({ chat } = {}) => {
      if (!chat) return;
      // Parking an idle chat closes its session too, which ends no turn.
      if (chatsRef.current.find((c) => c.key === chat)?.busy) turnEnded({ chat, failed: true, error: 'The session ended mid-turn.' });
      const now = Date.now();
      edit(chat, (c) => {
        const cut = c.items.some(isRunning);
        const items = c.items.map((it) => settle(it, now));
        return {
          ...c,
          busy: false,
          items: cut
            ? [...items.map((it) => (isRunning(it) ? { ...it, status: 'stopped', waiting: false } : it)),
              { id: uid('i'), kind: 'note', text: 'the session ended, so its background work stopped' }]
            : items,
        };
      });
    }));

    // A message from the phone for a chat switched here but not yet sent on:
    // only this window holds the handoff it has to carry, so it goes from here.
    /* It goes in the chat's queue and the phone is answered at once: reading
       the rest of a long chat in before the handoff is sent can outlast the
       phone's wait, and a message the window then sent anyway would go twice
       once the phone tried again. The queue sends it, with the handoff, as it
       sends any other. A phone send the window has already taken, by its
       turn id, is answered and not queued again. */
    offs.push(conn().agent.onPhoneTurn?.(({ id, turnId, chat, text, images }) => {
      if (!chat || !chatsRef.current.some((c) => c.key === chat)) {
        conn().agent.phoneTurnTaken?.(id, { ok: false, error: 'That chat is not open in Conn any more.' });
        return;
      }
      if (turnId && phoneTaken.current.has(turnId)) {
        conn().agent.phoneTurnTaken?.(id, { ok: true });
        return;
      }
      if (turnId) phoneTaken.current.add(turnId);
      edit(chat, (c) => ({ ...c, queued: [...c.queued, { id: uid('q'), text, images: images || [] }] }));
      conn().agent.phoneTurnTaken?.(id, { ok: true });
    }) ?? (() => {}));

    /* Main moved this chat to a fresh session of the same agent (phase 5b,
       section 8.4). The message going now is the first of a new stretch: a
       segment opens with no session yet, marked rolled so the old session is
       never resumed again, and the handoff row above the message draws as
       the seam. */
    offs.push(conn().session?.onRollover?.(({ chat, why, provider: on, carried, total, turns, idleFor } = {}) => {
      if (!chat) return;
      edit(chat, (c) => {
        const at = c.items.findLastIndex((it) => it.kind === 'user' && !it.parent);
        const from = at < 0 ? c.items.length : at;
        const segs = c.segments?.length ? c.segments.slice() : [{ provider: c.provider, session: c.session, from: 0 }];
        const last = segs.length - 1;
        segs[last] = { ...segs[last], session: c.session || segs[last].session, context: c.usage?.context || 0 };
        segs.push({ provider: on || c.provider, session: null, rolled: true, from, cut: 0 });
        const row = {
          id: uid('h'), kind: 'handoff', scope: 'rollover', why, turns, carried, total, method: 'inline',
          from: labelOf(on || c.provider), to: labelOf(on || c.provider), ...(idleFor && { after: idleFor }),
        };
        return {
          ...c,
          session: null,
          segments: segs,
          usage: { ...c.usage, context: 0 },
          items: [...c.items.slice(0, from), row, ...c.items.slice(from)],
        };
      });
    }) ?? (() => {}));

    // Conn's compaction started (nothing it says is drawn meanwhile) or
    // ended, and a rollover that could not be built: the seam line.
    offs.push(conn().session?.onShrunk?.(({ chat, phase, ...rest } = {}) => {
      if (!chat) return;
      if (phase === 'start') {
        edit(chat, (c) => ({ ...c, compacting: true }));
        return;
      }
      edit(chat, (c) => ({
        ...c,
        compacting: false,
        ...(rest.ok && rest.kind === 'compact' && rest.after ? { usage: { ...c.usage, context: rest.after } } : {}),
        // A rollover that went is drawn by its own handoff row.
        items: rest.ok && rest.kind !== 'compact' ? c.items : [...c.items, seamItem(rest, uid('k'))],
      }));
    }) ?? (() => {}));

    // `conn ask` from the terminal can open a chat too.
    offs.push(conn().agent.onEcho?.(({ chat, text, forkAt }) => {
      const key = chat || activeRef.current;
      edit(key, (c) => ({
        ...c,
        busy: true,
        startedAt: c.busy ? c.startedAt : Date.now(),
        // Same as a message typed here: the first one names the chat, which is
        // what the rail shows until claude has written a transcript to read.
        title: c.title === 'New chat' ? chatTitle(text).slice(0, TITLE_MAX) : c.title,
        items: [...c.items, { id: uid('u'), kind: 'user', text, ...(forkAt && { forkAt }) }],
      }));
    }) ?? (() => {}));

    return () => {
      offs.forEach((off) => { try { off?.(); } catch {} });
      for (const st of streams.current.values()) if (st.raf) cancelAnimationFrame(st.raf);
    };
  }, [push, patch, edit, appendStream, flushStream, streamOf, endThought, dropThoughts]);

  // The model list comes from the driver cache, not from a live session: asking
  // the SDK would spawn the agent binary just to draw a dropdown.
  useEffect(() => {
    let noticeShown = false;
    let checking = false;
    const checkNotice = async () => {
      if (noticeShown || checking || !conn().agent.defaultModelNotice) return;
      checking = true;
      try {
        const notice = await conn().agent.defaultModelNotice();
        if (!notice || noticeShown) return;
        noticeShown = true;
        const answer = async (keep) => {
          const result = await conn().agent.resolveDefaultModel(keep);
          if (result?.stale || keep) return;
          const chat = chatsRef.current.find((c) => c.key === activeRef.current);
          if (chat?.teammate || (chat?.provider && chat.provider !== 'claude')) return;
          const res = await conn().agent.setModel(activeRef.current, 'default', 'claude');
          setModel(res.model);
          if (res.models) setModels(res.models);
          setLongContext({ on: !!res.long, capable: !!res.longCapable });
        };
        toast(`You're on ${notice.name}. Your account default is ${notice.defaultName}.`, null, [
          { label: 'Keep Opus', run: () => answer(true).catch((e) => toast('Could not save that choice', e.message)) },
          { label: 'Use default', primary: true, run: () => answer(false).catch((e) => toast('Could not change the model', e.message)) },
        ], { duration: Infinity });
      } finally { checking = false; }
    };
    const apply = (d) => {
      if (!d) return;
      checkNotice().catch(() => {});
      setDriver({
        installed: d.installed, version: d.version, message: d.message,
        endpoint: d.endpoint, binaryPath: d.binaryPath || null,
      });
      if (d.providers?.length) setProviders(d.providers);
      if (d.provider) {
        setProvider(d.provider);
        // The chat on screen at first paint was built before main had said which
        // CLI it prefers. One that has said nothing yet still belongs to nobody,
        // so it follows; one with a transcript keeps what it has.
        setChats((cur) => cur.map((c) => (followsWindowProvider(c)
          ? { ...c, provider: d.provider }
          : c)));
      }
      if (d.efforts?.length) setEfforts(d.efforts);
      if (typeof d.effort === 'string') setEffort(d.effort);
      if (typeof d.long === 'boolean') setLongContext({ on: d.long, capable: !!d.longCapable });
      if (!d.models?.length) return setModels([]);
      setModels(d.models);
      // Left empty when nothing has been chosen, so the picker says "Pick a
      // model" instead of naming one the main process never received.
      setModel((cur) => cur || d.current || '');
    };
    conn().agent.models(activeRef.current).then(apply).catch(() => {});
    // The probe finishes after the first paint on a cold cache, and on that
    // first run it carries the choice main settled on once it had a list.
    return conn().agent.onDriver?.(apply) ?? undefined;
  }, []);

  const active = useMemo(
    () => chats.find((c) => c.key === activeKey) || chats[0],
    [chats, activeKey],
  );

  // The terminal, files, changes and browser belong to the chat on screen. Focus
  // used to move only when a chat was opened from the rail, so a chat started
  // from a folder's plus, or switched to any other way, left the panes on the
  // folder before. The chat's folder is the one answer, whichever way it came.
  // The folderless chats dir is not an open project, so it moves nothing.
  const activeProject = active?.project || null;
  useEffect(() => {
    if (!activeProject || activeProject === focusedProject.current || activeProject === chatsDir.current) return;
    focusedProject.current = activeProject;
    conn().project.focus(activeProject).catch(() => {});
  }, [activeProject]);

  // Back into a tree for drawing. Items keep their arrival order inside each
  // agent, so a nested run reads top to bottom the way it happened, and an
  // agent that spawned its own agents nests again.
  // Which agent each message went to, so the transcript can tell a row an
  // ACP agent was sent (which may carry a teammate's instructions) from one
  // Claude or codex was.
  const rowProviders = useMemo(() => sentTo(active.items, active.segments), [active.items, active.segments]);

  const tree = useMemo(() => {
    const kids = new Map();
    for (const it of active.items) {
      if (!it.parent) continue;
      const list = kids.get(it.parent) || [];
      list.push(it);
      kids.set(it.parent, list);
    }
    const build = (item) => (item.kind === 'agent'
      ? { ...item, children: (kids.get(item.id) || []).map(build) }
      : item);
    return active.items.filter((it) => !it.parent).map(build);
  }, [active.items]);

  const usage = useMemo(() => totals(active.usage), [active.usage]);

  // Every agent still going, at any depth. The strip above the composer is the
  // only thing that says a background agent exists once the transcript has
  // scrolled past the row that started it.
  // Background shells count: a dev server left running is still going.
  const running = useMemo(
    () => active.items.filter(isRunning),
    [active.items],
  );

  // A teammate's open skill suggestion counts as needing the person, so the
  // rail hears again when the library changes.
  const skillsVersion = useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);

  // The main process routes `conn ask` at whatever is on screen.
  useEffect(() => {
    conn().agent.active?.(activeKey, active?.session || null);
  }, [activeKey, active?.session]);

  useEffect(() => {
    window.connRail?.sync?.({
      active: activeKey,
      // Said apart from the list, which leaves out a chat nobody has typed in,
      // because the welcome screen stands aside for a blank chat with no folder.
      activeProject: active?.project || null,
      // A chat nobody has typed in is not a chat yet.
      chats: chats.filter((c) => c.session || c.items.length).map((c) => ({
        key: c.key,
        project: c.project || focusedProject.current,
        session: headOf(c),
        title: c.title,
        renamed: !!c.renamed,
        busy: c.busy,
        // An open skill suggestion needs the person as a card does (phase 6).
        waiting: hasUndecidedPerm(c.items) || hasOpenProposal(c.key, openProposals()),
        agents: c.items.filter((it) => it.kind === 'agent' && it.status === 'running').length,
        shells: c.items.filter((it) => it.kind !== 'agent' && isRunning(it)).length,
        failed: lastTurnFailed(c.items),
        provider: c.provider,
        activity: chatActivity(c.items, c.busy, !c.endedUnseen),
        teammate: c.teammate || null,
        reply: c.teammate ? lastReply(c.items) : '',
        replyAt: c.teammate ? lastReplyAt(c.items) : 0,
        // Home's Needs you strip answers these away from the chat, and its
        // teammate cards say whom a running turn is for and since when.
        asks: pendingAsks(c.items),
        forWho: c.busy && c.teamTurn && c.teamTurn.kind !== 'reply' && c.teamTurn.kind !== 'work' ? (c.teamTurn.terminal ? 'a terminal agent' : c.teamTurn.from || null)
          : c.busy && c.workTurn ? c.workTurn.name || null : null,
        startedAt: c.busy ? c.startedAt || null : null,
        // A project chat a teammate started (phase 6c): whose, and for which work.
        delegatedBy: c.delegatedBy || delegatedByOf({ key: c.key, head: headOf(c) })?.teammate || null,
        workId: c.workTurn?.id || delegatedByOf({ key: c.key, head: headOf(c) })?.work || null,
      })),
    });
  }, [chats, activeKey, skillsVersion]);

  useEffect(() => {
    const due = chats.filter((c) => c.toastDue && !c.busy && (c.toastDue === 'error' || !c.items.some(outlivesTurn)));
    if (!due.length) return;
    for (const c of due) if ((c.key !== activeKey || covered) && !c.quiet) toastEnd(c, c.toastDue === 'error');
    const keys = new Set(due.map((c) => c.key));
    setChats((cur) => cur.map((c) => (keys.has(c.key) ? { ...c, toastDue: null } : c)));
  }, [chats, activeKey, covered]);

  // A chat is read once it is on screen, which it is not while a page covers
  // it. Closing the page on it, or opening it in the Board's sheet, reads it.
  useEffect(() => {
    if (covered) return;
    if (!chats.some((c) => c.key === activeKey && c.endedUnseen)) return;
    setChats((cur) => cur.map((c) => (c.key === activeKey && c.endedUnseen ? { ...c, endedUnseen: false, toastDue: null } : c)));
  }, [activeKey, chats, covered]);

  // The rest of a chat opened with only its end read in, before a handoff is
  // built from it. Returns the chat as it is once that is in, or as it was if
  // the read failed: a handoff of the end is still better than none.
  const readWhole = useCallback(async (key, chat) => {
    const at = chat.stored;
    try {
      const t = await conn().agent.transcript(at.session, chat.project, { limit: at.to, end: at.to });
      const span = storedWindow(t, at.to);
      const fresh = replayStored(t, span.from);
      edit(key, (c) => widened(c, fresh, span, at.session));
      return widened(chat, fresh, span, at.session);
    } catch {
      return chat;
    }
  }, [edit]);

  // `session` stands in for the chat's own when a rewind has just moved it and
  // chatsRef has not caught up. `resent` marks a message sent again at the end.
  // `committed` is the chat as React last committed it, from the queue's flush;
  // anything else reads the ref.
  // `team` is a teammate's message or reply this sends ({ id, kind, from,
  // teammate }): it rides on the row and tells main which turn this is.
  // `routine` is a routine run this sends ({ id, name }): the row draws as
  // the run's line and main is told which run started the turn.
  // `work` is project work a teammate handed this chat ({ id, teammate,
  // title, name }, phase 6c): main tells its turn from the person's by it.
  const sendTo = useCallback(async (key, text, images = [], { session, resent, committed, team, routine, work } = {}) => {
    if (!text.trim() && !(images || []).length) return;
    // Mid-switch, the session this would go to is the one being left; while
    // the rest of a transcript is read in, the handoff is about to go with the
    // message ahead of this one. Either way it waits in the queue.
    if (switching.current.has(key) || reading.current.has(key)) {
      edit(key, (c) => ({ ...c, queued: [...c.queued, { id: uid('q'), text, images, ...(team && { team }), ...(routine && { routine }), ...(work && { work }) }] }));
      return;
    }
    let chat = committed || chatsRef.current.find((c) => c.key === key);
    // A routine run goes in its own mode, set on the chat before the message
    // is sent, as a pipeline stage's is. Only now, when the chat is free, so
    // a turn the person has running keeps the mode it started in.
    if (routine?.mode && chat && chat.mode !== routine.mode) {
      edit(key, (c) => ({ ...c, mode: routine.mode }));
      await conn().agent.mode(key, routine.mode).catch(() => {});
      chat = { ...chat, mode: routine.mode };
    }
    // A handoff picks from the whole chat, so one opened with only its end
    // read in reads the rest first: the first ask is usually in what is not.
    if (chat?.handoff && !carried.current.has(chat.handoff.marker) && chat.stored) {
      reading.current.add(key);
      try {
        chat = await readWhole(key, chat);
      } finally {
        reading.current.delete(key);
      }
    }
    const id = uid('u');
    // The turns this agent missed ride ahead of the message, once. The bubble
    // shows only what was typed; the handoff row above it says what went.
    const owed = chat?.handoff && !carried.current.has(chat.handoff.marker) ? chat.handoff : null;
    if (owed) carried.current.add(owed.marker);
    // Read off disk so the ids it names can be read back; meanwhile a second
    // message waits in the queue, as it does while the rest is read in.
    let thread = null;
    if (owed) {
      reading.current.add(key);
      try {
        thread = await threadOnDisk(chat);
      } finally {
        reading.current.delete(key);
      }
    }
    const reader = providersRef.current.find((p) => p.id === chat.provider)?.threadRead ? THREAD_TOOL : null;
    const carry = owed ? handoffFor(chat, text, images, { thread, reader }) : null;
    // An agent handed only what it missed may have to take it on a new thread
    // (see CodexSession.sendHandoff), which needs the whole chat instead.
    const whole = carry && owed.since ? handoffFor(chat, text, images, { thread, reader, whole: true }) : null;
    /* A teammate's instructions, for an agent with no channel of its own for
       them, ride ahead of the first message of each new session it starts. The
       row keeps what was typed and carries the instructions beside it, so the
       transcript can draw them folded; the agent gets them in front. */
    const resumes = session === undefined ? chat?.session : session;
    /* A teammate with a computer is also told it has one, ahead of its own
       instructions, unless Docker is known to be away (its tools are not
       offered then, and the words would send it looking for them). The ACP
       agents reach the tools through the conn MCP server under their own
       names, so the names go bare. */
    const mate = chat?.teammate ? teammateById(chat.teammate) : null;
    const computerNote = mate?.computer && dockerAvailable()?.ok !== false ? computerInstructions('') : '';
    // Who else is on the team, the same words main gives Claude and codex.
    const teamNote = mate && conn().settings.snapshot()?.team?.messaging !== false
      ? teamInstructions({ me: mate, team: teammatesState().list })
      : '';
    const preamble = mate && !resumes && !takesInstructions(chat.provider || providerRef.current);
    // Its notes (phase 5), from main, which keeps them: the same
    // memory note and <conn-memory> block Claude and codex get, after
    // the routines sentence and before the teammate's own instructions.
    // Stable first, volatile last (phase 5b, section 6.1): the notes about
    // memory and recall, then the teammate's instructions, then its essential
    // notes and open work, which change most often, so a note that changes
    // does not cost the cached copy of the instructions.
    const parts = preamble
      ? await (conn().memory?.parts
        ? conn().memory.parts(mate.id, '').catch(() => null)
        : conn().memory?.note(mate.id, '').then((notes) => ({ notes, blocks: '' })).catch(() => null))
      : null;
    // Its Conn skills (phase 6): the index main gives Claude and codex, its
    // own part before the memory note, so it is there with memory off too.
    const skillsNote = preamble && conn().skills?.note ? await conn().skills.note(mate.id, { prefix: '' }).catch(() => '') : '';
    // The messenger's notes (phase 6c), after the skills note, as main gives
    // Claude and codex.
    const snap = conn().settings.snapshot?.() || {};
    const messengerOn = snap.messenger?.on !== false;
    const messengerNotes = preamble && messengerOn
      ? [messengerNote(''), workNote({ projects: snap.work?.on !== false ? mate.workProjects || mate.projects || [] : [], prefix: '' })]
      : [];
    const told = preamble
      ? [computerNote, teamNote, routinesNote(), mate.lead || mate.hires ? hireNote('', !!mate.lead) : '', typeof skillsNote === 'string' ? skillsNote : '', ...messengerNotes, parts?.notes || '', (mate.instructions || '').trim(), parts?.blocks || ''].filter(Boolean).join('\n\n')
      : '';
    /* A packet owed by Continue in a new chat (a chat only Conn still has):
       built by main from its own copy, it rides ahead of the first message
       the way a handoff does, once. */
    const packet = !owed && chat?.packet && !carried.current.has(chat.packet.marker) ? chat.packet : null;
    if (packet) carried.current.add(packet.marker);
    // The bubble parses the attachment preamble into badges, so it keeps the
    // whole text. A note typed against an element lives in that preamble.
    edit(key, (c) => ({
      ...c,
      // A message handed to a turn already running joins that turn's clock.
      // Only a turn starting from idle resets it.
      startedAt: c.busy ? c.startedAt : Date.now(),
      busy: true,
      failure: null,
      stopped: false,
      title: c.title === 'New chat' ? chatTitle(text).slice(0, TITLE_MAX) : c.title,
      handoff: carry ? null : c.handoff,
      packet: packet ? null : c.packet,
      // Which teammate's message this turn is answering, if any: the header
      // says "for Milo" while it runs, and its end goes back to main. A
      // message the person adds to a running turn leaves that as it was.
      teamTurn: team ? { ...team } : c.busy ? c.teamTurn : null,
      // The routine run this chat is doing, until main says it ended and the
      // reply has gone back. The header reads "· routine" meanwhile.
      routineRun: routine ? { ...routine } : c.routineRun || null,
      // The teammate's work this turn is doing in a project chat: the header
      // says "for Ada" while it runs (phase 6c).
      workTurn: work ? { ...work } : c.busy ? c.workTurn || null : null,
      // Where this stretch starts in its session, counted now that the whole
      // chat is read in. See cutFor.
      ...(carry && c.segments?.length > 1 && { segments: recut(c) }),
      items: [
        ...(carry ? c.items.map((it) => (it.id === owed.marker ? rowDelivered(it, { carry }) : it))
          : packet ? c.items.map((it) => (it.id === packet.marker ? { ...it, pending: false } : it)) : c.items),
        { id, kind: 'user', text, images, sentAt: Date.now(), ...(resent && { resent }), ...(told && { instructions: told }), ...(team && { team }), ...(routine && { routine }), ...(work && { work }) },
      ],
    }));
    // What main said about the handoff, kept through a failure: one that went
    // is never carried again, whatever became of the turn.
    let res = null;
    try {
      // The message goes as typed and the handoff beside it, so main can hand
      // it to an agent that takes thread items as items; any other is handed
      // the text in front of the message, the same as before.
      res = await conn().agent.send(
        key, session === undefined ? chat?.session || null : session, told ? withInstructions(text, told) : text, images,
        chat?.project || focusedProject.current, chat?.provider || providerRef.current,
        carry ? { text: carry.text, items: handoffItems(carry), ...(whole && { whole: whole.text }) } : packet ? { text: packet.text } : undefined,
        team ? { id: team.id } : undefined,
        routine ? { id: routine.id } : undefined,
        work ? { id: work.id } : undefined,
      );
      // Which way the handoff went, on its row, which says so from now on.
      if (carry && res?.delivery) edit(key, (c) => ({ ...c, items: c.items.map((it) => (it.id === owed.marker ? rowDelivered(it, { carry, whole, res }) : it)) }));
      // A session that could not start says why. Worth printing as it stands:
      // it names the missing CLI, and prefixing it would only muddy that.
      if (res?.error) throw new Error(res.error, { cause: 'said' });
      if (res?.forkAt) patch(key, id, { forkAt: res.forkAt });
    } catch (e) {
      const said = e.cause === 'said';
      // Owed again only if it never went; see owedAfter.
      const again = carry ? owedAfter(owed, res) : null;
      if (again) carried.current.delete(owed.marker);
      turnEnded({ chat: key, failed: true, error: said ? e.message : `could not reach the agent: ${e.message}` });
      // A run whose message never reached the agent has failed.
      if (routine) conn().routines?.unqueued(routine.id, said ? e.message : `could not reach the agent: ${e.message}`);
      edit(key, (c) => ({
        ...c,
        busy: false,
        // Nothing reached the agent, so the next message carries it instead,
        // and the row says so again rather than counting what never went.
        // One that may have reached a thread nobody can read back goes, whole,
        // to a thread not started yet.
        handoff: again && !c.handoff ? again : c.handoff,
        ...(again?.fresh && withoutSession(c)),
        items: [...(again ? c.items.map((it) => (it.id === owed.marker
          ? { ...it, pending: true, carried: undefined, total: undefined, scope: undefined, method: undefined }
          : it)) : c.items), {
          id: uid('e'), kind: 'note', error: true,
          text: said ? e.message : `could not reach the agent: ${e.message}`,
        }],
      }));
    }
  }, [edit, patch, readWhole]);

  const send = useCallback((text, images = []) => sendTo(activeRef.current, text, images), [sendTo]);
  /* Continue in a new chat, from a chat only Conn still has (phase 5b,
     section 1.5): the fresh chat owes its first message the packet main
     built from the kept copy, drawn as a pending handoff row until it goes. */
  const owePacket = useCallback((key, { text, carried = 0, total = 0, turns = 0, why = 'kept' } = {}) => {
    if (!key || !text) return;
    const marker = uid('h');
    edit(key, (c) => ({
      ...c,
      packet: { text, marker },
      items: [...c.items, {
        id: marker, kind: 'handoff', scope: 'rollover', why, carried, total, turns, pending: true, method: 'inline',
        from: labelOf(c.provider), to: labelOf(c.provider),
      }],
    }));
  }, [edit]);
  // One chat as it stands now, for code that runs outside React's render.
  const chatOf = useCallback((key) => chatsRef.current.find((c) => c.key === key) || null, []);

  // The other CLIs cannot go back to a message, so for them it is sent again
  // at the end.
  const redo = useCallback(async (id, how, text, images = []) => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    const item = chat?.items.find((it) => it.id === id);
    if (!item || chat.busy) return;
    // A switched chat runs on several sessions, and going back would cut
    // only one of them, so it sends the message again at the end instead.
    if (chat.provider !== 'claude' || !item.forkAt || !chat.session || chat.segments?.length > 1) {
      sendTo(key, text, images, { resent: how });
      return;
    }
    edit(key, (c) => ({ ...c, busy: true, startedAt: Date.now() }));
    const res = await conn().agent.rewind(key, chat.session, item.forkAt, chat.project || focusedProject.current)
      .catch((e) => ({ error: e.message }));
    if (res?.error) {
      edit(key, (c) => ({
        ...c,
        busy: false,
        items: [...c.items, { id: uid('e'), kind: 'note', error: true, text: `could not go back to that message: ${res.error}` }],
      }));
      return;
    }
    // The fork renamed every message, so earlier ones read off the old
    // transcript could not be gone back to. Reopening the fork from the rail
    // reads its own.
    edit(key, (c) => ({ ...c, session: res.sessionId, items: before(c.items, id, res.uuids), stored: null }));
    sendTo(key, text, images, { session: res.sessionId });
  }, [edit, sendTo]);

  const retryTurn = useCallback((noteId) => {
    const items = chatsRef.current.find((c) => c.key === activeRef.current)?.items || [];
    const at = items.findIndex((it) => it.id === noteId);
    const user = at < 0 ? null : items.slice(0, at).reverse().find((it) => it.kind === 'user' && !it.parent);
    if (user) redo(user.id, 'retry', user.text, user.images || []);
  }, [redo]);

  const editsSince = useCallback(async (id) => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    const at = chat ? chat.items.findIndex((it) => it.id === id) : -1;
    const item = at < 0 ? null : chat.items[at];
    if (!item?.forkAt || chat.provider !== 'claude' || chat.busy || chat.segments?.length > 1) return null;
    if (!editedAfter(chat.items, at)) return null;
    const res = await conn().agent.editsSince(key, chat.session, item.forkAt,
      chat.project || focusedProject.current, chat.provider).catch(() => null);
    return res?.files?.length ? res : null;
  }, []);

  const undoEdits = useCallback(async (id) => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    const item = chat?.items.find((it) => it.id === id);
    if (!item?.forkAt || chat.provider !== 'claude') return { error: 'only Claude chats can undo edits' };
    if (chat.segments?.length > 1) return { error: 'a chat that changed agent cannot undo edits' };
    if (chat.busy) return { error: 'this chat is still working' };
    const res = await conn().agent.undoEdits(key, chat.session, item.forkAt,
      chat.project || focusedProject.current, chat.provider).catch((e) => ({ error: e.message }));
    if (!res || res.error) return res || { error: 'no answer' };
    if (!res.files?.length) return { error: 'nothing left to undo' };
    patch(key, id, { undone: { files: res.files.length, skipped: res.skipped || 0 } });
    return res;
  }, [patch]);

  const enqueue = useCallback((text, images = []) => {
    if (!text.trim()) return;
    edit(activeRef.current, (c) => ({ ...c, queued: [...c.queued, { id: uid('q'), text, images }] }));
  }, [edit]);

  const unqueue = useCallback((id) => {
    // A teammate's message taken out unsent: its line in the sender's chat
    // says removed, and no reply is owed for it.
    const gone = chatsRef.current.find((c) => c.key === activeRef.current)?.queued.find((m) => m.id === id);
    if (gone?.team?.id) conn().team?.removed(gone.team.id);
    // A routine run taken out of the queue is stopped, "Taken out of the queue".
    if (gone?.routine?.id) conn().routines?.unqueued(gone.routine.id);
    edit(activeRef.current, (c) => ({ ...c, queued: c.queued.filter((m) => m.id !== id) }));
  }, [edit]);

  const sendNext = useCallback((id) => {
    edit(activeRef.current, (c) => {
      const m = c.queued.find((q) => q.id === id);
      return m ? { ...c, queued: [{ ...m, held: false }, ...c.queued.filter((q) => q.id !== id)] } : c;
    });
  }, [edit]);

  // The id is looked up across chats, because leaving the chat unmounts the
  // editor and that release has to land on the chat the message belongs to.
  const editQueued = useCallback((id, patch) => {
    setChats((cur) => cur.map((c) => {
      if (!c.queued.some((m) => m.id === id)) return c;
      return {
        ...c,
        queued: c.queued.flatMap((m) => {
          if (m.id !== id) return [m];
          const next = { ...m, ...patch };
          if (patch.text !== undefined) {
            const text = String(patch.text ?? '').trim();
            if (!text && !(m.images || []).length) return [];
            next.text = text;
          }
          return [next];
        }),
      };
    }));
  }, []);

  // One parked message leaves per idle turn, and only the one at the front.
  // Handing the rest over in the same breath would land them inside the turn
  // that just started. A message being edited stays at the front until the
  // edit is saved, so the ones behind it keep their order. The set stops a
  // second pass sending the next message before this one has been marked busy.
  const flushing = useRef(new Set());
  // `committed` is the chat as the effect below saw it committed. The ref can
  // still hold the chat from before a switch that has just landed, and a
  // message sent from that would go to the CLI being left, without a handoff.
  const flushChat = useCallback(async (key, committed) => {
    if (flushing.current.has(key)) return;
    const chat = committed || chatsRef.current.find((c) => c.key === key);
    if (!chat || chat.busy || switching.current.has(key) || reading.current.has(key)) return;
    const head = chat.queued?.find((m) => !m.held);
    if (!head || head.editing) return;
    flushing.current.add(key);
    edit(key, (c) => ({ ...c, queued: c.queued.filter((m) => m.id !== head.id) }));
    try {
      if (head.text?.trim() || (head.images || []).length) await sendTo(key, head.text, head.images, { committed: chat, team: head.team, routine: head.routine, work: head.work });
    } finally {
      flushing.current.delete(key);
    }
  }, [edit, sendTo]);

  // A parked message goes out on its own once that chat is idle. Background
  // chats included, still one message per turn.
  useEffect(() => {
    // A switch has landed once its chat is committed on the new CLI.
    for (const [key, s] of switching.current) {
      if (!s.landing) continue;
      const c = chats.find((x) => x.key === key);
      if (!c || c.provider === s.want) switching.current.delete(key);
    }
    for (const c of chats) if (!c.busy && c.queued.length) flushChat(c.key, c);
  }, [chats, flushChat]);

  // `chat` is for a card answered away from its chat (Home's Needs you);
  // the transcript's own cards answer for the chat on screen.
  const decide = useCallback((id, decision, input, chat = null) => {
    const key = chat || activeRef.current;
    conn().agent.decide(key, id, decision, input);
    // answers, when there are any, so the settled card can show what was picked
    patch(key, id, { decided: decision, answers: input?.answers });
    // The agent that asked is no longer stuck on us.
    const card = chatsRef.current.find((c) => c.key === key)?.items.find((it) => it.id === id);
    if (card?.agent?.toolUseId) patch(key, card.agent.toolUseId, { waiting: false });
  }, [patch]);

  // Stopping one agent rather than the whole turn. Everything else in flight
  // carries on, which is the point of stopping just this one.
  const stopAgent = useCallback(async (item) => {
    const key = activeRef.current;
    if (!item?.taskId) return;
    patch(key, item.id, { status: 'stopping' });
    const res = await conn().agent.stopTask(key, item.taskId);
    patch(key, item.id, res?.error ? { status: 'running' } : { status: 'stopped' });
  }, [patch]);

  // Hand a blocking agent to the background so the turn stops waiting on it.
  const backgroundAgent = useCallback(async (item) => {
    const key = activeRef.current;
    if (!item?.id) return;
    const res = await conn().agent.background(key, item.id);
    if (res?.ok) patch(key, item.id, { background: true });
  }, [patch]);

  // A replayed chat draws its agent rows from the meta files and only reads a
  // transcript when someone opens one. Loaded once, then kept.
  const openAgent = useCallback(async (item) => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    // A row from an earlier segment, or copied by a fork, names its own session.
    const session = item?.session || chat?.session;
    if (!session || !item?.agentId || item.loaded) return;
    patch(key, item.id, { loaded: 'loading' });
    try {
      const t = await conn().agent.subagent(session, item.agentId, chat.project);
      const kids = replay(t.messages, item.id);
      edit(key, (c) => ({ ...c, items: [...c.items, ...kids] }));
      patch(key, item.id, { loaded: true });
    } catch (e) {
      patch(key, item.id, { loaded: true, report: item.report || `could not read that agent's transcript: ${e.message}` });
    }
  }, [edit, patch]);

  // A background agent sends nothing back until it finishes, but it writes its
  // transcript as it goes, under the same id its task started with. Reading
  // that is the only way to watch one work. A tool with no result yet is the
  // step it is on.
  const peekAgent = useCallback(async (item) => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    const id = item?.agentId || item?.taskId;
    if (!chat?.session || !id) return;
    try {
      const t = await conn().agent.subagent(chat.session, id, chat.project);
      const steps = replay(t.messages, item.id)
        .map((n) => (n.kind === 'tool' && n.output === undefined ? { ...n, state: 'input-available' } : n));
      patch(key, item.id, { peek: steps });
    } catch {
      // Not written yet, or not a Claude agent. The pane keeps saying so.
    }
  }, [patch]);

  // Pending permission cards are denied here too: main does the same for the
  // SDK, and a card left clickable after Stop is a lie.
  const interrupt = useCallback(async () => {
    const key = activeRef.current;
    dropThoughts(key);
    edit(key, (c) => ({
      ...c,
      queued: c.queued.map((m) => ({ ...m, held: true, now: false })),
      busy: false,
      usage: withStop(c.usage),
      stopped: true,
      // The person stopped a turn a teammate's message started: the sender is
      // told so rather than handed half an answer.
      teamTurn: c.teamTurn && { ...c.teamTurn, stopped: true },
      items: interrupted(c.items),
    }));
    await conn().agent.interrupt(key);
  }, [edit, dropThoughts]);

  // The message at the front, now rather than after this turn. The turn is
  // stopped and stays busy until its own result arrives, and the idle flush
  // sends the message from there. Every provider sends that result, and
  // sending before it would hand codex a turn it is tearing down and let an
  // ACP prompt's late answer end the new turn.
  const sendNow = useCallback(async () => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    const head = chat?.queued.find((m) => !m.held);
    if (!chat?.busy || !head || head.editing || head.now) return false;
    dropThoughts(key);
    edit(key, (c) => ({
      ...c,
      queued: c.queued.map((m) => (m.id === head.id ? { ...m, now: true } : m)),
      stopped: true,
      teamTurn: c.teamTurn && { ...c.teamTurn, stopped: true },
      items: interrupted(c.items),
    }));
    await conn().agent.interrupt(key);
    return true;
  }, [edit, dropThoughts]);

  // Moving to another chat. A chat nobody is waiting on does not need a process
  // sitting behind it: the transcript stays here and the next message resumes
  // it. A chat that is working is left alone, which is the point.
  const switchTo = useCallback((key) => {
    const prev = chatsRef.current.find((c) => c.key === activeRef.current);
    activeRef.current = key;
    setActiveKey(key);
    // Each chat runs on its own CLI, so the picker has to name that one rather
    // than whatever was last chosen somewhere else.
    const next = chatsRef.current.find((c) => c.key === key);
    if (next?.provider) setProvider(next.provider);
    if (next?.usage?.model) setModel(next.usage.model);
    else if (next?.provider) {
      conn().agent.models(key, next.provider).then((res) => {
        if (activeRef.current !== key || !res?.current) return;
        setModel(res.current);
        if (res.provider) setProvider(res.provider);
      }).catch(() => {});
    }
    if (typeof next?.effort === 'string') setEffort(next.effort);
    if (prev && prev.key !== key && !prev.busy && prev.session) {
      conn().agent.reset(prev.key, { idleOnly: true }).catch(() => {});
    }
  }, []);

  // New chat, in the folder you are looking at unless the caller names another:
  // the rail's per-folder button starts a chat in that folder without dragging
  // the rest of the window over to it. A blank chat in the right folder is
  // reused rather than piling up empties; one in another folder is not, because
  // its folder is the thing you asked for.
  const reset = useCallback(async (project = null) => {
    const dir = project || focusedProject.current;
    // The sidebar lists only chats with a message in them, so a second unsent
    // chat in a folder would leave the first, and its draft, out of reach.
    // A blank teammate chat is that teammate's, not a spare plain one.
    const unsent = chatsRef.current.find((c) => !c.items.length && !c.session && !c.teammate && (c.project || dir) === dir);
    if (unsent) {
      if (unsent.key !== activeRef.current) switchTo(unsent.key);
      return;
    }
    const next = blankChat(dir, providerRef.current, startMode.current);
    addChat(next);
    switchTo(next.key);
  }, [switchTo]);


  /* A new conversation with a teammate: in its folder, on its agent, model,
     mode and level, tagged as its chat. The folder is opened first if the
     window does not have it, because a chat in a folder the window has not
     got is swept away as soon as it is made. An unsent chat with the same
     teammate is reused, the way New chat reuses a blank one. */
  /* `background` is for a teammate's message: the chat is made, and its
     folder opened, without the window moving to either. */
  const startTeammate = useCallback(async (tm, { background = false } = {}) => {
    if (!tm?.dir) return null;
    const info = await conn().project.info().catch(() => null);
    if (info && !(info.projects || []).some((p) => p.dir === tm.dir)) {
      const res = await conn().project.open({ dir: tm.dir, ...(background && { focus: false }) }).catch((e) => ({ error: e.message }));
      if (!res || res.error || res.canceled) {
        if (background) throw new Error(res?.error || `${tm.dir} could not be opened`);
        toast(`Could not open ${tm.name}'s folder`, res?.error || tm.dir, [{ label: 'OK' }]);
        return null;
      }
    } else if (tm.dir !== focusedProject.current && !background) {
      conn().project.focus(tm.dir).catch(() => {});
    }
    const unsent = chatsRef.current.find((c) => c.teammate === tm.id && !c.items.length && !c.session);
    if (unsent) {
      if (!background) switchTo(unsent.key);
      return unsent.key;
    }
    const next = { ...blankChat(tm.dir, tm.provider || providerRef.current, tm.mode || startMode.current), teammate: tm.id, effort: tm.effort || '' };
    addChat(next);
    // Set on the chat alone, before anything is sent, so the first session
    // starts on the teammate's choices and the composer's pickers keep theirs.
    await conn().agent.prefs?.(next.key, {
      // No model is Default: the CLI's own pick, not the composer's last one.
      mode: next.mode, model: tm.model || undefined, cliDefault: !tm.model, provider: next.provider, effort: tm.effort || '', teammate: tm.id,
    }).catch(() => {});
    if (!background) switchTo(next.key);
    return next.key;
  }, [switchTo]);

  /* Pointing the chat on screen at another folder, which is what the chip under
     the box is for. A chat nobody has typed in yet moves: the chip names the
     folder the next message runs in, and picking one from it is how you say
     where you meant that message to go. A chat that has already said something
     stays where it ran, transcript and session and all, so picking a folder for
     one of those starts a new chat there instead of dragging the old one over. */
  const setProject = useCallback((dir) => {
    if (!dir) return;
    const cur = chatsRef.current.find((c) => c.key === activeRef.current);
    if (cur && !cur.session && !cur.items.length) edit(cur.key, (c) => ({ ...c, project: dir }));
    else reset(dir);
  }, [edit, reset]);

  // The folder moved. Main has already stopped every session, and the chats
  // here belong to the folder that was open when they ran.
  const clear = useCallback(() => {
    for (const st of streams.current.values()) if (st.raf) cancelAnimationFrame(st.raf);
    streams.current.clear();
    const next = blankChat(focusedProject.current, providerRef.current, startMode.current);
    setChats([next]);
    activeRef.current = next.key;
    setActiveKey(next.key);
    window.connRail?.refresh();
  }, []);

  // Deleting a chat, from the rail or from anywhere else that has a row. Two
  // halves, and a chat can be either or both: the transcript on disk, which is
  // what the rail lists and what `claude --resume` offers, and the copy in
  // memory with its process behind it. A chat that was never written to disk
  // has no session id and only the second half applies.
  const removeChat = useCallback(async (row) => {
    const key = row.key || null;
    // rows() names a chat with no session by its key, so id and key matching is
    // how a chat that never reached disk says it has nothing to delete there.
    const session = row.id && row.id !== key ? row.id : null;

    if (session) {
      const res = await conn().agent.deleteSession(session, row.project).catch((e) => ({ error: e.message }));
      if (res?.error) return res;
      // An agent that cannot delete a chat from outside itself keeps its part,
      // or the whole chat. The rail keeps it hidden, and the toast says which.
      const note = deleteNote(res || {});
      if (note) toast(note.title, note.description);
    } else if (key) {
      // No transcript to remove, so the process is ours to stop. (With one,
      // main stops it before the unlink.)
      await conn().agent.reset(key).catch(() => {});
    }

    if (key) {
      dropTeamQueues(chatsRef.current.filter((c) => c.key === key));
      for (const [k, st] of streams.current) {
        if (!k.startsWith(`${key}\0`)) continue;
        if (st.raf) cancelAnimationFrame(st.raf);
        streams.current.delete(k);
      }

      const all = chatsRef.current;
      const at = all.findIndex((c) => c.key === key);
      const rest = all.filter((c) => c.key !== key);
      // Deleting the last chat leaves the pane on a blank one rather than on
      // nothing at all.
      const next = rest.length ? rest : [blankChat(focusedProject.current, providerRef.current, startMode.current)];
      chatsGone(chatsRef.current.filter((c) => !next.includes(c)).map((c) => c.key));
      chatsRef.current = next;
      setChats(next);
      if (activeRef.current === key) {
        // The row that took its place, or the one above it if it was last.
        const land = next[Math.min(at, next.length - 1)];
        activeRef.current = land.key;
        setActiveKey(land.key);
      }
    }

    window.connRail?.refresh();
    return { ok: true };
  }, []);

  /* A switched chat off disk: every session it ran on, read whole and put back
     in order. Read whole because the segments interleave, and a window cut off
     one session would not say where in the others it starts. Each session
     after the first has its row ids prefixed, since every transcript numbers
     its rows from h0. */
  const openSegments = useCallback(async (chat, segs) => {
    try {
      // One agent's transcript gone missing leaves its stretch out rather than
      // the whole chat unopenable. See readThread.
      const thread = await readThread(segs, (session, provider) =>
        conn().agent.transcript(session, chat.project, { limit: WHOLE, provider }));
      const sizes = Object.fromEntries(Object.entries(thread.reads).map(([id, r]) => [id, storedContext(r.t)]));
      // A segment's window size is its session's, as last saved or, failing
      // that, as its transcript last reported.
      const segments = thread.segments.map((x) => (x.context ? x : { ...x, ...(sizes[x.session] && { context: sizes[x.session] }) }));
      const lastSession = segs[segs.length - 1].session;
      const last = thread.reads[lastSession];
      edit(chat.key, (c) => {
        const usage = last?.t.usage ? account(c.usage, last.t.usage) : c.usage;
        return {
          ...c,
          items: thread.items,
          segments,
          stored: null,
          usage: sizes[lastSession] ? { ...usage, context: sizes[lastSession] } : usage,
        };
      });
    } catch (e) {
      edit(chat.key, (c) => ({
        ...c,
        items: [...c.items.filter((it) => it.id !== 'opening'), { id: uid('e'), kind: 'note', error: true, text: `could not open that chat: ${e.message}` }],
      }));
    }
  }, [edit]);

  /* A chat started for someone else: a pipeline's stage. It joins the list
     without taking the screen, so a run can start its next stage while you
     read something else, and carries its name from the start so the rail
     never shows it as the first line of a prompt. Its mode, model and CLI are
     set on it alone; the composer's pickers stay as they are. */
  const spawn = useCallback(async ({ project, provider: runs, mode: m, model: wanted, title, resume } = {}) => {
    // A saved stage chat that later changed agent resumes on the session it is
    // on now and draws every stretch, never its first or a later session alone.
    const rec = resume ? await conn().agent.segmentsOf?.(resume).catch(() => null) : null;
    const whole = rec?.segments?.length > 1 ? rec.segments : null;
    const last = whole?.[whole.length - 1];
    const next = {
      ...blankChat(project || focusedProject.current, runs || providerRef.current, m || startMode.current),
      title: String(title || 'New chat').slice(0, RENAME_MAX),
      renamed: !!title,
      // Whoever started it says when it is done, so the usual "is done" toast
      // and notification stay out of the way.
      quiet: true,
      // A saved chat taken up again, after the window that ran it went away:
      // the next message resumes that session, and its history is replayed
      // so opening it shows what it already did.
      ...(resume && { session: resume }),
      ...(whole && {
        provider: last.provider,
        session: last.session,
        segments: whole.map((x) => ({ ...x, from: 0 })),
      }),
    };
    if (resume && !whole) {
      const t = await conn().agent.transcript(resume, next.project).catch(() => null);
      if (t) {
        const span = storedWindow(t);
        const items = replayStored(t, span.from);
        Object.assign(next, { items, stored: storedOf(resume, span, items.length), usage: t.usage ? account(next.usage, t.usage) : next.usage });
      }
    }
    addChat(next);
    if (whole) await openSegments(next, whole);
    // The stage's model belongs to the CLI it was set up on, which is not the
    // one a chat that changed agent is on now.
    const model = whole && last.provider !== runs ? undefined : wanted;
    await conn().agent.prefs?.(next.key, { mode: next.mode, model, provider: next.provider }).catch(() => {});
    return next.key;
  }, [openSegments]);

  // Open a stored chat. One already in memory is just brought forward, live
  // turn and all. One off disk is replayed here and resumed on the next
  // message, so clicking through the rail costs nothing.
  // Answers the chat's key once it is in, its stored turns read in.
  // `background` opens it for a teammate's message: no switch, no focus.
  const open = useCallback(async (s, { background = false } = {}) => {
    // A row for a chat that is already open here names it by our key: it may
    // have no session id yet, and two new chats would both match on null.
    // Opening a chat moves the window to its folder: the files, the changes and
    // the shells beside it should be the ones that chat is talking about.
    if (!background && s.project && s.project !== focusedProject.current && s.project !== chatsDir.current) {
      conn().project.focus(s.project).catch(() => {});
    }

    // A caller with only a session id (a Board card, a pipeline stage) may be
    // holding a chat that changed agent, or one of its later sessions. Main
    // knows which chat it belongs to, and the chat opens whole.
    if (!s.key && s.id && !(s.segments?.length > 1)) {
      const rec = await conn().agent.segmentsOf?.(s.id).catch(() => null);
      if (rec?.segments?.length > 1) s = { ...s, id: rec.head, segments: rec.segments };
    }

    const known = chatsRef.current.find((c) => (s.key ? c.key === s.key : headOf(c) === s.id));
    if (known) {
      if (!background) switchTo(known.key);
      return known.key;
    }

    // A chat that changed agent opens on the one it was last on.
    const segs = s.segments?.length > 1 ? s.segments : null;
    const last = segs?.[segs.length - 1];
    const chat = {
      ...blankChat(s.project || focusedProject.current, last?.provider || s.provider || providerRef.current, startMode.current),
      session: last?.session || s.id,
      // Read again once the transcripts are in; until then the chat is still
      // known by its first session, which is the one the rail and drafts use.
      ...(segs && { segments: segs.map((x) => ({ ...x, from: 0 })) }),
      // A chat from before boards has none on record and keeps the fresh one
      // blankChat minted.
      ...(s.canvas && { canvas: s.canvas }),
      // Still the teammate's, and its next session starts with its
      // instructions like the first did.
      ...(s.teammate && teammateById(s.teammate) && { teammate: s.teammate }),
      title: String(s.title || 'Chat').slice(0, TITLE_MAX),
      // When the rail said it was last written, so a turn added from somewhere
      // else (the ChatGPT desktop app on a codex thread) can be told apart.
      seenAt: s.at || 0,
    };
    // A teammate's chat reopened (after a window reload, or from the rail)
    // runs on the teammate's own choices again, as it did when it was
    // started: its key is new, so main has no model on record for it, and
    // without this it fell back to the composer's last pick (a 1M chat came
    // back as "Opus 5.5 · 200K", measured against the smaller window).
    const tm = chat.teammate ? teammateById(chat.teammate) : null;
    const own = tm && (!tm.provider || tm.provider === chat.provider);
    if (tm) {
      if (own) chat.effort = tm.effort || '';
      addChat(chat);
      await conn().agent.prefs?.(chat.key, {
        teammate: tm.id,
        provider: chat.provider,
        ...(own && { model: tm.model || undefined, cliDefault: !tm.model, effort: tm.effort || '' }),
      }).catch(() => {});
    } else addChat(chat);
    if (!background) switchTo(chat.key);

    push(chat.key, { id: 'opening', kind: 'note', text: 'opening this chat…' });
    if (segs) {
      await openSegments(chat, segs);
      return chat.key;
    }
    try {
      const t = await conn().agent.transcript(s.id, chat.project);
      const span = storedWindow(t);
      const next = replayStored(t, span.from);
      // How full it was, so a switch away from it records how much room it
      // has for whatever it is handed when it is switched back to.
      const context = storedContext(t);
      edit(chat.key, (c) => {
        const usage = t.usage ? account(c.usage, t.usage) : c.usage;
        return {
          ...c,
          items: next,
          stored: storedOf(s.id, span, next.length),
          usage: context ? { ...usage, context } : usage,
        };
      });
    } catch (e) {
      edit(chat.key, (c) => ({
        ...c,
        items: [...c.items.filter((it) => it.id !== 'opening'), { id: uid('e'), kind: 'note', error: true, text: `could not open that chat: ${e.message}` }],
      }));
    }
    return chat.key;
  }, [edit, push, switchTo, openSegments]);

  // Reading further back into a chat opened off disk. The wider window is
  // replayed whole, not prepended, so a call and the result the old cut split
  // pair up again.
  const loadEarlier = useCallback(async () => {
    const key = activeRef.current;
    const chat = chatsRef.current.find((c) => c.key === key);
    const at = chat?.stored;
    if (!at || at.loading) return;
    edit(key, (c) => ({ ...c, stored: c.stored && { ...c.stored, loading: true } }));
    try {
      const t = await conn().agent.transcript(at.session, chat.project, { limit: widerLimit(at), end: at.to });
      const span = storedWindow(t, at.to);
      const fresh = replayStored(t, span.from);
      // A rewind while this was reading made the chat a fork, and this window
      // is of the transcript it left.
      edit(key, (c) => widened(c, fresh, span, at.session));
    } catch (e) {
      edit(key, (c) => ({ ...c, stored: c.stored && { ...c.stored, loading: false } }));
      toast(`Could not load earlier messages: ${e.message}`);
    }
  }, [edit]);

  /* Coming back to the window. The rail is listed again, since a chat may
     have been started or carried on in another app meanwhile: the ChatGPT
     desktop app writes the same codex threads Conn reads. A codex chat open
     here that has been written to since it was read is read again, but only
     while nothing of Conn's is on it: not mid-turn, no agent running on it
     in main (which holds its own copy of the thread), no handoff waiting and
     no switch of agent. The composer's unsent text is not part of the chat's
     items and stays as it is. A burst of focus events, as clicking between
     the window's own views can make, reads once. */
  useEffect(() => {
    let last = 0;
    const onFocus = async () => {
      if (Date.now() - last < 2000) return;
      last = Date.now();
      await refreshRail();
      for (const c of chatsRef.current) {
        if (c.provider !== 'codex' || !c.session || !c.seenAt || c.busy || c.handoff || c.segments?.length) continue;
        const at = listedAt(c.session);
        if (at <= c.seenAt || sessionRunning(c.session)) continue;
        const t = await conn().agent.transcript(c.session, c.project).catch(() => null);
        if (!t) continue;
        const span = storedWindow(t);
        const items = replayStored(t, span.from);
        edit(c.key, (cur) => (cur.busy || cur.session !== c.session || cur.handoff || cur.segments?.length
          ? cur
          : { ...cur, items, stored: storedOf(c.session, span, items.length), seenAt: at }));
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [edit]);

  /* Changing how hard the model thinks. The CLI takes this when a session
     starts and has no setter for it, so main parks this chat when idle and the
     next message resumes its transcript at the new level. A chat mid-turn
     keeps the level it started on rather than having the session pulled out
     from under it. */
  const changeEffort = useCallback(async (value) => {
    const key = activeRef.current;
    setEffort(value);
    edit(key, (c) => ({ ...c, effort: value }));
    const res = await conn().agent.setEffort(key, value).catch(() => null);
    if (res && typeof res.effort === 'string') {
      setEffort(res.effort);
      edit(key, (c) => ({ ...c, effort: res.effort }));
    }
  }, [edit]);

  // The long window is a different name for the same model, so this swaps the
  // name and the picker follows.
  const changeLongContext = useCallback(async (on) => {
    const key = activeRef.current;
    setLongContext((cur) => ({ ...cur, on }));
    const res = await conn().agent.setLongContext(key, on).catch(() => null);
    if (res?.error) return setLongContext((cur) => ({ ...cur, on: !on }));
    if (res?.model) {
      // The list comes back with the switched-to name on it. Without that the
      // picker has a value it cannot find and falls back to its placeholder,
      // which reads as nothing being selected at all.
      if (res.models?.length) setModels(res.models);
      setModel(res.model);
      setLongContext({ on: !!res.long, capable: true });
      edit(key, (c) => ({ ...c, usage: { ...c.usage, model: res.model, window: 0 } }));
    }
  }, [edit]);

  /* Forking: the same conversation carried into a new chat on `value`, with
     this one left exactly as it was. The new chat shows what it was forked
     from and its first message carries the handoff, the same way a switch's
     does, so the agent starts on what you ask it rather than on a recap. */
  const forkTo = useCallback(async (value, provider) => {
    let chat = chatsRef.current.find((c) => c.key === activeRef.current);
    if (!chat?.items.length) return;
    if (chat.busy) {
      toast('Wait for this turn to finish before forking it.');
      return;
    }
    // The fork carries the whole chat, not just the end that was read in.
    if (chat.stored) chat = await readWhole(chat.key, chat);
    const want = provider || modelEntry(models, value)?.provider || chat.provider;
    const marker = { id: uid('h'), kind: 'handoff', fork: true, from: labelOf(chat.provider), to: labelOf(want), model: modelName(models, value, want), pending: true };
    const by = chat.segments?.length ? chat.segments : [{ provider: chat.provider, from: 0 }];
    const next = {
      ...blankChat(chat.project, want, chat.mode),
      // The carried transcript names this chat's board folder, so the fork keeps drawing there.
      canvas: chat.canvas,
      // A fork of a teammate's chat is still that teammate's.
      teammate: chat.teammate || null,
      // Kept as a name so the first message does not take the row back.
      title: chat.title,
      renamed: true,
      // An agent row opens its transcript from the session it ran in, which
      // is the old chat's, not the fork's.
      items: [
        // Going back to a message rewinds this chat's own session, which has
        // none of the copied ones in it, so they lose the mark that offers it.
        ...chat.items.filter((it) => it.kind !== 'perm' || it.decided).map(({ forkAt, ...it }) => (
          it.kind === 'agent' && !it.session ? { ...it, session: chat.session } : it)),
        marker,
      ],
      handoff: { since: 0, used: 0, from: chat.provider, marker: marker.id, segments: by },
      usage: { ...blankUsage(), model: value },
    };
    addChat(next);
    switchTo(next.key);
    setModel(value);
    setProvider(want);
    if (next.teammate) conn().agent.prefs?.(next.key, { teammate: next.teammate }).catch(() => {});
    const res = await conn().agent.setModel(next.key, value, want);
    if (res?.models?.length) setModels(res.models);
    if (typeof res?.long === 'boolean') setLongContext({ on: res.long, capable: !!res.longCapable });
  }, [models, switchTo, readWhole]);

  /* Picking a model. The list holds every CLI, and a pick on another one
     moves the chat there in place: the transcript stays, a handoff row marks
     the switch, and the next message carries the turns the new agent missed.
     One that was in this chat before resumes its own session and is handed
     only what happened since it left. A turn still running keeps its CLI. */
  const switchChatTo = useCallback(async (chat, value, want) => {
    if (chat.busy) {
      toast(`Wait for this turn to finish before switching to ${labelOf(want)}.`);
      return;
    }
    const key = chat.key;
    // Until the switch lands, a message typed here queues rather than going to
    // the session being left. See sendTo. Landing is when the switched chat is
    // committed, which the queue's flush checks for; a refused switch has
    // nothing to wait for.
    switching.current.set(key, { landing: false, want });
    let landed = false;
    try {
      // Main parks the session this chat is on before anything here moves, so
      // a refusal leaves nothing to put back.
      const res = await conn().agent.setModel(key, value, want);
      if (res?.busy) {
        toast(`Wait for this turn to finish before switching to ${labelOf(want)}.`);
        return;
      }
      // Something else may have started a turn while main was answering. That
      // turn is on the old CLI, so the chat stays there with it, and so does
      // what its next session will start on, busy or not.
      if (chatsRef.current.find((c) => c.key === key)?.busy) {
        toast(`Wait for this turn to finish before switching to ${labelOf(want)}.`);
        await conn().agent.restoreModel(key, chat.usage?.model || '', chat.provider).catch(() => {});
        return;
      }
      intended.current.set(key, want);
      setModel(res?.model || value);
      setProvider(want);
      const shown = modelName(models, value, want);
      if (res?.models?.length) setModels(res.models);
      if (typeof res?.long === 'boolean') setLongContext({ on: res.long, capable: !!res.longCapable });
      setChats((cur) => {
        const next = cur.map((c) => {
          if (c.key === key) {
            const moved = switchChat(c, { provider: want, model: shown, id: uid('h'), label: labelOf });
            return { ...moved, usage: { ...c.usage, model: value, window: 0, context: 0 } };
          }
          return c.items.length ? c : { ...c, provider: want, usage: { ...c.usage, model: value, window: 0 } };
        });
        chatsRef.current = next;
        return next;
      });
      switching.current.set(key, { landing: true, want });
      landed = true;
    } finally {
      if (!landed) switching.current.delete(key);
      // A message queued while this ran goes once the chat next commits.
      edit(key, (c) => ({ ...c }));
    }
  }, [models, edit]);

  // `provider` is the CLI the model was picked under. Only a caller with
  // nothing but a name, such as one typed by hand, leaves it to the list.
  const pickModel = useCallback(async (key, value, provider) => {
    const chat = chatsRef.current.find((c) => c.key === key);
    const want = provider || modelEntry(models, value)?.provider;
    // An earlier pick may still be on its way into state.
    const on = intended.current.get(key) || chat?.provider;
    const crossing = want && on && want !== on;

    if (crossing && chat.items.length) return switchChatTo(chat, value, want);

    if (want) intended.current.set(key, want);
    setModel(value);
    if (want) setProvider(want);
    const followsPicker = (c) => c.key === key || !c.items.length;
    setChats((cur) => {
      const next = cur.map((c) => (followsPicker(c)
        ? { ...c, ...(want ? { provider: want } : {}), usage: { ...c.usage, model: value, window: 0 } }
        : c));
      chatsRef.current = next;
      return next;
    });
    // A name typed by hand comes back as part of the list, so the picker has it
    // the next time it opens rather than only while it is selected.
    const res = await conn().agent.setModel(key, value, want);
    if (res?.busy) {
      if (res.model) setModel(res.model);
      if (res.provider) {
        setProvider(res.provider);
        intended.current.set(key, res.provider);
      }
      setChats((cur) => {
        const next = cur.map((c) => (c.key === key
          ? { ...c, provider: res.provider || chat?.provider || c.provider, usage: { ...c.usage, model: res.model || c.usage.model } }
          : c));
        chatsRef.current = next;
        return next;
      });
      return;
    }
    if (res?.model) setModel(res.model);
    if (res?.models?.length) setModels(res.models);
    if (res?.provider) setProvider(res.provider);
    if (typeof res?.long === 'boolean') setLongContext({ on: res.long, capable: !!res.longCapable });
  }, [models, switchChatTo]);

  // One chat's picks run in the order they were made.
  const changeModel = useCallback((value, provider) => {
    const key = activeRef.current;
    return serial.current(key, () => pickModel(key, value, provider));
  }, [pickModel]);

  // Drops a hand-typed name. The main process answers with what is left and
  // which of those the picker should land on.
  const forgetModel = useCallback(async (value) => {
    const res = await conn().agent.forgetModel?.(value);
    if (!res) return;
    if (res.models?.length) setModels(res.models);
    if (res.model) {
      setModel(res.model);
      setChats((cur) => cur.map((c) => (c.key === activeRef.current
        ? { ...c, usage: { ...c.usage, model: res.model, window: 0 } }
        : c)));
    }
  }, []);

  /* Switching CLI. The model has to move with it or the picker keeps showing
     the last one's name over the new one's list, and the first message would go
     out asking codex for a claude model. Main answers with both. */
  const changeProvider = useCallback(async (value) => {
    const key = activeRef.current;
    const res = await conn().agent.setProvider?.(key, value);
    if (!res) return;
    setProvider(res.provider);
    setModels(res.models || []);
    setModel(res.current || '');
    setChats((cur) => cur.map((c) => (c.key === key
      ? { ...c, provider: res.provider, usage: { ...c.usage, model: res.current || '', window: 0 } }
      : c)));
  }, []);

  // A CLI installed or logged into after Conn started. The new state
  // arrives through the same 'agent:driver' push a normal refresh sends.
  // force is the button, a full re-probe; the quiet call a page's own mount
  // makes only re-probes a driver whose binary actually moved.
  const recheck = useCallback(async (force = false) => {
    setChecking(true);
    try { await conn().agent.recheck?.(force); } finally { setChecking(false); }
  }, []);

  const changeMode = useCallback(async (value) => {
    const key = activeRef.current;
    edit(key, (c) => ({ ...c, mode: value }));
    await conn().agent.mode(key, value);
  }, [edit]);

  // The rail's rename. The row changes straight away; the file is what makes
  // it survive the next history read, which would otherwise put the first
  // message back. A chat with no session yet keeps the name in memory, and
  // onReady writes it down once there is one.
  const renameChat = useCallback(async (key, title) => {
    const next = String(title || '').trim().slice(0, RENAME_MAX);
    if (!next) return { error: 'Give the chat a name.' };
    const chat = chatsRef.current.find((c) => c.key === key);
    // A switched chat's name belongs to its first session, the one the rail
    // shows it under.
    const head = headOf(chat);
    if (head) written.current.titles.set(key, `${head}\0${next}`);
    edit(key, (c) => ({ ...c, title: next, renamed: true }));
    if (!head) return { ok: true };
    const res = await conn().agent.rename(head, next).catch((e) => ({ error: e.message }));
    if (res?.error) edit(key, (c) => ({ ...c, title: chat.title, renamed: !!chat.renamed }));
    else window.connRail?.refresh();
    return res || {};
  }, [edit]);

  // ------------------------------------------------ teammates' messages

  /* Which chat a teammate's message lands in (spec section 3): the chat it
     names, if this window has it; else that teammate's newest chat, the one
     its list row opens, opened in the background if it is only on disk (its
     folder too); else a new chat with the teammate. A chat another window is
     running is not resumed here a second time: a new one starts instead. */
  const openRef = useRef(null);
  const startRef = useRef(null);
  openRef.current = open;
  startRef.current = startTeammate;
  const teamTarget = useCallback(async (to, elsewhere) => {
    const mem = chatsRef.current;
    if (to.chat && mem.some((c) => c.key === to.chat)) return to.chat;
    if (to.session) {
      const held = mem.find((c) => headOf(c) === to.session || c.session === to.session);
      if (held) return held.key;
    }
    const tm = teammateById(to.teammate);
    if (!tm) throw new Error('that teammate is no longer on the team');
    // One here first, newest by its last activity: a chat started this
    // session may not be written down anywhere yet.
    const lastActive = (c) => Math.max(c.startedAt || 0, ...c.items.map((it) => it.sentAt || 0), 0);
    const here = mem.filter((c) => c.teammate === tm.id).sort((a, b) => lastActive(b) - lastActive(a))[0];
    if (here) return here.key;
    let newest = teammateChats(tm.id)[0] || null;
    if (!newest) {
      // Its newest chat may be in a folder this window has not got open.
      const stored = teammateLatest(tm.id);
      if (stored?.dir && !elsewhere.has(stored.id)) {
        const res = await conn().project.open({ dir: stored.dir, focus: false }).catch((e) => ({ error: e.message }));
        if (!res?.error && !res?.canceled) {
          await refreshRail();
          newest = teammateChats(tm.id)[0] || null;
        }
      }
    }
    if (newest?.key && mem.some((c) => c.key === newest.key)) return newest.key;
    if (newest && !elsewhere.has(newest.id)) return openRef.current(newest, { background: true });
    return startRef.current(tm, { background: true });
  }, []);

  // A message or a reply main hands over. It joins the chat's queue like a
  // phone message, and goes at once when the chat is idle.
  useEffect(() => conn().team?.onDeliver?.(async ({ id, to = {}, text, team, elsewhere } = {}) => {
    try {
      if (typeof text !== 'string' || !team?.id) throw new Error('nothing to deliver');
      const key = await teamTarget(to, new Set(Array.isArray(elsewhere) ? elsewhere : []));
      const chat = key && chatsRef.current.find((c) => c.key === key);
      if (!chat) throw new Error('no chat to put it in');
      const ahead = chat.queued.length;
      edit(key, (c) => ({ ...c, queued: [...c.queued, { id: uid('q'), text, images: [], team }] }));
      conn().team.taken(id, { ok: true, chat: key, session: headOf(chat) || chat.session || null, ahead, busy: !!chat.busy });
    } catch (e) {
      conn().team.taken(id, { ok: false, error: e.message });
    }
  }) ?? undefined, [edit, teamTarget]);

  // A turn ended. One a teammate's message started is reported to main once
  // the chat has settled (below), with the whole of its last reply.
  useEffect(() => onTurnEnd(({ chat, failed, error }) => {
    edit(chat, (c) => (c.teamTurn && !c.teamTurn.ended
      ? { ...c, teamTurn: { ...c.teamTurn, ended: { failed: !!failed, error: error || '' } } }
      : c));
  }), [edit]);
  const teamReported = useRef(new Set());
  useEffect(() => {
    for (const c of chats) {
      const t = c.teamTurn;
      const mark = t && `${c.key}\0${t.id}`;
      if (!t?.ended || c.busy || teamReported.current.has(mark)) continue;
      teamReported.current.add(mark);
      conn().team?.turnEnded(c.key, t.id, {
        text: teamTurnText(c.items, t.id),
        failed: !!t.ended.failed && !t.stopped,
        stopped: !!t.stopped,
        error: t.ended.error,
      });
      edit(c.key, (x) => (x.teamTurn?.id === t.id ? { ...x, teamTurn: null } : x));
    }
  }, [chats, edit]);

  /* A request that keeps going round is paused by main, with a card in the
     sender's chat. It counts as needing the person, so the row goes amber. */
  useEffect(() => {
    const offs = [
      conn().team?.onPause?.(({ id, chat, title, why }) => {
        const c = chatsRef.current.find((x) => x.key === chat);
        if (!c) return;
        push(chat, { id, kind: 'teampause', title, why, at: Date.now() });
        conn().agent.notify({ chat, title: c.title || 'Conn', body: title });
      }),
      conn().team?.onPauseGone?.(({ id, chat }) => patch(chat, id, { decided: 'stop' })),
    ];
    return () => offs.forEach((off) => { try { off?.(); } catch {} });
  }, [push, patch]);

  // Let them carry on: the person's own "Carry on." goes to the sender once
  // it is free. Stop here sends nothing.
  const decidePause = useCallback(async (id, go) => {
    const key = activeRef.current;
    patch(key, id, { decided: go ? 'go' : 'stop' });
    const res = await conn().team?.carryOn(id, go).catch((e) => ({ error: e.message }));
    if (res?.error) return toast('Could not answer that', res.error);
    if (go) edit(key, (c) => ({ ...c, queued: [...c.queued, { id: uid('q'), text: 'Carry on.', images: [] }] }));
    return undefined;
  }, [edit, patch]);

  /* Stop teammate messages: the setting goes off, and every teammate message
     waiting in any chat's queue is taken out. Turns already running go on. */
  const stopTeamMessages = useCallback(async () => {
    setChats((cur) => cur.map((c) => {
      const waiting = c.queued.some((m) => m.team);
      const paused = c.items.some((it) => it.kind === 'teampause' && !it.decided);
      if (!waiting && !paused) return c;
      return {
        ...c,
        queued: c.queued.filter((m) => !m.team),
        items: paused ? c.items.map((it) => (it.kind === 'teampause' && !it.decided ? { ...it, decided: 'stop' } : it)) : c.items,
      };
    }));
    const res = await conn().team?.stopAll().catch((e) => ({ error: e.message }));
    if (res?.error) return toast('Could not stop teammate messages', res.error);
    const n = res?.removed?.length || 0;
    toast('Teammate messages are off', `${n ? `${n} waiting ${n === 1 ? 'message was' : 'messages were'} taken out. ` : ''}Turn them back on in Settings, under Teammates.`);
    return undefined;
  }, []);

  // ------------------------------------------------------ routine runs

  /* Which chat a run lands in (spec section 3.2). New chat each time: a new
     chat with the teammate, made in the background, never switched to. Keep
     one chat: the chat the routine saved, opened in the background if it is
     only on disk (its folder too). A chat that is gone, or one another window
     is running, is replaced by a new one, and the run's record says so. */
  const routineTarget = useCallback(async ({ teammate, routine }, elsewhere) => {
    const tm = teammateById(teammate);
    if (!tm) throw new Error('its teammate is no longer on the team');
    const fresh = async () => {
      const key = await startRef.current(tm, { background: true });
      if (!key) throw new Error(`${tm.name}'s folder could not be opened`);
      return key;
    };
    const keep = routine?.chat?.kind === 'keep' ? routine.chat : null;
    if (!keep) return { key: await fresh() };
    const mem = chatsRef.current;
    if (keep.chat && mem.some((c) => c.key === keep.chat && c.teammate === tm.id)) return { key: keep.chat };
    if (!keep.session) return { key: await fresh() };
    const held = mem.find((c) => headOf(c) === keep.session || c.session === keep.session);
    if (held) return { key: held.key };
    if (!elsewhere.has(keep.session)) {
      let row = teammateChats(tm.id).find((r) => r.id === keep.session);
      if (!row && tm.dir) {
        const res = await conn().project.open({ dir: tm.dir, focus: false }).catch((e) => ({ error: e.message }));
        if (!res?.error && !res?.canceled) {
          await refreshRail();
          row = teammateChats(tm.id).find((r) => r.id === keep.session);
        }
      }
      if (row) return { key: await openRef.current(row, { background: true }) };
    }
    return { key: await fresh(), replaced: true };
  }, []);

  // A run main hands over. It joins the chat's queue, like a teammate's
  // message, and goes at once when the chat is free.
  useEffect(() => conn().routines?.onDeliver?.(async ({ id, run, teammate, routine, text, elsewhere } = {}) => {
    try {
      if (typeof text !== 'string' || typeof run !== 'string' || !routine) throw new Error('nothing to run');
      const { key, replaced } = await routineTarget({ teammate, routine }, new Set(Array.isArray(elsewhere) ? elsewhere : []));
      const chat = key && chatsRef.current.find((c) => c.key === key);
      if (!chat) throw new Error('no chat to run it in');
      const ahead = chat.queued.length;
      const item = { id: uid('q'), text, images: [], routine: { id: run, name: routine.name, ...(routine.mode && { mode: routine.mode }) } };
      edit(key, (c) => ({ ...c, queued: [...c.queued, item] }));
      conn().routines.taken(id, { ok: true, chat: key, session: headOf(chat) || chat.session || null, ahead, busy: !!chat.busy, replaced: !!replaced });
    } catch (e) {
      conn().routines.taken(id, { ok: false, error: e.message });
    }
  }) ?? undefined, [edit, routineTarget]);

  /* Main decided a run ended. Once its chat has settled, the window sends the
     reply it has: the last thing the agent said in the chat, whole. */
  useEffect(() => conn().routines?.onEnded?.(({ run, chat } = {}) => {
    if (typeof run !== 'string') return;
    const key = chat && chatsRef.current.some((c) => c.key === chat)
      ? chat
      : chatsRef.current.find((c) => c.routineRun?.id === run)?.key;
    if (!key) return;
    edit(key, (c) => ({ ...c, routineRun: c.routineRun ? { ...c.routineRun, id: run, ended: true } : { id: run, ended: true } }));
  }) ?? undefined, [edit]);
  const routineReported = useRef(new Set());
  useEffect(() => {
    for (const c of chats) {
      const r = c.routineRun;
      if (!r?.ended || c.busy || routineReported.current.has(r.id)) continue;
      routineReported.current.add(r.id);
      conn().routines?.replied(r.id, routineTurnText(c.items, r.id));
      edit(c.key, (x) => (x.routineRun?.id === r.id ? { ...x, routineRun: null } : x));
    }
  }, [chats, edit]);

  // ------------------------------------------- the messenger (phase 6c)

  /* An answer to a card main hands over: it joins the teammate's chat queue
     like a message the person typed, which it is, and goes at once when the
     chat is idle. The chat is the one the card was sent from, else by
     session, else the teammate's newest, as a teammate's message finds one. */
  useEffect(() => conn().actions?.onDeliver?.(async ({ id, to = {}, text } = {}) => {
    try {
      if (typeof text !== 'string') throw new Error('nothing to deliver');
      const key = await teamTarget(to, new Set());
      const chat = key && chatsRef.current.find((c) => c.key === key);
      if (!chat) throw new Error('no chat to put it in');
      edit(key, (c) => ({ ...c, queued: [...c.queued, { id: uid('q'), text, images: [] }] }));
      conn().actions.taken(id, { ok: true, chat: key });
    } catch (e) {
      conn().actions.taken(id, { ok: false, error: e.message });
    }
  }) ?? undefined, [edit, teamTarget]);

  /* Project work main hands over (spec section 6.4): a new project chat made
     in the background for new work, never switched to, or the same chat for
     a follow-up. Its folder is opened without focus, and never pushes out a
     folder the person has open. */
  useEffect(() => conn().work?.onDeliver?.(async ({ id, dir, provider: runs, model: m, mode: md, effort: ef, text, work, chat: had, session: hadSession } = {}) => {
    try {
      if (typeof text !== 'string' || !work?.id || !dir) throw new Error('nothing to start');
      const info = await conn().project.info().catch(() => null);
      if (info && !(info.projects || []).some((p) => p.dir === dir)) {
        const res = await conn().project.open({ dir, focus: false, evict: false }).catch((e) => ({ error: e.message }));
        if (!res || res.error || res.canceled) throw new Error(res?.error || `${dir} could not be opened`);
        await refreshRail();
      }
      let key = had && chatsRef.current.some((c) => c.key === had) ? had : null;
      if (!key && hadSession) {
        const held = chatsRef.current.find((c) => headOf(c) === hadSession || c.session === hadSession);
        if (held) key = held.key;
        else key = await openRef.current({ id: hadSession, project: dir, provider: runs, title: work.title }, { background: true });
      }
      if (!key) {
        const next = {
          ...blankChat(dir, runs || providerRef.current, md || startMode.current),
          delegatedBy: work.teammate || null,
          effort: ef || '',
          title: String(work.title || 'Project work').slice(0, TITLE_MAX),
        };
        addChat(next);
        await conn().agent.prefs?.(next.key, {
          mode: next.mode, model: m || undefined, cliDefault: !m, provider: next.provider, effort: ef || '',
        }).catch(() => {});
        key = next.key;
      }
      const chat = chatsRef.current.find((c) => c.key === key);
      const ahead = chat ? chat.queued.length : 0;
      edit(key, (c) => ({ ...c, delegatedBy: c.delegatedBy || work.teammate || null, queued: [...c.queued, { id: uid('q'), text, images: [], work }] }));
      conn().work.taken(id, { ok: true, chat: key, session: chat ? headOf(chat) || chat.session || null : null, ahead, busy: !!chat?.busy });
    } catch (e) {
      conn().work.taken(id, { ok: false, error: e.message });
    }
  }) ?? undefined, [edit]);

  return {
    items: tree,
    rowProviders,
    running,
    busy: active.busy,
    startedAt: active.startedAt || 0,
    session: active.session,
    // A switched chat's first session and its run of sessions, which export
    // reads whole.
    head: headOf(active),
    segments: active.segments || [],
    // The folder the chat on screen runs in, which is not always the focused
    // one: you can read a chat in another project without moving the window.
    project: active.project || null,
    canvas: active.canvas,
    // The teammate the chat on screen is with, by id, or null.
    teammate: active.teammate || null,
    // The teammate's message the running turn is answering, for the header.
    teamTurn: active.busy ? active.teamTurn || null : null,
    // The routine run the chat is doing, for the header's "· routine".
    routineRun: active.busy ? active.routineRun || null : null,
    // The teammate's work the running turn is doing, for "· for Ada".
    workTurn: active.busy ? active.workTurn || null : null,
    folderless: !!active.project && active.project === chatsDir.current,
    title: active.title,
    mode: active.mode,
    queued: active.queued,
    // How many stored messages come before the ones replayed, still on disk.
    earlier: active.stored?.from || 0,
    loadingEarlier: !!active.stored?.loading,
    usage,
    models, model, driver, provider, providers, effort, efforts, longContext,
    chats, activeKey, checking,
    send, sendTo, owePacket, spawn, chatOf, redo, retryTurn, editsSince, undoEdits, enqueue, unqueue, editQueued, sendNow, sendNext,
    decide, interrupt, reset, startTeammate, setProject, clear, open, removeChat, renameChat, switchTo, changeModel, forkTo, forgetModel,
    changeProvider, changeMode, recheck,
    changeEffort, changeLongContext,
    stopAgent, backgroundAgent, openAgent, peekAgent, loadEarlier,
    decidePause, stopTeamMessages,
  };
}
