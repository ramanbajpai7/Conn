/* Issue #100 in real Electron, with the verify skill's stand-in Claude
   sessions and a local page server. Uses a throwaway HOME, no model calls.
   Requires a renderer build, Electron's node-pty rebuild and a display. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import * as drive from '../.claude/skills/verify/drive.mjs';

const J = JSON.stringify;
const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<title>${req.url}</title><h1>${req.url}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let s;
try {
  s = await drive.boot();
  console.log('ready: throwaway app');
  const main = (code) => drive.evaluate(s, code, { main: true, awaitPromise: true });
  const page = (code) => drive.evaluate(s, code, { awaitPromise: true });
  const wait = async (fn) => {
    for (let i = 0; i < 80; i++) {
      if (await fn()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('timed out waiting for the app');
  };
  // The stock stand-in reuses one session id. Give each fake session its own
  // id so the rail keeps the three fixture conversations distinct.
  await main(`(() => {
    const p = req('./agent').AgentSession.prototype;
    const start = p.start;
    globalThis.__previewAgents = [];
    p.start = async function () {
      await start.call(this);
      this.sessionId = req('crypto').randomUUID();
      globalThis.__previewAgents.push(this);
    };
    return true;
  })()`);
  const invoke = (i, tool, args) => main(`globalThis.__previewAgents[${i}].invoke(${J(tool)}, ${J(args)}, {id:'main'})`);
  const settle = () => page('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const visible = () => main(`electron.BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children)
    .filter((v) => v.__shown !== false && v.getBounds().width > 100 && v.getBounds().height > 100)
    .map((v) => v.webContents?.getURL()).filter((url) => url?.startsWith(${J(base)}))`);
  const snapshot = async () => ({
    focused: (await page('window.conn.project.info()')).focused,
    chat: await page(`document.querySelector('[data-active="true"][data-activity]')?.title`),
    visible: await visible(),
  });
  const startChat = async (label, expected, control = 'css=button[title="Start a chat in this folder"]') => {
    await drive.click(s, control);
    await drive.type(s, label);
    await drive.key(s, 'Enter');
    await wait(async () => await main('globalThis.__previewAgents.length') === expected);
    console.log(`ready: ${label}`);
  };
  await drive.say(s, 'Chat A ready', { prompt: 'Chat A' });
  await invoke(0, 'navigate', { url: `${base}/A` });
  console.log('ready: page A');
  await wait(async () => (await visible()).includes(`${base}/A`));
  await startChat('Chat B', 2);
  await drive.click(s, 'css=button[title="Chat A"]');
  await wait(async () => (await visible()).includes(`${base}/A`));
  const before = await snapshot();
  assert.equal(before.chat, 'Chat A');
  await drive.shot(s, '/tmp/conn-preview-evidence/before.png');
  for (const tool of ['navigate', 'preview']) {
    await invoke(1, tool, tool === 'navigate' ? { url: `${base}/B` } : { open: true });
    await settle();
    await wait(async () => (await visible()).includes(`${base}/A`));
    assert.deepEqual(await snapshot(), before, `same-project background ${tool} leaves Chat A visible`);
  }
  await drive.click(s, 'css=button[title="Chat B"]');
  await wait(async () => (await visible()).includes(`${base}/B`));
  console.log('PASS same-project background navigation/show and switching to its loaded page');

  const other = path.join(s.dir, 'other-project');
  fs.mkdirSync(other);
  await main(`(() => { electron.dialog.showOpenDialog = async () => ({canceled:false,filePaths:[${J(other)}]}); return true; })()`);
  await drive.click(s, 'css=button[title="Open another folder in this window"]');
  await wait(async () => (await page('window.conn.project.info()')).focused === other);
  await drive.click(s, 'css=button[title="New chat in…"]');
  await startChat('Chat C', 3, 'other-project');
  assert.equal(await main('globalThis.__previewAgents[2].cwd'), other, 'Chat C runs in the second project');
  await drive.click(s, 'css=button[title="Chat A"]');
  await wait(async () => (await visible()).includes(`${base}/A`));
  for (const tool of ['navigate', 'preview']) {
    await invoke(2, tool, tool === 'navigate' ? { url: `${base}/C` } : { open: true });
    await settle();
    assert.deepEqual(await snapshot(), before, `cross-project background ${tool} leaves Chat A visible`);
  }
  await drive.shot(s, '/tmp/conn-preview-evidence/after.png');
  await drive.click(s, 'css=button[title="Chat C"]');
  await wait(async () => (await visible()).includes(`${base}/C`));
  console.log('PASS cross-project background navigation/show and switching to its loaded page');
} finally {
  if (s) await drive.stop(s);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
