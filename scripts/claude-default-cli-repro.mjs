/* Issue #73: the real AgentSession/SDK must omit --model on an unpicked
   Claude launch, including a second cold launch, and keep an explicit pick.
   Uses the installed CLI with a disposable HOME and the local stand-in API. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { serve } from '../.claude/skills/verify/claude-api.mjs';

const require = createRequire(import.meta.url);
const cli = execFileSync('which', ['claude'], { encoding: 'utf8' }).trim();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-default-cli-'));
const saved = { ...process.env };
const log = path.join(tmp, 'args.jsonl');
const wrapper = path.join(tmp, 'claude');
const config = path.join(tmp, '.claude');
fs.mkdirSync(config);
fs.writeFileSync(path.join(config, 'settings.json'), '{}');
fs.writeFileSync(wrapper, `#!${process.execPath}
const fs = require('fs');
const { spawn } = require('child_process');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))+'\\n');
const child = spawn(${JSON.stringify(cli)}, process.argv.slice(2), {stdio:'inherit',env:process.env});
process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
child.on('exit', (code) => process.exit(code ?? 1));
`, { mode: 0o755 });
let api;
const agents = [];
try {
  api = await serve({ project: tmp });
  for (const key of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)/.test(key)) delete process.env[key];
  Object.assign(process.env, {
    HOME: tmp, CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.port}`,
    ANTHROPIC_API_KEY: 'sk-ant-conn-verify', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  });
  const { preferBinary } = require('../src/main/driver.js');
  preferBinary(wrapper);
  const { AgentSession } = require('../src/main/agent.js');
  for (const model of [null, null, 'sonnet']) {
    const agent = new AgentSession({ cwd: tmp, mode: 'bypass', model, invoke: async () => ({ ok: true }) });
    agents.push(agent);
    const completed = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('CLI turn timed out')), 45000);
      agent.on('error', (e) => { clearTimeout(timeout); reject(new Error(String(e))); });
      agent.on('message', (m) => {
        if (m.type === 'result') { clearTimeout(timeout); resolve(); }
      });
    });
    await agent.start();
    agent.send('say: default launch verified', []);
    await completed;
    agent.stop();
  }
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).filter((args) => args.includes('--output-format'));
  assert.equal(calls.length, 3);
  for (const args of calls.slice(0, 2)) assert.ok(!args.includes('--model'), 'an unpicked launch omits --model');
  assert.equal(calls[2][calls[2].indexOf('--model') + 1], 'sonnet');
  console.log('PASS real Claude CLI: two unpicked launches omit --model; explicit Sonnet is preserved');
} finally {
  for (const agent of agents) agent.stop();
  api?.server.closeAllConnections();
  api?.server.close();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  fs.rmSync(tmp, { recursive: true, force: true });
}
