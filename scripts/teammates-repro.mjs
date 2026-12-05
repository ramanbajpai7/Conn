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

   Booted through handoff-harness.mjs on Xvfb: HOME and CONN_CWD in a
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
import { drive, watchNet, providerAddresses, cleanupShims, STUB_LOG, SHIMS } from './handoff-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/* This run is about the messenger, not the computer, and must never reach
   Docker: a `docker` first on PATH answers every call the way a stopped
   daemon does, so the editor's Computer switch comes up off and nothing is
   built, started or left behind (specs/02-review-findings.md, finding 8).
   Every docker call is logged, and the run fails if one ever got past this. */
const DOCKER_LOG = path.join(SHIMS, 'docker-calls.log');
fs.writeFileSync(path.join(SHIMS, 'docker'), `#!/bin/sh
echo "$*" >> ${JSON.stringify(DOCKER_LOG)}
echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2
exit 1
`, { mode: 0o755 });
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
  // (a) The empty team says so in one line and offers the button.
  const empty = await inPage(`document.querySelector('[data-slot=sidebar]').innerText.includes('Agents you talk to by name.')`);
  check('an empty team is one quiet line with a button', empty, await railText());

  // (b) The editor refuses a blank name, then makes Ada and opens a chat with her.
  await click(s, 'css=[data-slot=teammates-fold] ~ button[title="New teammate"]');
  await until(() => inPage(`!!document.querySelector('#teammate-name')`));
  await click(s, 'Add teammate');
  const blankError = await until(() => inPage(`document.querySelector('[data-slot=field-error]')?.textContent || ''`));
  check('a blank name is refused inline', /Give your teammate a name/.test(blankError || ''), blankError);
  await snap('editor-blank-name-error');
  await click(s, 'css=#teammate-name');
  await type(s, 'Ada');
  await inPage(`document.querySelector('#teammate-instructions').focus()`);
  await type(s, 'Be terse. Run the tests before you say done.');
  await click(s, 'Add teammate');
  const ada = await until(() => byName('Ada'));
  check('saving makes the teammate', !!ada && ada.dir === s.project && ada.instructions.startsWith('Be terse'), J(ada));
  const pill = await until(() => inPage(`document.querySelector('[data-teammate-pill]')?.innerText || ''`));
  check('saving opens a chat with her, under the centred pill', /Ada/.test(pill || ''), pill);
  const placeholder = await inPage(`document.querySelector('#composer [contenteditable="true"]').dataset.placeholder || document.querySelector('#composer [contenteditable="true"]').getAttribute('aria-placeholder') || document.querySelector('#composer')?.innerText`);
  check('the box is addressed to her', /Message Ada/.test(placeholder || ''), placeholder);

  // (c) A turn with working in it: two reads, three browser steps, a command.
  await send('Check the coupon on the cart page', 0);
  const f = (p) => path.join(s.project, p);
  await play(0, [
    { type: 'system', subtype: 'init', session_id: '7a7a7a7a-0000-4000-8000-000000000001', model: 'claude-haiku-4-5' },
    A([{ type: 'text', text: 'Looking at the cart first.' }]),
    call('t_r1', 'Read', { file_path: f('index.html') }), result('t_r1', '<h1>Your cart</h1>'),
    call('t_r2', 'Read', { file_path: f('server.mjs') }), result('t_r2', 'createServer(...)'),
    call('t_b1', 'mcp__preview__browser_navigate', { url: 'http://localhost:3000/' }), result('t_b1', 'loaded'),
    call('t_b2', 'mcp__preview__browser_fill', { target: 'e2', value: 'SAVE10' }), result('t_b2', 'filled'),
    call('t_b3', 'mcp__preview__browser_click', { target: 'e3' }), result('t_b3', 'clicked'),
    call('t_c1', 'Bash', { command: 'npm test' }), result('t_c1', '4 passing'),
    A([{ type: 'text', text: 'The coupon applies and the total drops to **$36.00**. Tests pass.' }]),
    RESULT,
  ]);
  const line = await until(() => inPage(`document.querySelector('[data-fold-line]')?.innerText || ''`));
  check('the working folds into one line', line === 'Read 2 files · 3 browser steps · ran 1 command', J(line));
  const hidden = await inPage(`!document.querySelector('#row-t_c1') && !document.querySelector('[data-fold-line]').closest('[role=log]').innerText.includes('npm test')`);
  check('folded, the rows are not drawn', hidden, 'a folded row is on screen');
  const head = await inPage(`[...document.querySelectorAll('[data-turn-head]')].map((e) => e.innerText.trim())`);
  check('her name heads the turn', head.length === 1 && head[0].endsWith('Ada'), J(head));
  const day = await inPage(`document.querySelectorAll('[data-day-line]').length`);
  check('no day line over the first message', day === 0, J(day));
  await snap('chat-fold-collapsed');
  await click(s, 'css=[data-fold-line]');
  const opened = await until(() => inPage(`!!document.querySelector('#row-t_c1') && document.querySelector('[data-fold-line]').getAttribute('aria-expanded') === 'true'`));
  check('a click opens the rows', !!opened, 'rows did not appear');
  await snap('chat-fold-expanded');
  await click(s, 'css=[data-fold-line]');
  check('a second click shuts them', !!await until(() => inPage(`!document.querySelector('#row-t_c1')`)), 'rows stayed');

  // The instructions went on the Claude session, not into the message.
  check('a Claude teammate gets its instructions on the session', (await inMain('globalThis.__agents[0].instructions')) === ada.instructions, await inMain('globalThis.__agents[0].instructions'));
  check('her chat is not in the Projects list', !await projectsHas('Check the coupon on the cart page'), await railText());

  // (d) Two more: Bob waits on a permission, Cy is working.
  const bob = (await inPage(`window.conn.teammates.create({ name: 'Bob Stone', dir: ${J(s.project)}, mode: 'ask' })`)).teammate;
  const cy = (await inPage(`window.conn.teammates.create({ name: 'Cy', dir: ${J(s.project)}, mode: 'auto' })`)).teammate;
  await inPage(`window.connChat.startTeammate(${J(bob)})`);
  await send('Clean the build folder', 1);
  await play(1, [call('t_x1', 'Bash', { command: 'rm -rf dist' })]);
  await inMain(`globalThis.__agents[1].emit('permission', ${J({ id: 'pb1', tool: 'Bash', input: { command: 'rm -rf dist' }, forId: 't_x1', agent: null })})`);
  await inPage(`window.connChat.startTeammate(${J(cy)})`);
  await send('Keep an eye on the build', 2);
  await play(2, [A([{ type: 'text', text: 'Watching it.' }]), call('t_y1', 'Read', { file_path: f('package.json') })]);
  await click(s, `css=[data-teammate="${ada.id}"]`);
  await until(() => inPage(`document.querySelector('[data-teammate-pill]')?.innerText.includes('Ada')`));
  const states = await until(async () => {
    const st = await inPage(`Object.fromEntries([...document.querySelectorAll('[data-teammate]')].map((b) => [b.title, b.dataset.activity]))`);
    return st['Bob Stone'] === 'waiting' && st.Cy === 'working' ? st : null;
  }, 6000) || await inPage(`Object.fromEntries([...document.querySelectorAll('[data-teammate]')].map((b) => [b.title, b.dataset.activity]))`);
  check('the rail shows one waiting and one working', states['Bob Stone'] === 'waiting' && states.Cy === 'working', `${J(states)} decided ${J(await inMain('globalThis.__decided'))}`);
  const preview = await inPage(`document.querySelector('[data-teammate="${ada.id}"] [data-slot=teammate-line]').innerText`);
  check('Ada\'s row previews her last reply', preview === 'The coupon applies and the total drops to $36.00. Tests pass.', J(preview));
  await snap('rail-three-teammates');
  await snap('rail-three-teammates-crop', { css: '[data-slot=sidebar]' });

  // (e) The right column says whose computer it is, at the same height.
  const plainHeight = await (async () => {
    await inPage(`window.connChat.newChat()`);
    await key(s, 'Ctrl+Shift+B');
    await until(() => inPage(`!!document.querySelector('section#right [role=tablist]')`));
    await sleep(600);
    return stripHeight();
  })();
  const plainBox = await bounds(s).catch((e) => ({ match: false, error: e.message }));
  check('a plain chat\'s preview is placed in its box', plainBox.match === true, J(plainBox));
  await click(s, `css=[data-teammate="${ada.id}"]`);
  await until(() => inPage(`document.querySelector('[data-teammate-pill]')?.innerText.includes('Ada')`));
  // The tabs are each chat's own, so hers gets a preview of its own.
  if (!await inPage(`!!document.querySelector('section#right [role=tab]')`)) await key(s, 'Ctrl+Shift+B');
  const label = await until(() => inPage(`document.querySelector('[data-slot=teammate-computer] .truncate')?.innerText || ''`));
  check('the column is labelled as hers', label === "Ada's computer", J(label));
  await sleep(600);
  const teamHeight = await stripHeight();
  check('the label leaves the strip its height', teamHeight === plainHeight, `${plainHeight} then ${teamHeight}`);
  const b = await bounds(s).catch((e) => ({ match: false, error: e.message }));
  check('the preview is still placed in its box', b.match === true, J(b));
  await snap('chat-with-computer-label');

  // (f) The editor refuses a name already taken, whatever its case.
  await click(s, 'css=[data-teammate-pill]');
  await until(() => inPage(`!!document.querySelector('#teammate-name')`));
  await inPage(`(() => { const el = document.querySelector('#teammate-name'); el.focus(); el.select(); })()`);
  await type(s, 'bob stone');
  await click(s, 'Save');
  const dupError = await until(() => inPage(`document.querySelector('[data-slot=field-error]')?.textContent || ''`));
  check('a taken name is refused inline', /already on your team/.test(dupError || ''), dupError);
  await snap('editor-duplicate-name-error');
  await key(s, 'Escape');

  // (g) An ACP teammate gets its instructions ahead of its first message only.
  const copilot = await until(async () => {
    const d = await inPage('window.conn.agent.models()');
    return d.providers?.find((p) => p.id === 'copilot' && p.installed);
  }, 15000);
  check('the stub copilot is installed', !!copilot, 'copilot never showed as installed');
  if (copilot) {
    const dee = (await inPage(`window.conn.teammates.create({ name: 'Dee', dir: ${J(s.project)}, provider: 'copilot', instructions: 'Answer in one line.' })`)).teammate;
    await inPage(`window.connChat.startTeammate(${J(dee)})`);
    await send('hello there');
    await until(() => inPage(`document.querySelector('#agent-root [role=log]')?.innerText.includes('acp heard')`), 15000);
    await send('and again');
    await until(() => inPage(`(document.querySelector('#agent-root [role=log]')?.innerText.match(/acp heard/g) || []).length >= 2`), 15000);
    const prompts = fs.readFileSync(STUB_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      .filter((r) => r.name === 'copilot' && r.method === 'session/prompt').map((r) => J(r.params));
    check('the first prompt carries the instructions', prompts.length >= 2 && prompts[0].includes('<conn-instructions>') && prompts[0].includes('Answer in one line.'), prompts[0]);
    check('the second does not', prompts.length >= 2 && !prompts[1].includes('conn-instructions'), prompts[1]);
    const drawn = await inPage(`(() => { const log = document.querySelector('#agent-root [role=log]'); return { fold: !!log.querySelector('[data-instructions]'), leak: log.innerText.includes('Answer in one line') }; })()`);
    check('the transcript draws them folded, not as typed text', drawn.fold && !drawn.leak, J(drawn));
    await click(s, 'css=[data-instructions] button');
    await snap('acp-instructions-open');
  }

  // (h) Dark.
  await inPage(`window.conn.settings.set({ appearance: { theme: 'dark' } })`);
  await click(s, `css=[data-teammate="${ada.id}"]`);
  await sleep(800);
  await snap('dark-rail-and-chat');
  await click(s, 'css=[data-fold-line]');
  await snap('dark-chat-fold-expanded');
  await click(s, 'css=[data-slot=teammates-fold] ~ button[title="New teammate"]');
  await until(() => inPage(`!!document.querySelector('#teammate-name')`));
  await click(s, 'Add teammate');
  await until(() => inPage(`!!document.querySelector('[data-slot=field-error]')`));
  await snap('dark-editor-error');
  await key(s, 'Escape');
  await inPage(`window.conn.settings.set({ appearance: { theme: 'light' } })`);

  // (h2) A teammate whose folder the window has closed is still reached: the
  // row keeps its preview and time, and a click opens the folder and its
  // newest chat rather than starting a new one. The stand-in session writes
  // no transcript, so one is written the way the claude CLI would.
  const second = path.join(s.dir, 'second');
  fs.mkdirSync(second, { recursive: true });
  await inPage(`window.conn.project.open({ dir: ${J(second)} })`);
  const gus = (await inPage(`window.conn.teammates.create({ name: 'Gus', dir: ${J(second)} })`)).teammate;
  await inPage(`window.connChat.startTeammate(${J(gus)})`);
  const g = await agents();
  await send('Tidy the notes', g);
  await play(g, [A([{ type: 'text', text: 'Notes tidied.' }]), RESULT]);
  const gusSession = await inMain(`globalThis.__agents[${g}].sessionId`);
  const slug = second.replace(/[^a-zA-Z0-9]/g, '-');
  fs.mkdirSync(path.join(s.home, '.claude/projects', slug), { recursive: true });
  const at = new Date().toISOString();
  fs.writeFileSync(path.join(s.home, '.claude/projects', slug, `${gusSession}.jsonl`), [
    { type: 'user', message: { role: 'user', content: 'Tidy the notes' }, cwd: second, sessionId: gusSession, uuid: 'u-1', timestamp: at },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Notes tidied.' }] }, cwd: second, sessionId: gusSession, uuid: 'u-2', timestamp: at },
  ].map((l) => J(l)).join('\n') + '\n');
  const gusLine = `document.querySelector('[data-teammate="${gus.id}"] [data-slot=teammate-line]')?.innerText`;
  check('the new teammate previews its reply', !!await until(() => inPage(`${gusLine} === 'Notes tidied.'`)), await inPage(gusLine));
  await sleep(600);
  await click(s, `css=[data-teammate="${ada.id}"]`);
  await inPage(`window.conn.project.close(${J(second)})`);
  await sleep(800);
  await inPage('window.connRail.refresh()');
  const closedLine = await until(() => inPage(`(() => { const open = window.conn.project.info().then((i) => i.projects.some((p) => p.dir === ${J(second)})); return open.then((o) => !o && ${gusLine} === 'Notes tidied.'); })()`), 6000);
  check('with its folder closed, the row keeps its preview', !!closedLine, await inPage(gusLine));
  await click(s, `css=[data-teammate="${gus.id}"]`);
  const reopened = await until(() => inPage(`document.querySelector('[data-teammate-pill]')?.innerText.includes('Gus') && document.querySelector('#agent-root [role=log]')?.innerText.includes('Notes tidied.')`), 10000);
  check('a click opens its folder and its newest chat, not a new one', !!reopened, await inPage(`document.querySelector('#agent-root')?.innerText.slice(0, 300)`));
  await snap('closed-folder-teammate-reopened');

  // (i) Deleting Cy keeps the chat, back under its folder.
  await inPage(`window.conn.teammates.remove(${J(cy.id)})`);
  const back = await until(() => projectsHas('Keep an eye on the build'), 6000);
  check('a deleted teammate\'s chat is a plain chat again', !!back, await railText());
  check('and the teammate is gone from the rail', !(await inPage(`!!document.querySelector('[data-teammate="${cy.id}"]')`)), 'still listed');
} catch (e) {
  check('the run finished', false, e.stack);
  await snap('failure').catch(() => {});
} finally {
  const traffic = net.stop();
  check('no agent process reached past the machine', traffic.bad.length === 0, J(traffic.bad));
  if (traffic.app.length) console.log(`app traffic (no account): ${traffic.app.map((x) => x.peer).join(', ')}`);
  await stop(s).catch((e) => console.log(`stop: ${e.message}`));
  for (const c of standIns) c.kill();
  fs.rmSync(side, { recursive: true, force: true });
  const dockerCalls = fs.existsSync(DOCKER_LOG) ? fs.readFileSync(DOCKER_LOG, 'utf8').split('\n').filter(Boolean) : [];
  check('nothing tried to build or start a computer', !dockerCalls.some((l) => /^(run|build|create|volume create|network create)\b/.test(l)), J(dockerCalls));
  cleanupShims();
}
console.log(failures.length ? `teammates-repro: ${failures.length} failed` : `teammates-repro: all passed, shots in ${OUT}`);
process.exit(failures.length ? 1 : 0);
