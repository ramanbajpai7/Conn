import type { SessionId } from './chat';
import { loadConversations, localChat, onLink, onTeam, peekTeam, preferStart, request } from './conn-live';
import { EMPTY_EXTRAS, installExtrasSource, type Extras, type ExtrasSource, type ProjectFacts } from './extras';
import type { DoneRow, Need, NeedOption, Routine, Teammate, WorkingRow } from './model';

/* The extras source fed by the link: the computer's team view (the `team`
   push, docs/plans/phone/protocol.md) turned into what the screens read,
   and the ops behind a card's buttons. Installed at startup (App.tsx)
   unless the dev fixtures are on. */

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function rows(value: unknown): Rec[] {
  return Array.isArray(value) ? value.filter(isRec) : [];
}

// The chat a row is about, by the name this phone keeps for it.
function chatOf(row: Rec, provider = ''): SessionId | undefined {
  const chat = str(row.chat);
  return chat === '' ? undefined : localChat(chat, str(row.session), str(row.provider) || provider);
}

// What a card needs to be answered, beside what the screens draw.
type Ticket = { readonly answer?: string; readonly routine?: string };
let tickets = new Map<string, Ticket>();

// name -> value, per provider, for the chat box's model chip.
let modelValues: Record<string, Record<string, string>> = {};
let models: Record<string, string[]> = {};
let modes: string[] = [];
let modelsAsked = false;
let facts: Record<string, ProjectFacts> = {};
// Cards answered here, hidden until the computer's next view agrees.
const answered = new Set<string>();

let extras: Extras = EMPTY_EXTRAS;
const listeners = new Set<() => void>();

function teammateOf(row: Rec): Teammate | null {
  const id = str(row.id);
  if (id === '') return null;
  const state = row.state === 'working' || row.state === 'needs' || row.state === 'failed' ? row.state : 'idle';
  const chat = chatOf(row);
  return {
    id,
    name: str(row.name) || 'Teammate',
    role: str(row.role),
    color: str(row.color) || '#4f8cff',
    mark: str(row.mark) || 'ring',
    provider: str(row.provider) || 'claude',
    model: str(row.model),
    mode: str(row.mode),
    project: str(row.project),
    state,
    line: str(row.line) || str(row.role),
    at: num(row.at),
    ...(chat ? { chat } : {}),
  };
}

function needOf(row: Rec, provider: string): Need | null {
  const id = str(row.id);
  // A permission is answered through its chat (conn-live puts the card
  // there), so it is not listed twice.
  if (id === '' || isRec(row.decide)) return null;
  const kind = row.kind === 'routine' ? 'routine' : row.kind === 'question' ? 'question' : null;
  if (kind === null) return null;
  const options: NeedOption[] = rows(row.options)
    .filter((option) => str(option.label) !== '')
    .map((option) => ({ label: str(option.label), ...(str(option.detail) ? { detail: str(option.detail) } : {}) }));
  const teammate = str(row.teammate);
  const text = str(row.text);
  return {
    id,
    kind,
    chat: (chatOf(row, provider) ?? '') as SessionId,
    title: str(row.title),
    at: num(row.at),
    origin: 'extras',
    ...(teammate ? { teammate } : {}),
    ...(text ? { text } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(row.multi === true ? { multi: true } : {}),
    ...(row.other === true ? { other: true } : {}),
    ...(kind === 'routine' ? { routineState: row.state === 'waiting' ? 'waiting' as const : 'failed' as const } : {}),
  };
}

function routineOf(row: Rec): Routine | null {
  const id = str(row.id);
  if (id === '') return null;
  const last = isRec(row.last) ? row.last : null;
  const teammate = str(row.teammate);
  return {
    id,
    name: str(row.name) || 'Routine',
    nextAt: num(row.next),
    every: str(row.schedule),
    on: row.on !== false,
    going: row.going === true,
    ...(teammate ? { teammate } : {}),
    ...(last ? { last: { state: str(last.state) || 'done', at: num(last.at), line: str(last.line) } } : {}),
  };
}

function build(): Extras {
  const { team, support } = peekTeam();
  if (!team) return { ...EMPTY_EXTRAS, live: true, outdated: support === 'no', modes, models, facts };
  const teammates = rows(team.teammates).map(teammateOf).filter((t): t is Teammate => t !== null);
  const nextTickets = new Map<string, Ticket>();
  const needs: Need[] = [];
  const open = new Set<string>();
  for (const row of rows(team.needs)) {
    const need = needOf(row, teammates.find((t) => t.id === str(row.teammate))?.provider ?? '');
    if (!need) continue;
    open.add(need.id);
    nextTickets.set(need.id, {
      ...(isRec(row.answer) && str(row.answer.id) ? { answer: str(row.answer.id) } : {}),
      ...(str(row.routine) ? { routine: str(row.routine) } : {}),
    });
    if (!answered.has(need.id)) needs.push(need);
  }
  for (const id of answered) if (!open.has(id)) answered.delete(id);
  tickets = nextTickets;
  const working: WorkingRow[] = rows(team.working).map((row, i) => ({
    key: str(row.chat) || `w${i}`,
    chat: chatOf(row) ?? null,
    provider: str(row.provider) || 'claude',
    title: str(row.title) || 'Chat',
    step: str(row.step) || 'Working',
    at: num(row.at),
    ...(str(row.teammate) ? { teammate: str(row.teammate) } : {}),
  }));
  const done: DoneRow[] = rows(team.done).map((row, i) => {
    const mate = teammates.find((t) => t.id === str(row.teammate));
    const line = str(row.line);
    return {
      key: `d:${str(row.chat) || i}`,
      chat: chatOf(row, mate?.provider) ?? null,
      provider: mate?.provider ?? (str(row.chat).startsWith('h:') ? str(row.chat).split(':')[1] : 'claude'),
      title: str(row.title) || 'Chat',
      line: row.failed === true ? `Failed · ${line}` : line,
      at: num(row.at),
      ...(mate ? { teammate: mate.id } : {}),
    };
  });
  const merged: Record<string, ProjectFacts> = {};
  for (const row of rows(team.projects)) {
    const dir = str(row.dir);
    if (dir === '') continue;
    const branch = str(row.branch);
    merged[dir] = { ...(branch ? { branch } : {}), ...facts[dir] };
  }
  for (const [dir, known] of Object.entries(facts)) if (!merged[dir]) merged[dir] = known;
  return {
    live: true,
    teammates,
    needs,
    routines: rows(team.routines).map(routineOf).filter((r): r is Routine => r !== null),
    facts: merged,
    modes,
    models,
    working,
    done,
  };
}

function refresh(): void {
  extras = build();
  for (const cb of listeners) cb();
}

let modelsAt = 0;

// Asked once per connection, and again (not more than every ten seconds)
// while the computer has no list yet: it learns an agent's models from the
// agent's first session.
async function askModels(): Promise<void> {
  const empty = Object.keys(models).length === 0;
  if (modelsAsked && !(empty && Date.now() - modelsAt > 10_000)) return;
  modelsAsked = true;
  modelsAt = Date.now();
  const ack = await request('models');
  if (ack.ok !== true) {
    modelsAsked = false;
    return;
  }
  const names: Record<string, string[]> = {};
  const values: Record<string, Record<string, string>> = {};
  for (const row of rows(ack.models)) {
    const provider = str(row.provider);
    const name = str(row.name) || str(row.value);
    if (provider === '' || name === '' || typeof row.value !== 'string') continue;
    (names[provider] ??= []).push(name);
    (values[provider] ??= {})[name] = row.value;
  }
  models = names;
  modelValues = values;
  modes = Array.isArray(ack.modes) ? ack.modes.filter((mode): mode is string => typeof mode === 'string') : [];
  refresh();
}

// The computer answered: true when the thing is settled, by this phone or
// by someone before it.
function settled(ack: Rec): boolean {
  return ack.ok === true || ack.already === true || ack.gone === true;
}

const source: ExtrasSource = {
  read: () => extras,
  subscribe: (cb) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  },
  actions: {
    async answer(need, choice) {
      const ticket = tickets.get(need.id);
      let ack: Rec;
      if (need.kind === 'routine') {
        if (choice === 'run') {
          if (!ticket?.routine) return false;
          ack = await request('run', { routine: ticket.routine });
          // The failed run is put away once its routine is going again.
          if (ack.ok === true && need.id.startsWith('failed:')) void request('dismiss', { id: need.id });
        } else {
          ack = await request('dismiss', { id: need.id });
        }
      } else {
        if (!ticket?.answer) return false;
        ack = await request('answer', choice === '\0dismiss'
          ? { id: ticket.answer, dismissed: true }
          : choice.startsWith('\0other:')
            ? { id: ticket.answer, labels: [], other: choice.slice(7) }
            : { id: ticket.answer, labels: choice.split('\0') });
      }
      if (!settled(ack)) return false;
      answered.add(need.id);
      return true;
    },
    async runRoutine(id) {
      const ack = await request('run', { routine: id });
      return ack.ok === true;
    },
    prefer(chat, pick) {
      const provider = pick.provider;
      preferStart(chat, {
        ...(pick.mode ? { mode: pick.mode } : {}),
        ...(pick.model !== undefined ? { model: modelValues[provider]?.[pick.model] ?? pick.model } : {}),
      });
    },
    async loadFacts(dir) {
      const ack = await request('facts', { project: dir });
      if (ack.ok !== true) return;
      const branch = str(ack.branch);
      facts = {
        ...facts,
        [dir]: {
          ...(branch ? { branch } : {}),
          ...(ack.repo === true && num(ack.files) > 0 ? { changes: { added: num(ack.added), removed: num(ack.removed) } } : {}),
        },
      };
      refresh();
    },
    loadConversations,
  },
};

let started = false;

export function startLinkExtras(): void {
  if (started) return;
  started = true;
  installExtrasSource(source);
  onTeam(() => {
    if (peekTeam().support === 'yes') void askModels();
    refresh();
  });
  onLink((link) => {
    // Another connection: the model lists may have changed with it.
    if (!link.online) modelsAsked = false;
  });
  refresh();
}
