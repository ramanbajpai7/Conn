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
  assert.equal(list[0].color, 'blue', 'an unknown hue is the first one');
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
  fs.writeFileSync = (file, data) => { write(file, String(data).slice(0, 10)); throw new Error('disk full'); };
  try {
    team.create({ name: 'Eve', dir: DIR });
  } finally {
    fs.writeFileSync = write;
  }
  assert.equal(fs.readFileSync(FILE, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(FILE)).filter((f) => f.endsWith('.tmp')), [], 'the failed temp file is cleaned up');
  fs.rmSync(FILE);
});

// ------------------------------------------------------------------- tags

check('chat-tags-are-checked-and-forgotten-with-their-teammate', () => {
  const tags = fresh('main/chat-teammates.js');
  const S1 = '11111111-1111-4111-8111-111111111111';
  const S2 = 'ses_opencode_abcdef';
  assert.equal(path.basename(tags.FILE), 'chat-teammates.json');
  assert.deepEqual(tags.set(S1, { teammate: 'tm_abcdef12', reply: '  Done.\n\nAll   green. ', at: 5 }), { teammate: 'tm_abcdef12', reply: 'Done. All green.', at: 5 });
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
  assert.equal(shared.initials('🦊 Fox'), '🦊F');
  assert.equal(shared.initials(''), '?');
});

// WCAG relative luminance, so the hues are held to what they claim.
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

check('avatar-hues-read-with-white-initials', () => {
  assert.equal(shared.COLORS.length, 8);
  assert.equal(new Set(shared.COLORS.map((c) => c.id)).size, 8);
  for (const c of shared.COLORS) {
    assert.ok(contrast(c.hex, '#ffffff') >= 4.5, `${c.id} ${c.hex} is ${contrast(c.hex, '#ffffff').toFixed(2)}:1 against white`);
    // Against the dark rail the circle itself has to stand out from the page.
    assert.ok(contrast(c.hex, '#09090b') >= 1.8, `${c.id} disappears on a dark rail`);
  }
});

check('problems-say-what-is-wrong-by-field', () => {
  assert.equal(shared.problems({ name: 'Ada', dir: DIR }, []), null);
  assert.deepEqual(Object.keys(shared.problems({ name: '', dir: '' }, [])), ['name', 'dir']);
  assert.match(shared.problems({ name: 'ada', dir: DIR }, [{ name: 'Ada' }]).name, /already on your team/);
});

check('instructions-preamble-round-trips-and-titles-skip-it', () => {
  const sent = shared.withInstructions('fix the login bug', '  Be terse.\nRun the tests.  ');
  assert.ok(sent.startsWith(shared.INSTRUCTIONS_OPEN));
  assert.deepEqual(shared.splitInstructions(sent), { instructions: 'Be terse.\nRun the tests.', text: 'fix the login bug' });
  assert.equal(shared.withInstructions('hi', '   '), 'hi', 'no instructions, no preamble');
  assert.deepEqual(shared.splitInstructions('plain message'), { instructions: '', text: 'plain message' });
  assert.deepEqual(shared.splitInstructions(`${shared.INSTRUCTIONS_OPEN} cut off`), { instructions: '', text: `${shared.INSTRUCTIONS_OPEN} cut off` });
  const { chatTitle } = fresh('shared/chat-title.js');
  assert.equal(chatTitle(sent), 'fix the login bug');
});

check('only-claude-and-codex-take-instructions-natively', () => {
  assert.deepEqual(['claude', 'codex', 'cursor', 'grok', 'opencode', 'copilot'].filter(shared.takesInstructions), ['claude', 'codex']);
});

fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
