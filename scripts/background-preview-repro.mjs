/* Issue #100. Execute the real main-process orchestration and renderer
   event handlers with fake native panes, plus the real tab/layout stores.
   No Electron or model is required. CONN_ROOT can point at an older checkout. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import './renderer-esm.mjs';

const root = process.env.CONN_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const main = fs.readFileSync(path.join(root, 'src/main/index.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const tabs = await import(pathToFileURL(path.join(root, 'src/renderer/ui/shell/tabs-store.js')));
const { layout, setLayout } = await import(pathToFileURL(path.join(root, 'src/renderer/ui/shell/layout-store.js')));
const section = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `source section ${start}`);
  return source.slice(from, to);
};
const showSource = section(main, 'function showPreview(', '\nconst popoutBox');
const driveSource = section(main, 'async function driveTool(', '\nfunction refusal(');
const listener = (start) => section(app, start, '\n});') + '\n});';
let sequence = 0;
let count = 0;
async function scenario({ sameProject = false, popout = false, missingTab = false } = {}) {
  const n = ++sequence;
  const projectA = `/fixture/${n}/a`;
  const projectB = sameProject ? projectA : `/fixture/${n}/b`;
  const chatA = `chat-a-${n}`, chatB = `chat-b-${n}`;
  const tabA = `tab-a-${n}`, tabB = `tab-b-${n}`;
  tabs.showPanel(projectA, chatA);
  tabs.openTab(projectA, 'browser', tabA, { chat: chatA });
  tabs.openTab(projectB, 'browser', tabB, { chat: chatB, reveal: false });
  const live = { revive: async () => {}, hold: () => {}, release: () => {} };
  const panes = new Map([[tabA, { pane: { url: 'A', ...live }, project: projectA }], [tabB, { pane: { url: 'B', ...live }, project: projectB }]]);
  const callbacks = {};
  const context = vm.createContext({
    focused: projectA, activeChat: { chat: chatA }, shownTab: tabA,
    open: new Map([[projectA, {}], [projectB, {}]]), panes,
    popout: popout ? {} : null, poppedTab: popout ? tabA : null,
    state: { focused: projectA }, activeKey: () => context.activeChat.chat,
    revealTab: tabs.revealTab,
    openPreview: () => { setLayout({ rightOpen: true }); context.shownTab = tabs.activeTab(context.focused)?.id; },
    runCommand: (_name, show) => {
      setLayout({ rightOpen: show === undefined ? !layout.rightOpen : show });
      context.shownTab = tabs.activeTab(context.focused)?.id;
    },
    focusProject: (project) => { context.focused = project; context.state.focused = project; context.shownTab = null; },
    popTo: (tab) => { context.poppedTab = tab; },
    window: { conn: { agent: { onActivity: (fn) => { callbacks.activity = fn; } }, onCommand: (fn) => { callbacks.command = fn; } } },
    send: (event, payload) => {
      if (event === 'app:command') callbacks.command(payload);
      if (event === 'agent:activity') callbacks.activity(payload);
    },
    LAUNCH_TOOLS: new Set(), TAB_TOOLS: new Set(), READS: new Set(), CAUSES: new Set(),
    overlays: {}, steps: new Map(), stepLine: () => '', tellStep: () => {},
    router: { tabFor: (actor) => actor.chat === chatA ? tabA : tabB },
    leaseFor: () => ({ acquire: async () => null, done: () => {} }),
    runTool: async (tool, args, ctx) => {
      if (tool === 'navigate') {
        const pane = ctx.getPane();
        pane.url = args.url;
        return { url: pane.url };
      }
      return ctx.showPreview(args.open);
    },
  });
  vm.runInContext(listener('window.conn.agent.onActivity('), context);
  vm.runInContext(listener('window.conn.onCommand('), context);
  vm.runInContext(showSource + '\n' + driveSource, context);
  const before = () => ({ project: context.focused, chat: context.activeChat.chat, tab: context.shownTab, popped: context.poppedTab, open: layout.rightOpen });
  if (missingTab) setLayout({ rightOpen: false });
  const original = before();
  const call = (tool, args, chat = chatB, cwd = projectB) => context.driveTool(tool, args, { cwd, actor: { id: chat, chat } });
  if (missingTab) {
    callbacks.activity({ reveal: true, project: projectA, tab: 'not-filed', actor: { chat: chatB } });
    assert.deepEqual(before(), original, 'an unfiled background tab cannot reveal the active panel');
    count++;
    return;
  }
  await call('navigate', { url: 'B-loaded' });
  assert.deepEqual(before(), original, 'background navigation keeps the focused project, chat and pane');
  assert.equal(panes.get(tabB).pane.url, 'B-loaded');
  count++;
  for (const open of [true, false, undefined]) {
    await call('preview', { open });
    assert.deepEqual(before(), original, `background browser_show(${open}) leaves the visible pane alone`);
    count++;
    if (!sameProject) {
      context.showPreview(open, projectB, null, tabB);
      assert.deepEqual(before(), original, 'a caller without a chat cannot switch another project into view');
      count++;
    }
  }
  tabs.showPanel(projectB, chatB);
  assert.equal(tabs.activeTab(projectB).id, tabB);
  assert.equal(layout.rightOpen, true, 'the background page is waiting when the person switches to its chat');
  count++;
  tabs.showPanel(projectA, chatA);
  setLayout({ rightOpen: false });
  await call('navigate', { url: 'A-loaded' }, chatA, projectA);
  assert.equal(popout ? context.poppedTab : tabs.activeTab(projectA).id, tabA);
  if (!popout) assert.equal(layout.rightOpen, true, 'foreground navigation still opens the preview');
  count++;
}
const failures = [];
for (const options of [{}, { sameProject: true }, { popout: true }, { sameProject: true, popout: true }, { sameProject: true, missingTab: true }]) {
  try { await scenario(options); console.log(`PASS ${JSON.stringify(options)}`); }
  catch (e) { failures.push(e.message); console.error(`FAIL ${JSON.stringify(options)}: ${e.message}`); }
}
assert.equal(failures.length, 0, failures.join('\n'));
console.log(`background-preview-repro: ${count} assertions passed`);
