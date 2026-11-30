'use strict';
/* The chat open in the Board's sheet, deleted from the rail. The card goes,
   so the sheet should go with it, not stay up on whichever chat became active.
   And a turn that ends in the chat open in the sheet is read there, so no
   "is done" toast is raised for it. Putting the picked card away or closing
   its folder closes the sheet too; reading an old chat there, which takes its
   card off the Board, does not. Card buttons take the time's place on hover,
   and toasts stay off every card and the sheet's header.

   Booted through handoff-harness.mjs on Xvfb, with HOME and CONN_CWD in a
   conn-verify-* folder and the stub claude in place of the real one. Needs a
   built renderer: `npx vite build` first. */
const path = require('path');
const os = require('os');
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

async function main() {
  const harness = await import(pathToFileURL(path.join(ROOT, 'scripts/handoff-harness.mjs')).href);
  const { boot, stop, evaluate, click, key, type, say, shot, hover } = harness.drive;
  const claude = harness.stubClaude([]);
  const s = await boot({ root: ROOT, xvfb: true });
  try {
    const js = (code) => evaluate(s, code);
    const until = async (fn, ms = 6000) => {
      const end = Date.now() + ms;
      let got;
      while (Date.now() < end && !(got = await fn())) await sleep(150);
      return got;
    };
    await click(s, 'Later').catch(() => {});
    await harness.preferStub(s, claude);
    // Each chat on a session of its own, as real ones are.
    await evaluate(s, `(() => { const { AgentSession } = req('./agent'); const st = AgentSession.prototype.start; let n = 0;
      AgentSession.prototype.start = function (...a) { const r = st.apply(this, a); n += 1; this.sessionId = '7a7a7a7a-0000-4000-8000-00000000000' + n; (globalThis.__all ||= []).push(this); return r; }; return 1; })()`, { main: true });
    const newChat = async (prompt) => {
      await click(s, 'Start a chat in this folder');
      await js('window.connChat.focusComposer()');
      await until(() => js(`!!document.activeElement?.matches('#composer [contenteditable="true"]')`), 2000);
      await type(s, prompt);
      await key(s, 'Enter');
      await sleep(400);
    };
    const sheet = () => js(`(() => { const el = document.querySelector('[data-slot="board-sheet"]'); return el ? { head: el.firstElementChild.nextElementSibling?.innerText.split('\\n')[0] || el.innerText.split('\\n')[0], log: el.querySelector('[role="log"]')?.innerText || '' } : null; })()`);
    const pick = async (title) => {
      await js('window.connChat.board(true), 1');
      await until(() => js(`!!document.querySelector('[data-slot="board-card"][aria-label=${J(title)}]')`));
      // What a real click at the card's centre lands on: a toast over the
      // lanes would take it instead.
      const hit = await js(`(() => { const c = document.querySelector('[data-slot="board-card"][aria-label=${J(title)}]'); const r = c.getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { onCard: c.contains(el), el: el?.closest('[data-sonner-toast]') ? 'toast: ' + el.closest('[data-sonner-toast]').innerText.replace(/\\s+/g, ' ') : el?.tagName }; })()`);
      check(`the-click-on-${title.toLowerCase().replace(/\W+/g, '-')}-lands-on-the-card`, hit.onCard, `it lands on ${hit.el}`);
      await click(s, `css=[data-slot="board-card"][data-where="here"][aria-label=${J(title)}]`);
      return until(async () => { const x = await sheet(); return x?.log.includes(title) && x; });
    };
    // Every toast up, against every card and the sheet's header: none may sit on one.
    const toastsClear = () => js(`(() => {
      const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const up = [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map((t) => ({ what: t.innerText.replace(/\\s+/g, ' '), r: t.getBoundingClientRect() }));
      const under = [...document.querySelectorAll('[data-slot="board-card"]')].map((c) => ({ what: 'card ' + c.getAttribute('aria-label'), r: c.parentElement.getBoundingClientRect() }))
        .concat([...document.querySelectorAll('[data-slot="board-sheet-head"]')].map((h) => ({ what: 'sheet header', r: h.getBoundingClientRect() })));
      const over = up.flatMap((t) => under.filter((u) => hit(t.r, u.r)).map((u) => t.what + ' on ' + u.what));
      return { up: up.length, over };
    })()`);
    const toasts = () => js(`[...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\\s+/g, ' '))`);

    await say(s, 'Kept reply.', { prompt: 'Keep this chat' });
    await newChat('Delete this chat');
    await say(s, 'Doomed reply.');

    // ------------------------------------------------ a turn ending in the open sheet
    check('the-chat-opens-in-the-sheet', !!(await pick('Delete this chat')), J(await sheet()));
    await until(async () => (await toasts()).length === 0, 12000);
    await say(s, 'One more thing.', { open: true });
    await evaluate(s, `globalThis.__all.at(-1).emit('message', { type: 'result', subtype: 'success', duration_ms: 500 })`, { main: true });
    await sleep(1200);
    const raised = (await toasts()).filter((t) => /Delete this chat/.test(t));
    check('a-turn-ending-in-the-sheet-raises-no-done-toast', raised.length === 0, J(raised));

    // ------------------------------------------------ deleting the chat in the sheet
    await hover(s, 'css=[data-sidebar="menu-button"][title="Delete this chat"]');
    await click(s, 'css=[aria-label="Delete Delete this chat"]');
    await until(() => js(`!!document.querySelector('[role="dialog"]')`), 3000);
    await click(s, 'css=[role="dialog"] button:not([disabled]):last-of-type');
    await until(() => js(`![...document.querySelectorAll('[data-sidebar="menu-button"]')].some((b) => b.title === 'Delete this chat')`));
    await sleep(800);
    const after = await sheet();
    const picked = await js(`document.querySelector('[data-slot="board-card"][aria-current="true"]')?.getAttribute('aria-label') || null`);
    await shot(s, path.join(SHOTS, 'board-sheet-after-delete.png'));
    check('the-deleted-chats-card-is-gone', !(await js(`!!document.querySelector('[data-slot="board-card"][aria-label="Delete this chat"]')`)), 'still on the board');
    check('the-sheet-does-not-show-another-chat', !after, J({ sheet: after, picked }));

    // ------------------------------------------------ putting away, and an old chat read in the sheet
    const sessionOf = () => evaluate(s, 'globalThis.__all.length - 1', { main: true });
    await newChat('Old chat');
    await say(s, 'Old reply.', { open: true });
    const oldSession = await sessionOf();
    await newChat('Spare chat');
    await say(s, 'Spare reply.');
    await newChat('Bystander chat');
    await say(s, 'Bystander reply.');
    // Old chat's turn ends while another chat is on screen, so it is done and unread.
    await evaluate(s, `globalThis.__all[${oldSession}].emit('message', { type: 'result', subtype: 'success', duration_ms: 500 })`, { main: true });
    await until(async () => (await toasts()).length === 0, 12000);

    const putAwayOn = async (title) => {
      await hover(s, `css=[data-slot="board-card"][aria-label=${J(title)}]`);
      await click(s, `css=[data-slot="board-card-actions"] [aria-label=${J(`Put away: ${title}`)}]`);
    };
    check('keep-opens-in-the-sheet', !!(await pick('Keep this chat')), J(await sheet()));

    // On hover a card's buttons take its time's place: the time hides and the
    // buttons sit in its slot, clear of the title.
    const cardParts = (title) => js(`(() => {
      const btn = document.querySelector('[data-slot="board-card"][aria-label=${J(title)}]');
      const acts = btn.parentElement.querySelector('[data-slot="board-card-actions"]');
      const time = btn.querySelector('[data-slot="board-card-time"]');
      const r = (el) => el.getBoundingClientRect().toJSON();
      return {
        card: r(btn), title: r(btn.querySelector('[data-slot="board-card-title"]')), time: r(time), acts: r(acts),
        shown: getComputedStyle(acts).opacity, timeSeen: getComputedStyle(time).visibility, timeText: time.textContent,
        buttons: [...acts.querySelectorAll('button')].map((b) => ({ label: b.getAttribute('aria-label'), tip: b.title, color: getComputedStyle(b).color })),
      };
    })()`);
    await hover(s, 'css=[data-slot="board-page"] > div:first-child');
    await sleep(400);
    const before = await cardParts('Keep this chat');
    check('at-rest-the-time-shows-and-the-buttons-do-not', before.timeSeen === 'visible' && before.shown === '0' && /^(now|\d+m)$/.test(before.timeText), J(before));
    // Tab from the card reaches its button, which shows while it has the keyboard.
    await js(`document.querySelector('[data-slot="board-card"][aria-label="Keep this chat"]').focus(), 1`);
    await key(s, 'Tab');
    await sleep(400);
    const tabbed = await js(`({ on: document.activeElement?.getAttribute('aria-label'), shown: getComputedStyle(document.activeElement.closest('[data-slot="board-card-actions"]') || document.body).opacity })`);
    check('tab-reaches-the-cards-button-and-shows-it', tabbed.on === 'Put away: Keep this chat' && tabbed.shown === '1', J(tabbed));
    await js('document.activeElement?.blur(), 1');
    await hover(s, 'css=[data-slot="board-card"][aria-label="Keep this chat"]');
    await sleep(400);
    const over = await cardParts('Keep this chat');
    const apart = (a, b) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
    check('on-hover-the-time-hides-and-the-buttons-show', over.timeSeen === 'hidden' && over.shown === '1', J(over));
    check('the-buttons-sit-in-the-times-slot', over.acts.left >= over.time.left - 0.5 && over.acts.right <= over.time.right + 0.5 && over.acts.right <= over.card.right, J(over));
    check('the-buttons-do-not-cover-the-title', apart(over.acts, over.title), J(over));
    check('the-buttons-keep-their-labels', over.buttons.length > 0 && over.buttons.every((b) => b.label && b.tip), J(over.buttons));
    await shot(s, path.join(SHOTS, 'fix-hover.png'));
    await putAwayOn('Keep this chat');
    await until(async () => !(await sheet()), 3000);
    check('putting-away-the-selected-card-closes-the-sheet', !(await sheet()), J(await sheet()));
    // The put-away toast comes once main has written the mark down, which
    // under the harness can take a few seconds. Another toast may be on its
    // way out meanwhile, so it is waited for by name.
    await until(async () => (await toasts()).some((t) => /^Put away Keep this chat/.test(t)), 8000);
    await sleep(400);
    const bare = await toastsClear();
    check('a-toast-on-the-board-covers-no-card', bare.up > 0 && bare.over.length === 0, J(bare));
    await shot(s, path.join(SHOTS, 'fix-toast-board.png'));

    check('bystander-opens-in-the-sheet', !!(await pick('Bystander chat')), J(await sheet()));
    await putAwayOn('Spare chat');
    await sleep(800);
    check('putting-away-another-card-keeps-the-sheet', (await sheet())?.log.includes('Bystander chat'), J(await sheet()));
    const beside = await toastsClear();
    check('a-toast-beside-the-sheet-covers-no-card-and-not-its-header', beside.up > 0 && beside.over.length === 0, J(beside));
    await shot(s, path.join(SHOTS, 'fix-toast-sheet.png'));
    // A lane long enough to reach the bottom still scrolls its last card clear
    // of a toast. The lane under the toast is filled past its height with
    // card-sized rows and scrolled to the end, toast still up.
    const longLane = await js(`(() => {
      const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const t = document.querySelector('[data-sonner-toast]:not([data-removed="true"])');
      if (!t) return { error: 'no toast up' };
      const tr = t.getBoundingClientRect();
      const lists = [...document.querySelectorAll('[data-slot="board-lane-list"]')];
      const list = lists.find((l) => { const r = l.getBoundingClientRect(); return tr.left < r.right && r.left < tr.right; }) || lists[lists.length - 1];
      for (let i = 0; i < 30; i++) { const d = document.createElement('div'); d.dataset.filler = '1'; d.style.cssText = 'flex:none;height:56px;border:1px solid;border-radius:8px'; list.appendChild(d); }
      list.scrollTop = list.scrollHeight;
      const last = list.lastElementChild.getBoundingClientRect();
      const out = { lane: list.closest('[data-lane]')?.dataset.lane, padding: getComputedStyle(list).paddingBottom, covered: hit(tr, last) };
      list.querySelectorAll('[data-filler]').forEach((d) => d.remove());
      return out;
    })()`);
    check('a-long-lane-scrolls-its-last-card-clear-of-the-toast', longLane && !longLane.error && !longLane.covered && longLane.padding !== '0px', J(longLane));

    // Two days on, Old chat is only on the Board because it is done and unread.
    // Reading it in the sheet takes it off the Board, and the sheet stays.
    await js('(() => { const real = Date.now; Date.now = () => real() + 2 * 86400e3; return 1; })()');
    check('old-chat-opens-in-the-sheet', !!(await pick('Old chat')), J(await sheet()));
    const offBoard = await until(() => js(`!document.querySelector('[data-slot="board-card"][aria-label="Old chat"]')`), 5000);
    await sleep(800);
    check('reading-an-old-chat-takes-its-card-off-the-board', offBoard, 'still on the board');
    check('reading-an-old-chat-keeps-the-sheet', (await sheet())?.log.includes('Old chat'), J(await sheet()));

    // Closing the folder of the chat in the sheet closes the sheet, though the
    // chat itself stays open and active. A second folder is opened first: the
    // only folder in a window cannot be closed.
    const other = path.join(s.dir, 'other');
    require('fs').mkdirSync(other, { recursive: true });
    await evaluate(s, `window.conn.project.open({ dir: ${J(other)} }).then(() => 1)`, { awaitPromise: true });
    await sleep(800);
    check('the-old-chat-is-still-in-the-sheet', (await sheet())?.log.includes('Old chat'), J(await sheet()));
    const closed = await evaluate(s, `window.conn.project.close(${J(s.project)}).then((r) => r?.error || 'ok')`, { awaitPromise: true });
    await until(async () => !(await sheet()), 4000);
    check('closing-its-folder-closes-the-sheet', closed === 'ok' && !(await sheet()), J({ closed, sheet: await sheet() }));
  } finally {
    await stop(s);
    harness.cleanupShims();
  }
  console.log(failures.length ? `\nfailed: ${failures.join(', ')}` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
