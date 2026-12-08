/* Real Electron regression for #195, using only disposable history and the
   verify driver's stand-in agent. PATH needs xvfb-run for the hidden display. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, stop, evaluate, click, say, shot } from '../.claude/skills/verify/drive.mjs';

const id = 'tm_abcdef123456';
const old = '11111111-1111-4111-8111-111111111111';
const newer = '22222222-2222-4222-8222-222222222222';
const oldAt = Date.now() - 120000;
const newAt = oldAt + 60000;
let fixture;
const write = fs.writeFileSync;
fs.writeFileSync = function(file, data, ...args) {
  const result = write.call(this, file, data, ...args);
  if (String(file).endsWith('/home/.conn/open-projects.json')) {
    const home = path.dirname(path.dirname(file));
    const project = JSON.parse(data)[0];
    const closed = path.join(path.dirname(home), 'routine-project');
    fs.mkdirSync(closed, { recursive: true });
    write(path.join(home, '.conn', 'teammates.json'), JSON.stringify([{ id, name: 'Bram', dir: project, provider: 'claude', review: false }]));
    write(path.join(home, '.conn', 'chat-teammates.json'), JSON.stringify({
      [old]: { teammate: id, reply: 'The shop is one cart', dir: project, at: oldAt },
      [newer]: { teammate: id, reply: 'Morning check done', dir: closed, at: newAt },
    }));
    for (const [session, cwd, at, answer] of [[old, project, oldAt, 'The shop is one cart'], [newer, closed, newAt, 'Morning check done']]) {
      const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
      fs.mkdirSync(dir, { recursive: true });
      const rows = [{ type: 'user', message: { role: 'user', content: 'Check the shop' } },
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: answer }] } }];
      write(path.join(dir, `${session}.jsonl`), rows.map((r, i) => JSON.stringify({ ...r, cwd, sessionId: session, uuid: `${session}-${i}`, timestamp: new Date(at).toISOString() })).join('\n') + '\n');
    }
    fixture = { project, closed };
  }
  return result;
};
let s;
try {
  s = await boot({ xvfb: true });
  fs.writeFileSync = write;
  const page = (code) => evaluate(s, code, { awaitPromise: true });
  const until = async (fn) => {
    const end = Date.now() + 12000;
    while (Date.now() < end) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('UI did not reach the expected state');
  };
  const preview = () => page(`document.querySelector('[data-teammate="${id}"]')?.innerText || ''`);
  await until(async () => (await preview()).includes('Morning check done'));
  console.log('PASS newer reply in a closed folder beats a recently touched old transcript');
  // The boot splash can still cover a mounted row. Wait for it to receive
  // pointer events before clicking, rather than clicking through the splash.
  await until(() => page(`(() => {
    const el = document.querySelector('[data-teammate="${id}"]');
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })()`));
  await click(s, `css=[data-teammate="${id}"]`);
  await until(() => page(`!!document.querySelector('#composer') && document.body.innerText.includes('Morning check done')`));
  assert.ok((await page('window.conn.agent.history()')).projects.some((p) => p.dir === fixture.closed), 'click opens the latest chat folder');
  console.log('PASS teammate click opens the newer chat folder');
  // Reopening a fixture uses the same entry point as picking its rail row.
  await page(`window.connChat.open(${JSON.stringify({ id: old, project: fixture.project, provider: 'claude', teammate: id, title: 'Check the shop' })})`);
  await until(() => page(`document.body.innerText.includes('The shop is one cart')`));
  await page('window.connRail.refresh()');
  await until(async () => (await preview()).includes('Morning check done'));
  const history = await page('window.conn.agent.history()');
  assert.equal(history.teammateLatest[id].id, newer);
  console.log('PASS reopening the first chat preserves the latest saved preview');
  await say(s, 'A fresh follow-up in the first chat', { prompt: 'Check again' });
  await until(async () => (await preview()).includes('A fresh follow-up in the first chat'));
  await page('window.connRail.refresh()');
  assert.equal((await page('window.conn.agent.history()')).teammateLatest[id].reply, 'A fresh follow-up in the first chat');
  console.log('PASS an actual new reply in the older chat becomes the latest');
  while (await page(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === 'Later')`)) await click(s, 'Later');
  const screenshot = process.env.SHOT_PATH || '/tmp/conn-teammate-preview.png';
  await shot(s, screenshot);
  console.log(`png ${screenshot}`);
} catch (error) {
  if (s) {
    console.log(await evaluate(s, 'document.body.innerText'));
    console.log(await evaluate(s, 'window.conn.agent.history()', { awaitPromise: true }));
    console.log('png', await shot(s, '/tmp/conn-teammate-preview-failure.png'));
  }
  throw error;
} finally {
  fs.writeFileSync = write;
  if (s) await stop(s);
}
