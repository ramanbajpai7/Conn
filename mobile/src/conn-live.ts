import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CatalogChat, CatalogExtra, CatalogFolder, LiveEvent, SessionId } from './chat';
import type { Photo } from './photos';
import { decodeTicket } from '../../src/shared/phone-ticket.js';
import { MAX_FRAME_BYTES } from '../../src/shared/phone-wire.js';
import { imageHead } from '../../src/shared/attachments.js';
import { questionsOf } from '../../src/shared/ask-answers.js';

type Upsert = Extract<LiveEvent, { readonly type: 'upsert' }>;
type Decide = Extract<LiveEvent, { readonly type: 'decide' }>;
type LiveItem = Upsert['item'];
type ItemId = Decide['itemId'];
type PermVerdict = Decide['verdict'];
type ToolItem = Extract<LiveItem, { readonly kind: 'tool' }>;
type ToolState = ToolItem['state'];
type AgentItem = Extract<LiveItem, { readonly kind: 'agent' }>;
type AgentStatus = AgentItem['status'];
type PlanStatus = Extract<LiveItem, { readonly kind: 'plan' }>['entries'][number]['status'];

type OpenBlock = {
  id: string;
  kind: 'assistant' | 'reasoning';
  text: string;
  pushed: boolean;
};

type Stream = {
  parent: ItemId | null;
  open: OpenBlock | null;
  seen: Set<string>;
};

type ToolSnap = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  state: ToolState;
  output?: string;
  parent: ItemId | null;
  at: number;
  end?: number;
  agent: boolean;
  agentType: string;
  description: string;
  status: AgentStatus;
  tools: number;
  ms: number;
};

type SessionFold = {
  streams: Map<string, Stream>;
  tools: Map<string, ToolSnap>;
};

export type Turn = {
  readonly text: string;
  readonly photos: readonly Photo[];
};

export type PermChoice =
  | { readonly kind: 'verdict'; readonly verdict: PermVerdict }
  | { readonly kind: 'answers'; readonly input: Readonly<Record<string, unknown>> };

type Route = {
  // 'team': a chat the team view named, outside the open folders' lists.
  readonly from: 'catalog' | 'phone' | 'team';
  readonly project: string;
  readonly provider: string;
  readonly resume: string | null;
  readonly teammate?: string;
  // What a new chat starts on, picked on the phone. Sent with its first turn.
  readonly mode?: string;
  readonly model?: string;
};

declare const measuredFrameBrand: unique symbol;
type MeasuredFrame = string & { readonly [measuredFrameBrand]: true };

type SendJob = {
  readonly nonce: string;
  readonly session: SessionId;
  readonly frame: MeasuredFrame;
  attempts: number;
  sentOnThisSocket: boolean;
};

type DecideJob = {
  readonly session: SessionId;
  readonly id: ItemId;
  readonly frame: MeasuredFrame;
  sentOnThisSocket: boolean;
};

type TicketSource = 'scan' | 'desktop';

type LinkStep =
  | { readonly kind: 'none' }
  | { readonly kind: 'folder'; readonly binding: Ticket; readonly persist: boolean }
  | { readonly kind: 'link'; readonly binding: Ticket };

const HAS_FINAL_ANSWER_TAG = /<\/?final_answer>/i;
const FINAL_ANSWER_TAG = /<\/?final_answer>/gi;
const FILE_REFERENCE = /^\/?[\w.@+-]+(?:\/[\w.@+-]+)+(?::\d+(?:-\d+)?)?$/;

let seq = 0;
let started = false;
let authed = false;
let hadAuth = false;
let authFailed = false;
let wasDown = false;
let delayMs = 1000;
let retry: ReturnType<typeof setTimeout> | null = null;
let socket: WebSocket | null = null;
let apply: ((event: LiveEvent) => void) | null = null;
let lastChat: SessionId | null = null;

const KEY = 'conn.phone.ticket';

export type PhoneStatus = 'pending' | 'empty' | 'bound';
type Ticket = NonNullable<ReturnType<typeof decodeTicket>>;

let binding: Ticket | null = null;
let status: PhoneStatus = 'pending';
let hydrateGen = 0;
const phoneListeners = new Set<(status: PhoneStatus) => void>();
let storageTail: Promise<void> = Promise.resolve();

const routes = new Map<SessionId, Route>();
type Waiter = { readonly of: string; readonly done: (ack: Record<string, unknown>) => void; readonly timer: ReturnType<typeof setTimeout> };
const waiters = new Map<string, Waiter>();
// The team view as the computer last sent it, and whether it sends one at
// all (a Conn from before the team view never does).
export type TeamSupport = 'unknown' | 'yes' | 'no';
let team: Record<string, unknown> | null = null;
let teamSupport: TeamSupport = 'unknown';
let teamTimer: ReturnType<typeof setTimeout> | null = null;
const teamListeners = new Set<() => void>();
let lastFolders: CatalogFolder[] | null = null;
// A teammate's conversations, learned from `conversations`.
const convChats = new Map<SessionId, CatalogExtra>();
// Permission cards this phone has heard of (by chat and id, with when), and
// the ones it knows were decided.
const knownPerms = new Map<string, number>();
let strangerAt = 0;
const decidedPerms = new Set<string>();
let chatsWait: { readonly nonce: string } | null = null;
const transcriptWait = new Map<string, SessionId>();
const folds = new Map<string, SessionFold>();
const inflight = new Map<string, SendJob>();
const decides = new Map<string, DecideJob>();

function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}${seq}`;
}

// The gate rejects a send whose chat key equals the resume id, so a listed
// chat keeps a prefixed key and stores the desktop id beside it.
function phoneKey(provider: string, id: string): SessionId {
  return `h:${provider}:${id}` as SessionId;
}

function isListed(session: string): boolean {
  return session.startsWith('h:');
}

function folderName(project: string): string {
  const parts = project.split(/[/\\]/).filter((part) => part !== '');
  return parts.length === 0 ? project : parts[parts.length - 1];
}

function forgetCatalog(): void {
  for (const [key, route] of routes) {
    if (route.from === 'catalog') routes.delete(key);
  }
  transcriptWait.clear();
  lastFolders = null;
}

// Another computer, or the same one paired again: nothing it said holds.
function forgetLink(): void {
  forgetCatalog();
  for (const [key, route] of routes) {
    if (route.from === 'team') routes.delete(key);
  }
  convChats.clear();
  foreign.clear();
  permWire.clear();
  knownPerms.clear();
  decidedPerms.clear();
  team = null;
  teamSupport = 'unknown';
  for (const cb of teamListeners) cb();
}

const utf8 = new TextEncoder();

function encodeFrame(frame: Record<string, unknown>): MeasuredFrame | null {
  const text = JSON.stringify(frame);
  if (utf8.encode(text).length >= MAX_FRAME_BYTES) return null;
  return text as MeasuredFrame;
}

function writeFrame(ws: WebSocket, frame: MeasuredFrame): void {
  ws.send(frame);
}

function promptOf(turn: Turn): string {
  const heads = turn.photos.map((photo) => `${imageHead(photo.name)}\n\n`).join('');
  return `${heads}${turn.text}`;
}

// A listed key with no route was dropped with its folder. A Claude route here
// would start a different chat under that same key.
function routeFor(session: SessionId): Route | null {
  const existing = routes.get(session);
  if (existing) return existing;
  if (isListed(session) || binding === null) return null;
  const created: Route = {
    from: 'phone',
    project: binding.project,
    provider: 'claude',
    resume: null,
  };
  routes.set(session, created);
  return created;
}

// A chat started on the phone inside a listed folder rather than the focused
// one: its first send goes to that folder.
export function routeNewChat(session: SessionId, project: string): void {
  const existing = routes.get(session);
  if (existing && existing.resume !== null) return;
  routes.set(session, { from: 'phone', project, provider: 'claude', resume: null });
}

// A new conversation with a teammate. The computer runs it in the
// teammate's own folder, on the teammate's agent.
export function routeTeammateChat(session: SessionId, teammate: string, provider: string, project: string): void {
  const existing = routes.get(session);
  if (existing && existing.resume !== null) return;
  routes.set(session, { from: 'phone', project, provider: provider || 'claude', resume: null, teammate });
}

// The mode and model a chat that has not started yet will start on.
export function preferStart(session: SessionId, pick: { readonly mode?: string; readonly model?: string }): void {
  const route = routeFor(session);
  if (!route || route.resume !== null) return;
  const { mode: _mode, model: _model, ...rest } = route;
  routes.set(session, {
    ...rest,
    ...(pick.mode ? { mode: pick.mode } : {}),
    ...(pick.model !== undefined ? { model: pick.model } : {}),
  });
}

export function onTeam(cb: () => void): () => void {
  teamListeners.add(cb);
  return () => {
    teamListeners.delete(cb);
  };
}

export function peekTeam(): { readonly team: Record<string, unknown> | null; readonly support: TeamSupport } {
  return { team, support: teamSupport };
}

// One of the team ops (snapshot, answer, run, dismiss, conversations,
// facts, models). Resolves with the computer's ack, or an error of its own
// when the link is down or nothing comes back.
export function request(op: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    if (!canSend() || !socket) {
      resolve({ error: 'Your computer is not connected.', offline: true });
      return;
    }
    const nonce = nextId('q');
    const frame = encodeFrame({ op, ...body, nonce });
    if (!frame) {
      resolve({ error: 'That is too big for the phone link.' });
      return;
    }
    const timer = setTimeout(() => {
      waiters.delete(nonce);
      resolve({ error: 'Your computer did not answer.', offline: true });
    }, 20_000);
    waiters.set(nonce, { of: op, done: resolve, timer });
    writeFrame(socket, frame);
  });
}

function dropWaiters(): void {
  for (const [nonce, waiter] of waiters) {
    clearTimeout(waiter.timer);
    waiter.done({ error: 'Your computer is not connected.', offline: true });
    waiters.delete(nonce);
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// The computer names one chat several ways: by the key of the phone that
// started it (for as long as the computer runs), or h:<provider>:<session>
// once another window holds it. This phone keeps one name per chat: its own
// key for a chat it started since it launched, the saved name otherwise.
const foreign = new Map<string, SessionId>();
// The name the computer used for a permission card's chat, to answer it by.
const permWire = new Map<string, string>();

export function localChat(chat: string, session?: string | null, provider?: string): SessionId {
  if (routes.get(chat as SessionId)?.from === 'phone') return asSession(chat);
  const listed = isListed(chat);
  const sid = session || (listed ? chat.split(':').slice(2).join(':') : '');
  if (sid === '') return foreign.get(chat) ?? asSession(chat);
  let known: SessionId | null = null;
  for (const [key, route] of routes) {
    if (route.resume !== sid) continue;
    if (route.from === 'phone' && !isListed(key)) return key;
    known = known ?? key;
  }
  if (listed) return asSession(chat);
  const name = foreign.get(chat) ?? known ?? phoneKey(provider || 'claude', sid);
  foreign.set(chat, name);
  return name;
}

function providerOfName(chat: string, fallback: string): string {
  const parts = chat.startsWith('h:') ? chat.split(':') : [];
  return parts.length >= 3 && parts[1] !== '' ? parts[1] : fallback || 'claude';
}

// Every chat the team view names, as rows the chat store can hold, so a
// teammate's conversation opens even when its folder is not a listed one.
function teamChats(): CatalogExtra[] {
  const out = new Map<SessionId, CatalogExtra>(convChats);
  if (!team) return [...out.values()];
  const mates = new Map<string, Record<string, unknown>>();
  for (const mate of Array.isArray(team.teammates) ? team.teammates : []) {
    if (isRecord(mate) && typeof mate.id === 'string') mates.set(mate.id, mate);
  }
  const add = (row: unknown, title: string, state: 'idle' | 'working' | 'waiting'): void => {
    if (!isRecord(row)) return;
    const chat = str(row.chat);
    const session = str(row.session);
    if (chat === '' || session === '') return;
    const mateId = str(row.teammate);
    const mate = mateId ? mates.get(mateId) : undefined;
    const id = localChat(chat, session, str(row.provider) || str(mate?.provider));
    const known = out.get(id);
    const dir = str(row.project) || str(mate?.project) || known?.dir || '';
    out.set(id, {
      id,
      title: title || known?.title || str(mate?.name) || 'Chat',
      at: typeof row.at === 'number' && row.at > 0 ? row.at : known?.at ?? Date.now(),
      provider: str(row.provider) || known?.provider || providerOfName(id, str(mate?.provider)),
      resume: session,
      state: state === 'idle' ? known?.state ?? 'idle' : state,
      dir,
      name: folderName(dir),
      ...(mateId ? { teammate: mateId } : {}),
    });
  };
  for (const mate of mates.values()) add({ ...mate, teammate: mate.id, title: '' }, '', 'idle');
  for (const row of Array.isArray(team.done) ? team.done : []) add(row, isRecord(row) ? str(row.title) : '', 'idle');
  for (const row of Array.isArray(team.needs) ? team.needs : []) add(row, '', 'waiting');
  for (const row of Array.isArray(team.working) ? team.working : []) add(row, isRecord(row) ? str(row.title) : '', 'working');
  return [...out.values()];
}

function emitCatalog(): void {
  if (lastFolders === null) return;
  const listed = new Set<string>();
  for (const folder of lastFolders) {
    for (const chat of folder.chats) listed.add(chat.id);
    for (const chat of folder.done) listed.add(chat.id);
  }
  const extra: CatalogExtra[] = [];
  for (const chat of teamChats()) {
    if (listed.has(chat.id)) continue;
    const route = routes.get(chat.id);
    if (!route || route.from === 'team') {
      routes.set(chat.id, {
        from: 'team',
        project: chat.dir,
        provider: chat.provider,
        resume: chat.resume,
        ...(chat.teammate ? { teammate: chat.teammate } : {}),
      });
    }
    extra.push(chat);
  }
  const kept = new Set(extra.map((chat) => chat.id as string));
  for (const [key, route] of routes) {
    if (route.from === 'team' && !kept.has(key)) routes.delete(key);
  }
  emit({ type: 'catalog', folders: lastFolders, extra });
  syncPerms();
}

// Permission cards the computer holds open that this phone never heard
// asked (it connected after), and ones it holds no longer.
function syncPerms(): void {
  if (!team) return;
  const open = new Set<string>();
  for (const need of Array.isArray(team.needs) ? team.needs : []) {
    if (!isRecord(need) || !isRecord(need.decide)) continue;
    const chat = str(need.decide.chat);
    const id = str(need.decide.id);
    if (chat === '' || id === '') continue;
    const local = localChat(chat, str(need.session));
    const key = `${local}\0${id}`;
    open.add(key);
    permWire.set(key, chat);
    if (knownPerms.has(key) || !routes.has(local)) continue;
    const command = str(need.command);
    onPermission(local, {
      id,
      tool: str(need.tool) || 'tool',
      title: str(need.title),
      reason: str(need.text),
      input: Array.isArray(need.questions) ? { questions: need.questions } : command ? { command } : {},
    });
  }
  const now = Date.now();
  for (const [key, at] of knownPerms) {
    if (open.has(key) || decidedPerms.has(key) || now - at < 2500) continue;
    const cut = key.indexOf('\0');
    decidedPerms.add(key);
    emit({ type: 'settle', session: asSession(key.slice(0, cut)), itemId: asItem(key.slice(cut + 1)) });
  }
}

function onTeamFrame(raw: unknown): void {
  if (!isRecord(raw)) return;
  team = raw;
  teamSupport = 'yes';
  if (teamTimer) clearTimeout(teamTimer);
  teamTimer = null;
  emitCatalog();
  for (const cb of teamListeners) cb();
}

// A teammate's conversations, newest first. The computer opens the
// teammate's folder if it has not, so their transcripts can be read.
export async function loadConversations(teammate: string): Promise<boolean> {
  const ack = await request('conversations', { teammate });
  if (ack.ok !== true || !Array.isArray(ack.chats)) return false;
  for (const row of ack.chats) {
    if (!isRecord(row)) continue;
    const chat = str(row.chat);
    const session = str(row.id);
    if (chat === '' || session === '') continue;
    const dir = str(row.project);
    const id = localChat(chat, session, str(row.provider));
    convChats.set(id, {
      id,
      title: str(row.title) || 'Chat',
      at: typeof row.at === 'number' ? row.at : Date.now(),
      provider: str(row.provider) || providerOfName(id, ''),
      resume: session,
      state: row.state === 'working' || row.state === 'waiting' ? row.state : 'idle',
      dir,
      name: folderName(dir),
      teammate,
    });
  }
  emitCatalog();
  return true;
}

// Where the link points, for the You screen: the computer's address and
// the folder the pairing code named.
export function linkInfo(): { readonly host: string; readonly folder: string } | null {
  if (!binding) return null;
  let host = binding.url;
  try {
    host = new URL(binding.url).hostname;
  } catch {
    host = binding.url;
  }
  return { host, folder: folderName(binding.project) };
}

function learnResume(session: SessionId, id: unknown): void {
  if (typeof id !== 'string' || id === '') return;
  const route = routes.get(session);
  if (!route || route.resume === id) return;
  routes.set(session, { ...route, resume: id });
}

function nextBinding(prev: Ticket | null, next: Ticket, source: TicketSource): LinkStep {
  switch (source) {
    case 'scan':
      if (prev === null || prev.url !== next.url || prev.token !== next.token) {
        return { kind: 'link', binding: next };
      }
      if (prev.project !== next.project) return { kind: 'folder', binding: next, persist: true };
      return { kind: 'none' };
    case 'desktop':
      if (prev === null || prev.token !== next.token) return { kind: 'none' };
      if (prev.project === next.project) return { kind: 'none' };
      return {
        kind: 'folder',
        binding: { ...prev, project: next.project },
        persist: prev.url === next.url,
      };
    default: {
      const _never: never = source;
      return _never;
    }
  }
}

function canSend(): boolean {
  return binding !== null && authed && socket !== null && socket.readyState === WebSocket.OPEN;
}

function asSession(raw: string): SessionId {
  return raw as SessionId;
}

function asItem(raw: string): ItemId {
  return raw as ItemId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isVerdict(value: unknown): value is PermVerdict {
  return value === 'allow' || value === 'deny' || value === 'always';
}

function isPlanStatus(value: unknown): value is PlanStatus {
  return value === 'pending' || value === 'in_progress' || value === 'completed';
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) out[key] = entry;
  return out;
}

function isInternalAnswerArtifact(text: string): boolean {
  if (!HAS_FINAL_ANSWER_TAG.test(text)) return false;
  const content = text.replace(FINAL_ANSWER_TAG, '').trim();
  if (!content) return true;
  const references = content.split(/\s+/).filter(Boolean);
  return references.length >= 2 && references.every((reference) => FILE_REFERENCE.test(reference));
}

function emit(event: LiveEvent): void {
  apply?.(event);
}

function note(
  session: SessionId,
  text: string,
  flags: { error?: true; ended?: true; id?: string } = {},
): void {
  const item: LiveItem = {
    id: asItem(flags.id ?? nextId('n')),
    kind: 'note',
    parent: null,
    text,
    ...(flags.error ? { error: true } : {}),
    ...(flags.ended ? { ended: true } : {}),
  };
  emit({ type: 'upsert', session, item });
}

function parentOf(raw: unknown): ItemId | null {
  if (typeof raw !== 'string' || raw === '') return null;
  return asItem(raw);
}

function foldFor(session: SessionId): SessionFold {
  let fold = folds.get(session);
  if (!fold) {
    fold = { streams: new Map(), tools: new Map() };
    folds.set(session, fold);
  }
  return fold;
}

function streamFor(fold: SessionFold, parent: ItemId | null): Stream {
  const key = parent ?? '';
  let stream = fold.streams.get(key);
  if (!stream) {
    stream = { parent, open: null, seen: new Set() };
    fold.streams.set(key, stream);
  }
  return stream;
}

function emitText(session: SessionId, open: OpenBlock, parent: ItemId | null, streaming: boolean): void {
  if (open.kind === 'reasoning') {
    const item: LiveItem = {
      id: asItem(open.id),
      kind: 'reasoning',
      parent,
      text: open.text,
      ...(streaming ? { streaming: true } : {}),
    };
    emit({ type: 'upsert', session, item });
    return;
  }
  const item: LiveItem = {
    id: asItem(open.id),
    kind: 'assistant',
    parent,
    text: open.text,
    ...(streaming ? { streaming: true } : {}),
  };
  emit({ type: 'upsert', session, item });
}

function finishOpen(session: SessionId, stream: Stream): void {
  const open = stream.open;
  if (!open) return;
  stream.open = null;
  if (open.kind === 'reasoning' && !open.pushed) return;
  emitText(session, open, stream.parent, false);
}

function emitTool(session: SessionId, snap: ToolSnap): void {
  if (snap.agent) {
    const item: LiveItem = {
      id: asItem(snap.id),
      kind: 'agent',
      parent: snap.parent,
      name: snap.name,
      agentType: snap.agentType,
      description: snap.description,
      status: snap.status,
      tools: snap.tools,
      ms: snap.ms,
    };
    emit({ type: 'upsert', session, item });
    return;
  }
  const item: LiveItem = {
    id: asItem(snap.id),
    kind: 'tool',
    parent: snap.parent,
    name: snap.name,
    input: snap.input,
    state: snap.state,
    at: snap.at,
    ...(snap.output !== undefined ? { output: snap.output } : {}),
    ...(snap.end !== undefined ? { end: snap.end } : {}),
  };
  emit({ type: 'upsert', session, item });
}

function toolText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') parts.push(part);
    else if (isRecord(part) && typeof part.text === 'string') parts.push(part.text);
  }
  return parts.join('\n');
}

function planStatus(value: unknown): PlanStatus {
  if (value === 'inProgress') return 'in_progress';
  if (isPlanStatus(value)) return value;
  return 'pending';
}

function planOf(input: Record<string, unknown>): {
  entries: { content: string; status: PlanStatus }[];
  explanation?: string;
} | null {
  const todos = input.todos;
  if (!Array.isArray(todos) || todos.length === 0) return null;
  const entries: { content: string; status: PlanStatus }[] = [];
  for (const todo of todos) {
    if (!isRecord(todo) || typeof todo.content !== 'string') continue;
    entries.push({ content: todo.content, status: planStatus(todo.status) });
  }
  if (entries.length === 0) return null;
  const explanation = typeof input.explanation === 'string' && input.explanation.trim() !== ''
    ? input.explanation
    : undefined;
  return explanation ? { entries, explanation } : { entries };
}

function blocksOf(msg: Record<string, unknown>): Record<string, unknown>[] {
  const message = msg.message;
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord);
}

function onStream(session: SessionId, msg: Record<string, unknown>, stream: Stream): void {
  const ev = msg.event;
  if (!isRecord(ev) || typeof ev.type !== 'string') return;
  const block = isRecord(ev.content_block) ? ev.content_block : null;
  const blockType = block && typeof block.type === 'string' ? block.type : '';
  const delta = isRecord(ev.delta) ? ev.delta : null;
  if (ev.type === 'content_block_start' && blockType === 'text') {
    finishOpen(session, stream);
    stream.open = { id: nextId('a'), kind: 'assistant', text: '', pushed: true };
    emitText(session, stream.open, stream.parent, true);
    return;
  }
  if (ev.type === 'content_block_start' && blockType === 'thinking') {
    finishOpen(session, stream);
    stream.open = { id: nextId('r'), kind: 'reasoning', text: '', pushed: false };
    return;
  }
  if (ev.type === 'content_block_delta' && delta?.type === 'text_delta' && stream.open?.kind === 'assistant') {
    stream.open.text += typeof delta.text === 'string' ? delta.text : '';
    emitText(session, stream.open, stream.parent, true);
    return;
  }
  const thinking = delta && typeof delta.thinking === 'string' ? delta.thinking : '';
  if (
    ev.type === 'content_block_delta'
    && delta?.type === 'thinking_delta'
    && stream.open?.kind === 'reasoning'
    && thinking !== ''
    && (stream.open.pushed || thinking.trim() !== '')
  ) {
    if (!stream.open.pushed) stream.open.pushed = true;
    stream.open.text += thinking;
    emitText(session, stream.open, stream.parent, true);
    return;
  }
  if (ev.type === 'content_block_stop' && stream.open) {
    if (stream.open.kind === 'assistant') {
      emitText(session, stream.open, stream.parent, false);
      stream.open = null;
      return;
    }
    finishOpen(session, stream);
  }
}

function onAssistant(session: SessionId, msg: Record<string, unknown>, fold: SessionFold, stream: Stream): void {
  if (msg.error) {
    const text = blocksOf(msg).map((block) => (typeof block.text === 'string' ? block.text : '')).join('\n').trim();
    note(session, text || errorText(msg.error), { error: true });
    return;
  }
  const blocks = blocksOf(msg);
  if (
    blocks.some((block) => block.type === 'tool_use' || block.type === 'text')
    && stream.open?.kind === 'reasoning'
  ) finishOpen(session, stream);
  for (const block of blocks) {
    if (block.type === 'tool_use') {
      const name = typeof block.name === 'string' ? block.name : 'tool';
      const input = record(block.input);
      const planned = name === 'TodoWrite' ? planOf(input) : null;
      if (planned) {
        const item: LiveItem = {
          id: asItem(`plan:${stream.parent ?? 'root'}`),
          kind: 'plan',
          parent: stream.parent,
          entries: planned.entries,
          ...(planned.explanation ? { explanation: planned.explanation } : {}),
        };
        emit({ type: 'upsert', session, item });
        continue;
      }
      const id = typeof block.id === 'string' && block.id !== '' ? block.id : nextId('tool');
      const agent = name === 'Agent' || name === 'Task';
      const description = typeof input.description === 'string' ? input.description : '';
      const agentType = typeof input.subagent_type === 'string' ? input.subagent_type : 'agent';
      const snap: ToolSnap = {
        id,
        name,
        input,
        state: 'input-available',
        parent: stream.parent,
        at: Date.now(),
        agent,
        agentType,
        description,
        status: 'running',
        tools: 0,
        ms: 0,
      };
      fold.tools.set(id, snap);
      emitTool(session, snap);
      continue;
    }
    if (block.type !== 'text' || typeof block.text !== 'string') continue;
    if (stream.open?.kind === 'assistant' || isInternalAnswerArtifact(block.text)) continue;
    const key = block.text.slice(0, 80);
    if (stream.seen.has(key)) continue;
    if (stream.seen.size >= 200) stream.seen.clear();
    stream.seen.add(key);
    emitText(session, { id: nextId('t'), kind: 'assistant', text: block.text, pushed: true }, stream.parent, false);
  }
}

function onUser(session: SessionId, msg: Record<string, unknown>, fold: SessionFold): void {
  for (const block of blocksOf(msg)) {
    if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
    const snap = fold.tools.get(block.tool_use_id);
    if (!snap) continue;
    const failed = block.is_error === true;
    snap.state = failed ? 'output-error' : 'output-available';
    snap.output = toolText(block.content);
    snap.end = Date.now();
    if (snap.agent) snap.status = failed ? 'error' : 'done';
    emitTool(session, snap);
  }
}

function onResult(session: SessionId, msg: Record<string, unknown>, fold: SessionFold): void {
  for (const stream of fold.streams.values()) finishOpen(session, stream);
  const subtype = typeof msg.subtype === 'string' ? msg.subtype : '';
  const failed = msg.is_error === true || (subtype !== '' && subtype !== 'success');
  const secs = typeof msg.duration_ms === 'number' ? `${(msg.duration_ms / 1000).toFixed(1)}s` : '';
  const text = failed ? `turn ended: ${subtype || 'error'} ${secs}`.trim() : `done in ${secs}`.trim();
  note(session, text, failed ? { error: true, ended: true } : { ended: true });
}

function foldMessage(session: SessionId, msg: Record<string, unknown>): void {
  const fold = foldFor(session);
  const stream = streamFor(fold, parentOf(msg.parent_tool_use_id));
  if (msg.type === 'stream_event') {
    onStream(session, msg, stream);
    return;
  }
  if (msg.type === 'tool_input' && typeof msg.tool_use_id === 'string' && isRecord(msg.input)) {
    const snap = fold.tools.get(msg.tool_use_id);
    if (!snap) return;
    snap.input = { ...snap.input, ...record(msg.input) };
    emitTool(session, snap);
    return;
  }
  if (msg.type === 'assistant') {
    onAssistant(session, msg, fold, stream);
    return;
  }
  if (msg.type === 'user') {
    onUser(session, msg, fold);
    return;
  }
  if (msg.type === 'result') onResult(session, msg, fold);
}

function errorText(error: unknown): string {
  if (typeof error === 'string' && error !== '') return error;
  if (isRecord(error) && typeof error.message === 'string' && error.message !== '') return error.message;
  return 'the turn failed';
}

function onPermission(session: SessionId, payload: Record<string, unknown>): void {
  if (typeof payload.id !== 'string' || payload.id === '') return;
  if (!knownPerms.has(`${session}\0${payload.id}`)) knownPerms.set(`${session}\0${payload.id}`, Date.now());
  const tool = typeof payload.tool === 'string' && payload.tool !== '' ? payload.tool : 'tool';
  const title = typeof payload.title === 'string' && payload.title !== '' ? payload.title : `Allow ${tool}?`;
  const reason = typeof payload.reason === 'string' && payload.reason !== '' ? payload.reason : undefined;
  const askedBy = isRecord(payload.agent) && typeof payload.agent.label === 'string' && payload.agent.label !== ''
    ? payload.agent.label
    : undefined;
  const questions = tool === 'AskUserQuestion' ? questionsOf(payload.input) : [];
  const item: LiveItem = {
    id: asItem(payload.id),
    kind: 'perm',
    parent: null,
    tool,
    title,
    input: record(payload.input),
    ask: questions.length > 0 ? { kind: 'questions', questions } : { kind: 'tool' },
    forId: parentOf(payload.forId),
    ...(reason ? { reason } : {}),
    ...(askedBy ? { askedBy } : {}),
  };
  emit({ type: 'upsert', session, item });
}

function onLive(frame: Record<string, unknown>, anyChat = false): void {
  if (typeof frame.channel !== 'string' || !isRecord(frame.payload)) return;
  const payload = frame.payload;
  const chat = typeof payload.chat === 'string' ? payload.chat : '';
  if (chat === '') return;
  const session = localChat(chat);
  // A chat this phone has no row for yet (one just started on the
  // computer): it comes with the next list, not as a nameless draft here.
  if (!anyChat && !routes.has(session)) {
    if (Date.now() - strangerAt > 3000) {
      strangerAt = Date.now();
      refreshChats();
    }
    return;
  }
  if (frame.channel === 'agent:permission' && typeof payload.id === 'string') permWire.set(`${session}\0${payload.id}`, chat);
  switch (frame.channel) {
    case 'agent:message':
      if (isRecord(payload.msg)) {
        if (
          payload.msg.type === 'system'
          && payload.msg.subtype === 'init'
          && typeof payload.msg.session_id === 'string'
          && payload.msg.session_id !== ''
        ) {
          learnResume(session, payload.msg.session_id);
        }
        foldMessage(session, payload.msg);
      }
      return;
    case 'agent:permission':
      onPermission(session, payload);
      return;
    case 'agent:echo':
      if (typeof payload.text === 'string' && typeof payload.id === 'string' && payload.id !== '') {
        emit({ type: 'prompt', session, id: payload.id, text: payload.text });
      }
      return;
    case 'agent:ready':
      learnResume(session, payload.sessionId);
      return;
    case 'agent:decided':
      if (typeof payload.id === 'string' && payload.id !== '' && isVerdict(payload.decision)) {
        decidedPerms.add(`${session}\0${payload.id}`);
        emit({ type: 'decide', session, itemId: asItem(payload.id), verdict: payload.decision });
      }
      return;
    case 'agent:error':
      note(session, errorText(payload.error), { error: true, ended: true });
      return;
    case 'agent:closed':
      note(session, 'the session ended', { id: 'closed' });
      return;
    default:
      return;
  }
}

function onAck(frame: Record<string, unknown>): void {
  if (frame.of === 'auth') {
    authed = true;
    hadAuth = true;
    authFailed = false;
    delayMs = 1000;
    wasDown = false;
    flush();
    refreshChats();
    setLink(true);
    if (teamSupport !== 'yes') {
      if (teamTimer) clearTimeout(teamTimer);
      teamTimer = setTimeout(() => {
        teamTimer = null;
        if (teamSupport === 'yes') return;
        teamSupport = 'no';
        for (const cb of teamListeners) cb();
      }, 4000);
    }
    return;
  }
  const waiter = typeof frame.nonce === 'string' ? waiters.get(frame.nonce) : undefined;
  if (waiter && (frame.of === waiter.of || frame.of === undefined)) {
    waiters.delete(frame.nonce as string);
    clearTimeout(waiter.timer);
    if (frame.of === 'snapshot' && frame.ok === true) onTeamFrame(frame.team);
    waiter.done(frame);
    return;
  }
  if (frame.of === 'projects') {
    onProjects(frame);
    return;
  }
  if (frame.of === 'transcript') {
    onTranscript(frame);
    return;
  }
  if (frame.of === 'send') {
    const chat = typeof frame.chat === 'string' ? frame.chat : '';
    if (chat === '') return;
    const session = asSession(chat);
    const job = inflight.get(session);
    const nonce = typeof frame.nonce === 'string' ? frame.nonce : '';
    if (job && nonce !== '' && job.nonce !== nonce) return;
    if (typeof frame.error === 'string') {
      inflight.delete(session);
      emit({ type: 'sent', session, ok: false });
      note(session, frame.error, { error: true });
      return;
    }
    if (frame.ok === true) {
      inflight.delete(session);
      learnResume(session, frame.sessionId);
      emit({ type: 'sent', session, ok: true });
    }
    return;
  }
  if (frame.of !== 'decide') return;
  const chat = typeof frame.chat === 'string' ? frame.chat : '';
  const id = typeof frame.id === 'string' ? frame.id : '';
  if (chat === '' || id === '') return;
  const local = localChat(chat);
  decides.delete(`${local}\0${id}`);
  decidedPerms.add(`${local}\0${id}`);
  if (typeof frame.error === 'string') note(local, frame.error, { error: true });
}

function listedChats(rows: unknown, dir: string, seen: Set<string>, own: Map<string, SessionId>): CatalogChat[] {
  if (!Array.isArray(rows)) return [];
  const chats: CatalogChat[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || row.id === '' || typeof row.provider !== 'string' || row.provider === '') {
      continue;
    }
    // A chat this phone started keeps the phone's key: the computer sends
    // its events under that name while it runs.
    const id = own.get(row.id) ?? phoneKey(row.provider, row.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const teammate = typeof row.teammate === 'string' && row.teammate !== '' ? row.teammate : undefined;
    const title = typeof row.title === 'string' && row.title.trim() !== '' ? row.title : 'Chat';
    const at = typeof row.at === 'number' ? row.at : Date.now();
    const state = row.state === 'working' || row.state === 'waiting' ? row.state : 'idle';
    const pinAt = typeof row.pinAt === 'number' && row.pinAt > 0 ? row.pinAt : 0;
    if (routes.get(id)?.from !== 'phone') {
      routes.set(id, { from: 'catalog', project: dir, provider: row.provider, resume: row.id, ...(teammate ? { teammate } : {}) });
    }
    chats.push({ id, title, at, provider: row.provider, resume: row.id, state, pinAt, ...(teammate ? { teammate } : {}) });
  }
  return chats;
}

function onProjects(frame: Record<string, unknown>): void {
  const nonce = typeof frame.nonce === 'string' ? frame.nonce : '';
  if (!chatsWait || nonce === '' || nonce !== chatsWait.nonce) return;
  if (typeof frame.error === 'string' || !Array.isArray(frame.folders)) return;
  const seen = new Set<string>();
  const own = new Map<string, SessionId>();
  for (const [key, route] of routes) {
    if (route.from === 'phone' && !isListed(key) && route.resume !== null) own.set(route.resume, key);
  }
  const folders: CatalogFolder[] = [];
  for (const folder of frame.folders) {
    if (!isRecord(folder) || typeof folder.dir !== 'string' || folder.dir.trim() === '') continue;
    const dir = folder.dir.trim();
    if (folders.some((known) => known.dir === dir)) continue;
    const name = typeof folder.name === 'string' && folder.name.trim() !== '' ? folder.name.trim() : folderName(dir);
    folders.push({
      dir,
      name,
      chats: listedChats(folder.chats, dir, seen, own),
      done: listedChats(folder.done, dir, seen, own),
    });
  }
  for (const [key, route] of routes) {
    if (route.from !== 'catalog' || seen.has(key)) continue;
    routes.delete(key);
    for (const [waitNonce, session] of transcriptWait) {
      if (session === key) transcriptWait.delete(waitNonce);
    }
  }
  lastFolders = folders;
  emitCatalog();
}

function onTranscript(frame: Record<string, unknown>): void {
  const nonce = typeof frame.nonce === 'string' ? frame.nonce : '';
  if (nonce === '') return;
  const session = transcriptWait.get(nonce);
  if (session === undefined) return;
  transcriptWait.delete(nonce);
  if (typeof frame.error === 'string') {
    note(session, frame.error, { error: true, id: 'transcript' });
    return;
  }
  if (!Array.isArray(frame.messages)) return;
  emit({ type: 'transcript', session, messages: frame.messages });
}

function onFrame(raw: unknown): void {
  if (!isRecord(raw) || typeof raw.op !== 'string') return;
  if (raw.op === 'ticket' && typeof raw.ticket === 'string') {
    void adopt(raw.ticket, 'desktop');
    return;
  }
  if (raw.op === 'ack') onAck(raw);
  else if (raw.op === 'live') onLive(raw);
  else if (raw.op === 'team') onTeamFrame(raw.team);
  else if (raw.op === 'reject') {
    authFailed = true;
    authed = false;
    setLink(false, 'Conn didn’t accept this phone. Scan the code again.');
  }
}

function enqueueStorage<T>(op: () => Promise<T>): Promise<T> {
  const run = storageTail.then(op, op);
  storageTail = run.then(() => undefined, () => undefined);
  return run;
}

export type LinkState = { readonly online: boolean; readonly reason: string };
let link: LinkState = { online: false, reason: '' };
const linkListeners = new Set<(state: LinkState) => void>();

function setLink(online: boolean, reason = ''): void {
  if (link.online === online && link.reason === reason) return;
  link = { online, reason };
  for (const cb of linkListeners) cb(link);
}

// Whether the socket to Conn is up right now, and why not when it is down.
// The screens show this as a banner instead of writing it into a chat.
export function onLink(cb: (state: LinkState) => void): () => void {
  cb(link);
  linkListeners.add(cb);
  return () => { linkListeners.delete(cb); };
}

function emitPhone(next: PhoneStatus): void {
  status = next;
  for (const cb of phoneListeners) cb(next);
}

export function onPhone(cb: (status: PhoneStatus) => void): () => void {
  cb(status);
  phoneListeners.add(cb);
  return () => { phoneListeners.delete(cb); };
}

function flush(): void {
  if (!authed || !socket || socket.readyState !== WebSocket.OPEN) return;
  const ws = socket;
  for (const [key, job] of inflight) {
    if (job.sentOnThisSocket) continue;
    if (job.attempts >= 2) {
      inflight.delete(key);
      note(job.session, 'the turn did not reach Conn', { error: true });
      continue;
    }
    job.sentOnThisSocket = true;
    job.attempts += 1;
    writeFrame(ws, job.frame);
  }
  for (const job of decides.values()) {
    if (job.sentOnThisSocket) continue;
    job.sentOnThisSocket = true;
    writeFrame(ws, job.frame);
  }
}

function clearRetry(): void {
  if (retry === null) return;
  clearTimeout(retry);
  retry = null;
}

function scheduleReconnect(): void {
  if (retry !== null || authFailed) return;
  retry = setTimeout(() => {
    retry = null;
    openSocket();
  }, delayMs);
  delayMs = Math.min(delayMs * 2, 10_000);
}

function markUnsent(): void {
  for (const job of inflight.values()) job.sentOnThisSocket = false;
  for (const job of decides.values()) job.sentOnThisSocket = false;
}

function openSocket(): void {
  if (!binding || authFailed) return;
  if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) return;
  clearRetry();
  const ticket = binding;
  const ws = new WebSocket(ticket.url);
  socket = ws;
  authed = false;
  markUnsent();
  ws.onopen = () => {
    if (socket !== ws) return;
    const frame = encodeFrame({ op: 'auth', token: ticket.token });
    if (frame) writeFrame(ws, frame);
  };
  ws.onmessage = (event: MessageEvent) => {
    if (socket !== ws || typeof event.data !== 'string') return;
    try {
      onFrame(JSON.parse(event.data));
    } catch {
      return;
    }
  };
  ws.onerror = () => {
    if (socket === ws) ws.close();
  };
  ws.onclose = (event: CloseEvent) => {
    if (socket !== ws) return;
    socket = null;
    authed = false;
    dropWaiters();
    if (authFailed) return;
    if (event.code === 4000 && event.reason === 'replaced') {
      setLink(false, 'Another phone is connected to Conn.');
      return;
    }
    if (hadAuth) {
      wasDown = true;
      setLink(false, 'Reconnecting to Conn…');
    } else {
      setLink(false, 'Can’t reach Conn. Is it open on your computer?');
    }
    scheduleReconnect();
  };
}

export function foldLiveMessage(payload: Record<string, unknown>): void {
  onLive({ channel: 'agent:message', payload }, true);
}

export function attachLive(next: (event: LiveEvent) => void): void {
  apply = next;
}

async function hydrate(): Promise<void> {
  const gen = ++hydrateGen;
  const raw = await enqueueStorage(() => AsyncStorage.getItem(KEY));
  if (gen !== hydrateGen) return;
  const next = typeof raw === 'string' ? decodeTicket(raw) : null;
  if (raw && !next) {
    if (gen !== hydrateGen) return;
    await enqueueStorage(() => AsyncStorage.removeItem(KEY));
    if (gen !== hydrateGen) return;
  }
  if (gen !== hydrateGen) return;
  binding = next;
  emitPhone(next ? 'bound' : 'empty');
  if (next) openSocket();
}

function replaceSocket(): void {
  clearRetry();
  authFailed = false;
  const old = socket;
  socket = null;
  if (old && old.readyState !== WebSocket.CLOSED) old.close();
  openSocket();
}

function adopt(raw: string, source: TicketSource): Promise<boolean> {
  const text = raw.trim();
  const next = decodeTicket(text);
  if (!next) return Promise.resolve(false);
  const gen = source === 'scan' ? ++hydrateGen : hydrateGen;
  return enqueueStorage(async () => {
    if (gen !== hydrateGen) return false;
    const step = nextBinding(binding, next, source);
    switch (step.kind) {
      case 'none':
        if (source === 'scan') {
          authFailed = false;
          if (!canSend()) replaceSocket();
        }
        return true;
      case 'folder':
        if (step.persist) await AsyncStorage.setItem(KEY, text);
        if (gen !== hydrateGen) return false;
        binding = step.binding;
        forgetCatalog();
        emit({ type: 'catalog', folders: [] });
        refreshChats();
        return true;
      case 'link':
        await AsyncStorage.setItem(KEY, text);
        if (gen !== hydrateGen) return false;
        binding = step.binding;
        emitPhone('bound');
        forgetLink();
        emit({ type: 'catalog', folders: [] });
        replaceSocket();
        return true;
      default: {
        const _never: never = step;
        return _never;
      }
    }
  });
}

export function adoptTicket(raw: string): Promise<boolean> {
  return adopt(raw, 'scan');
}

export function connectLive(): void {
  const first = !started;
  started = true;
  authFailed = false;
  if (first) {
    void hydrate();
    return;
  }
  if (binding) openSocket();
}

export function resumeLive(): void {
  if (!started) return;
  authFailed = false;
  openSocket();
  refreshChats();
}

export function refreshChats(): void {
  if (!canSend() || !binding || !socket) return;
  const nonce = nextId('c');
  chatsWait = { nonce };
  const frame = encodeFrame({ op: 'projects', nonce });
  if (frame) writeFrame(socket, frame);
}

export function requestTranscript(session: SessionId): void {
  const route = routes.get(session);
  if (!route || route.resume === null || !canSend() || !socket) return;
  const nonce = nextId('t');
  const frame = encodeFrame({
    op: 'transcript',
    project: route.project,
    id: route.resume,
    provider: route.provider,
    nonce,
  });
  if (!frame) return;
  transcriptWait.set(nonce, session);
  writeFrame(socket, frame);
}

function tokenRejected(session: SessionId): boolean {
  if (!authFailed) return false;
  note(session, 'The mobile gate rejected the token.', { error: true, id: 'gate-auth' });
  return true;
}

export function sendTurn(session: SessionId, turn: Turn): Promise<void> {
  lastChat = session;
  if (!started) return Promise.resolve();
  if (tokenRejected(session)) return Promise.resolve();
  if (!binding) {
    note(session, 'Scan the code in Conn on your computer.', { error: true, id: 'gate-project' });
    return Promise.resolve();
  }
  const route = routeFor(session);
  if (!route) {
    note(session, 'That chat is not in this folder.', { error: true });
    return Promise.resolve();
  }
  const nonce = nextId('n');
  const frame = encodeFrame({
    op: 'send',
    chat: session,
    text: promptOf(turn),
    ...(route.project !== '' || !route.teammate ? { project: route.project } : {}),
    session: route.resume,
    provider: route.provider,
    nonce,
    ...(route.teammate ? { teammate: route.teammate } : {}),
    ...(route.resume === null && route.mode ? { mode: route.mode } : {}),
    ...(route.resume === null && route.model !== undefined ? { model: route.model } : {}),
    ...(turn.photos.length > 0
      ? { images: turn.photos.map(({ media, data }) => ({ media, data })) }
      : {}),
  });
  if (!frame) {
    note(session, 'That message is too big for the phone link. Remove a photo and send it again.', { error: true });
    return Promise.resolve();
  }
  inflight.set(session, { nonce, session, frame, attempts: 0, sentOnThisSocket: false });
  flush();
  return Promise.resolve();
}

export function decidePerm(session: SessionId, id: ItemId, choice: PermChoice): Promise<void> {
  lastChat = session;
  if (!started) return Promise.resolve();
  if (tokenRejected(session)) return Promise.resolve();
  let frame: MeasuredFrame | null;
  const wireChat = permWire.get(`${session}\0${id}`) ?? session;
  switch (choice.kind) {
    case 'verdict':
      frame = encodeFrame({ op: 'decide', chat: wireChat, id, decision: choice.verdict });
      break;
    case 'answers':
      frame = encodeFrame({ op: 'decide', chat: wireChat, id, decision: 'allow', input: choice.input });
      break;
    default: {
      const _never: never = choice;
      return _never;
    }
  }
  if (!frame) return Promise.resolve();
  decides.set(`${session}\0${id}`, { session, id, frame, sentOnThisSocket: false });
  flush();
  return Promise.resolve();
}
