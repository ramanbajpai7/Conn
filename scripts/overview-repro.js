'use strict';
/* Session details are a column docked on the chat's right, open by default
   and hidden or shown by the header's toggle or the chat's ... menu: where it
   runs, its plan, running work, connectors, the files it wrote, the PRs it
   opened, the panes to open and its usage. In a pane too narrow to share they
   float over the chat instead, and Escape or a click outside closes that. Needs
   a built renderer: `npx vite build` first. Screenshots go to OVERVIEW_SHOTS
   (default the temp dir), named with OVERVIEW_TAG. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = process.env.CONN_ROOT || path.join(__dirname, '..');
const SHOTS = process.env.OVERVIEW_SHOTS || os.tmpdir();
const TAG = process.env.OVERVIEW_TAG || 'overview';
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failures.push(name);
};

const SHOT = (name) => path.join(SHOTS, `${TAG}-${name}.png`);
const call = (id, name, input) => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const back = (id, text) => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });

async function main() {
  const drive = await import(pathToFileURL(path.join(ROOT, '.claude/skills/verify/drive.mjs')).href);
  const { boot, stop, evaluate, click, key, say, shot } = drive;
  const s = await boot({ root: ROOT, xvfb: true });

  try {
    const emit = (msg) => evaluate(s, `globalThis.__agent.emit('message', ${J(msg)})`, { main: true });
    const js = (code) => evaluate(s, code);
    const tap = (target) => click(s, target).catch((e) => console.log(`  could not click ${target}: ${e.message}`));
    const until = async (fn, ms = 5000) => {
      const end = Date.now() + ms;
      let got;
      while (Date.now() < end && !(got = await fn())) await sleep(150);
      return got;
    };
    const resize = (w, h) => evaluate(s, `electron.BrowserWindow.getAllWindows()[0].setContentSize(${w}, ${h})`, { main: true });
    const state = () => js(`(() => {
      const panel = document.querySelector('[data-slot="session-float"]');
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const all = (sel, f) => [...(panel?.querySelectorAll(sel) ?? [])].map(f);
      return {
        panel: box(panel),
        toggle: !!document.querySelector('[data-slot="session-toggle"]'),
        pressed: document.querySelector('[data-slot="session-toggle"]')?.getAttribute('aria-pressed'),
        sections: all('[data-session-section]', (e) => e.dataset.sessionSection),
        text: panel?.innerText || '',
        places: all('[data-overview-place]', (b) => ({ kind: b.dataset.overviewPlace, current: b.getAttribute('aria-current'), text: b.innerText })),
        prs: all('[data-overview-pr]', (a) => ({ id: a.dataset.overviewPr, href: a.getAttribute('href'), tag: a.tagName, text: a.innerText })),
        files: all('[data-session-file]', (b) => ({ path: b.dataset.sessionFile, text: b.innerText, tag: b.tagName })),
        tasks: all('[data-overview-task]', (b) => ({ id: b.dataset.overviewTask, text: b.innerText, tag: b.tagName })),
        plan: all('[data-plan-status]', (e) => e.dataset.planStatus),
        rightShown: !!document.querySelector('#right') && getComputedStyle(document.querySelector('#right')).display !== 'none' && document.querySelector('#right').getBoundingClientRect().width > 0,
      };
    })()`);
    const open = async () => { if (!(await state()).panel) await tap('css=[data-slot="session-toggle"]'); return until(async () => { const x = await state(); return x.panel && x; }); };

    await click(s, 'Later').catch(() => {});
    const blank = await state();
    check('empty-chat-has-no-session-toggle', !blank.panel && !blank.toggle, J(blank));

    fs.writeFileSync(path.join(s.project, 'index.html'), fs.readFileSync(path.join(s.project, 'index.html'), 'utf8').replace('Your cart', 'Your basket'));
    fs.writeFileSync(path.join(s.project, 'notes.txt'), 'first line\nsecond line\n');

    await say(s, 'Renaming the heading.', { open: true });
    await emit(call('toolu_todo', 'TodoWrite', { todos: [
      { content: 'Rename the heading', status: 'completed', activeForm: 'Renaming the heading' },
      { content: 'Write notes', status: 'in_progress', activeForm: 'Writing notes' },
      { content: 'Open a PR', status: 'pending', activeForm: 'Opening a PR' },
    ] }));
    await emit(back('toolu_todo', 'ok'));
    await emit(call('toolu_edit', 'Edit', { file_path: path.join(s.project, 'index.html'), old_string: '<h1>Your cart</h1>', new_string: '<h1>Your basket</h1>' }));
    await emit(back('toolu_edit', 'The file has been updated.'));
    await emit(call('toolu_write', 'Write', { file_path: path.join(s.project, 'notes.txt'), content: 'first line\nsecond line\n' }));
    await emit(back('toolu_write', 'File created.'));
    await emit(call('toolu_pr', 'Bash', { command: 'gh pr create --base main --title "$title" --body x' }));
    await emit(back('toolu_pr', 'https://github.com/o/r/pull/12'));
    await emit(call('toolu_pr2', 'Bash', { command: 'gh pr create --title "fix(cart): coupon rounding" --body x' }));
    await emit(back('toolu_pr2', 'https://github.com/o/r/pull/14'));
    await emit(call('toolu_dev', 'Bash', { command: 'npm run dev', run_in_background: true }));
    await emit({ type: 'system', subtype: 'task_started', task_id: 'bg1', tool_use_id: 'toolu_dev', is_backgrounded: true });
    await emit(back('toolu_dev', 'Command running in background with ID: bg1'));
    await say(s, 'Opened [fix(cart): coupon rounding](https://github.com/o/r/pull/14), after https://github.com/o/r/pull/12.');

    const docked = () => js(`!!document.querySelector('[data-slot="session-float"][data-docked]')`);
    const st = await until(async () => { const x = await state(); return x.panel && x; }) || await state();
    check('docked-open-by-default', !!st.panel && st.pressed === 'true' && await docked(), J({ panel: st.panel, pressed: st.pressed }));
    check('sections-in-order', J(st.sections) === J(['environment', 'plan', 'running', 'connectors', 'outputs', 'prs', 'places', 'usage']), J(st.sections));
    check('environment-names-folder-and-branch', /shop/.test(st.text) && /main/.test(st.text), J(st.text));
    check('plan-lists-the-todos', J(st.plan) === J(['completed', 'in_progress', 'pending']) && /Writing notes/.test(st.text), J(st.plan));
    check('places-are-changes-browser-terminal-files-worktrees', J(st.places.map((p) => p.kind)) === J(['changes', 'browser', 'terminal', 'files', 'worktrees']), J(st.places));
    check('prs-newest-first-with-title', J(st.prs.map((p) => p.id)) === J(['o/r#14', 'o/r#12']) && /coupon rounding/.test(st.prs[0]?.text), J(st.prs));
    check('a-shell-variable-title-is-not-shown', !/\$title/.test(st.text), J(st.text));
    check('prs-are-real-links', st.prs.length > 0 && st.prs.every((p) => p.tag === 'A' && p.href?.startsWith('https://github.com/')), J(st.prs));
    check('outputs-with-counts', st.files.some((f) => f.path.endsWith('index.html') && /\+1/.test(f.text) && /-1/.test(f.text)) && st.files.some((f) => f.path.endsWith('notes.txt') && /\+2/.test(f.text)), J(st.files));
    check('background-shell-listed', st.tasks.length === 1 && /npm run dev/.test(st.tasks[0].text), J(st.tasks));
    await shot(s, SHOT('1440-session-panel'));

    await key(s, 'Escape');
    await click(s, 'css=[data-chat-column]').catch(() => {});
    check('escape-and-a-click-outside-leave-the-dock', !!(await state()).panel && await docked(), 'closed');
    await tap('css=[data-slot="session-toggle"]');
    check('toggle-hides-it', !!(await until(async () => !(await state()).panel)), 'still open');
    check('hidden-is-remembered', await js(`localStorage.getItem('conn.session.closed')`) === '1', 'not stored');
    await tap('More for this chat');
    await tap('Session details');
    check('chat-menu-shows-it', !!(await until(async () => (await state()).panel)), 'not open');
    await tap('More for this chat');
    await tap('Hide session details');
    check('chat-menu-hides-it', !!(await until(async () => !(await state()).panel)), 'still open');

    await open();
    await tap('css=[data-slot="session-float"] [data-overview-place="changes"]');
    // The pane beside the chat leaves no room for the column, so it steps aside.
    const opened = await until(async () => { const x = await state(); return x.rightShown && !x.panel && x; }, 10000);
    check('a-place-opens-its-pane-and-the-column-steps-aside', !!opened, J(await state()));

    await resize(1000, 760);
    const narrow = await open();
    check('narrow-pane-floats-the-panel', !!narrow && !(await docked()), J(await state()));
    await shot(s, SHOT('narrow-1000-session-panel'));
    await key(s, 'Escape');
    check('escape-closes-the-floating-panel', !!(await until(async () => !(await state()).panel)), 'still open');
    await resize(1440, 900);

    await open();
    await tap('css=[data-slot="session-float"] [data-overview-pr="o/r#14"]');
    const browsed = await until(() => js(`(() => { const u = document.querySelector('#url'); return u && u.value.includes('github.com/o/r/pull/14') && u.value; })()`), 8000);
    check('clicking-a-pr-opens-it-in-the-browser-pane', !!browsed, J(browsed));
  } finally {
    await stop(s);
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
