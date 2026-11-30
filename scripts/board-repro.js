'use strict';
/* The Board, driven in a real window. Four chats are put in four states (one
   idle, one that finished while you were in another chat, one still working,
   one waiting on a permission) and each has to land in its lane. A second
   Conn window is played by a small server this script runs, advertised the
   way a window advertises itself, and `claude agents --json` is played by a
   fake CLI, so every source the Board reads is real traffic. Then the clicks:
   a card here opens its chat, a card in the other window asks that window,
   and a background session copies its attach command.

   Booted through handoff-harness.mjs on Xvfb, with HOME and CONN_CWD in a
   conn-verify-* folder. The claude on its PATH and the one the app is pointed
   at are both a stub that answers `agents --json`, `logs` and `stop` from a
   file, so no real Claude Code session can be listed or stopped. Needs a
   built renderer: `npx vite build` first. Screenshots go to BOARD_SHOTS
   (default the temp dir). */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = process.env.CONN_ROOT || path.join(__dirname, '..');
const SHOTS = process.env.BOARD_SHOTS || os.tmpdir();
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failures.push(name);
};

// Another Conn window, as far as the Board can tell: a bridge that answers
// GET /board and POST /board/open behind a token.
function peerWindow(cards) {
  const token = 'peer-token-0123456789';
  const opened = [];
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(J(body)); };
    if (req.headers['x-conn-token'] !== token) return send(401, { error: 'bad token' });
    if (req.url === '/board' && req.method === 'GET') return send(200, { cards });
    if (req.url === '/board/open' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      opened.push(JSON.parse(body));
      return send(200, { ok: true });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, token, opened, url: `http://127.0.0.1:${server.address().port}` })));
}

async function main() {
  const harness = await import(pathToFileURL(path.join(ROOT, 'scripts/handoff-harness.mjs')).href);
  const { boot, stop, evaluate, click, key, type, say, perm, shot, drag, hover } = harness.drive;
  const now = Date.now();
  const claude = harness.stubClaude([
    { id: 'a1b2c3d4', sessionId: 'out-1', name: 'Nightly flaky-test hunt', cwd: '/work/api', kind: 'background', state: 'blocked', startedAt: now - 120000 },
    { pid: 9, sessionId: 'out-2', name: 'Terminal refactor', cwd: '/work/web', kind: 'interactive', status: 'busy', startedAt: now - 90000 },
  ]);
  const s = await boot({ root: ROOT, xvfb: true });

  const peer = await peerWindow([
    { id: 'peer-s1', key: 'peer-k1', session: 'peer-s1', title: 'Migrate the API', project: '/work/api/.claude/worktrees/migrate', provider: 'codex', at: now - 60000, waiting: true, activity: { state: 'waiting', line: 'Wants to run npm test' } },
    { id: 'peer-s2', key: 'peer-k2', session: 'peer-s2', title: 'Write release notes', project: '/work/site', provider: 'claude', at: now - 30000, busy: true, activity: { state: 'working', line: 'Editing notes.md' } },
  ]);

  try {
    const js = (code) => evaluate(s, code);
    const until = async (fn, ms = 6000) => {
      const end = Date.now() + ms;
      let got;
      while (Date.now() < end && !(got = await fn())) await sleep(150);
      return got;
    };
    const newChat = async (prompt) => {
      await click(s, 'Start a chat in this folder');
      await js('window.connChat.focusComposer()');
      await until(() => js(`!!document.activeElement?.matches('#composer [contenteditable="true"]')`), 2000);
      await type(s, prompt);
      await key(s, 'Enter');
      await sleep(400);
    };
    const lanes = () => js(`(() => Object.fromEntries([...document.querySelectorAll('[data-slot="board-lane"]')].map((l) => [
      l.dataset.lane,
      [...l.querySelectorAll('[data-slot="board-card"]')].map((c) => ({ title: c.getAttribute('aria-label'), where: c.dataset.where, text: c.innerText })),
    ])))()`);

    await click(s, 'Later').catch(() => {});
    // Cards and lanes whose text runs out sideways.
    const spill = () => js(`[...document.querySelectorAll('[data-slot="board-card"], [data-slot="board-lane"]')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.getAttribute('aria-label') || el.dataset.lane)`);

    // Another window, advertised where windows advertise themselves. The pid is
    // this script's, which is alive and is not the app's own.
    const projects = path.join(s.home, '.conn', 'projects');
    fs.mkdirSync(projects, { recursive: true });
    fs.writeFileSync(path.join(projects, 'peer-window.json'), J({ url: peer.url, token: peer.token, pid: process.pid, cwds: ['/work/api', '/work/site'], cwd: '/work/api' }));

    // The CLI's own list, from the stub the app is pointed at.
    await harness.preferStub(s, claude);

    // Recent: a turn that ended while it was on screen.
    await say(s, 'All set.', { prompt: 'Tidy the README' });
    // Done: a turn that ends after you moved to another chat.
    await newChat('Fix the coupon bug');
    await say(s, 'Looking into it.', { open: true });
    await click(s, 'Start a chat in this folder');
    await say(s, 'Fixed: SAVE10 now applies once.');
    // Working: a turn still running.
    await newChat('Refactor the cart');
    await say(s, 'Working on it.', { open: true });
    // Needs you: a permission card.
    await newChat('Delete the old build');
    await say(s, 'I need to remove the old build folder.', { open: true });
    await perm(s, { tool: 'Bash', input: { command: 'rm -rf build-old' } });

    const badge = await until(() => js(`document.querySelector('[data-slot="board-needs"]')?.innerText`));
    check('rail-badge-counts-what-needs-you-here', badge === '1', J(badge));

    // The right column is open before the Board, and has to come back after.
    const rightOpen = () => js(`(() => { const r = document.querySelector('section#right'); return !!r && r.getBoundingClientRect().width > 1 && r.getBoundingClientRect().left < innerWidth; })()`);
    await js('document.activeElement?.blur()');
    await key(s, 'Ctrl+Shift+D');
    check('the-right-column-is-open-before-the-board', !!(await until(rightOpen)), 'Files did not open');

    await key(s, 'Ctrl+Shift+M');
    const shown = await until(() => js(`!!document.querySelector('[data-slot="board-page"]')`));
    check('ctrl-shift-m-opens-the-board', !!shown, 'no board page');
    check('board-takes-the-right-columns-room', !(await rightOpen()), 'right column still open');
    check('rail-stays-up', await js(`!!document.querySelector('[data-slot="board-needs"]')`), 'rail is gone');

    const got = await until(async () => {
      const l = await lanes();
      return l.needs?.some((c) => c.where === 'peer') && l.needs?.some((c) => c.where === 'outside') && l;
    }, 12000) || await lanes();
    const titles = (lane, where) => (got[lane] || []).filter((c) => !where || c.where === where).map((c) => c.title);
    check('needs-you-has-the-permission-card', titles('needs', 'here').includes('Delete the old build'), J(got.needs));
    check('working-has-the-running-turn', titles('working', 'here').includes('Refactor the cart'), J(got.working));
    check('done-has-the-turn-that-ended-unseen', titles('done', 'here').includes('Fix the coupon bug'), J(got.done));
    check('recent-has-the-idle-chat', titles('recent', 'here').includes('Tidy the README'), J(got.recent));
    check('each-chat-is-on-one-lane', ['Delete the old build', 'Refactor the cart', 'Fix the coupon bug', 'Tidy the README']
      .every((t) => Object.values(got).flat().filter((c) => c.title === t).length === 1), J(got));
    check('other-window-cards-are-shown-and-marked', titles('needs', 'peer').includes('Migrate the API') && titles('working', 'peer').includes('Write release notes')
      && got.needs.find((c) => c.title === 'Migrate the API').text.includes('other window'), J(got));
    check('a-worktree-card-names-repo-and-worktree', /api[\s\S]*migrate/.test(got.needs.find((c) => c.title === 'Migrate the API')?.text || ''), J(got.needs));
    check('outside-sessions-are-shown-and-marked', titles('needs', 'outside').includes('Nightly flaky-test hunt') && titles('working', 'outside').includes('Terminal refactor'), J(got));
    check('a-background-session-shows-its-attach-command', /claude attach a1b2c3d4/.test(got.needs.find((c) => c.title === 'Nightly flaky-test hunt')?.text || ''), J(got.needs));
    check('the-header-says-what-it-covers', /1 other/.test(await js(`document.querySelector('[data-slot="board-page"]').innerText`)), 'header');
    await shot(s, path.join(SHOTS, 'board-lanes.png'));

    // A card in the other window asks that window to open it.
    await click(s, 'css=[data-slot="board-card"][data-where="peer"][aria-label="Migrate the API"]');
    const asked = await until(() => peer.opened.length && peer.opened);
    check('a-peer-card-asks-its-window-to-open-it', !!asked && asked[0].key === 'peer-k1' && asked[0].session === 'peer-s1', J(peer.opened));
    check('the-board-stays-open-after-a-peer-open', await js(`!!document.querySelector('[data-slot="board-page"]')`), 'board closed');

    // Closing it gives the chat its room back, right column and all.
    await key(s, 'Escape');
    check('escape-closes-the-board', !!(await until(() => js(`!document.querySelector('[data-slot="board-page"]')`))), 'still open');
    check('the-right-column-comes-back', !!(await until(rightOpen)), 'right column stayed closed');

    // ------------------------------------------------ a card here opens in the sheet

    const sheet = () => js(`(() => {
      const el = document.querySelector('[data-slot="board-sheet"]');
      if (!el) return null;
      return {
        label: el.getAttribute('aria-label'),
        width: Math.round(el.getBoundingClientRect().width),
        log: el.querySelector('[role="log"]')?.innerText || '',
        composer: !!el.querySelector('#composer [contenteditable="true"]'),
        text: el.innerText,
      };
    })()`);
    const boardUp = () => js(`!!document.querySelector('[data-slot="board-page"]')`);
    const chatOutsideBoard = () => js(`!document.querySelector('[data-slot="board-page"]') && !!document.querySelector('#composer')`);

    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-card"][aria-label="Fix the coupon bug"]')`));
    await click(s, 'css=[data-slot="board-card"][data-where="here"][aria-label="Fix the coupon bug"]');
    const opened = await until(async () => { const x = await sheet(); return x?.log.includes('Fixed: SAVE10 now applies once.') && x; });
    check('a-card-here-opens-its-chat-in-a-sheet', !!opened && await boardUp(), J(await sheet()));
    check('the-sheet-has-the-chats-composer', !!opened?.composer, J(opened));
    check('the-sheet-says-the-chat-and-its-folder', /Fix the coupon bug/.test(opened?.text || '') && /shop/.test(opened?.text || '') && /Open as chat/.test(opened?.text || ''), J(opened?.text));
    check('the-chat-column-is-not-drawn-twice', (await js(`document.querySelectorAll('#composer').length`)) === 1 && (await js(`document.querySelectorAll('[role="log"]').length`)) === 1, 'two composers or transcripts');
    check('the-picked-card-reads-as-picked', await js(`document.querySelector('[data-slot="board-card"][aria-label="Fix the coupon bug"]').getAttribute('aria-current') === 'true'`), 'not marked');
    const readInSheet = await until(async () => { const l = await lanes(); return (l.recent || []).some((c) => c.title === 'Fix the coupon bug') && l; });
    check('a-chat-read-in-the-sheet-leaves-done', !!readInSheet && !(readInSheet.done || []).some((c) => c.title === 'Fix the coupon bug'), J(await lanes()));
    check('the-lanes-make-room-for-the-sheet', (await js(`getComputedStyle(document.querySelector('[data-slot="board-lanes"]')).gridTemplateColumns.split(' ').length`)) <= 2, J(await js(`getComputedStyle(document.querySelector('[data-slot="board-lanes"]')).gridTemplateColumns`)));
    check('nothing-spills-beside-the-sheet', (await spill()).length === 0, J(await spill()));
    await shot(s, path.join(SHOTS, 'board-sheet-chat.png'));

    // A reply from the sheet goes to that chat, and its answer lands there.
    // The stand-in answers through the session it started last; from here on
    // it answers through the one last sent to, which is how a real agent replies.
    await evaluate(s, `(() => { const { AgentSession } = req('./agent'); const send = AgentSession.prototype.send; AgentSession.prototype.send = function sendAndAnswer(...a) { globalThis.__agent = this; return send.apply(this, a); }; return 1; })()`, { main: true });
    await js('window.connChat.focusComposer()');
    await until(() => js(`!!document.activeElement?.closest('[data-slot="board-sheet"]')`), 2000);
    await type(s, 'Also cover SAVE20');
    await key(s, 'Enter');
    check('a-reply-from-the-sheet-is-sent', !!(await until(async () => (await sheet())?.log.includes('Also cover SAVE20'))), J((await sheet())?.log));
    await say(s, 'SAVE20 is covered too.');
    check('its-answer-lands-in-the-sheet', !!(await until(async () => (await sheet())?.log.includes('SAVE20 is covered too.'))), J((await sheet())?.log));
    check('and-the-board-is-still-up', await boardUp(), 'board closed');

    // The left edge drags it wider, and the width is kept.
    const edge = await js(`(() => { const r = document.querySelector('[data-slot="board-sheet"] > [role="separator"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const before = (await sheet()).width;
    await drag(s, edge.x, edge.y, edge.x - 120, edge.y);
    const wider = await until(async () => { const w = (await sheet())?.width; return w >= before + 100 && w; });
    check('the-sheet-drags-wider', !!wider, `${before} -> ${(await sheet())?.width}`);
    check('and-keeps-its-width', Number(await js(`localStorage.getItem('conn.board.sheet.width')`)) === wider, J(await js(`localStorage.getItem('conn.board.sheet.width')`)));

    // Escape closes the sheet, then the Board.
    await js('document.activeElement?.blur()');
    await key(s, 'Escape');
    check('escape-closes-the-sheet-first', !!(await until(async () => !(await sheet()) && await boardUp())), 'sheet or board state wrong');
    await key(s, 'Escape');
    check('then-the-board', !!(await until(chatOutsideBoard)), 'board still up');
    await key(s, 'Ctrl+Shift+M');
    await until(boardUp);
    await key(s, 'Ctrl+Shift+M');
    check('ctrl-shift-m-toggles-it-closed', !!(await until(chatOutsideBoard)), 'still open');

    // Open as chat leaves the Board with that chat on screen.
    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-card"][aria-label="Refactor the cart"]')`));
    await click(s, 'css=[data-slot="board-card"][data-where="here"][aria-label="Refactor the cart"]');
    check('a-working-chat-opens-in-the-sheet', !!(await until(async () => (await sheet())?.log.includes('Working on it.'))), J(await sheet()));
    await click(s, 'Open as chat');
    check('open-as-chat-leaves-that-chat-on-screen', !!(await until(async () => await chatOutsideBoard() && (await js(`document.querySelector('[role="log"]')?.innerText || ''`)).includes('Working on it.'))),
      J({ board: await boardUp(), log: await js(`document.querySelector('[role="log"]')?.innerText || ''`) }));

    // ------------------------------------------------ putting a card away

    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-card"][aria-label="Tidy the README"]')`));
    check('a-live-chat-offers-no-put-away', !(await js(`!!document.querySelector('[aria-label="Put away: Refactor the cart"]')`)), 'a working chat can be put away');
    await hover(s, 'css=[data-slot="board-card"][aria-label="Tidy the README"]');
    await click(s, 'css=[aria-label="Put away: Tidy the README"]');
    const gone = await until(async () => !Object.values(await lanes()).flat().some((c) => c.title === 'Tidy the README'));
    check('put-away-takes-the-card-off-the-board', !!gone, J(await lanes()));
    check('and-does-not-open-it', !(await sheet()), 'the click opened the card too');
    check('and-the-rail-files-it-as-completed', await js(`[...document.querySelectorAll('[data-sidebar="menu-button"]')].every((b) => !b.innerText.includes('Tidy the README')) || !!document.querySelector('[aria-label="Move back: Tidy the README"]')`), 'still in the open list');
    await click(s, 'Undo');
    check('undo-brings-it-back', !!(await until(async () => Object.values(await lanes()).flat().some((c) => c.title === 'Tidy the README'))), J(await lanes()));
    // From the keyboard too: Tab from the card reaches its button.
    await js(`document.querySelector('[data-slot="board-card"][aria-label="Tidy the README"]').focus()`);
    await key(s, 'Tab');
    await sleep(300);
    check('the-cards-button-is-next-in-tab-order', (await js(`document.activeElement?.getAttribute('aria-label')`)) === 'Put away: Tidy the README', J(await js(`document.activeElement?.getAttribute('aria-label')`)));
    check('and-shows-while-focused', (await js(`getComputedStyle(document.activeElement.parentElement).opacity`)) === '1', 'hidden while focused');

    // ------------------------------------------------ outside sessions

    await click(s, 'css=[data-slot="board-card"][data-where="outside"][aria-label="Nightly flaky-test hunt"]');
    const out = await until(async () => { const x = await sheet(); return x?.label === 'Claude Code session' && /Attempt 2 of 50/.test(x.text) && x; });
    check('an-outside-card-opens-a-read-only-sheet', !!out && !out.composer, J(await sheet()));
    check('the-sheet-opens-at-the-width-it-was-left', out?.width === wider, `${out?.width} vs ${wider}`);
    const field = (k) => js(`document.querySelector('[data-slot="outside-sheet"] [data-field="${k}"]')?.innerText || ''`);
    check('it-names-the-session-and-folder', (await field('Session')) === 'out-1' && (await field('Id')) === 'a1b2c3d4' && (await field('Folder')) === '/work/api', J([await field('Session'), await field('Folder')]));
    check('it-says-when-it-started-as-a-date', new RegExp(String(new Date(now - 120000).getFullYear())).test(await field('Started')), J(await field('Started')));
    check('it-says-its-state', /Blocked in the background/.test(await field('State')), J(await field('State')));
    const logText = await js(`document.querySelector('[data-slot="outside-logs"]')?.textContent || ''`);
    check('it-shows-claude-logs-without-escapes', logText.includes('Attempt 2 of 50: FAIL in cart.test.js') && !/\x1b|\[32m/.test(logText), J(logText));
    await click(s, 'css=[data-slot="board-sheet"] [aria-label="Refresh the output"]');
    check('refresh-reads-the-logs-again', !!(await until(() => claude.calls().filter((c) => c[0] === 'logs').length >= 2)), J(claude.calls()));
    await click(s, 'css=[data-slot="outside-sheet"] [data-action="copy"]');
    const copied = await until(() => evaluate(s, `electron.clipboard.readText()`, { main: true }).then((t) => t === 'claude attach a1b2c3d4' && t));
    check('the-sheet-copies-claude-attach', !!copied, 'clipboard did not get the command');
    // Once it has slid in.
    const toastSpot = () => js(`(() => {
      const t = document.querySelector('[data-sonner-toast]');
      const head = document.querySelector('[data-slot="board-sheet"] [data-slot="outside-sheet"]');
      if (!t || !head) return null;
      return { toast: t.getBoundingClientRect().top, below: head.getBoundingClientRect().top, clear: t.getBoundingClientRect().top >= head.getBoundingClientRect().top - 1 };
    })()`);
    const clear = await until(async () => (await toastSpot())?.clear, 3000);
    check('a-toast-lands-below-the-sheets-header', !!clear, J(await toastSpot()));
    await shot(s, path.join(SHOTS, 'board-sheet-outside.png'));

    // A list already on its way when Stop is pressed still has the session
    // running. With the CLI's list slowed, Stop is pressed while one is out:
    // by the time Stop says it is done, the card is drawn from a list read
    // after the stop.
    claude.slow(2000);
    const lists = () => claude.calls().filter((c) => c[0] === 'agents').length;
    const listsBefore = lists();
    const inFlight = await until(() => lists() > listsBefore, 12000);
    await click(s, 'css=[data-slot="outside-sheet"] [data-action="stop"]');
    const said = await until(() => js(`[...document.querySelectorAll('[data-sonner-toast]')].some((t) => /Stopped Nightly flaky-test hunt/.test(t.innerText))`), 12000);
    const atToast = { state: await field('State'), stop: await js(`!!document.querySelector('[data-slot="outside-sheet"] [data-action="stop"]')`) };
    check('stop-is-pressed-with-a-list-in-flight', !!inFlight, J(claude.calls()));
    check('when-stop-says-so-the-card-is-already-stopped', !!said && /Stopped in the background/.test(atToast.state) && !atToast.stop, J({ said, ...atToast }));
    claude.slow(0);
    const stopped = await until(async () => { const l = await lanes(); return (l.recent || []).find((c) => c.title === 'Nightly flaky-test hunt'); }, 10000);
    check('stop-runs-claude-stop-with-the-id', claude.calls().some((c) => c.join(' ') === 'stop a1b2c3d4'), J(claude.calls()));
    check('the-stopped-session-moves-lanes', !!stopped && /Stopped in the background/.test(stopped.text), J(await lanes()));
    check('the-sheet-follows-it-and-offers-no-stop', /Stopped in the background/.test(await field('State')) && !(await js(`!!document.querySelector('[data-slot="outside-sheet"] [data-action="stop"]')`)), J(await field('State')));
    check('nothing-runs-claude-rm', !claude.calls().some((c) => c[0] === 'rm'), J(claude.calls()));

    // Hiding a terminal session keeps it off until its state changes.
    await hover(s, 'css=[data-slot="board-card"][aria-label="Terminal refactor"]');
    await click(s, 'css=[aria-label="Hide: Terminal refactor"]');
    check('hide-takes-an-outside-card-off', !!(await until(async () => !Object.values(await lanes()).flat().some((c) => c.title === 'Terminal refactor'))), J(await lanes()));
    check('and-remembers-it-by-session-and-state', J(await js(`JSON.parse(localStorage.getItem('conn.board.hidden'))`)) === J(['out-2:busy']), J(await js(`localStorage.getItem('conn.board.hidden')`)));
    await click(s, 'Refresh the board');
    await sleep(800);
    check('it-stays-hidden-across-a-refresh', !Object.values(await lanes()).flat().some((c) => c.title === 'Terminal refactor'), J(await lanes()));
    const listed = JSON.parse(fs.readFileSync(claude.state, 'utf8'));
    listed.find((x) => x.sessionId === 'out-2').status = 'waiting';
    fs.writeFileSync(claude.state, J(listed));
    await sleep(3200);
    await click(s, 'Refresh the board');
    check('a-new-state-brings-it-back', !!(await until(async () => (await lanes()).needs?.some((c) => c.title === 'Terminal refactor'), 10000)), J(await lanes()));
    await key(s, 'Escape');
    await key(s, 'Escape');
    await until(() => js(`!document.querySelector('[data-slot="board-page"]')`));

    // The rail on the Board is yours to show or hide, and closing the Board
    // keeps what you chose.
    const railShown = () => js(`(() => { const r = document.querySelector('[title="Start a chat in this folder"]'); return !!r && r.getBoundingClientRect().width > 100; })()`);
    await key(s, 'Escape');
    await until(() => js(`!document.querySelector('[data-slot="board-page"]')`));
    await key(s, 'Ctrl+B');
    await until(async () => !(await railShown()));
    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-page"]')`));
    check('a-rail-hidden-before-the-board-stays-hidden', !(await railShown()), 'rail came back');
    await key(s, 'Ctrl+B');
    await until(railShown);
    await key(s, 'Escape');
    await until(() => js(`!document.querySelector('[data-slot="board-page"]')`));
    await sleep(300);
    check('a-rail-shown-on-the-board-stays-after-it-closes', await railShown(), 'rail hid again');

    // The palette reaches it by name.
    await key(s, 'Ctrl+K');
    await type(s, 'Board');
    await key(s, 'Enter');
    check('the-palette-opens-the-board', !!(await until(() => js(`!!document.querySelector('[data-slot="board-page"]')`))), 'palette did not open it');
    await shot(s, path.join(SHOTS, 'board-after-reading.png'));
    await key(s, 'Escape');
    await until(() => js(`!document.querySelector('[data-slot="board-page"]')`));

    // A turn that ends while the Board covers its chat has not been read,
    // even though that chat is the active one.
    await newChat('Ends behind the board');
    await say(s, 'Still going.', { open: true });
    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-page"]')`));
    await say(s, 'Finished while you were on the Board.');
    const behind = await until(async () => (await lanes()).done?.some((c) => c.title === 'Ends behind the board') && 'done');
    check('a-turn-ending-behind-the-board-is-done-not-recent', !!behind, J(await lanes()));
    const overlap = await until(() => js(`(() => {
      const t = document.querySelector('[data-sonner-toaster]');
      const head = document.querySelector('[data-slot="board-page"] > div');
      if (!t || !head) return null;
      const a = t.getBoundingClientRect();
      const b = head.getBoundingClientRect();
      return { toast: a.top, header: b.bottom, clear: a.top >= b.bottom - 1 };
    })()`));
    check('a-toast-on-the-board-lands-below-its-header', !!overlap?.clear, J(overlap));
    await key(s, 'Escape');
    await until(() => js(`!document.querySelector('[data-slot="board-page"]')`));
    await newChat('Fails behind the board');
    await say(s, 'Trying.', { open: true });
    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-page"]')`));
    await evaluate(s, `globalThis.__agent.emit('message', { type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 10 })`, { main: true });
    const failedBehind = await until(async () => (await lanes()).needs?.some((c) => c.title === 'Fails behind the board') && 'needs');
    check('a-turn-failing-behind-the-board-needs-you', !!failedBehind, J(await lanes()));
    check('and-the-rail-badge-counts-it', (await until(() => js(`document.querySelector('[data-slot="board-needs"]')?.innerText`).then((t) => t === '2' && t))) === '2',
      J(await js(`document.querySelector('[data-slot="board-needs"]')?.innerText`)));
    // Closing the Board on that chat is reading it.
    await key(s, 'Escape');
    await until(() => js(`!document.querySelector('[data-slot="board-page"]')`));
    await key(s, 'Ctrl+Shift+M');
    const read = await until(async () => { const l = await lanes(); return l.needs && !l.needs.some((c) => c.title === 'Fails behind the board') && l; });
    check('closing-the-board-on-a-chat-reads-it', !!read, J(await lanes()));

    // Long titles stay inside their card, and the right column opened beside
    // the Board makes the lanes wrap rather than squeeze.
    await key(s, 'Escape');
    await newChat(`A very long title ${'that keeps on going '.repeat(7)}end`);
    await say(s, 'ok', { open: true });
    await key(s, 'Ctrl+Shift+M');
    await until(() => js(`!!document.querySelector('[data-slot="board-page"]')`));
    check('no-card-or-lane-spills-sideways', (await spill()).length === 0, J(await spill()));
    await click(s, 'css=button[aria-label="Project files"], button[title^="Project files"]').catch(() => key(s, 'Ctrl+Shift+D'));
    await until(rightOpen);
    const cols = await until(() => js(`getComputedStyle(document.querySelector('[data-slot="board-lanes"]')).gridTemplateColumns.split(' ').length`).then((n) => n <= 2 && n));
    check('a-narrower-board-wraps-to-two-columns', !!cols, J(await js(`getComputedStyle(document.querySelector('[data-slot="board-lanes"]')).gridTemplateColumns`)));
    check('and-still-nothing-spills', (await spill()).length === 0, J(await spill()));
    await shot(s, path.join(SHOTS, 'board-beside-files.png'));
    await key(s, 'Ctrl+Shift+D');

    // Asked over its bridge to open a chat it does not hold, a window says so
    // and opens nothing.
    const own = fs.readdirSync(projects).map((n) => JSON.parse(fs.readFileSync(path.join(projects, n), 'utf8'))).find((x) => x.url !== peer.url);
    const ghost = await fetch(`${own.url}/board/open`, { method: 'POST', headers: { 'x-conn-token': own.token, 'content-type': 'application/json' }, body: J({ key: 'gone', session: 'no-such', project: '/nowhere', title: 'Ghost chat' }) }).then((r) => r.json());
    check('opening-a-chat-a-window-does-not-hold-is-refused', !!ghost.error, J(ghost));
    await sleep(500);
    check('and-no-ghost-chat-appears', !(await js(`document.body.innerText.includes('Ghost chat') || document.body.innerText.includes('nowhere')`)), 'a ghost appeared');

  } finally {
    peer.server.close();
    await stop(s);
    harness.cleanupShims();
  }

  if (failures.length) {
    console.log(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log('\nall passed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
