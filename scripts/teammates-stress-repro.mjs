/* Teammates and the messenger look, in the real app.

   Makes a teammate through the editor (and is refused a blank name and a name
   already taken), talks to it, and checks what a person sees: the teammate
   first in the rail with its face, last reply and time, and its chat kept out
   of the Projects list; the centred pill over the chat; the turn's working
   folded into one line that opens into the rows and shuts again; the box
   addressed to the teammate; "<name>'s computer" over the right column with
   the strip's height and the preview's box unchanged. Two more teammates are
   left working and waiting on a permission, so the rail shows all three
   states. A teammate on an ACP agent gets its instructions ahead of the first
   message only, drawn folded; a Claude one gets them on the session. Deleting
   a teammate puts its chats back under their folder. Then the same screens in
   the dark theme.

   (stress variant) Booted through handoff-harness.mjs on Xvfb: HOME and CONN_CWD in a
   conn-verify-* folder, copilot, cursor-agent, grok and opencode as
   stub-acp-agent.mjs, claude and codex pointed at local stand-ins, and every
   connection leaving the machine reported. Needs a built renderer (`npx vite
   build`). Screenshots go to $CONN_TEAMMATES_SHOTS, or a folder in the temp
   dir. */
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { drive, watchNet, providerAddresses, cleanupShims, STUB_LOG } from './handoff-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CONN_TEAMMATES_SHOTS || path.join(os.tmpdir(), 'conn-teammates');
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failures.push(name);
};

// The stand-ins claude and codex talk to, in a throwaway HOME of their own.
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)/.test(k)) delete process.env[k];
const side = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-verify-standins-'));
fs.mkdirSync(path.join(side, 'home'));
const standIns = [];
const serve = (args, re) => new Promise((done, fail) => {
  const log = path.join(side, `${path.basename(args[0])}.log`);
  const child = childProcess.spawn(process.execPath, args, { stdio: ['ignore', fs.openSync(log, 'w'), 'inherit'], env: { ...process.env, HOME: path.join(side, 'home') } });
  standIns.push(child);
  const t = setInterval(() => { const m = re.exec(fs.readFileSync(log, 'utf8')); if (m) { clearInterval(t); done(Number(m[1])); } }, 100);
  setTimeout(() => { clearInterval(t); fail(new Error(`${args[0]} never listened`)); }, 10000);
});
const claudePort = await serve([path.join(ROOT, '.claude/skills/verify/claude-api.mjs'), side], /listening (\d+)/);
const codexPort = await serve([path.join(ROOT, 'scripts/fake-responses-api.mjs'), path.join(side, 'codex.jsonl')], /port (\d+)/);
Object.assign(process.env, { ANTHROPIC_BASE_URL: `http://127.0.0.1:${claudePort}`, ANTHROPIC_API_KEY: 'sk-ant-conn-verify', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
const guarded = childProcess.spawn;
childProcess.spawn = function withCodexConfig(cmd, args, opts) {
  const home = opts?.env?.HOME;
  if (/xvfb-run/.test(String(cmd)) && home) {
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(home, '.codex/config.toml'), [
      'model_provider = "fake"', '', '[model_providers.fake]', 'name = "fake"', `base_url = "http://127.0.0.1:${codexPort}/v1"`,
      'wire_api = "responses"', 'request_max_retries = 0', 'stream_max_retries = 0', '', '[features]', 'plugins = false', '',
    ].join('\n'));
  }
  return guarded.call(this, cmd, args, opts);
};
syncBuiltinESMExports();

const { boot, stop, evaluate, click, key, type, shot, bounds } = drive;
fs.mkdirSync(OUT, { recursive: true });
const s = await boot({ root: ROOT, xvfb: true });
const net = watchNet(s, await providerAddresses());
const inMain = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
const inPage = (expr) => evaluate(s, expr, { awaitPromise: true });
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end && !(got = await fn().catch(() => null))) await sleep(120);
  return got;
};
const later = async () => {
  for (let i = 0; i < 4; i++) {
    if (!await inPage(`[...document.querySelectorAll('[data-sonner-toast] button')].some((b) => b.textContent === 'Later')`)) return;
    await click(s, 'Later').catch(() => {});
  }
};
const snap = async (name, opts) => { await later(); await sleep(250); return shot(s, path.join(OUT, `${name}.png`), opts); };

// Every chat gets a session id of its own, and each stand-in session is kept,
// so a turn can be played into one chat while another is on screen.
await inMain(`(() => {
  const { AgentSession } = req('./agent');
  let n = 0;
  globalThis.__agents = [];
  AgentSession.prototype.start = async function start() {
    n += 1;
    this.sessionId = '7a7a7a7a-0000-4000-8000-' + String(n).padStart(12, '0');
    globalThis.__agent = this;
    globalThis.__agents.push(this);
    setTimeout(() => this.emit('ready', { sessionId: this.sessionId }), 0);
  };
  return n;
})()`);
const A = (content) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content } });
const U = (content) => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } });
const RESULT = { type: 'result', subtype: 'success', duration_ms: 1200 };
const play = (i, msgs) => inMain(`(${J(msgs)}).forEach((m) => globalThis.__agents[${i}].emit('message', m))`);
const call = (id, name, input) => A([{ type: 'tool_use', id, name, input }]);
const result = (id, content = 'ok') => U([{ type: 'tool_result', tool_use_id: id, content }]);
const agents = () => inMain('globalThis.__agents.length');

const composer = 'css=#composer [contenteditable="true"]';
const send = async (text, n) => {
  await click(s, composer);
  await type(s, text);
  await key(s, 'Enter');
  if (n !== undefined && !await until(async () => (await agents()) > n, 8000)) throw new Error(`no session started for "${text}"`);
};
const team = () => inPage('window.conn.teammates.list()');
const byName = async (name) => (await team()).find((t) => t.name === name);
const railText = () => inPage(`document.querySelector('[data-slot=sidebar]').innerText`);
const projectsHas = (title) => inPage(`[...document.querySelectorAll('[data-sidebar=menu-button]')].some((b) => b.title === ${J(title)} && !b.dataset.teammate)`);
const stripHeight = () => inPage(`Math.round(document.querySelector('section#right [role=tablist]').getBoundingClientRect().height)`);

try {
  await later();
  const names = [
    'Ada', 'Bartholomew Maximilian Featherstonehaugh-Smythe', '李小龙', 'محمد العربي', '🚀 Rocket', '🇯🇵 Kenji',
    'Zoë Ångström', 'x', 'Ωmega Team Lead', 'Δelta', 'Eve', 'Frank', 'Grace Hopper', 'Heidi', 'Ivan', 'Judy',
    'Mallory', 'Niaj', 'Olivia', 'Peggy', 'Rupert', 'Sybil', 'Trent', 'Victor',
  ];
  const made = [];
  for (const name of names) {
    const r = await inPage(`window.conn.teammates.create({ name: ${J(name)}, dir: ${J(s.project)}, instructions: 'x' })`);
    if (r.teammate) made.push(r.teammate);
  }
  check('24 teammates made', made.length === names.length, made.length);
  // Case-insensitive uniqueness, including a non-ASCII name.
  const dupe = await inPage(`window.conn.teammates.create({ name: 'zoË ÅNGSTRÖM', dir: ${J(s.project)} })`);
  check('a non-ASCII name differing only in case is refused', !!dupe.error, J(dupe));
  // IPC input validation: provider and folder are taken as given.
  const odd = await inPage(`window.conn.teammates.create({ name: 'Odd', dir: 'relative/../nowhere', provider: 'not-an-agent', mode: 'bypass', color: 'nope' })`);
  console.log('INFO odd create', J(odd));
  const tag = await inPage(`window.conn.teammates.tag('abcdefgh1234', 'tm_000000000000', 'hi')`);
  console.log('INFO tag for a teammate that does not exist', J(tag));
  await inPage(`window.conn.teammates.remove(${J((await byName('Odd'))?.id || '')})`);
  await sleep(600);
  await snap('stress-rail-light', { css: '[data-slot=sidebar]' });
  await snap('stress-full-light');
  // A long-named teammate's chat, then a narrow window, for the header pill.
  const long = made[1];
  await inPage(`window.connChat.startTeammate(${J(long)})`);
  await until(() => inPage(`!!document.querySelector('[data-teammate-pill]')`));
  await snap('stress-long-name-header');
  await inMain(`req('electron').BrowserWindow.getAllWindows()[0].setSize(820, 700)`);
  await sleep(800);
  const overlap = await inPage(`(() => {
    const pill = document.querySelector('[data-teammate-pill]').getBoundingClientRect();
    const conv = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Conversations')?.getBoundingClientRect();
    return { pill: [pill.left, pill.right], conv: conv && [conv.left, conv.right], overlaps: !!conv && conv.right > pill.left };
  })()`);
  console.log('INFO narrow header', J(overlap));
  check('the pill clears the Conversations button in a narrow window', !overlap.overlaps, J(overlap));
  await snap('stress-narrow-header');
  await inPage(`window.conn.settings.set({ appearance: { theme: 'dark' } })`);
  await sleep(800);
  await snap('stress-narrow-dark');
} catch (e) {
  check('the run finished', false, e.stack);
  await snap('failure').catch(() => {});
} finally {
  const traffic = net.stop();
  check('no agent process reached past the machine', traffic.bad.length === 0, J(traffic.bad));
  await stop(s).catch((e) => console.log(`stop: ${e.message}`));
  for (const c of standIns) c.kill();
  fs.rmSync(side, { recursive: true, force: true });
  cleanupShims();
}
process.exit(failures.length ? 1 : 0);
