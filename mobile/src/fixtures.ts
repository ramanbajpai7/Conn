import type { Question } from '../../src/shared/ask-answers.js';
import { acceptLive, peekChatState, rewire, type Item, type ItemId, type LiveEvent, type SessionId } from './chat';
import { EMPTY_EXTRAS, installExtrasSource, type Extras, type ExtrasSource } from './extras';
import { fixtureLink, type Need, type Routine, type Teammate } from './model';

/* DEV ONLY. The prototype's sample data (docs/plans/phone/prototype), so
   every screen and animation can be seen before the desktop sends
   teammates, routines and the rest. Started from App.tsx only when
   __DEV__ and the web URL carries ?fixtures=1; a release build never runs
   it. It plays a pretend computer: the link is paired and online, the
   folders and chats arrive through the same live events the real link
   emits, and sends and answers get a scripted turn back.

   window.connFixtures.offline() drops and restores the link;
   window.connFixtures.load() replays the first load. */

type LiveItem = Exclude<Item, { kind: 'user' }>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const now = Date.now();
const ROOT = '/home/you/projects';
const TEAM_DIR = '/home/you/Conn';

const sid = (raw: string) => raw as SessionId;
const iid = (raw: string) => raw as ItemId;

const CHATS = {
  fleet: sid('h:claude:fleet'),
  scout: sid('h:claude:scout'),
  tally: sid('h:claude:tally'),
  press: sid('h:claude:press'),
  build: sid('h:claude:build'),
  s1: sid('h:claude:s1'),
  s2: sid('h:codex:s2'),
  s3: sid('h:claude:s3'),
  s4: sid('h:opencode:s4'),
  s5: sid('h:claude:s5'),
  s6: sid('h:codex:s6'),
};

const TEAM: Teammate[] = [
  { id: 'fleet', name: 'Fleetwise', role: 'Fleet planner', color: 'blue', mark: 'diamond', provider: 'claude', model: 'Opus 5.5', state: 'needs', line: 'Asks: Which Fleet feature should we build next?', at: now - 2 * MIN, chat: CHATS.fleet },
  { id: 'build', name: 'Builder', role: 'Writes the code', color: 'green', mark: 'stack', provider: 'claude', model: 'Opus 5.5', state: 'needs', line: 'Wants to run a migration', at: now - 5 * MIN, chat: CHATS.build },
  { id: 'scout', name: 'Scout', role: 'Researcher', color: 'violet', mark: 'ring', provider: 'claude', model: 'Sonnet 5', state: 'working', line: 'Reading 3 of 9 pages', at: now, chat: CHATS.scout },
  { id: 'press', name: 'Press', role: 'Writer', color: 'pink', mark: 'bars', provider: 'claude', model: 'Opus 5.5', state: 'working', line: 'Editing CHANGELOG.md', at: now, chat: CHATS.press },
  { id: 'tally', name: 'Tally', role: 'Reports', color: 'teal', mark: 'halfdisc', provider: 'claude', model: 'Sonnet 5', state: 'failed', line: 'Monday fuel report failed', at: now - 3 * HOUR, chat: CHATS.tally },
];

const ROUTINE_NEED: Need = {
  id: 'routine:fuel',
  kind: 'routine',
  teammate: 'tally',
  chat: CHATS.tally,
  title: 'Monday fuel report could not reach the sheet.',
  at: now - HOUR,
  origin: 'extras',
};

const at = (d: Date, h: number, m: number) => {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x.getTime();
};
const tomorrow = new Date(now + 24 * HOUR);

const ROUTINES: Routine[] = [
  { id: 'digest', name: 'Daily standup digest', teammate: 'tally', nextAt: now + 22 * MIN, every: 'every weekday 10:00', last: { state: 'done', at: now - 26 * HOUR, line: 'sent to you' } },
  { id: 'changelog', name: 'Draft the changelog', teammate: 'press', nextAt: now + 5 * HOUR, every: 'every Friday' },
  { id: 'clis', name: 'Check agent CLI releases', teammate: 'scout', nextAt: at(tomorrow, 9, 0), every: 'daily', last: { state: 'done', at: now - 6 * HOUR, line: '2 updates found' } },
  { id: 'fuel', name: 'Monday fuel report', teammate: 'tally', nextAt: now + 6 * 24 * HOUR, every: 'every Monday', last: { state: 'failed', at: now - HOUR, line: 'could not reach the sheet' } },
];

let extras: Extras = {
  ...EMPTY_EXTRAS,
  computer: { name: 'Studio Mac' },
  teammates: TEAM,
  needs: [ROUTINE_NEED],
  routines: ROUTINES,
  facts: { [`${ROOT}/shop`]: { branch: 'feat/coupons', changes: { added: 42, removed: 7 } }, [`${ROOT}/api`]: { branch: 'main' } },
  modes: ['Ask', 'Edit', 'Plan'],
  models: { claude: ['Opus 5.5', 'Sonnet 5'], codex: ['GPT-6.2-Sol'], opencode: ['Big Pickle'] },
  working: [
    { key: 'scout', chat: CHATS.scout, teammate: 'scout', provider: 'claude', title: 'Competitor pricing', step: 'Reading 3 of 9 pages', at: now },
    { key: 'press', chat: CHATS.press, teammate: 'press', provider: 'claude', title: 'Release notes 0.29', step: 'Editing CHANGELOG.md', at: now },
  ],
  done: [
    { key: 'd-build', chat: CHATS.build, teammate: 'build', provider: 'claude', title: 'Builder', line: 'Fixed the divider drag at full width', at: now - 12 * MIN },
    { key: 'd-scout', chat: CHATS.scout, teammate: 'scout', provider: 'claude', title: 'Scout', line: 'OpenRouter free models: 21 found', at: now - HOUR },
    { key: 'd-tally', chat: CHATS.tally, teammate: 'tally', provider: 'claude', title: 'Tally', line: 'Weekly cost report sent', at: now - 3 * HOUR },
  ],
};

const subs = new Set<() => void>();
function change(next: Partial<Extras>): void {
  extras = { ...extras, ...next };
  for (const cb of subs) cb();
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let n = 0;
const id = (p: string) => `${p}${++n}`;
const emit = (event: LiveEvent) => acceptLive(event);
const upsert = (session: SessionId, item: LiveItem) => emit({ type: 'upsert', session, item });

// A turn, start to end: thinking, steps counting up, the reply written out.
async function turn(session: SessionId, steps: [string, Record<string, unknown>][], text: string): Promise<void> {
  const started = Date.now();
  await wait(900);
  for (const [name, input] of steps) {
    const tool = id('tool');
    upsert(session, { id: iid(tool), kind: 'tool', parent: null, name, input, state: 'input-available' });
    await wait(700);
    upsert(session, { id: iid(tool), kind: 'tool', parent: null, name, input, state: 'output-available', output: 'ok' });
  }
  const reply = id('a');
  const words = text.split(' ');
  for (let i = 1; i <= words.length; i += 1) {
    upsert(session, { id: iid(reply), kind: 'assistant', parent: null, text: words.slice(0, i).join(' '), streaming: true });
    await wait(45);
  }
  upsert(session, { id: iid(reply), kind: 'assistant', parent: null, text });
  upsert(session, { id: iid(id('n')), kind: 'note', parent: null, text: `done in ${((Date.now() - started) / 1000).toFixed(1)}s`, ended: true });
}

const FLEET_Q: Question[] = [{
  question: 'Which Fleet feature should we build next?',
  header: 'I can start a plan for whichever you pick.',
  options: [{ label: 'Live map that survives a sleeping tab' }, { label: 'Driver chat' }, { label: 'Fuel reports' }],
  multiSelect: false,
}];

function permQuestions(session: SessionId, item: string, questions: Question[]): void {
  upsert(session, {
    id: iid(item),
    kind: 'perm',
    parent: null,
    tool: 'AskUserQuestion',
    title: questions[0].question,
    input: { questions },
    ask: { kind: 'questions', questions },
    forId: null,
  });
}

function permTool(session: SessionId, item: string, title: string, command: string): void {
  upsert(session, { id: iid(item), kind: 'perm', parent: null, tool: 'Bash', title, input: { command }, ask: { kind: 'tool' }, forId: null });
}

const u = (uuid: string, text: string) => ({ type: 'user', uuid, message: { content: [{ type: 'text', text }] } });
const a = (uuid: string, blocks: Record<string, unknown>[]) => ({ type: 'assistant', uuid, message: { content: blocks } });
const tu = (tid: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: tid, name, input });
const tr = (tid: string) => ({ type: 'user', uuid: `r-${tid}`, message: { content: [{ type: 'tool_result', tool_use_id: tid, content: 'ok' }] } });
const tx = (text: string) => ({ type: 'text', text });

const TRANSCRIPTS: Record<string, unknown[]> = {
  [CHATS.fleet]: [
    u('f1', "Look at last week's fleet tickets and tell me what to build next."),
    a('f2', [
      tu('ft1', 'Read', { file_path: 'tickets/2026-12-week-49.csv' }),
      tu('ft2', 'Grep', { pattern: '"tab sleeps"' }),
      tu('ft3', 'Read', { file_path: 'src/map/LiveLayer.tsx' }),
      tu('ft4', 'Bash', { command: 'rg -c "fuel_per_km" reports/' }),
      tu('ft5', 'Edit', { file_path: 'notes/fleet-themes.md', old_string: 'Themes: TBD', new_string: 'Themes: live map, driver chat, fuel reports' }),
    ]),
    tr('ft1'), tr('ft2'), tr('ft3'), tr('ft4'), tr('ft5'),
    a('f3', [tx('Three themes cover most of last week\'s tickets: dispatchers lose vehicles on the map when the tab sleeps, drivers want to message dispatch without calling, and finance asks for `fuel_per_km` by route every Monday.')]),
  ],
  [CHATS.build]: [
    u('b1', 'Add the coupons table and migrate staging.'),
    a('b2', [tu('bt1', 'Write', { file_path: 'app/Database/Migrations/2026-12-14-AddCoupons.php', content: 'class AddCoupons extends Migration\n{\n  public function up() { /* … */ }\n}' })]),
    tr('bt1'),
    a('b3', [tx('The migration is written. It needs to run on staging next.')]),
  ],
  [CHATS.s1]: [
    u('c1', 'The coupon box says SAVE10 is invalid when I type it in lowercase. Fix it and add a test.'),
    a('c2', [
      tu('ct1', 'Read', { file_path: 'src/cart.js' }),
      tu('ct2', 'Grep', { pattern: 'coupon' }),
      tu('ct3', 'Edit', { file_path: 'src/cart.js', old_string: 'const code = input.value;', new_string: 'const code = input.value.trim().toUpperCase();' }),
      tu('ct4', 'Write', { file_path: 'src/cart.test.js', content: "test('lowercase codes', () => {\n  expect(apply('save10')).toBe(10);\n});" }),
    ]),
    tr('ct1'), tr('ct2'), tr('ct3'), tr('ct4'),
    a('c3', [tx('The check compares the typed code to `SAVE10` exactly. I normalised it before the lookup:\n\n```js\nconst code = input.value.trim().toUpperCase();\nif (COUPONS[code]) apply(COUPONS[code]);\n```')]),
    { type: 'result' },
  ],
  [CHATS.s3]: [u('e1', 'Add free-shipping banner'), a('e2', [tx('Done. Ask a follow-up to carry on from here.')])],
};

const SCRIPTS: Record<string, { steps: [string, Record<string, unknown>][]; text: string }[]> = {
  default: [
    { steps: [['Edit', { file_path: 'src/map/socket.ts', old_string: 'socket.open()', new_string: 'socket.open();\nheartbeat(socket, 15_000);' }], ['Bash', { command: 'npm test -- map' }]], text: 'Done. The heartbeat is in and the 14 map tests pass.' },
    { steps: [['Read', { file_path: 'src/map/socket.ts' }]], text: 'It is 142 lines now, under the 200 you asked for.' },
  ],
};
let scriptAt = 0;

function catalog(): void {
  const chat = (cid: SessionId, title: string, ago: number, extra: Record<string, unknown> = {}) => {
    const [, provider, resume] = cid.split(':');
    return { id: cid, title, at: now - ago, provider, resume, ...extra };
  };
  emit({
    type: 'catalog',
    folders: [
      {
        dir: `${ROOT}/shop`,
        name: 'shop',
        chats: [
          chat(CHATS.s1, 'Coupon field rejects lowercase codes', 0, { state: 'waiting' }),
          chat(CHATS.s2, 'Cart total rounding', 0, { state: 'working' }),
          chat(CHATS.s3, 'Add free-shipping banner', 2 * HOUR),
          chat(CHATS.s4, 'Why is the build 4 MB?', 26 * HOUR),
        ],
        done: [chat(CHATS.s5, 'Rename SAVE10 to WELCOME10', 3 * 24 * HOUR), chat(CHATS.s6, 'Bump the server to Node 24', 4 * 24 * HOUR)],
      },
      { dir: `${ROOT}/api`, name: 'api', chats: Array.from({ length: 9 }, (_, i) => chat(sid(`h:claude:api${i}`), `API chat ${i + 1}`, (i + 1) * 5 * HOUR)), done: [] },
      { dir: `${ROOT}/site`, name: 'site', chats: [chat(sid('h:claude:site1'), 'Pricing page copy', 30 * HOUR), chat(sid('h:claude:site2'), 'Fix the footer links', 50 * HOUR)], done: [] },
      {
        dir: TEAM_DIR,
        name: 'Conn',
        chats: [
          chat(CHATS.fleet, 'Fleet tickets', 2 * MIN),
          chat(CHATS.build, 'Coupons table', 5 * MIN),
          chat(CHATS.scout, 'Competitor pricing', 0, { state: 'working' }),
          chat(CHATS.press, 'Release notes 0.29', 0, { state: 'working' }),
          chat(CHATS.tally, 'Fuel report', 3 * HOUR),
        ],
        done: [],
      },
    ],
  });
  // Cards waiting on you, as the link sends them.
  permQuestions(CHATS.fleet, 'q-fleet', FLEET_Q);
  permTool(CHATS.build, 'p-build', 'Run the migration on the staging database?', 'php spark migrate --env=staging');
  permTool(CHATS.s1, 'p-s1', 'Run the tests?', 'npm test -- cart');
}

const source: ExtrasSource = {
  read: () => extras,
  subscribe: (cb) => {
    subs.add(cb);
    return () => subs.delete(cb);
  },
  actions: {
    answer: async (need, choice) => {
      await wait(300);
      change({ needs: extras.needs.filter((x) => x.id !== need.id) });
      if (need.kind === 'routine' && choice === 'run') {
        change({ teammates: extras.teammates.map((t) => (t.id === 'tally' ? { ...t, state: 'working', line: 'Running Monday fuel report' } : t)) });
      }
      return true;
    },
    runRoutine: async () => {
      await wait(300);
      return true;
    },
    stop: async (chat) => {
      upsert(chat, { id: iid(id('n')), kind: 'note', parent: null, text: 'stopped', ended: true });
      return true;
    },
  },
};

async function load(): Promise<void> {
  fixtureLink({ online: true });
  await wait(1400);
  catalog();
}

async function offline(): Promise<void> {
  fixtureLink({ online: false, reason: 'Reconnecting to Conn…' });
  await wait(2400);
  fixtureLink({ online: true, back: true });
  await wait(1400);
  fixtureLink({ online: true });
}

export function startFixtures(): void {
  installExtrasSource(source);
  rewire({
    sendTurn: async (session) => {
      await wait(800);
      emit({ type: 'sent', session, ok: true });
      const script = SCRIPTS.default[scriptAt++ % SCRIPTS.default.length];
      void turn(session, script.steps, script.text);
    },
    decidePerm: async (session, item, choice) => {
      if (choice.kind === 'verdict' && choice.verdict === 'deny') return;
      if (String(item) === 'q-fleet') {
        void turn(session, [['Read', { file_path: 'src/map/LiveLayer.tsx' }], ['Grep', { pattern: 'visibilitychange' }], ['Write', { file_path: 'plans/live-map.md', content: '1. Heartbeat\n2. Replay missed positions\n3. Catching-up chip' }]],
          'Good. I wrote a three-step plan: keep the socket alive with a heartbeat, replay missed positions when the tab wakes, and show a "catching up" chip while it does. Want me to start on the heartbeat?');
        return;
      }
      const tests = String(item) === 'p-s1';
      void turn(session, [['Bash', { command: tests ? 'npm test -- cart' : 'php spark migrate --env=staging' }]],
        tests ? 'All 9 cart tests pass, including the new one for lowercase codes. Nothing is committed yet.' : 'Staging is migrated: the coupons table is there with 0 rows.');
    },
    requestTranscript: (session) => {
      const messages = TRANSCRIPTS[session] ?? [u(`x-${session}`, 'What changed here?'), a(`y-${session}`, [tx('Nothing new since yesterday.')])];
      void wait(600).then(() => emit({ type: 'transcript', session, messages }));
    },
    refreshChats: () => undefined,
    routeNewChat: () => undefined,
  });
  // The working chats keep working: each is part way through a step.
  void load().then(() => {
    const busy: [SessionId, string, Record<string, unknown>][] = [
      [CHATS.s2, 'Edit', { file_path: 'src/cart.js' }],
      [CHATS.scout, 'WebFetch', { url: 'https://example.com/pricing' }],
      [CHATS.press, 'Edit', { file_path: 'CHANGELOG.md' }],
    ];
    for (const [session, name, input] of busy) {
      upsert(session, { id: iid(id('tool')), kind: 'tool', parent: null, name, input, state: 'input-available' });
    }
  });
  const g = globalThis as unknown as { connFixtures?: object };
  g.connFixtures = { offline, load, state: peekChatState };
}
