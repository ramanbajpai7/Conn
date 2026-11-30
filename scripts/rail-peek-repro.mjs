#!/usr/bin/env node
/* The rail peek, end to end through handoff-harness.mjs: the real claude CLI
   against the stand-in API, Xvfb, a throwaway HOME. The pointer moves through
   the X server, so the title bar's drag region and the native preview get the
   say they get for a person.

   - With the rail put away, resting on its button floats the rail and the chat
     column keeps its width.
   - Picking another chat in the peek opens it and closes the peek.
   - A row's menu opened in the peek keeps it open, with the pointer on the
     menu and with it off both.
   - Rename, Delete and the New-chat picker, opened from the peek and confirmed
     with the pointer off the panel, let it go once their dialog closes, and at
     full width the page is live again after.
   - Over a full-width preview the page is live first, freezes under the peek,
     and comes back after it.
   Screenshots go to SHOT_DIR (default /tmp/rail-peek-verify). */
import { drive, safeBoot, watchNet, cleanupShims, providerAddresses } from './handoff-harness.mjs';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { stop, click, key, type, shot, evaluate, bounds } = drive;
const SHOTS = process.env.SHOT_DIR || '/tmp/rail-peek-verify';
fs.mkdirSync(SHOTS, { recursive: true });

const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)?.slice(0, 600)}`}`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v || Date.now() > end) return v;
    await sleep(250);
  }
};
const J = JSON.stringify;

const log = path.join(os.tmpdir(), `fake-responses-${process.pid}.jsonl`);
const api = spawn(process.execPath, [path.join(ROOT, 'scripts/fake-responses-api.mjs'), log], { stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((resolve) => api.stdout.on('data', (d) => { const m = /port (\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); }));

const s = await safeBoot({ codexPort: port });
const net = watchNet(s, await providerAddresses());
console.log(`session ${s.dir}`);
const page = (expr) => evaluate(s, expr);
const main = (expr) => evaluate(s, expr, { main: true });
const snap = async (name) => console.log(`png ${await shot(s, path.join(SHOTS, `${name}.png`))}`);

// The pointer through XTest, at points in the window's CSS pixels.
const display = await main('globalThis.__display()');
const origin = await main('globalThis.__contentOrigin()');
const ratio = await page('devicePixelRatio');
const xtest = (line, ...args) => execFileSync('python3', ['-I', '-c', [
  'import ctypes, sys, time',
  "x11 = ctypes.cdll.LoadLibrary('libX11.so.6'); xtst = ctypes.cdll.LoadLibrary('libXtst.so.6')",
  'x11.XOpenDisplay.restype = ctypes.c_void_p',
  'd = ctypes.c_void_p(x11.XOpenDisplay(None))',
  line,
  'x11.XFlush(d); x11.XCloseDisplay(d)',
].join('\n'), ...args.map(String)], { env: { ...process.env, ...display } });
const moveTo = async (x, y) => xtest('xtst.XTestFakeMotionEvent(d, -1, int(sys.argv[1]), int(sys.argv[2]), 0)', Math.round(origin.x + x * ratio), Math.round(origin.y + y * ratio));
// A press and release where the pointer is: 1 is the left button, 3 the right.
const pressX = (button) => xtest('b = int(sys.argv[1]); xtst.XTestFakeButtonEvent(d, b, 1, 0); x11.XFlush(d); time.sleep(0.05); xtst.XTestFakeButtonEvent(d, b, 0, 0)', button);
// A path in steps, the way a hand moves, so every element on it hears the pointer.
const glide = async (from, to, steps = 8) => {
  for (let i = 1; i <= steps; i++) {
    await moveTo(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
    await sleep(15);
  }
};

const send = async (text) => {
  await page("document.querySelector('#composer [contenteditable=\"true\"]').focus()");
  await type(s, text, { enter: true });
};
const waitText = (needle, ms = 60000) => until(() => page(`document.body.innerText.includes(${J(needle)})`), ms);
const center = (sel) => page(`(() => { const r = document.querySelector(${J(sel)})?.getBoundingClientRect(); return r ? [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] : null; })()`);
const BUTTON = '#titlebar button[title^="Sessions"]';
const PEEK = '[data-slot="popover-content"]';
const NESTED = '[data-state="open"]:is([data-slot$="menu-content"], [data-slot="dialog-content"])';
const layerOpen = () => page(`!!document.querySelector('${NESTED}')`);
// The middle of the first visible element under `scope` that matches `sel` and
// whose text or label matches `label`.
const spot = (scope, sel, label = '') => page(`(() => {
  const e = [...document.querySelectorAll(${J(`${scope} ${sel}`)})].find((x) => x.getClientRects().length && [x.innerText.trim(), x.getAttribute('aria-label'), x.title].some((t) => t && new RegExp(${J(label)}).test(t)));
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return [Math.round(r.x + Math.min(r.width / 2, 60)), Math.round(r.y + r.height / 2)];
})()`);
const peekOpen = () => page(`!!document.querySelector('${PEEK}[data-state="open"]')`);
const agentWidth = () => page("Math.round(document.querySelector('section#agent').getBoundingClientRect().width)");
const activeTitle = () => page(`document.querySelector('[data-panel] [data-activity][data-active="true"]')?.title ?? null`);
const peekBox = () => page(`JSON.stringify(document.querySelector('${PEEK}')?.getBoundingClientRect() ?? null)`).then(JSON.parse);

// When the pointer reached the button or left the panel, and when the peek
// opened or closed, by the page's own clock. The X moves take their own time,
// so the delays are read off this rather than off the script's sleeps.
const watchPeek = () => page(`(() => {
  const log = window.__peek = [];
  const at = (what) => log.push([what, Math.round(performance.now())]);
  document.addEventListener('pointerover', (e) => { if (e.target.closest?.('${BUTTON}') && !e.relatedTarget?.closest?.('${BUTTON}')) at('enter'); }, true);
  document.addEventListener('pointerout', (e) => { if (e.target.closest?.('${PEEK}') && !e.relatedTarget?.closest?.('${PEEK}')) at('leave'); }, true);
  let was = false;
  let held = false;
  new MutationObserver(() => {
    const now = !!document.querySelector('${PEEK}[data-state="open"]');
    if (now !== was) { was = now; at(now ? 'open' : 'close'); }
    const layer = !!document.querySelector('${NESTED}');
    if (layer !== held) { held = layer; at(layer ? 'layer' : 'unlayer'); }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
  return 1;
})()`);
const lastGap = (from, to) => page(`(() => { const l = window.__peek; const t = [...l].reverse().find((e) => e[0] === '${to}'); const f = t && [...l].reverse().find((e) => e[0] === '${from}' && e[1] <= t[1]); return t && f ? t[1] - f[1] : null; })()`);

/* From the peek, open a dialog, take the pointer off the panel while it is up,
   then confirm it and leave the pointer there. The dialog holds the peek, and
   once it closes the grace runs out and the peek goes, with no further move. */
const AWAY = [1100, 600];
const DIALOG = '[data-slot="dialog-content"][data-state="open"]';
const chatRows = () => page(`JSON.stringify([...document.querySelectorAll('[data-panel] [data-activity]')].map((e) => [e.title, e.getAttribute('data-active') === 'true']))`).then(JSON.parse);
const dockedTitles = () => chatRows().then((rows) => rows.map(([title]) => title));
const pageLive = async () => !(await page("!!document.querySelector('#paneslot .pane-still')")) && await main('globalThis.__previewBoxes().some((b) => b.width > 1000)');

const throughDialog = async (name, { openDialog, confirm, fullWidth = false }) => {
  const btn = await center(BUTTON);
  await glide(AWAY, btn);
  await sleep(500);
  check(`${name}: peek open`, await peekOpen());
  await glide(btn, [130, 300], 8);
  const from = await openDialog();
  await sleep(700);
  check(`${name}: dialog opens from the peek`, await page(`!!document.querySelector('${DIALOG}')`));
  await glide(from, AWAY, 8);
  await sleep(900);
  check(`${name}: dialog holds the peek with the pointer off it`, await peekOpen());
  await snap(`${fullWidth ? 'g' : 'f'}-${name}-dialog-holds-peek`);
  await confirm();
  await sleep(1000);
  check(`${name}: dialog closed`, !(await layerOpen()));
  check(`${name}: peek lets go with the pointer away`, !(await peekOpen()));
  // The hold re-checks once per grace, so this is up to one grace plus timer
  // slip on a busy machine. Stuck, it was the rest of the run: seconds.
  const gap = await lastGap('unlayer', 'close');
  check(`${name}: within a grace of the dialog closing`, gap !== null && gap >= 0 && gap < 1000, `${gap} ms`);
  if (fullWidth) check(`${name}: page live again after`, !!(await until(pageLive, 3000)));
  await snap(`${fullWidth ? 'g' : 'f'}-${name}-peek-closed`);
};

// A row's context menu through the X server, then one of its items.
const rowMenuItem = async (title, item) => {
  const row = await spot(PEEK, '[data-activity]', `^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  await glide([130, 300], row, 4);
  await sleep(150);
  pressX(3);
  await sleep(400);
  const at = await spot('', '[data-slot="context-menu-content"] [role="menuitem"]', item);
  await glide(row, at, 4);
  await sleep(150);
  pressX(1);
  return at;
};

const rename = (title, to, fullWidth) => throughDialog(`rename${fullWidth ? '-full-width' : ''}`, {
  fullWidth,
  openDialog: () => rowMenuItem(title, '^Rename'),
  // Enter in the field, the pointer still off the panel.
  confirm: async () => {
    await key(s, 'Ctrl+A');
    await type(s, to, { enter: true });
  },
});

const remove = (title, fullWidth) => throughDialog(`delete${fullWidth ? '-full-width' : ''}`, {
  fullWidth,
  openDialog: () => rowMenuItem(title, '^Delete'),
  // The dialog's own button, which is off the panel.
  confirm: async () => {
    const go = await spot(DIALOG, 'button', '^Delete$');
    await glide(AWAY, go, 6);
    await sleep(150);
    pressX(1);
  },
});

const pickFolder = (fullWidth) => throughDialog(`new-chat-picker${fullWidth ? '-full-width' : ''}`, {
  fullWidth,
  openDialog: async () => {
    const row = await spot(PEEK, 'button', '^New chat');
    await glide([130, 300], row, 4);
    const at = await spot(PEEK, '[aria-label="New chat in…"]');
    await glide(row, at, 2);
    await sleep(200);
    pressX(1);
    return at;
  },
  confirm: async () => {
    await type(s, 'shop');
    await sleep(300);
    console.log(`picker pick ${await page(`document.querySelector('${DIALOG} [cmdk-item][data-selected="true"]')?.innerText.replace(/\\n/g, ' ') ?? null`)}`);
    await key(s, 'Enter');
  },
});

try {
  await click(s, 'Later').catch(() => {});
  await watchPeek();

  // Two chats to move between.
  await send('say: alpha reply');
  check('first chat answers', !!(await waitText('alpha reply')));
  await click(s, 'New chat');
  await sleep(800);
  await send('say: bravo reply');
  check('second chat answers', !!(await waitText('bravo reply')));
  for (const name of ['charlie', 'delta']) {
    await click(s, 'New chat');
    await sleep(800);
    await send(`say: ${name} reply`);
    check(`${name} chat answers`, !!(await waitText(`${name} reply`)));
  }
  await sleep(1500);
  const before = await activeTitle();
  console.log(`active ${before}`);

  // (a) Put the rail away, then rest on its button.
  await key(s, 'Ctrl+B');
  await sleep(600);
  check('rail is collapsed', !(await page("document.querySelector('[data-panel]').getBoundingClientRect().width > 4")));
  const widthClosed = await agentWidth();
  const btn = await center(BUTTON);
  await glide([700, 400], btn);
  await sleep(500);
  check('peek opens on hover', await peekOpen());
  const openGap = await lastGap('enter', 'open');
  check('it waits the open delay first', openGap >= 140 && openGap < 400, `${openGap} ms`);
  const box = await peekBox();
  check('peek sits at the left edge under the title bar, full height', box && box.x === 0 && Math.round(box.width) === 262 && box.y > 30 && box.height > 700, box);
  check('chat column width unchanged under the peek', (await agentWidth()) === widthClosed, { before: widthClosed, after: await agentWidth() });
  check('focus stays out of the peek', !(await page(`document.querySelector('${PEEK}').contains(document.activeElement)`)));
  await snap('a-peek-open-on-hover');

  // Into the panel, through the gap under the button: the grace keeps it.
  await glide(btn, [130, 300], 10);
  await sleep(600);
  check('peek stays while the pointer crosses into it', await peekOpen());

  // (b) Pick the other chat.
  const other = await page(`[...document.querySelectorAll('${PEEK} [data-activity]')].find((e) => e.getAttribute('data-active') !== 'true')?.title ?? null`);
  const otherAt = await page(`(() => { const e = [...document.querySelectorAll('${PEEK} [data-activity]')].find((e) => e.getAttribute('data-active') !== 'true'); const r = e.getBoundingClientRect(); return [Math.round(r.x + 60), Math.round(r.y + r.height / 2)]; })()`);
  await glide([130, 300], otherAt, 4);
  await click(s, `xy=${otherAt[0]},${otherAt[1]}`);
  await sleep(600);
  check('picking a chat closes the peek', !(await peekOpen()));
  const after = await activeTitle();
  check('picking a chat switches to it', after === other && after !== before, { before, other, after });
  check('rail still collapsed after picking', !(await page('document.querySelector("[data-panel]").getBoundingClientRect().width > 4')));
  await snap('b-picked-chat-peek-closed');

  // Leaving closes it after the grace.
  await glide([700, 400], btn);
  await sleep(500);
  check('reopens on hover', await peekOpen());
  await glide(btn, [130, 300]);
  await glide([130, 300], [700, 400]);
  await sleep(600);
  check('closes after leaving', !(await peekOpen()));
  check('the docked rail keeps New chat once the peek closes', await page('typeof window.connRail.newChat === "function"'));
  const closeGap = await lastGap('leave', 'close');
  check('it waits the close grace first', closeGap >= 240 && closeGap < 600, `${closeGap} ms`);

  // Escape closes it.
  await glide([700, 400], btn);
  await sleep(500);
  await key(s, 'Escape');
  await sleep(300);
  check('Escape closes the peek', !(await peekOpen()));
  await glide(btn, [700, 400]);

  // (d) A row's menu: right-click a chat in the peek.
  await glide([700, 400], btn);
  await sleep(500);
  const rowAt = await page(`(() => { const r = document.querySelector('${PEEK} [data-activity]').getBoundingClientRect(); return [Math.round(r.x + 60), Math.round(r.y + r.height / 2)]; })()`);
  await glide(btn, rowAt);
  await page(`(() => { const e = document.querySelector('${PEEK} [data-activity]'); const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 60, clientY: r.y + r.height / 2, button: 2 })); return 1; })()`);
  await sleep(400);
  const menuOpen = () => page(`!!document.querySelector('[data-slot="context-menu-content"][data-state="open"]')`);
  check('row menu opens inside the peek', await menuOpen());
  const menuAt = await center('[data-slot="context-menu-content"] [role="menuitem"]');
  await glide(rowAt, menuAt, 6);
  await sleep(700);
  check('peek stays with the pointer on the row menu', await peekOpen() && await menuOpen());
  await snap('d-row-menu-keeps-peek');
  await glide(menuAt, [900, 450], 6);
  await sleep(800);
  check('peek stays while the menu is open and the pointer is off both', await peekOpen() && await menuOpen());
  await key(s, 'Escape');
  await sleep(900);
  check('menu closed by Escape', !(await menuOpen()));
  check('peek lets go once the menu closes and the pointer is away', !(await peekOpen()));

  // The folder's own menu, from its ... button.
  await glide([900, 450], btn);
  await sleep(500);
  const more = await page(`(() => { const b = [...document.querySelectorAll('${PEEK} [data-slot="dropdown-menu-trigger"]')][0]; if (!b) return null; const r = b.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
  if (more) {
    await glide(btn, more);
    await click(s, `xy=${more[0]},${more[1]}`);
    await sleep(400);
    const ddOpen = await page(`!!document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')`);
    const ddAt = await center('[data-slot="dropdown-menu-content"] [role="menuitem"]');
    await glide(more, ddAt, 6);
    await sleep(700);
    check('folder menu opens and the peek stays', ddOpen && await peekOpen());
    await snap('d-folder-menu-keeps-peek');
    await key(s, 'Escape');
    await sleep(300);
    await key(s, 'Escape');
    await sleep(300);
  } else console.log('note: no folder menu trigger in the peek');
  await glide([130, 300], [900, 450]);
  await sleep(600);

  // Off the button along the title bar, which is the window's drag region.
  await glide([900, 450], btn);
  await sleep(500);
  check('open again for the drag region pass', await peekOpen());
  await glide(btn, [640, btn[1]], 8);
  await sleep(800);
  check('leaving into the title bar drag region closes it', !(await peekOpen()));

  // Keyboard: Tab onto the button, the first stop in the window, opens it, Tab
  // again enters it, Escape closes it.
  await glide([640, btn[1]], [900, 450]);
  await page('document.activeElement.blur(), 1');
  await key(s, 'Tab');
  await sleep(500);
  check('keyboard focus on the button opens the peek', await peekOpen() && await page(`document.activeElement === document.querySelector('${BUTTON}')`));
  await key(s, 'Tab');
  await sleep(300);
  const inside = await page(`(() => { const a = document.activeElement; return document.querySelector('${PEEK}')?.contains(a) ? a.innerText.trim() || a.title : null; })()`);
  check('Tab moves focus into the peek', !!inside, inside);
  await key(s, 'Down');
  await sleep(500);
  check('focus inside holds it with the pointer away', await peekOpen());
  await snap('e-keyboard-focus-in-peek');
  await key(s, 'Escape');
  await sleep(400);
  check('Escape closes it from the keyboard', !(await peekOpen()));

  // Dialogs from the peek: Rename, Delete and the New-chat picker.
  await glide([900, 450], AWAY);
  {
    const rows = await chatRows();
    const [keep, drop] = rows.filter(([, active]) => !active).map(([t]) => t);
    await rename(keep, 'renamed in the peek');
    check('rename took', (await dockedTitles()).includes('renamed in the peek'), await dockedTitles());
    await remove(drop);
    check('delete took', !(await dockedTitles()).includes(drop), await dockedTitles());
    await pickFolder();
  }
  await glide(AWAY, [900, 450]);

  // Docking: the click still docks, and the peek goes at once.
  await glide([900, 450], btn);
  await sleep(500);
  check('peek open before the dock click', await peekOpen());
  await click(s, `xy=${btn[0]},${btn[1]}`);
  await sleep(150);
  check('clicking docks the rail', await page('document.querySelector("[data-panel]").getBoundingClientRect().width > 100'));
  check('docking hides the peek at once', !(await page(`!!document.querySelector('${PEEK}')`)));
  await sleep(600);
  check('hover does nothing while docked', !(await peekOpen()));
  await click(s, `xy=${btn[0]},${btn[1]}`);
  await sleep(700);
  check('undocking does not bring the peek back on its own', !(await peekOpen()));
  await glide(btn, [900, 450]);

  // (c) A browser tab at full width.
  await key(s, 'Ctrl+Shift+T');
  await sleep(1500);
  await type(s, 'node server.mjs', { enter: true });
  const url = await until(() => page("(document.querySelector('#terms')?.innerText.match(/http:\\/\\/localhost:\\d+\\//) || [])[0] || null"), 20000);
  check('shop server is up', !!url, url);
  // The server toast sits on the pane at full width and freezes it by itself,
  // so it has to be gone before anything here says what froze the page.
  const toastUp = () => page("document.body.innerText.includes('Local server detected')");
  await until(toastUp, 10000);
  for (let i = 0; i < 5 && await toastUp(); i++) {
    await click(s, 'Ignore', { native: true }).catch(() => {});
    await until(async () => !(await toastUp()), 3000);
  }
  check('server toast dismissed', !(await toastUp()));
  await key(s, 'Ctrl+Shift+B');
  await sleep(1200);
  await click(s, 'css=#url');
  await type(s, url, { enter: true });
  await until(() => main("(() => { const w = electron.webContents.getAllWebContents().find((c) => /localhost:\\d+/.test(c.getURL())); return !!w && !w.isLoading(); })()"), 20000);
  await sleep(1000);
  await click(s, 'css=button:has(svg.lucide-ellipsis-vertical)');
  await sleep(400);
  await click(s, 'Preview at full width');
  await sleep(1500);
  const slot = await page("JSON.stringify(document.querySelector('#paneslot').getBoundingClientRect())").then(JSON.parse);
  // The floating chat box is a view of its own; the page is the wide one.
  const pageShown = () => main('globalThis.__previewBoxes().some((b) => b.width > 1000)');
  check('page live before the peek', !!(await until(pageLive, 5000)), { still: await page("!!document.querySelector('#paneslot .pane-still')"), shown: await pageShown() });
  check('pane is at full width from the left edge', slot.x < 10 && slot.width > 1300, slot);
  check('rail collapsed at full width', !(await page('document.querySelector("[data-panel]").getBoundingClientRect().width > 4')));
  await snap('c0-full-width-before');
  await glide([900, 450], btn);
  await sleep(1200);
  check('peek opens over the full-width page', await peekOpen());
  check('page frozen under the peek', await page("!!document.querySelector('#paneslot .pane-still')"));
  check('native page view hidden under the peek', !(await pageShown()));
  await snap('c1-full-width-peek-over-frozen-page');
  // Into the panel, across the frozen page.
  await glide(btn, [130, 400], 10);
  await sleep(600);
  check('peek holds while the pointer is on it over the page', await peekOpen());
  await glide([130, 400], [900, 450], 8);
  await sleep(1200);
  check('peek closes after leaving over the page', !(await peekOpen()));
  check('page comes back after', !(await page("!!document.querySelector('#paneslot .pane-still')")));
  check('native page view showing again', await pageShown());
  const b = await bounds(s);
  check('preview bounds match the slot after', b.match, b);
  await snap('c2-full-width-page-back');

  // The same dialogs over the full-width page.
  {
    const rows = await chatRows();
    const [keep, drop] = rows.filter(([, active]) => !active).map(([t]) => t);
    await rename(keep, 'renamed at full width', true);
    check('rename at full width took', (await dockedTitles()).includes('renamed at full width'), await dockedTitles());
    await remove(drop, true);
    check('delete at full width took', !(await dockedTitles()).includes(drop), await dockedTitles());
    await pickFolder(true);
  }

  console.log(`peek log ${await page('JSON.stringify(window.__peek)')}`);
  const traffic = net.stop();
  check('nothing reached a provider', !traffic.bad.length, traffic.bad);
} catch (e) {
  console.log(`ERROR ${e.stack}`);
  failures.push('threw');
} finally {
  await stop(s).catch(() => {});
  api.kill();
  cleanupShims();
}
console.log(failures.length ? `FAILED ${failures.join(', ')}` : 'ALL PASS');
process.exit(failures.length ? 1 : 0);
