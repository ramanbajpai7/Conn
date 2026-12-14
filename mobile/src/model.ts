import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { replyOf, type Question } from '../../src/shared/ask-answers.js';
import {
  chat,
  peekChatState as peekState,
  useChatState,
  useScreen,
  type ChatState,
  type ChatView,
  type Item,
  type ItemId,
  type PermVerdict,
  type Session,
  type SessionId,
  type TranscriptRow,
} from './chat';
import { onLink, onPhone, type LinkState, type PhoneStatus } from './conn-live';
import { extrasActions, useExtras, type Extras } from './extras';
import { providerName } from './theme/zinc';

/* The phone's view-model: what every screen reads. Real data from the link
   (the chat store) and what the desktop does not send yet (src/extras.ts)
   meet here, so swapping the extras source is the only change a later pass
   needs. Screens never read the chat store's state or the extras directly. */

// ---- Shapes ------------------------------------------------------------

export type TeammateState = 'idle' | 'working' | 'needs' | 'failed';

export type Teammate = {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly color: string; // hex
  readonly mark: string; // one of the twelve bot bodies
  readonly provider: string;
  readonly model: string;
  readonly mode?: string;
  // The folder its conversations run in.
  readonly project?: string;
  readonly state: TeammateState;
  readonly line: string;
  readonly at: number;
  readonly chat?: SessionId;
};

export type NeedKind = 'question' | 'permission' | 'routine';

export type NeedOption = { readonly label: string; readonly detail?: string };

export type Need = {
  readonly id: string;
  readonly kind: NeedKind;
  readonly teammate?: string;
  readonly chat: SessionId;
  readonly title: string;
  readonly text?: string;
  readonly command?: string;
  readonly options?: readonly NeedOption[];
  readonly multi?: boolean;
  readonly other?: boolean;
  readonly at: number;
  // Who answers it: the chat store's permission path ('link'), or the
  // extras source. `item` is the permission card's id on the link.
  readonly origin: 'link' | 'extras';
  readonly item?: ItemId;
  // For a need with no teammate: the chat's agent and title.
  readonly provider?: string;
  readonly chatTitle?: string;
  // A routine need: its run failed, or is paused on the person in `chat`.
  readonly routineState?: 'waiting' | 'failed';
};

export type ChatRowState = 'idle' | 'working' | 'needs' | 'done';

export type ChatRow = {
  readonly id: SessionId;
  readonly title: string;
  readonly provider: string;
  readonly at: number;
  readonly state: ChatRowState;
  readonly line: string;
  readonly needs: number;
};

export type Project = {
  readonly dir: string;
  readonly name: string;
  readonly branch?: string;
  readonly changes?: { readonly added: number; readonly removed: number };
  readonly chats: readonly ChatRow[];
  readonly done: readonly ChatRow[];
  readonly working: number;
  readonly needs: number;
};

export type Routine = {
  readonly id: string;
  readonly name: string;
  readonly teammate?: string;
  readonly nextAt: number;
  readonly every: string;
  // Off routines have no next run. Absent means on.
  readonly on?: boolean;
  readonly going?: boolean;
  // done, failed, missed, stopped, running, waiting or queued.
  readonly last?: { readonly state: string; readonly at: number; readonly line: string };
};

export type WorkingRow = {
  readonly key: string;
  readonly chat: SessionId | null;
  readonly teammate?: string;
  readonly provider: string;
  readonly title: string;
  readonly step: string;
  readonly at: number;
};

export type DoneRow = {
  readonly key: string;
  readonly chat: SessionId | null;
  readonly teammate?: string;
  readonly provider: string;
  readonly title: string;
  readonly line: string;
  readonly at: number;
};

// ---- Time --------------------------------------------------------------

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ago(at: number, now: number): string {
  // No time to tell (a teammate that has not said anything yet).
  if (at <= 0) return '';
  const d = now - at;
  if (d < 60_000) return 'now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min`;
  const when = new Date(at);
  const today = new Date(now);
  if (d < 24 * 3_600_000 && when.getDate() === today.getDate()) return `${Math.floor(d / 3_600_000)} h`;
  const yesterday = new Date(now - 24 * 3_600_000);
  if (when.toDateString() === yesterday.toDateString()) return 'Yesterday';
  if (d < 7 * 24 * 3_600_000) return WEEKDAYS[when.getDay()];
  return when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function clock(at: number): string {
  const when = new Date(at);
  return `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
}

export function until(at: number, now: number): string {
  const d = at - now;
  if (d < 60_000) return 'Now';
  if (d < 3_600_000) return `In ${Math.round(d / 60_000)} min`;
  const when = new Date(at);
  if (when.toDateString() === new Date(now).toDateString()) return `Today ${clock(at)}`;
  if (when.toDateString() === new Date(now + 24 * 3_600_000).toDateString()) return `Tomorrow ${clock(at)}`;
  return `${WEEKDAYS[when.getDay()]} ${clock(at)}`;
}

// Re-renders once a minute so "2 min" keeps counting.
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// ---- Steps, from tool items --------------------------------------------

type ToolLike = Extract<Item, { kind: 'tool' }>;
type PermLike = Extract<Item, { kind: 'perm' }>;

export type Step = {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  readonly state: 'running' | 'done' | 'failed';
  readonly diff?: { readonly removed: readonly string[]; readonly added: readonly string[] };
  readonly output?: string;
};

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function lines(text: string, cap: number): string[] {
  const all = text.split('\n');
  return all.length > cap ? [...all.slice(0, cap), '…'] : all;
}

function shortPath(path: string): string {
  const parts = path.split('/').filter((part) => part !== '');
  return parts.length <= 3 ? parts.join('/') : parts.slice(-3).join('/');
}

function toolDetail(name: string, input: Readonly<Record<string, unknown>>): string {
  const command = str(input.command);
  if (command) return command;
  const file = str(input.file_path) || str(input.path) || str(input.notebook_path);
  if (file) return shortPath(file);
  const pattern = str(input.pattern) || str(input.query) || str(input.url) || str(input.description);
  if (pattern) return pattern;
  for (const value of Object.values(input)) {
    if (typeof value === 'string' && value !== '') return value;
  }
  return name;
}

function toolStep(item: ToolLike): Step {
  const state = item.state === 'output-error' ? 'failed' : item.state === 'output-available' ? 'done' : 'running';
  const oldText = str(item.input.old_string);
  const newText = str(item.input.new_string) || (item.name === 'Write' ? str(item.input.content) : '');
  const diff = oldText || newText
    ? { removed: oldText ? lines(oldText, 6) : [], added: newText ? lines(newText, 6) : [] }
    : undefined;
  return {
    id: item.id,
    name: item.name,
    detail: toolDetail(item.name, item.input),
    state,
    ...(diff ? { diff } : {}),
    ...(item.output ? { output: item.output.slice(0, 600) } : {}),
  };
}

// What the step running now is doing, in a few words: "Editing cart.js".
export function stepLine(step: Step): string {
  const file = step.detail.split('/').pop() ?? step.detail;
  switch (step.name) {
    case 'Read':
      return `Reading ${file}`;
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      return `Editing ${file}`;
    case 'Bash':
      return `Running ${step.detail}`;
    case 'Grep':
    case 'Glob':
      return `Searching ${step.detail}`;
    case 'WebFetch':
    case 'WebSearch':
      return `Reading the web`;
    default:
      return `${step.name} ${step.detail}`.trim();
  }
}

export type ChangedFiles = {
  readonly files: readonly string[];
  readonly added: number;
  readonly removed: number;
  readonly steps: readonly Step[];
};

function changesOf(tools: readonly ToolLike[]): ChangedFiles | null {
  const files: string[] = [];
  const steps: Step[] = [];
  let added = 0;
  let removed = 0;
  for (const tool of tools) {
    // Only edits that happened: one waiting on a permission has changed nothing.
    if (!['Edit', 'MultiEdit', 'Write'].includes(tool.name) || tool.state !== 'output-available') continue;
    const file = str(tool.input.file_path);
    if (!file) continue;
    const name = file.split('/').pop() ?? file;
    if (!files.includes(name)) files.push(name);
    steps.push(toolStep(tool));
    const edits = Array.isArray(tool.input.edits) ? tool.input.edits : [tool.input];
    for (const edit of edits) {
      if (!edit || typeof edit !== 'object') continue;
      const e = edit as Record<string, unknown>;
      const before = str(e.old_string);
      const after = str(e.new_string) || (tool.name === 'Write' ? str(tool.input.content) : '');
      if (before) removed += before.split('\n').length;
      if (after) added += after.split('\n').length;
    }
  }
  return files.length === 0 ? null : { files, added, removed, steps };
}

// The transcript as the chat screen draws it: tool calls folded into one
// "N steps" row per run, the turn's file changes after it.
export type Block =
  | { readonly kind: 'row'; readonly key: string; readonly row: TranscriptRow }
  | { readonly kind: 'steps'; readonly key: string; readonly steps: readonly Step[]; readonly live: boolean }
  | { readonly kind: 'perm'; readonly key: string; readonly item: PermLike }
  | { readonly kind: 'changes'; readonly key: string; readonly changes: ChangedFiles }
  | { readonly kind: 'typing'; readonly key: string };

export function blocksOf(rows: readonly TranscriptRow[], running: boolean): Block[] {
  const blocks: Block[] = [];
  let run: Step[] = [];
  let runKey = '';
  let turnTools: ToolLike[] = [];
  const flush = (live: boolean) => {
    if (run.length > 0) blocks.push({ kind: 'steps', key: `steps:${runKey}`, steps: run, live });
    run = [];
  };
  const closeTurn = () => {
    const changes = changesOf(turnTools);
    if (changes) blocks.push({ kind: 'changes', key: `changes:${turnTools[0].id}`, changes });
    turnTools = [];
  };
  for (const row of rows) {
    const item = row.item;
    if (item.kind === 'tool' || item.kind === 'agent' || item.kind === 'reasoning') {
      if (run.length === 0) runKey = item.id;
      if (item.kind === 'tool') {
        run.push(toolStep(item));
        turnTools.push(item);
      } else if (item.kind === 'agent') {
        run.push({
          id: item.id,
          name: 'Agent',
          detail: item.description || item.agentType,
          state: item.status === 'running' ? 'running' : item.status === 'error' ? 'failed' : 'done',
        });
      } else {
        run.push({ id: item.id, name: 'Thought', detail: item.text.slice(0, 160), state: item.streaming ? 'running' : 'done' });
      }
      continue;
    }
    if (item.kind === 'note' && !item.error && /^done in /i.test(item.text)) {
      flush(false);
      closeTurn();
      continue;
    }
    // Steps stopped at a card that is still open are still under way.
    flush(running && item.kind === 'perm' && !item.decided);
    if (item.kind === 'user') closeTurn();
    if (item.kind === 'perm') {
      closeTurn();
      blocks.push({ kind: 'perm', key: item.id, item });
      continue;
    }
    blocks.push({ kind: 'row', key: row.id, row });
  }
  flush(running);
  if (!running) closeTurn();
  const last = blocks[blocks.length - 1];
  const streaming = last?.kind === 'row' && last.row.item.kind === 'assistant' && last.row.item.streaming === true;
  if (running && !streaming && (last === undefined || last.kind === 'row' && last.row.item.kind === 'user')) {
    blocks.push({ kind: 'typing', key: 'typing' });
  }
  return blocks;
}

// ---- Live state of a chat ----------------------------------------------

function openPerms(state: ChatState, id: SessionId): PermLike[] {
  return (state.itemsBySession[id] ?? []).filter((item): item is PermLike => item.kind === 'perm' && !item.decided);
}

function lastStep(state: ChatState, id: SessionId): Step | null {
  const items = state.itemsBySession[id] ?? [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === 'user') return null;
    if (item.kind === 'tool') return toolStep(item);
  }
  return null;
}

function isRunning(state: ChatState, session: Session): boolean {
  return state.running[session.id] === true || session.state === 'working';
}

function permLine(perm: PermLike): string {
  if (perm.ask.kind === 'questions') return 'Asked you a question';
  const command = str(perm.input.command);
  if (command) return `Wants to run ${command}`;
  return perm.title;
}

function chatRow(state: ChatState, session: Session): ChatRow {
  const perms = openPerms(state, session.id);
  const provider = session.provider || 'claude';
  const name = providerName(provider);
  if (perms.length > 0 || session.state === 'waiting') {
    return {
      id: session.id,
      title: session.title,
      provider,
      at: session.at,
      state: 'needs',
      line: perms.length > 0 ? permLine(perms[0]) : 'Needs your review',
      needs: Math.max(perms.length, 1),
    };
  }
  if (isRunning(state, session)) {
    const step = lastStep(state, session.id);
    return { id: session.id, title: session.title, provider, at: session.at, state: 'working', line: step ? stepLine(step) : 'Working', needs: 0 };
  }
  return {
    id: session.id,
    title: session.title,
    provider,
    at: session.at,
    state: session.done ? 'done' : 'idle',
    line: session.done ? `${name} · Completed` : name,
    needs: 0,
  };
}

// A teammate's state follows its chat when the link knows better: a card
// waiting in it, or a turn running.
function liveMates(state: ChatState, extras: Extras): Teammate[] {
  return extras.teammates.map((mate) => {
    if (!mate.chat) return mate;
    // The computer says how each teammate is; only what this phone just
    // did (a turn it sent) runs ahead of the next view.
    if (extras.live) {
      if (mate.state === 'idle' && state.running[mate.chat]) {
        const step = lastStep(state, mate.chat);
        return { ...mate, state: 'working', line: step ? stepLine(step) : 'Working', at: Date.now() };
      }
      return mate;
    }
    const session = state.sessions.find((entry) => entry.id === mate.chat);
    if (!session) return mate;
    const perms = openPerms(state, session.id);
    if (perms.length > 0) {
      const line = perms[0].ask.kind === 'questions' ? `Asks: ${perms[0].ask.questions[0].question}` : permLine(perms[0]);
      return { ...mate, state: 'needs', line, at: Math.max(mate.at, session.at) };
    }
    if (state.running[session.id]) {
      const step = lastStep(state, session.id);
      return { ...mate, state: 'working', line: step ? stepLine(step) : 'Working', at: Date.now() };
    }
    if (mate.state === 'needs' || mate.state === 'working') {
      return { ...mate, state: 'idle', line: session.title === 'New chat' ? mate.role : `Replied in ${session.title}`, at: session.at };
    }
    return mate;
  });
}

function teammateChats(state: ChatState, extras: Extras): Set<string> {
  const out = new Set<string>();
  for (const mate of extras.teammates) if (mate.chat) out.add(mate.chat);
  for (const session of state.sessions) if (session.teammate) out.add(session.id);
  return out;
}

function mateOfChat(state: ChatState, mates: readonly Teammate[], id: SessionId): Teammate | undefined {
  const owner = state.sessions.find((entry) => entry.id === id)?.teammate;
  return mates.find((t) => (owner ? t.id === owner : t.chat === id));
}

// ---- Needs -------------------------------------------------------------

function linkNeeds(state: ChatState, extras: Extras): Need[] {
  const needs: Need[] = [];
  for (const session of state.sessions) {
    const mate = mateOfChat(state, extras.teammates, session.id);
    for (const perm of openPerms(state, session.id)) {
      const base = {
        id: `${session.id}\0${perm.id}`,
        chat: session.id,
        at: session.at,
        origin: 'link' as const,
        item: perm.id,
        provider: session.provider || 'claude',
        chatTitle: session.title,
        ...(mate ? { teammate: mate.id } : {}),
      };
      if (perm.ask.kind === 'questions') {
        const [first, ...rest] = perm.ask.questions;
        const one = rest.length === 0;
        needs.push({
          ...base,
          kind: 'question',
          title: rest.length > 0 ? `${first.question} (and ${rest.length} more)` : first.question,
          ...(one
            ? {
                options: first.options.map((option) => ({ label: option.label, ...(option.description ? { detail: option.description } : {}) })),
                multi: first.multiSelect,
                other: true,
              }
            : {}),
        });
        continue;
      }
      const command = str(perm.input.command) || undefined;
      const file = str(perm.input.file_path) || str(perm.input.path) || str(perm.input.notebook_path);
      needs.push({
        ...base,
        kind: 'permission',
        title: perm.title,
        ...(perm.reason ? { text: perm.reason } : file && !command ? { text: shortPath(file) } : {}),
        ...(command ? { command } : {}),
      });
    }
  }
  return needs;
}

export type NeedAnswer =
  | { readonly kind: 'verdict'; readonly verdict: PermVerdict }
  | { readonly kind: 'option'; readonly label: string }
  // Several options of a teammate's card, or its free text.
  | { readonly kind: 'options'; readonly labels: readonly string[] }
  | { readonly kind: 'other'; readonly text: string }
  | { readonly kind: 'routine'; readonly action: 'run' | 'dismiss' };

// Answers a need wherever it came from. Resolves once the answer is on its
// way; false when nothing could take it.
export async function answerNeed(need: Need, answer: NeedAnswer): Promise<boolean> {
  if (need.origin === 'link' && need.item) {
    const state = peekState();
    if (answer.kind === 'verdict') {
      chat.answer(need.chat, need.item, answer.verdict);
      return true;
    }
    if (answer.kind === 'option') {
      const perm = (state.itemsBySession[need.chat] ?? []).find((item) => item.id === need.item);
      if (!perm || perm.kind !== 'perm' || perm.ask.kind !== 'questions') return false;
      const questions: readonly Question[] = perm.ask.questions;
      chat.answerQuestions(need.chat, need.item, replyOf(questions, { [questions[0].question]: answer.label }, {}));
      return true;
    }
    return false;
  }
  if (need.origin === 'link') return false;
  switch (answer.kind) {
    case 'option':
      return extrasActions().answer(need, answer.label);
    case 'options':
      return answer.labels.length > 0 && extrasActions().answer(need, answer.labels.join('\0'));
    case 'other':
      return extrasActions().answer(need, `\0other:${answer.text}`);
    case 'routine':
      return extrasActions().answer(need, answer.action);
    case 'verdict':
      return false;
    default: {
      const never: never = answer;
      return never;
    }
  }
}

// ---- The link ----------------------------------------------------------

export type LinkPhase = 'pending' | 'unpaired' | 'connecting' | 'online' | 'reconnecting' | 'offline';

export type LinkView = {
  readonly phase: LinkPhase;
  readonly reason: string;
  readonly computer: string;
  // Shown for a moment after the link comes back.
  readonly back: boolean;
};

type RawLink = { readonly phone: PhoneStatus; readonly link: LinkState; readonly back: boolean };

let raw: RawLink = { phone: 'pending', link: { online: false, reason: '' }, back: false };
let override: RawLink | null = null;
const linkListeners = new Set<() => void>();
let backTimer: ReturnType<typeof setTimeout> | null = null;
let wired = false;

function setRaw(next: RawLink): void {
  raw = next;
  for (const cb of linkListeners) cb();
}

function wireLink(): void {
  if (wired) return;
  wired = true;
  onPhone((phone) => setRaw({ ...raw, phone }));
  onLink((link) => {
    const wasDown = !raw.link.online && raw.link.reason !== '';
    const back = link.online && wasDown;
    setRaw({ ...raw, link, back: back || (raw.back && link.online) });
    if (back) {
      if (backTimer) clearTimeout(backTimer);
      backTimer = setTimeout(() => setRaw({ ...raw, back: false }), 1400);
    }
  });
}

// Dev fixtures only: a pretend link (paired, online, or dropping).
export function fixtureLink(next: { online: boolean; reason?: string; back?: boolean } | null): void {
  override = next === null
    ? null
    : { phone: 'bound', link: { online: next.online, reason: next.reason ?? '' }, back: next.back === true };
  for (const cb of linkListeners) cb();
}

function readLink(): RawLink {
  return override ?? raw;
}

function subscribeLink(cb: () => void): () => void {
  wireLink();
  linkListeners.add(cb);
  return () => {
    linkListeners.delete(cb);
  };
}

export function useLink(): LinkView {
  const r = useSyncExternalStore(subscribeLink, readLink, readLink);
  const extras = useExtras();
  return useMemo(() => {
    const computer = extras.computer?.name ?? 'Your computer';
    if (r.phone === 'pending') return { phase: 'pending', reason: '', computer, back: false };
    if (r.phone === 'empty') return { phase: 'unpaired', reason: '', computer, back: false };
    if (r.link.online) return { phase: 'online', reason: '', computer, back: r.back };
    if (r.link.reason.startsWith('Reconnecting')) return { phase: 'reconnecting', reason: r.link.reason, computer, back: false };
    if (r.link.reason !== '') return { phase: 'offline', reason: r.link.reason, computer, back: false };
    return { phase: 'connecting', reason: '', computer, back: false };
  }, [r, extras.computer]);
}

// ---- Screens' hooks -----------------------------------------------------

export type HomeView = {
  readonly loading: boolean;
  readonly syncing: boolean;
  readonly needs: readonly Need[];
  readonly working: readonly WorkingRow[];
  readonly done: readonly DoneRow[];
};

function sortNeeds(needs: Need[]): Need[] {
  return needs.sort((a, b) => b.at - a.at);
}

export function useNeeds(): readonly Need[] {
  const state = useChatState();
  const extras = useExtras();
  return useMemo(() => sortNeeds([...linkNeeds(state, extras), ...extras.needs]), [state, extras]);
}

export function useHome(): HomeView {
  const state = useChatState();
  const extras = useExtras();
  const link = useLink();
  const needs = useNeeds();
  return useMemo(() => {
    const mates = teammateChats(state, extras);
    const working: WorkingRow[] = [...extras.working];
    const done: DoneRow[] = [...extras.done];
    for (const session of state.sessions) {
      if (!isRunning(state, session) || openPerms(state, session.id).length > 0) continue;
      if (working.some((row) => row.chat === session.id)) continue;
      const mate = mateOfChat(state, extras.teammates, session.id);
      if (mate && mate.chat === session.id && working.some((row) => row.teammate === mate.id)) continue;
      const step = lastStep(state, session.id);
      working.push({
        key: session.id,
        chat: session.id,
        provider: session.provider || 'claude',
        title: session.title,
        step: step ? stepLine(step) : 'Working',
        at: session.at,
        ...(mate ? { teammate: mate.id } : {}),
      });
    }
    const idle = state.sessions
      .filter((session) => !mates.has(session.id) && session.resume !== null && !isRunning(state, session) && openPerms(state, session.id).length === 0)
      .filter((session) => !done.some((row) => row.chat === session.id))
      .sort((a, b) => b.at - a.at)
      .slice(0, Math.max(0, 4 - done.length));
    for (const session of idle) {
      done.push({
        key: session.id,
        chat: session.id,
        provider: session.provider || 'claude',
        title: session.title,
        line: `${providerName(session.provider || 'claude')} · ${session.project}`,
        at: session.at,
      });
    }
    const loading = link.phase === 'pending' || ((link.phase === 'connecting' || link.phase === 'online') && !state.synced);
    return {
      loading,
      syncing: loading || link.back,
      needs,
      working,
      done: done.sort((a, b) => b.at - a.at),
    };
  }, [state, extras, link, needs]);
}

export type ProjectRow = {
  readonly dir: string;
  readonly name: string;
  readonly chats: number;
  readonly working: number;
  readonly needs: number;
};

export type TeamView = {
  readonly teammates: readonly Teammate[];
  readonly projects: readonly ProjectRow[];
  readonly counts: { readonly needs: number; readonly working: number; readonly idle: number };
  readonly loading: boolean;
  // The computer's Conn is too old to send teammates.
  readonly outdated: boolean;
};

function projectsOf(state: ChatState, extras: Extras): Project[] {
  const mates = teammateChats(state, extras);
  const groups = new Map<string, { name: string; sessions: Session[] }>();
  for (const folder of state.folders) groups.set(folder.dir, { name: folder.name, sessions: [] });
  for (const session of state.sessions) {
    if (mates.has(session.id) || session.home === 'Drafts') continue;
    const group = groups.get(session.home) ?? { name: session.project, sessions: [] };
    group.sessions.push(session);
    groups.set(session.home, group);
  }
  const projects: Project[] = [];
  for (const [dir, group] of groups) {
    // A teammate's own folder (~/Conn/<name>) is not a project to chat in.
    const own = extras.live
      ? extras.teammates.some((t) => t.project === dir && dir.split(/[/\\]/).pop() === t.name)
      : state.sessions.some((s) => s.home === dir && mates.has(s.id));
    if (group.sessions.length === 0 && own) continue;
    const rows = group.sessions.map((session) => chatRow(state, session));
    const open = rows.filter((row) => row.state !== 'done').sort((a, b) => rank(a) - rank(b) || b.at - a.at);
    const done = rows.filter((row) => row.state === 'done').sort((a, b) => b.at - a.at);
    const facts = extras.facts[dir] ?? {};
    projects.push({
      dir,
      name: group.name,
      ...facts,
      chats: open,
      done,
      working: open.filter((row) => row.state === 'working').length,
      needs: open.reduce((n, row) => n + row.needs, 0),
    });
  }
  const latest = (p: Project) => Math.max(0, ...[...p.chats, ...p.done].map((row) => row.at));
  return projects.sort((a, b) => latest(b) - latest(a));
}

function rank(row: ChatRow): number {
  return row.state === 'needs' ? 0 : row.state === 'working' ? 1 : 2;
}

export function useTeam(): TeamView {
  const state = useChatState();
  const extras = useExtras();
  const link = useLink();
  return useMemo(() => {
    const projects = projectsOf(state, extras).map((p) => ({
      dir: p.dir,
      name: p.name,
      chats: p.chats.length,
      working: p.working,
      needs: p.needs,
    }));
    const mates = liveMates(state, extras);
    return {
      teammates: mates,
      projects,
      counts: {
        needs: mates.filter((t) => t.state === 'needs' || t.state === 'failed').length,
        working: mates.filter((t) => t.state === 'working').length,
        idle: mates.filter((t) => t.state === 'idle').length,
      },
      loading: link.phase === 'pending' || ((link.phase === 'connecting' || link.phase === 'online') && !state.synced),
      outdated: extras.outdated === true,
    };
  }, [state, extras, link]);
}

export function useProject(dir: string | null): Project | null {
  const state = useChatState();
  const extras = useExtras();
  return useMemo(() => (dir === null ? null : projectsOf(state, extras).find((p) => p.dir === dir) ?? null), [state, extras, dir]);
}

export function useTeammates(): readonly Teammate[] {
  const state = useChatState();
  const extras = useExtras();
  return useMemo(() => liveMates(state, extras), [state, extras]);
}

export type ScheduleView = {
  readonly upcoming: readonly Routine[];
  readonly runs: readonly Routine[];
  readonly outdated: boolean;
};

export function useSchedule(): ScheduleView {
  const extras = useExtras();
  return useMemo(() => ({
    outdated: extras.outdated === true,
    // On routines by their next run, then the ones switched off.
    upcoming: extras.routines.slice().sort((a, b) => Number(a.on === false) - Number(b.on === false) || a.nextAt - b.nextAt),
    runs: extras.routines.filter((r) => r.last).sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0)),
  }), [extras]);
}

export function runRoutine(id: string): Promise<boolean> {
  return extrasActions().runRoutine(id);
}

// ---- The open chat -------------------------------------------------------

export type ChatModel = {
  readonly view: ChatView;
  // A listed chat whose transcript has not come yet.
  readonly loading: boolean;
  readonly blocks: readonly Block[];
  readonly teammate?: Teammate;
  readonly provider: string;
  readonly status: { readonly tone: 'idle' | 'working' | 'needs'; readonly text: string };
  // What a chat that has not started yet can start on; empty once it has.
  readonly modes: readonly string[];
  readonly models: readonly string[];
  // The mode and model it starts on unless another is picked.
  readonly mode: string;
  readonly modelName: string;
  readonly canStop: boolean;
  // Questions asked in this chat that are answered with a card.
  readonly cards: readonly Need[];
};

export function useChatModel(): ChatModel | null {
  const screen = useScreen();
  const extras = useExtras();
  const state = useChatState();
  return useMemo(() => {
    if (screen.name !== 'chat') return null;
    const teammate = mateOfChat(state, liveMates(state, extras), screen.id);
    const provider = teammate?.provider || screen.provider || 'claude';
    const perms = openPerms(state, screen.id);
    const name = providerName(provider);
    const where = screen.folder === 'Drafts' ? '' : screen.folder;
    const status: ChatModel['status'] = perms.length > 0
      ? { tone: 'needs', text: perms[0].ask.kind === 'questions' ? 'Asked you a question' : teammate ? 'Waiting on you' : [name, where, 'waiting on you'].filter(Boolean).join(' · ') }
      : screen.running
        ? { tone: 'working', text: 'Working' }
        : { tone: 'idle', text: teammate ? teammate.role : [name, where].filter(Boolean).join(' · ') };
    const session = state.sessions.find((entry) => entry.id === screen.id);
    const fresh = session !== undefined && session.resume === null && screen.rows.length === 0;
    const models = extras.models[provider] ?? [];
    return {
      view: screen,
      loading: screen.rows.length === 0 && session !== undefined && session.resume !== null,
      blocks: blocksOf(screen.rows, screen.running),
      ...(teammate ? { teammate } : {}),
      provider,
      status,
      modes: fresh ? extras.modes : [],
      models: fresh ? models : [],
      mode: teammate?.mode && extras.modes.includes(teammate.mode) ? teammate.mode : '',
      modelName: teammate
        ? models.find((name) => name === teammate.model) ?? teammate.model
        : '',
      canStop: typeof extrasActions().stop === 'function',
      cards: extras.needs.filter((need) => need.chat === screen.id && need.kind === 'question'),
    };
  }, [screen, extras, state]);
}

// The chat box's mode and model chips, for a chat that has not started.
export function preferStart(id: SessionId, pick: { readonly provider: string; readonly mode?: string; readonly model?: string }): void {
  extrasActions().prefer?.(id, pick);
}

export function loadFacts(dir: string): void {
  void extrasActions().loadFacts?.(dir);
}

// Opens a teammate: its latest conversation, or a new one when it has none.
export function openTeammate(mate: Teammate): void {
  if (mate.chat && peekState().sessions.some((session) => session.id === mate.chat)) chat.open(mate.chat);
  else chat.newTeammateChat(mate);
}

export function stopChat(id: SessionId): void {
  void extrasActions().stop?.(id);
}

export type NewChatTargets = {
  readonly teammates: readonly Teammate[];
  readonly projects: readonly { readonly dir: string; readonly name: string }[];
};

export function useNewChatTargets(): NewChatTargets {
  const state = useChatState();
  const extras = useExtras();
  return useMemo(() => ({
    teammates: liveMates(state, extras),
    projects: projectsOf(state, extras).map((p) => ({ dir: p.dir, name: p.name })),
  }), [state, extras]);
}
