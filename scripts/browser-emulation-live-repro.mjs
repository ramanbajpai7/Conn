/* Issue #82 in real Electron. Local shop fixture, throwaway HOME and the
   verify skill's stand-in agent: no account or paid model calls. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import * as drive from '../.claude/skills/verify/drive.mjs';

const html = fs.readFileSync(new URL('../.claude/skills/verify/fixtures/shop/index.html', import.meta.url));
const server = http.createServer((_req, res) => { res.setHeader('cache-control', 'no-store'); res.end(html); });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
let s;
try {
  s = await drive.boot();
  const invoke = (tool, args = {}) => drive.invoke(s, tool, args);
  const inspect = () => invoke('evaluate', { code: `({ua:navigator.userAgent,platform:navigator.platform,touch:navigator.maxTouchPoints,dpr:devicePixelRatio,
    dark:matchMedia('(prefers-color-scheme: dark)').matches,motion:matchMedia('(prefers-reduced-motion: reduce)').matches})` });
  await invoke('navigate', { url });
  const before = await inspect();
  await invoke('setViewport', { device: 'iphone-15', colorScheme: 'dark', reducedMotion: true, cpu: 4 });
  let state = await inspect();
  assert.match(state.ua, /iPhone/);
  assert.ok(state.touch > 0);
  assert.equal(state.dpr, 3);
  assert.equal(state.dark, true);
  assert.equal(state.motion, true);
  assert.match((await invoke('state')).emulation, /iphone-15.*dark.*CPU 4/);
  for (let i = 0; i < 50; i++) {
    if (await drive.evaluate(s, 'document.querySelector("[data-slot=emulation-state]")?.textContent.includes("iphone-15")')) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(await drive.evaluate(s, 'document.querySelector("[data-slot=emulation-state]")?.textContent.includes("iphone-15")'), await drive.evaluate(s, 'document.body.innerText.slice(-1600)'));
  await drive.shot(s, '/tmp/conn-emulation-evidence/iphone-dark.png');
  await invoke('navigate', { url: `${url}?next` });
  assert.deepEqual(await inspect(), state, 'device and media survive navigation');
  const main = (code) => drive.evaluate(s, code, { main: true, awaitPromise: true });
  // A debugger detach is the same transition opening DevTools causes. The
  // pane's existing devtools-closed listener reattaches and replays overrides.
  await main(`(() => { const wc=electron.webContents.getAllWebContents().find((w)=>w.getURL().startsWith(${JSON.stringify(url)})); wc.debugger.detach(); wc.emit('devtools-closed'); return true; })()`);
  for (let i = 0; i < 50; i++) {
    if ((await inspect()).touch > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.deepEqual(await inspect(), state, 'overrides survive debugger reattachment');
  console.log('PASS device, DPR, touch, UA, dark/reduced media, navigation and reattachment');
  for (const network of ['slow-3g', 'fast-3g', 'none']) {
    await invoke('setViewport', { network });
    assert.match((await invoke('state')).emulation, /iphone-15/);
    assert.equal(await invoke('evaluate', { code: `fetch(${JSON.stringify(url)}+'?fetch='+Date.now()).then((r)=>r.ok)` }), true);
  }
  await invoke('setViewport', { network: 'offline' });
  assert.equal(await invoke('evaluate', { code: `fetch(${JSON.stringify(url)}+'?offline='+Date.now()).then(()=>false,()=>true)` }), true);
  await invoke('clearViewport');
  assert.deepEqual(await inspect(), before, 'clear restores UA, touch, DPR and media');
  assert.equal((await invoke('state')).emulation, '');
  assert.equal(await invoke('evaluate', { code: `fetch(${JSON.stringify(url)}+'?online='+Date.now()).then((r)=>r.ok)` }), true);
  console.log('PASS slow/fast network fetches, offline failure and complete reset');
  for (const device of ['pixel-8', 'ipad', 'desktop']) {
    await invoke('setViewport', { device });
    const current = await inspect();
    assert.equal(current.touch > 0, device !== 'desktop');
  }
  await invoke('setViewport', { width: 390, height: 844 });
  assert.equal((await invoke('state')).viewport, '390x844');
  await invoke('clearViewport');
  await invoke('setViewport', { device: 'iphone-15', colorScheme: 'dark' });
  await main(`(() => { const wc=electron.webContents.getAllWebContents().find((w)=>w.getURL().startsWith(${JSON.stringify(url)})); wc.debugger.detach(); return true; })()`);
  await invoke('clearViewport');
  await main(`(() => { const wc=electron.webContents.getAllWebContents().find((w)=>w.getURL().startsWith(${JSON.stringify(url)})); wc.emit('devtools-closed'); return true; })()`);
  for (let i = 0; i < 50; i++) {
    if ((await inspect()).touch === before.touch) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.deepEqual(await inspect(), before, 'a clear while detached resets on reattachment');
  console.log('PASS all presets and existing width/height calls');
} finally {
  if (s) await drive.stop(s);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
