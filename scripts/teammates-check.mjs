/* The team file, in plain node against the real modules on a throwaway HOME.

   What a person's saved teammates rely on: a create, an edit and a removal
   land on disk; a missing or corrupt file is an empty team rather than an
   error; a save never leaves a half-written file behind; two teammates can
   never share a name, whatever its case; a chat's teammate tag is checked
   like every other per-session fact. Also the shared rules both sides use:
   initials, avatar contrast, and the instructions preamble an ACP agent gets. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-teammates-'));
process.env.HOME = home;
process.env.USERPROFILE = home;

const fresh = (mod) => {
  for (const key of Object.keys(require.cache)) if (key.startsWith(path.join(ROOT, 'src'))) delete require.cache[key];
  return require(path.join(ROOT, 'src', mod));
};

let passed = 0;
const failures = [];
const check = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const DIR = '/tmp/conn-teammates-project';
const onDisk = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// ------------------------------------------------------------------ store

check('file-sits-beside-settings', () => {
  const { FILE } = fresh('main/teammates.js');
  const settings = fresh('main/settings.js');
  assert.equal(path.dirname(FILE), path.dirname(settings.FILE));
  assert.equal(path.basename(FILE), 'teammates.json');
});

check('missing-file-is-an-empty-team', () => {
  const { Teammates } = fresh('main/teammates.js');
  assert.deepEqual(new Teammates(path.join(home, 'nope', 'teammates.json')).list(), []);
});

check('create-update-remove-round-trip', () => {
  const { Teammates, FILE } = fresh('main/teammates.js');
  const team = new Teammates();
  const seen = [];
  team.on('changed', (list) => seen.push(list.length));
  const ada = team.create({ name: '  Ada  ', provider: 'claude', model: 'opus', mode: 'auto', dir: DIR, instructions: 'Be terse.' });
  assert.match(ada.id, /^tm_[a-z0-9]+$/);
  assert.equal(ada.name, 'Ada', 'the name is trimmed');
  assert.equal(ada.mode, 'auto');
  assert.equal(ada.dir, DIR);
  assert.ok(ada.createdAt > 0);
  assert.ok(ada.color, 'a hue is chosen when none is given');
  const bob = team.create({ name: 'Bob Stone', dir: DIR });
  assert.notEqual(bob.color, ada.color, 'the second teammate gets a hue nobody has');
  assert.equal(bob.provider, 'claude');
  assert.equal(bob.mode, 'ask');

  const renamed = team.update(ada.id, { name: 'Ada L', instructions: '' });
  assert.equal(renamed.name, 'Ada L');
  assert.equal(renamed.dir, DIR, 'fields not sent keep their value');
  assert.equal(renamed.instructions, '');
  assert.equal(renamed.createdAt, ada.createdAt);

  const reread = new Teammates();
  assert.deepEqual(reread.list().map((t) => t.name), ['Ada L', 'Bob Stone'], 'what was saved is what a restart reads');

  assert.equal(team.remove(bob.id), true);
  assert.equal(team.remove(bob.id), false, 'a second removal says there was nothing');
  assert.deepEqual(onDisk(FILE).teammates.map((t) => t.name), ['Ada L']);
  assert.deepEqual(seen, [1, 2, 2, 1], 'every save is announced with the whole list');
  fs.rmSync(FILE);
});

check('names-are-unique-whatever-the-case', () => {
  const { Teammates, Refusal, FILE } = fresh('main/teammates.js');
  const team = new Teammates();
  const ada = team.create({ name: 'Ada', dir: DIR });
  assert.throws(() => team.create({ name: 'ADA', dir: DIR }), (e) => e instanceof Refusal && /already on your team/.test(e.fields.name));
  assert.throws(() => team.create({ name: ' ada ', dir: DIR }), Refusal);
  const bob = team.create({ name: 'Bob', dir: DIR });
  assert.throws(() => team.update(bob.id, { name: 'aDa' }), Refusal, 'an edit cannot take a name either');
  assert.equal(team.update(ada.id, { name: 'ada' }).name, 'ada', 'a teammate may change the case of its own name');
  assert.equal(team.list().length, 2);
  fs.rmSync(FILE);
});

check('name-and-folder-are-required', () => {
  const { Teammates, Refusal } = fresh('main/teammates.js');
  const team = new Teammates();
  assert.throws(() => team.create({ name: '   ', dir: DIR }), (e) => e instanceof Refusal && !!e.fields.name);
  assert.throws(() => team.create({ name: 'Cy' }), (e) => e instanceof Refusal && !!e.fields.dir);
  assert.throws(() => team.create({}), (e) => !!(e.fields.name && e.fields.dir), 'both are said at once');
  assert.throws(() => team.update('tm_missing00', { name: 'x' }), Refusal);
  assert.deepEqual(team.list(), []);
});

check('corrupt-file-falls-back-to-an-empty-team', () => {
  const { Teammates, FILE } = fresh('main/teammates.js');
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, '{"teammates": [ {"id": "tm_abcdef12", "na');
  assert.deepEqual(new Teammates().list(), []);
  fs.writeFileSync(FILE, 'null');
  assert.deepEqual(new Teammates().list(), []);
  // An entry that cannot be a teammate goes; the rest stay.
  fs.writeFileSync(FILE, JSON.stringify({ teammates: [
    { id: 'tm_abcdef12', name: 'Kept', dir: DIR, color: 'not-a-hue', mode: 'yolo' },
    { id: 'tm_abcdef12', name: 'Duplicate id', dir: DIR },
    { id: '../evil', name: 'Bad id', dir: DIR },
    { id: 'tm_abcdef34', name: 'No folder' },
    'junk',
  ] }));
  const list = new Teammates().list();
  assert.deepEqual(list.map((t) => t.name), ['Kept']);
  const { colorOf, MARKS } = fresh('shared/teammate.js');
  assert.equal(list[0].color, colorOf('not-a-hue', 'tm_abcdef12'), 'an unknown hue is the one its id hashes to');
  assert.ok(MARKS.includes(list[0].mark), 'a missing mark is one of the twelve');
  assert.equal(list[0].mode, 'ask', 'an unknown mode is ask');
  fs.rmSync(FILE);
});

check('writes-are-atomic', () => {
  const { Teammates, FILE } = fresh('main/teammates.js');
  const team = new Teammates();
  const renames = [];
  const real = fs.renameSync;
  fs.renameSync = (from, to) => { renames.push([from, to]); return real(from, to); };
  try {
    team.create({ name: 'Dee', dir: DIR });
  } finally {
    fs.renameSync = real;
  }
  assert.equal(renames.length, 1, 'the save is one rename');
  assert.equal(renames[0][1], FILE);
  assert.equal(path.dirname(renames[0][0]), path.dirname(FILE), 'the temp file is on the same filesystem');
  assert.notEqual(renames[0][0], FILE);
  assert.ok(!fs.existsSync(renames[0][0]), 'no temp file is left');
  assert.deepEqual(fs.readdirSync(path.dirname(FILE)).filter((f) => f.endsWith('.tmp')), []);

  // A save that fails partway leaves the last good file, not half of one.
  const before = fs.readFileSync(FILE, 'utf8');
  const write = fs.writeFileSync;
  let announced = 0;
  team.on('changed', () => { announced += 1; });
  fs.writeFileSync = (file, data) => { write(file, String(data).slice(0, 10)); throw new Error('disk full'); };
  try {
    assert.throws(() => team.create({ name: 'Eve', dir: DIR }), /Could not save your team: disk full/, 'a failed save is an error, not a success');
    assert.throws(() => team.remove(team.list()[0].id), /disk full/);
  } finally {
    fs.writeFileSync = write;
  }
  assert.equal(fs.readFileSync(FILE, 'utf8'), before);
  assert.deepEqual(team.list().map((t) => t.name), ['Dee'], 'memory keeps what is on disk, not what failed to save');
  assert.equal(announced, 0, 'nothing is announced for a save that failed');
  assert.deepEqual(fs.readdirSync(path.dirname(FILE)).filter((f) => f.endsWith('.tmp')), [], 'the failed temp file is cleaned up');
  fs.rmSync(FILE);
});

check('a corrupt file is kept aside before the first save', () => {
  const { Teammates, FILE } = fresh('main/teammates.js');
  const junk = '{"teammates": [ {"id": "tm_abcdef12", "na';
  fs.writeFileSync(FILE, junk);
  const team = new Teammates();
  assert.deepEqual(team.list(), []);
  assert.ok(fs.existsSync(FILE), 'reading alone moves nothing');
  team.create({ name: 'Fay', dir: DIR });
  const aside = fs.readdirSync(path.dirname(FILE)).filter((f) => f.startsWith('teammates.json.corrupt-'));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(FILE), aside[0]), 'utf8'), junk, 'the unreadable file is kept as it was');
  assert.deepEqual(onDisk(FILE).teammates.map((t) => t.name), ['Fay']);
  team.create({ name: 'Gus', dir: DIR });
  assert.equal(fs.readdirSync(path.dirname(FILE)).filter((f) => f.startsWith('teammates.json.corrupt-')).length, 1, 'only once');
  for (const f of fs.readdirSync(path.dirname(FILE)).filter((x) => x.startsWith('teammates.json'))) fs.rmSync(path.join(path.dirname(FILE), f));
});

check('what main will not take from the window', () => {
  const shared = fresh('shared/teammate.js');
  const { Teammates, Refusal } = fresh('main/teammates.js');
  const team = new Teammates();
  assert.throws(() => team.create({ name: 'Odd', dir: 'relative/../nowhere' }), (e) => e instanceof Refusal && /full path/.test(e.fields.dir));
  assert.throws(() => team.create({ name: 'Odd', dir: DIR, provider: 'not-an-agent' }), (e) => e instanceof Refusal && !!e.fields.provider);
  const long = 'x'.repeat(shared.NAME_MAX + 1);
  assert.throws(() => team.create({ name: long, dir: DIR }), (e) => e instanceof Refusal && /Keep the name to/.test(e.fields.name), 'a long name is refused, not cut');
  // One unit everywhere: characters. Fifty emoji are 100 UTF-16 units; they
  // used to pass the check and be cut to 32, sometimes half a pair.
  assert.throws(() => team.create({ name: '😀'.repeat(shared.NAME_MAX + 1), dir: DIR }), (e) => e instanceof Refusal && /Keep the name to/.test(e.fields.name));
  const emoji = team.create({ name: '😀'.repeat(50), dir: DIR });
  assert.equal(emoji.name, '😀'.repeat(50), 'a name within the limit in characters is kept whole');
  assert.equal(team.create({ name: '😀'.repeat(shared.NAME_MAX), dir: DIR }).name, '😀'.repeat(shared.NAME_MAX), 'the limit itself, in emoji');
  const read = shared.normalize({ id: 'tm_abcdef99', name: '😀'.repeat(shared.NAME_MAX + 7), dir: DIR });
  assert.equal(Array.from(read.name).length, shared.NAME_MAX, 'a hand-edited long name is cut to the limit in characters');
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?:[^\ud800-\udbff]|^)[\udc00-\udfff]/.test(read.name), 'and never in the middle of one');
  assert.equal(shared.clip('a😀b', 2), 'a😀');
  assert.equal(team.create({ name: 'Bartholomew Maximilian Featherstonehaugh-Smythe', dir: DIR }).name.length, 47);
  assert.deepEqual(shared.AGENTS.slice().sort(), require(path.join(ROOT, 'src/main/providers/index.js')).PROVIDER_IDS.slice().sort(), 'the shared list of agents is main\'s');
  fs.rmSync(fresh('main/teammates.js').FILE);
});

// ------------------------------------------------------------------- tags

check('chat-tags-are-checked-and-forgotten-with-their-teammate', () => {
  const tags = fresh('main/chat-teammates.js');
  const S1 = '11111111-1111-4111-8111-111111111111';
  const S2 = 'ses_opencode_abcdef';
  assert.equal(path.basename(tags.FILE), 'chat-teammates.json');
  assert.deepEqual(tags.set(S1, { teammate: 'tm_abcdef12', reply: '  Done.\n\nAll   green. ', at: 5, dir: DIR }), { teammate: 'tm_abcdef12', reply: 'Done. All green.', dir: DIR, at: 5 });
  assert.equal(tags.set(S1, { teammate: 'tm_abcdef12', dir: 'not/absolute' }).dir, undefined, 'a folder must be a full path');
  tags.set(S2, { teammate: 'tm_abcdef12' });
  assert.throws(() => tags.set(S1, { teammate: '../x' }), /not a teammate/);
  assert.equal(tags.set(S1, { teammate: 'tm_abcdef12', reply: 'x'.repeat(500) }).reply.length, tags.REPLY_MAX);
  fs.writeFileSync(tags.FILE, JSON.stringify({ [S1]: { teammate: 'tm_abcdef12' }, [S2]: { teammate: 7 }, short: { teammate: 'tm_abcdef12' } }));
  const reread = fresh('main/chat-teammates.js');
  assert.deepEqual(Object.keys(reread.all()), [S1], 'bad entries are dropped on read');
  reread.set(S2, { teammate: 'tm_other000' });
  assert.equal(reread.forgetTeammate('tm_abcdef12'), 1);
  assert.deepEqual(Object.keys(reread.all()), [S2]);
});

// ----------------------------------------------------------- shared rules

const shared = fresh('shared/teammate.js');

check('initials-are-one-or-two-letters', () => {
  assert.equal(shared.initials('Ada'), 'A');
  assert.equal(shared.initials('ada lovelace'), 'AL');
  assert.equal(shared.initials('  Grace  Brewster Hopper '), 'GH');
  assert.equal(shared.initials('Émile'), 'É');
  assert.equal(shared.initials('🦊 Fox'), 'F', 'an emoji draws as an empty box on the avatar, so it is skipped');
  assert.equal(shared.initials('🇯🇵 Kenji'), 'K', 'so is a flag');
  assert.equal(shared.initials('🚀'), '?');
  assert.equal(shared.initials('e\u0301mile zola'), 'ÉZ', 'a letter and its accent mark are one');
  assert.equal(shared.initials('李小龙'), '李');
  assert.equal(shared.initials(''), '?');
});

// WCAG relative luminance, so the hues are held to what they claim.
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

check('avatar-colours-and-marks', () => {
  assert.equal(shared.COLORS.length, 12);
  assert.equal(new Set(shared.COLORS.map((c) => c.id)).size, 12);
  assert.equal(new Set(shared.MARKS).size, 12);
  for (const c of shared.COLORS) {
    // A tile is a control-sized graphic, so it is held to the 3:1 non-text
    // contrast against the dark window ground.
    assert.ok(contrast(c.hex, '#0b0b0c') >= 3, `${c.id} disappears on the dark ground`);
  }
  // The old round-avatar hues land on a near neighbour rather than a random one.
  assert.equal(shared.colorOf('rose', 'tm_x'), 'red');
  assert.equal(shared.colorOf('emerald', 'tm_x'), 'green');
  assert.equal(shared.colorOf('slate', 'tm_x'), 'graphite');
  // Orange left the twelve (it read as the brand); a saved orange takes olive,
  // the colour in its slot, and nothing in the twelve sits near the brand.
  assert.equal(shared.colorOf('orange', 'tm_x'), 'olive');
  const hue = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (!d) return null;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  for (const c of shared.COLORS) {
    const h = hue(c.hex);
    // The brand is #ff5a1f, hue 16; red (358) and amber (40) are its nearest,
    // and the old orange (24) was the one too close.
    assert.ok(h === null || Math.min(Math.abs(h - 16), 360 - Math.abs(h - 16)) >= 15, `${c.id} reads as the brand`);
  }
  // A teammate saved before colours and marks existed gets the same ones on
  // every read.
  const old = { id: 'tm_abcdef99', name: 'Old', dir: DIR };
  const a = shared.normalize(old);
  const b = shared.normalize({ ...old });
  assert.equal(a.color, b.color);
  assert.equal(a.mark, b.mark);
  assert.equal(a.pinned, false);
  assert.equal(a.role, '');
  assert.equal(shared.normalize({ ...old, mark: 'initials' }).mark, 'initials');
  assert.equal(shared.normalize({ ...old, mark: 'blob' }).mark, a.mark);
});

check('problems-say-what-is-wrong-by-field', () => {
  assert.equal(shared.problems({ name: 'Ada', dir: DIR }, []), null);
  assert.deepEqual(Object.keys(shared.problems({ name: '', dir: '' }, [])), ['name', 'dir']);
  assert.match(shared.problems({ name: 'ada', dir: DIR }, [{ name: 'Ada' }]).name, /already on your team/);
  assert.ok(shared.problems({ name: 'Ada', dir: DIR, role: 'x'.repeat(40) }, []).role);
});

check('instructions-preamble-round-trips-and-titles-skip-it', () => {
  const sent = shared.withInstructions('fix the login bug', '  Be terse.\nRun the tests.  ');
  assert.ok(sent.startsWith(shared.INSTRUCTIONS_OPEN));
  assert.deepEqual(shared.splitInstructions(sent), { instructions: 'Be terse.\nRun the tests.', text: 'fix the login bug' });
  assert.equal(shared.withInstructions('hi', '   '), 'hi', 'no instructions, no preamble');
  for (const told of ['a </conn-instructions> b', 'x &lt;/conn-y', 'z &amp;lt;/conn- q', '</conn-</conn-']) {
    assert.deepEqual(shared.splitInstructions(shared.withInstructions('typed', told)), { instructions: told, text: 'typed' }, `instructions holding ${told} come back whole`);
  }
  assert.deepEqual(shared.splitInstructions('plain message'), { instructions: '', text: 'plain message' });
  assert.deepEqual(shared.splitInstructions(`${shared.INSTRUCTIONS_OPEN} cut off`), { instructions: '', text: `${shared.INSTRUCTIONS_OPEN} cut off` });
  // The title split lives with the ACP agents, which are the only ones sent
  // the block; see providers/acp-history.js.
});

check('export drops the block only from a message an ACP agent was sent', () => {
  const { toMarkdown } = fresh('main/chat-export.js');
  const t = fresh('shared/teammate.js');
  const said = (text) => ({ type: 'user', message: { role: 'user', content: text } });
  const acp = said(t.withInstructions('hello there', 'Answer in one line.'));
  const typed = said('<conn-instructions>x</conn-instructions> hi');
  const md = toMarkdown({ title: 't', messages: [acp, typed], instructionsIn: (m) => m === acp });
  assert.ok(md.includes('hello there') && !md.includes('Answer in one line.'), 'the ACP preamble is left out');
  assert.ok(md.includes('<conn-instructions>x</conn-instructions> hi'), 'a Claude message that looks like one is kept as typed');
  const plain = toMarkdown({ title: 't', messages: [typed] });
  assert.ok(plain.includes('x</conn-instructions> hi'), 'by default nothing is split');
});

check('only-claude-and-codex-take-instructions-natively', () => {
  assert.deepEqual(['claude', 'codex', 'cursor', 'grok', 'opencode', 'copilot'].filter(shared.takesInstructions), ['claude', 'codex']);
});

// A failed read of the team is not an empty team. Taken as one, the window
// would turn every open teammate chat into a plain one.
{
  await import('./renderer-esm.mjs');
  let calls = 0;
  let pushed = null;
  globalThis.window = {
    conn: {
      teammates: {
        list: () => { calls += 1; return calls === 1 ? Promise.reject(new Error('ipc down')) : Promise.resolve([{ id: 'tm_abcdef12', name: 'Ada' }]); },
        onChange: (fn) => { pushed = fn; },
      },
      agent: { models: () => Promise.resolve({ models: [] }) },
    },
  };
  const store = await import('../src/renderer/ui/shell/teammates-store.js');
  store.loadTeammates();
  await new Promise((r) => setTimeout(r, 50));
  check('a failed read leaves the team unloaded', () => {
    assert.equal(store.teammatesState().loaded, false);
    assert.deepEqual(store.teammatesState().list, []);
  });
  await new Promise((r) => setTimeout(r, 700));
  check('and is asked again until it loads', () => {
    assert.equal(calls, 2);
    assert.equal(store.teammatesState().loaded, true);
    assert.equal(store.teammateById('tm_abcdef12')?.name, 'Ada');
  });
  check('a list pushed by main lands either way, and junk does not', () => {
    pushed([{ id: 'tm_abcdef34', name: 'Bob' }]);
    assert.equal(store.teammateById('tm_abcdef34')?.name, 'Bob');
    pushed(null);
    assert.equal(store.teammateById('tm_abcdef34')?.name, 'Bob');
  });
}

fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
