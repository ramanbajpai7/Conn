/* The agent peek over a full-width page, in the real app. The toggle on the
   floating box opens the chat's own transcript above it while a fake turn
   streams thinking, tools, a subagent and a background shell; the transcript
   follows the stream; the top edge drags the peek taller and shorter and the
   height survives a close and reopen; closed, the page under it takes clicks
   again; and back in the chat the transcript is whole. Along the way: the
   toggle hands the keyboard back to the box, an empty chat sits in the middle
   of the peek, permission cards in the peek take and pass on focus the way
   they do in the chat, Escape in the peek's transcript stops the turn, and the
   toggle's dot is lit by the agent or a subagent at work, not by a shell.

   Booted through handoff-harness.mjs on Xvfb: HOME and CONN_CWD in a
   conn-verify-* folder, copilot, cursor-agent, grok and opencode as
   stub-acp-agent.mjs, claude and codex pointed at local stand-ins, and every
   connection leaving the machine reported. Clicks and drags marked native go
   through the X server. Needs a built renderer (`npx vite build`), Xvfb and
   python3. Screenshots go to $CONN_PEEK_SHOTS, or a folder in the temp dir. */
import childProcess, { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { drive, assertSafeEnv, watchNet, providerAddresses, cleanupShims } from './handoff-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CONN_PEEK_SHOTS || path.join(os.tmpdir(), 'conn-agent-peek');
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
// Codex reads its config from HOME as it starts, so it is written the moment the app is spawned.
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

const { boot, stop, evaluate, click, key, type, shot, say, perm, decided } = drive;
const s = await boot({ root: ROOT, xvfb: true });
const net = watchNet(s, await providerAddresses());
const snap = async (name) => { await later(); return shot(s, path.join(OUT, `${name}.png`)); };
const inMain = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
const inFloat = (expr) => evaluate(s, expr, { float: true, awaitPromise: true });
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end && !(got = await fn().catch(() => null))) await sleep(100);
  return got;
};
const emit = (msgs) => inMain(`(${J(msgs)}).forEach((m) => globalThis.__agent.emit('message', m))`);
const A = (content, parent = null) => ({ type: 'assistant', parent_tool_use_id: parent, message: { role: 'assistant', content } });
const U = (content) => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } });
const SE = (event) => ({ type: 'stream_event', parent_tool_use_id: null, event });
const PAGE = 'electron.webContents.getAllWebContents().find((w) => /localhost/.test(w.getURL()))';
const inPage = (code) => inMain(`${PAGE}.executeJavaScript(${J(code)})`);
const PANE_MENU = 'css=button:has(svg.lucide-ellipsis-vertical)';
// An update toast for a stub CLI can land over the pane's menu at any time.
const later = async () => { if (await evaluate(s, `[...document.querySelectorAll('[data-sonner-toast] button')].some((b) => b.textContent === 'Later')`)) await click(s, 'Later'); };
const fullWidth = async (label) => { await later(); await click(s, PANE_MENU); await click(s, label); await sleep(800); };
const peekRect = () => inFloat(`(() => { const r = document.querySelector('[data-slot=agent-peek]')?.getBoundingClientRect(); return r ? { top: r.top, height: Math.round(r.height) } : null; })()`);
const stored = () => evaluate(s, `Number(localStorage.getItem('conn.peek.height'))`);
// How far the peek's transcript is from its end.
const pulsing = () => inFloat(`!!document.querySelector('[aria-label$="the chat"] .animate-pulse')`);
// The element with focus, in the float or the chat, and whether the keyboard
// is in the float.
const focusIn = async (inDoc) => ({
  float: await inMain('globalThis.__floatFocused()'),
  at: await inDoc(`(() => { const a = document.activeElement; return a?.dataset.permAllow ? 'allow:' + a.dataset.permAllow : a?.matches('#composer [contenteditable="true"]') ? 'composer' : a?.tagName; })()`),
});
const composerText = () => inFloat(`document.querySelector('#composer [contenteditable="true"]').innerText.trim()`);

/* Two cards arrive over an empty composer. The first takes focus, Allow on it
   passes focus to the second, its y key answers that one, and focus goes back
   to the composer. (The driver's Enter carries no text, so it never presses a
   button, in the chat or the peek.) `scope` is where the cards are drawn, `inDoc` reads that
   document, and `float` is whether the keyboard should be in the float. */
async function cardFlow(tag, scope, inDoc, float) {
  const want = (at) => ({ float, at });
  const same = (a, b) => J(a) === J(b);
  await click(s, 'css=#composer [contenteditable="true"]');
  await perm(s, { tool: 'Edit', id: `${tag}1` });
  const first = await until(async () => { const f = await focusIn(inDoc); return same(f, want(`allow:${tag}1`)) && f; }, 2000) || await focusIn(inDoc);
  check(`${tag}: a card over an empty composer takes focus`, same(first, want(`allow:${tag}1`)), J(first));
  await perm(s, { tool: 'Bash', id: `${tag}2` });
  // The second card scrolls the transcript, and a click mid-scroll misses.
  const at = () => inDoc(`JSON.stringify(document.querySelector('${scope} [data-perm-allow="${tag}1"]')?.getBoundingClientRect())`);
  let was = null;
  await until(async () => { await sleep(250); const now = await at(); const still = now === was; was = now; return still; }, 4000);
  await click(s, `css=${scope} [data-perm-allow="${tag}1"]`);
  const second = await until(async () => { const f = await focusIn(inDoc); return same(f, want(`allow:${tag}2`)) && f; }, 2000) || await focusIn(inDoc);
  check(`${tag}: Allow passes focus to the next card`, same(second, want(`allow:${tag}2`)), J(second));
  await key(s, 'y');
  check(`${tag}: y answers the focused card`, (await decided(s, `${tag}2`)) === 'allow', J(await decided(s)));
  const back = await until(async () => { const f = await focusIn(inDoc); return same(f, want('composer')) && f; }, 2000) || await focusIn(inDoc);
  check(`${tag}: after the last card, focus is back in the composer`, same(back, want('composer')), J(back));
}

const fromEnd = () => inFloat(`(() => { const log = document.querySelector('[data-slot=agent-peek] [role=log]'); const el = [...log.querySelectorAll('*')].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)); return el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight - (parseFloat(el.style.paddingBottom) || 0)) : null; })()`);

// A real press, move and release through the X server, from one point in the
// floating box's document to another `dy` screen pixels below it.
async function nativeDrag(sel, dy) {
  const display = await inMain('globalThis.__display()');
  const origin = await inMain('globalThis.__contentOrigin()');
  const box = await inMain('globalThis.__floatBox()');
  const hit = await inFloat(`(() => { const r = document.querySelector(${J(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, ratio: devicePixelRatio }; })()`);
  const x = Math.round(origin.x + box.x + hit.x * hit.ratio);
  const y = Math.round(origin.y + box.y + hit.y * hit.ratio);
  const py = `
import ctypes, time
x11 = ctypes.cdll.LoadLibrary('libX11.so.6'); xt = ctypes.cdll.LoadLibrary('libXtst.so.6')
x11.XOpenDisplay.restype = ctypes.c_void_p
d = ctypes.c_void_p(x11.XOpenDisplay(None))
def at(px, py): xt.XTestFakeMotionEvent(d, -1, px, py, 0); x11.XFlush(d); time.sleep(0.03)
at(${x}, ${y}); time.sleep(0.1)
xt.XTestFakeButtonEvent(d, 1, True, 0); x11.XFlush(d); time.sleep(0.05)
for i in range(1, 21): at(${x}, ${y} + round(${dy} * i / 20))
time.sleep(0.1); xt.XTestFakeButtonEvent(d, 1, False, 0); x11.XFlush(d); x11.XCloseDisplay(d)
`;
  execFileSync('python3', ['-I', '-c', py], { env: { ...process.env, ...display }, stdio: 'inherit' });
  await sleep(400);
}

try {
  const env = JSON.parse(await inMain('JSON.stringify(process.env)'));
  assertSafeEnv(env, 'app');
  const shellPath = await inMain("req('./shell-env').ready().then(() => req('./shell-env').cached())");
  check('the app reaches only the shims and the system bins', String(shellPath).split(':').every((d) => !d.startsWith(`${os.homedir()}/`)), shellPath);

  // The shop page, served from Conn's own terminal, at full width.
  await key(s, 'Ctrl+Shift+T');
  await type(s, 'node server.mjs', { enter: true });
  const url = await until(async () => /http:\/\/localhost:\d+\//.exec(await evaluate(s, `document.querySelector('#terms .xterm-rows')?.innerText || ''`))?.[0], 10000);
  await key(s, 'Ctrl+Shift+B');
  await click(s, 'css=input[placeholder="Search Google or enter URL"]');
  await type(s, url.replace('http://', ''), { enter: true });
  await until(() => inMain(`!!${PAGE} && !${PAGE}.isLoading()`), 8000);
  if (await until(() => evaluate(s, `[...document.querySelectorAll('[data-sonner-toast] button')].some((b) => b.textContent === 'Ignore')`), 5000)) await click(s, 'Ignore');
  await sleep(3000);
  await fullWidth('Preview at full width');
  await until(() => inMain('globalThis.__floatBox()'));
  const slot = await evaluate(s, `(() => { const r = document.querySelector('#paneslot').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom }; })()`);

  // (a) The toggle is on the box, and the peek starts closed.
  check('the toggle is on the floating box', await inFloat(`!!document.querySelector('[aria-label="Show the chat"]')`), 'no toggle');
  check('the peek starts closed', !(await peekRect()), 'a peek is open');
  await snap('a-full-width-peek-closed');

  // The toggle hands the keyboard back to the box, open and closed, and an
  // empty chat sits in the middle of the peek.
  await click(s, 'Show the chat');
  await until(peekRect);
  check('opening the peek leaves focus in the composer', J(await focusIn(inFloat)) === J({ float: true, at: 'composer' }), J(await focusIn(inFloat)));
  const empty = await inFloat(`(() => { const p = document.querySelector('[data-slot=agent-peek]').getBoundingClientRect(); const h = document.querySelector('[data-slot=agent-peek] h1'); const c = h.parentElement.getBoundingClientRect(); return { above: Math.round(c.top - p.top), below: Math.round(p.bottom - c.bottom), text: h.innerText }; })()`);
  console.log(`  empty chat in the peek: ${J(empty)}`);
  check('an empty chat sits in the middle of the peek', Math.abs(empty.above - empty.below) <= 24, J(empty));
  await snap('a1-peek-empty-chat');
  await type(s, 'x');
  check('typing after the toggle lands in the composer', (await composerText()) === 'x', J(await composerText()));
  await click(s, 'Hide the chat');
  check('closing the peek leaves focus in the composer', J(await focusIn(inFloat)) === J({ float: true, at: 'composer' }), J(await focusIn(inFloat)));
  await key(s, 'Backspace');
  check('typing after closing lands in the composer', (await composerText()) === '', J(await composerText()));
  await say(s, 'Ready when you are.');

  // (b) A turn running: a thought, two tools, a subagent and a background shell.
  await click(s, 'css=#composer [contenteditable="true"]');
  await type(s, 'Widen the coupon field', { enter: true });
  await until(() => inFloat(`!!document.querySelector('#composer [aria-label="Show the chat"] .animate-pulse')`));
  await emit([
    SE({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }),
    SE({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'The field is styled in index.html. ' } }),
    SE({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Read it, then check the tests.' } }),
    SE({ type: 'content_block_stop', index: 0 }),
    A([{ type: 'tool_use', id: 'toolu_read1', name: 'Read', input: { file_path: path.join(s.project, 'index.html') } }]),
    U([{ type: 'tool_result', tool_use_id: 'toolu_read1', content: '1\t<html>' }]),
    A([{ type: 'tool_use', id: 'toolu_agent1', name: 'Agent', input: { description: 'Survey the styles', prompt: 'look around', subagent_type: 'Explore' } }]),
    { type: 'system', subtype: 'task_started', task_id: 'task_a1', tool_use_id: 'toolu_agent1', description: 'Survey the styles', is_backgrounded: false },
    A([{ type: 'tool_use', id: 'toolu_child1', name: 'Grep', input: { pattern: 'coupon' } }], 'toolu_agent1'),
    A([{ type: 'tool_use', id: 'toolu_dev', name: 'Bash', input: { command: 'npm run dev', description: 'Start dev server', run_in_background: true } }]),
    U([{ type: 'tool_result', tool_use_id: 'toolu_dev', content: 'Command running in background with ID: bg1' }]),
    { type: 'system', subtype: 'task_started', task_id: 'bg1', tool_use_id: 'toolu_dev', is_backgrounded: true },
  ]);
  await sleep(800);
  check('the toggle says the agent is busy', await inFloat(`!!document.querySelector('[aria-label="Show the chat"] .animate-pulse')`), 'no live dot');
  await snap('b0-busy-dot-on-toggle');
  await click(s, 'Show the chat');
  await until(peekRect);
  const rows = await inFloat(`(() => { const p = document.querySelector('[data-slot=agent-peek]'); return {
    reasoning: !!p.querySelector('svg.lucide-brain'),
    read: !!p.querySelector('#row-toolu_read1'), agent: !!p.querySelector('#row-toolu_agent1'), shell: !!p.querySelector('#row-toolu_dev'),
    pill: !!p.querySelector('[data-slot=working-pill]'), fleet: /in the background/.test(p.innerText), thinking: /Thinking/.test(p.innerText) }; })()`);
  check('the peek holds the thought, the tools, the subagent and the shell', Object.values(rows).every(Boolean), J(rows));
  // The Agents tab in the right column draws a subagent's rows of its own.
  const where = await evaluate(s, `document.querySelectorAll('#agent-root [id^="row-"]').length`);
  check('the transcript moved rather than copied', where === 0, `${where} rows still in the chat`);
  const fbox = await inMain('globalThis.__floatBox()');
  const peek = await peekRect();
  check('the float view grew to cover the peek', fbox.height > peek.height + 40 && fbox.y >= slot.y, J({ fbox, peek, slot }));
  await snap('b1-peek-open-mid-turn');

  // A reply streaming into the open peek stays in view.
  const words = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the plan, about the coupon field.`).join('\n\n');
  await emit([SE({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } })]);
  const gaps = [];
  for (const chunk of words.match(/[\s\S]{1,120}/g)) {
    await emit([SE({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: chunk } })]);
    await sleep(60);
    gaps.push(await fromEnd());
  }
  // The chat's own scroll takes about two seconds to settle its last pixels
  // after a stream stops, in the chat as much as here.
  await sleep(2000);
  const last = await fromEnd();
  check('the peek follows the stream to its end', last !== null && last <= 2, `${last}px from the end; along the way ${gaps.join(' ')}`);
  await snap('b2-peek-autoscrolled');

  // The subagent's sheet, opened from the floor in the peek.
  await click(s, 'css=[data-slot=working-pill]');
  await click(s, 'css=[data-slot=working-panel] [data-subagent="toolu_agent1"]');
  check('the subagent sheet opens in the peek', !!(await until(() => inFloat(`/Survey the styles/.test(document.querySelector('[data-slot=agent-peek]')?.innerText) && !!document.querySelector('[data-slot=agent-peek] .z-20')`))), 'no sheet');
  await snap('b3-subagent-sheet-in-peek');
  await key(s, 'Escape');
  if (await inFloat(`!!document.querySelector('[data-slot=agent-peek] .z-20')`)) await click(s, 'css=[data-slot=agent-peek] .z-20 [aria-label="Close"]');

  // The reply and the subagent done, the thinking line has the floor to itself.
  await emit([
    SE({ type: 'content_block_stop', index: 1 }),
    U([{ type: 'tool_result', tool_use_id: 'toolu_agent1', content: [{ type: 'text', text: 'done' }] }]),
    { type: 'system', subtype: 'task_notification', task_id: 'task_a1', status: 'completed' },
  ]);
  check('the thinking line shows in the peek', !!(await until(() => inFloat(`/Thinking/.test(document.querySelector('[data-slot=agent-peek]')?.innerText) && !document.querySelector('[data-slot=agent-peek] [data-slot=working-pill]')`))), 'no thinking line');
  await sleep(700);
  await snap('b4-thinking-line-in-peek');

  // Permission cards in the peek take and pass on focus as in the chat.
  await cardFlow('pk', '[data-slot=agent-peek]', inFloat, true);
  await snap('b5-peek-cards-answered');
  // A card that arrives over a draft leaves it alone. The jump shortcut,
  // pressed in the window (the box hears no app chords), takes the keyboard
  // to it in the peek.
  await type(s, 'a draft');
  await perm(s, { tool: 'Bash', id: 'pk3' });
  await sleep(300);
  check('a card over a draft leaves focus in the composer', (await focusIn(inFloat)).at === 'composer', J(await focusIn(inFloat)));
  await inMain('globalThis.__focusView(false)');
  await key(s, 'Ctrl+Shift+A');
  const jumped = await until(async () => { const f = await focusIn(inFloat); return f.float && f.at === 'allow:pk3'; }, 2000);
  check('the jump shortcut takes the keyboard to the card in the peek', !!jumped, J(await focusIn(inFloat)));
  await key(s, 'y');
  check('y answers the card jumped to', (await decided(s, 'pk3')) === 'allow', J(await decided(s)));
  await until(async () => (await focusIn(inFloat)).at === 'composer', 2000);
  check('the draft is kept', (await composerText()) === 'a draft', J(await composerText()));
  await key(s, 'Ctrl+a');
  await key(s, 'Backspace');

  // (c) The top edge drags it taller and shorter, and the height is kept.
  const h0 = (await peekRect()).height;
  await nativeDrag('[data-slot=agent-peek] [role=separator]', -150);
  const h1 = (await peekRect()).height;
  console.log(`  up 150: ${h0} -> ${h1}`);
  check('dragging the top edge up makes it taller', Math.abs(h1 - h0 - 150) <= 2, `${h0} -> ${h1}`);
  await snap('c1-dragged-taller');
  await nativeDrag('[data-slot=agent-peek] [role=separator]', 90);
  const h2 = (await peekRect()).height;
  console.log(`  down 90: ${h1} -> ${h2}`);
  check('dragging it down makes it shorter', Math.abs(h1 - h2 - 90) <= 2, `${h1} -> ${h2}`);
  check('the height is stored', (await stored()) === h2, `${await stored()} vs ${h2}`);
  await snap('c2-dragged-shorter');
  await nativeDrag('[data-slot=agent-peek] [role=separator]', -2000);
  const top = (await peekRect()).top;
  const fullBox = await inMain('globalThis.__floatBox()');
  check('it stops short of the top of the page', fullBox.y >= slot.y && top >= 0, J({ fullBox, slot, top }));
  await snap('c3-dragged-to-the-top');
  await nativeDrag('[data-slot=agent-peek] [role=separator]', 10000);
  check('it stops at its smallest', (await peekRect()).height >= 159 && (await peekRect()).height <= 170, J(await peekRect()));
  await nativeDrag('[data-slot=agent-peek] [role=separator]', -120);
  const kept = (await peekRect()).height;
  await click(s, 'Hide the chat');
  await click(s, 'Show the chat');
  await until(peekRect);
  check('the height survives a close and reopen', (await peekRect()).height === kept, `${kept} vs ${(await peekRect()).height}`);
  await snap('c4-reopened-same-height');

  // Zoomed, the edge still keeps to the pointer on screen. Zoom is in the app
  // menu on the Conn mark, which stays open after it.
  await click(s, 'Conn menu');
  await click(s, 'Zoom in');
  await key(s, 'Escape');
  await sleep(500);
  const z0 = (await inMain('globalThis.__floatBox()')).height;
  await nativeDrag('[data-slot=agent-peek] [role=separator]', -60);
  const z1 = (await inMain('globalThis.__floatBox()')).height;
  console.log(`  zoomed, up 60 on screen: box ${z0} -> ${z1}`);
  check('zoomed, the edge follows the pointer', Math.abs(z1 - z0 - 60) <= 2, `${z0} -> ${z1}`);
  await click(s, 'Conn menu');
  await click(s, 'Reset zoom');
  await key(s, 'Escape');
  await sleep(500);

  // Escape with focus in the peek's transcript stops the turn.
  await inMain(`(() => { const a = globalThis.__agent; const run = a.interrupt; globalThis.__interrupts = 0; a.interrupt = function counted() { globalThis.__interrupts += 1; return run.call(this); }; return true; })()`);
  check('the turn is still running', await pulsing(), 'no live dot');
  await click(s, 'css=[data-slot=agent-peek] [role=log] [data-turn]');
  const inLog = await inFloat(`!!document.activeElement.closest('[role=log]') || document.activeElement === document.body`);
  await key(s, 'Escape');
  const stops = await until(() => inMain('globalThis.__interrupts'), 2000);
  check('Escape in the peek transcript stops the turn', inLog && stops === 1, J({ inLog, stops }));

  // Idle, with only the shell still going, the dot is out.
  await sleep(300);
  const shellOnly = await inFloat(`/in the background/.test(document.querySelector('[data-slot=agent-peek]').innerText)`);
  check('idle with a shell running, the dot is out', shellOnly && !(await pulsing()), J({ shellOnly, pulsing: await pulsing() }));
  await snap('c5-idle-shell-no-dot');
  // A subagent left working in the background lights it, and its end puts it out.
  await click(s, 'css=#composer [contenteditable="true"]');
  await type(s, 'Check the tests in the background', { enter: true });
  await emit([
    A([{ type: 'tool_use', id: 'toolu_agent2', name: 'Agent', input: { description: 'Run the tests', prompt: 'npm test', subagent_type: 'general-purpose', run_in_background: true } }]),
    { type: 'system', subtype: 'task_started', task_id: 'task_a2', tool_use_id: 'toolu_agent2', description: 'Run the tests', is_backgrounded: true },
    { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_agent2', content: [{ type: 'text', text: 'launched' }] }] }, tool_use_result: { status: 'async_launched' } },
    { type: 'result', subtype: 'success', duration_ms: 900 },
  ]);
  await sleep(500);
  const idle = await inFloat(`!document.querySelector('#composer button:has(svg.lucide-square)')`);
  check('idle with a subagent working, the dot is lit', idle && (await pulsing()), J({ idle, pulsing: await pulsing() }));
  await snap('c6-idle-subagent-dot');
  await emit([{ type: 'system', subtype: 'task_notification', task_id: 'task_a2', status: 'completed' }]);
  check('the subagent done, the dot goes out', !!(await until(async () => !(await pulsing()), 2000)), 'still lit');

  // A click on the page beside the peek still reaches the page.
  await inPage('window.__downs = []; addEventListener("mousedown", (e) => window.__downs.push([e.clientX, e.clientY])); true');
  await click(s, `xy=${Math.round(slot.x + 40)},${Math.round(slot.y + 200)}`, { native: true });
  const layers = () => inFloat('[...document.body.children].map((e) => e.id || e.tagName).join(" ")');
  check('beside the open peek, the page takes the click', (await inPage('window.__downs.length')) === 1, `downs ${await inPage('JSON.stringify(window.__downs)')}, float ${J(await inMain('globalThis.__floatBox()'))}, layers ${await layers()}`);

  // (d) Closed, only the box is left and the page where the peek was is live.
  await click(s, 'Hide the chat');
  await sleep(300);
  const closedBox = await inMain('globalThis.__floatBox()');
  check('closing leaves only the box', !(await peekRect()) && closedBox.height < 90, J(closedBox));
  await click(s, `xy=${Math.round(slot.x + slot.width / 2)},${Math.round(slot.bottom - 200)}`, { native: true });
  check('where the peek was, the page takes the click', (await inPage('window.__downs.length')) === 2, `downs ${await inPage('JSON.stringify(window.__downs)')}, float ${J(await inMain('globalThis.__floatBox()'))}, layers ${await layers()}`);
  await snap('d-peek-closed');

  // (e) Back in the chat, the transcript is whole.
  await click(s, 'Show the chat');
  await until(peekRect);
  await fullWidth('Back to the chat');
  const back = await evaluate(s, `(() => { const log = document.querySelector('#agent-root [role=log]'); return { rows: ['toolu_read1', 'toolu_agent1', 'toolu_dev'].every((id) => log.querySelector('#row-' + id)), text: /Line 60 of the plan/.test(log.innerText) }; })()`);
  check('back in the chat, the transcript is whole', back.rows && back.text, J(back));
  await snap('e-back-in-the-chat');

  // In the chat, the cards' focus flow is as it was.
  await cardFlow('nc', '#agent-root', (expr) => evaluate(s, expr, { awaitPromise: true }), false);
  await snap('e1-chat-cards-answered');
} finally {
  const traffic = net.stop();
  check('no agent process reached past the machine', traffic.bad.length === 0, J(traffic.bad));
  if (traffic.app.length) console.log(`app traffic (no account): ${traffic.app.map((x) => x.peer).join(', ')}`);
  await stop(s).catch((e) => console.log(`stop: ${e.message}`));
  for (const c of standIns) c.kill();
  fs.rmSync(side, { recursive: true, force: true });
  cleanupShims();
}
console.log(failures.length ? `agent-peek-repro: ${failures.length} failed` : `agent-peek-repro: all passed, shots in ${OUT}`);
process.exit(failures.length ? 1 : 0);
