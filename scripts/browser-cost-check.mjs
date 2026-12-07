/* What Conn's browser tools cost the model, measured rather than guessed, and
   checked against what they cost before browser_batch and the small
   screenshots (4ec715b). No model and no network beyond localhost.

   - Always-on: the definitions sent with every Claude request (name,
     description and JSON schema of each always-loaded tool), the instructions
     appended to the system prompt, and the whole tool list the conn MCP server
     gives other agents.
   - A fixed scenario on the shop fixture through the agent's real tool
     handlers: open the page, read it, fill SAVE10, click Apply, wait for
     #message.ok, read the text, screenshot. Once as seven single calls, once
     as one batch. The batch's saving is model calls, each a turn that reads
     the whole conversation again; its text is the single calls' own plus a
     number per step, so it is set against today's single calls as well as
     against the calls before this branch.
   - A screenshot at the median pane size seen in real transcripts, 1280x929.
   - What the prose names: the instructions, the MCP server's own and the
     $browser mention may name a tool as browser_<name> only when it is
     always loaded. Naming one that loads on demand steers Claude to a
     ToolSearch round trip before the call; the rest are named bare, as
     browser_batch steps, which run any tool without loading it.

   Images are counted as the model reads them: w*h/750 tokens after fitting
   the long side to 1568. Needs a built renderer: `npx vite build`. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = process.env.CONN_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { z } = require('zod');
const { browserTools, INSTRUCTIONS, ALWAYS_LOADED } = require(path.join(ROOT, 'src/shared/browser-tools.js'));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

// Measured at 4ec715b with the same method, so the comparison is like for like.
const BEFORE = {
  alwaysLoaded: 3104,      // the ten always-loaded tools, $schema key included
  instructions: 1065,
  mcpList: 9745,           // tools/list from mcp/server.js, 28 tools
  scenarioCalls: 7,
  scenarioChars: 741,
  medianShotTokens: 1585,  // 1280x929 PNG
};

const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const J = JSON.stringify;
const fit = (w, h) => { const k = Math.min(1, 1568 / Math.max(w, h)); return [Math.round(w * k), Math.round(h * k)]; };
const tokens = ({ width, height }) => { const [a, b] = fit(width, height); return Math.round((a * b) / 750); };

// --- always-on ---------------------------------------------------------------

const defSize = (t) => {
  const schema = z.toJSONSchema(z.object(t.schema));
  return t.name.length + t.description.length + J(schema).length;
};
const table = browserTools(z);
const viewportSize = defSize(table.find((t) => t.name === 'browser_viewport'));
const viewportGrowth = Math.max(0, viewportSize - 256); // before emulation options
check('viewport-definition-growth-under-250-chars', viewportGrowth < 250, `${viewportGrowth} chars`);
const always = table.filter((t) => ALWAYS_LOADED.has(t.name)).reduce((n, t) => n + defSize(t), 0);
console.log(`always-loaded definitions: ${ALWAYS_LOADED.size} tools, ${always} chars (before ${BEFORE.alwaysLoaded})`);
console.log(`appended instructions: ${INSTRUCTIONS.length} chars (before ${BEFORE.instructions})`);
check('always-loaded-no-larger', always <= BEFORE.alwaysLoaded);
check('instructions-no-longer', INSTRUCTIONS.length <= BEFORE.instructions);

const client = new Client({ name: 'browser-cost-check', version: '0' });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.join(ROOT, 'mcp/server.js')],
  // Listing needs no window; nothing here is ever called.
  env: { ...process.env, CONN_BRIDGE_URL: 'http://127.0.0.1:9', CONN_TOKEN: 'unused' },
}));
// message_teammate is listed for a server started from a shell too
// (teammates phase 3), and is not a browser tool, so the browser's cost is
// measured without it.
const { tools: listed } = await client.listTools().then((r) => ({ tools: r.tools.filter((t) => t.name !== 'message_teammate') }));
const listChars = J(listed).length;
const serverInstructions = client.getInstructions() || '';
await client.close();
console.log(`conn MCP server: ${listed.length} tools, tools/list ${listChars} chars (before ${BEFORE.mcpList}), instructions ${serverInstructions.length} chars`);
check('mcp-tool-list-with-bounded-viewport-growth', listChars <= BEFORE.mcpList + viewportGrowth);

// Recall (teammates phase 5b, spec 05b section 4.6): what the history tools
// add to every session start of a teammate whose history Conn keeps. On
// codex and the ACP agents, three definitions and the note on Conn's server;
// on Claude, search_history's definition (always loaded) and the note.
{
  const recallTool = require(path.join(ROOT, 'src/shared/recall-tool.js'));
  const recallClient = new Client({ name: 'browser-cost-check', version: '0' });
  await recallClient.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'mcp/server.js')],
    env: { ...process.env, CONN_BRIDGE_URL: 'http://127.0.0.1:9', CONN_TOKEN: 'unused', CONN_CHAT: 'c1', CONN_RECALL: '1', CONN_RECALL_NOTE: recallTool.recallNote() },
  }));
  const withRecall = (await recallClient.listTools()).tools.filter((t) => recallTool.NAMES.includes(t.name));
  const recallInstr = (recallClient.getInstructions() || '').length - serverInstructions.length;
  await recallClient.close();
  const mcpCost = J(withRecall).length + recallInstr;
  const search = { name: recallTool.SEARCH, description: recallTool.DESCRIPTIONS[recallTool.SEARCH], schema: recallTool.schema(recallTool.SEARCH, z) };
  const claudeCost = defSize(search) + recallTool.recallNote('').length;
  console.log(`recall tools: codex and ACP ${withRecall.length} tools + note ${mcpCost} chars (~${Math.round(mcpCost / 4)} tokens); Claude ${claudeCost} chars (~${Math.round(claudeCost / 4)} tokens)`);
  check('recall-three-tools', withRecall.length === 3);
  check('recall-mcp-cost-about-550-tokens', mcpCost / 4 <= 700, `${Math.round(mcpCost / 4)} tokens`);
  check('recall-claude-cost-about-250-tokens', claudeCost / 4 <= 350, `${Math.round(claudeCost / 4)} tokens`);
}

// Conn skills (teammates phase 6, spec 06 section 2.2): what a teammate's
// skills add to every session start. On codex and the ACP agents, the three
// tool definitions, the server's tool sentence and the index of six
// typical skills; on Claude with the plugin view, read_skill's definition
// (always loaded) and the one native sentence, while Claude's own skill
// listing counts against its own skill budget.
{
  const skillTool = require(path.join(ROOT, 'src/shared/skill-tool.js'));
  const connSkill = require(path.join(ROOT, 'src/shared/conn-skill.js'));
  const skillsClient = new Client({ name: 'browser-cost-check', version: '0' });
  await skillsClient.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'mcp/server.js')],
    env: { ...process.env, CONN_BRIDGE_URL: 'http://127.0.0.1:9', CONN_TOKEN: 'unused', CONN_CHAT: 'c1', CONN_SKILLS: '1', CONN_SKILLS_NOTE: skillTool.toolsNote() },
  }));
  const withSkills = (await skillsClient.listTools()).tools.filter((t) => skillTool.NAMES.includes(t.name));
  const skillsInstr = (skillsClient.getInstructions() || '').length - serverInstructions.length;
  await skillsClient.close();
  const six = [
    ['daily-digest', 'Use when asked for a digest of the day\'s work, or when a routine asks for one.'],
    ['status-report', 'Use when a weekly or project status report is due: progress, risks, decisions needed.'],
    ['repo-changes', 'Use when asked to summarise a repository\'s changes since a date, tag or branch.'],
    ['handoff-brief', 'Use when handing work to another teammate: goal, context, constraints, done-when.'],
    ['meeting-notes', 'Use when turning a transcript or rough notes into decisions, actions and questions.'],
    ['triage-inbox', 'Use when asked to sort messages into reply now, delegate, read later or archive.'],
  ].map(([name, description]) => ({ name, description, apps: name === 'triage-inbox' ? [{ id: 'gmail', connected: false }] : [] }));
  const index = connSkill.skillsIndex({ skills: six, prefix: 'mcp__conn__' });
  const tools = J(withSkills).length + skillsInstr;
  const native = connSkill.skillsIndex({ skills: six, native: true });
  const read = { name: skillTool.READ, description: skillTool.DESCRIPTIONS[skillTool.READ], schema: skillTool.schema(skillTool.READ, z) };
  const claudeCost = defSize(read) + native.length;
  console.log(`skills: codex and ACP index ${index.length} chars (~${Math.round(index.length / 4)} tokens) + ${withSkills.length} tools and sentence ${tools} chars (~${Math.round(tools / 4)} tokens); Claude ${claudeCost} chars (~${Math.round(claudeCost / 4)} tokens)`);
  check('skills-three-tools', withSkills.length === 3);
  check('skills-index-about-250-tokens', index.length / 4 <= 300, `${Math.round(index.length / 4)} tokens`);
  check('skills-tools-about-450-tokens', tools / 4 <= 500, `${Math.round(tools / 4)} tokens`);
  check('skills-claude-sentence-about-60-tokens', native.length / 4 <= 100, `${Math.round(native.length / 4)} tokens`);
}

// --- what the prose names --------------------------------------------------------

const mentionBlock = async (provider) => {
  const { rolldown } = await import('rolldown');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-mentions-'));
  try {
    const bundle = await rolldown({ input: path.join(ROOT, 'src/renderer/ui/lib/conn-mentions.js'), platform: 'node', logLevel: 'silent' });
    await bundle.write({ file: path.join(dir, 'mentions.cjs'), format: 'cjs' });
    return require(path.join(dir, 'mentions.cjs')).MENTIONS.browser.block({ provider });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const onDemand = (text) => [...new Set(text.match(/browser_[a-z_]+/g) || [])].filter((n) => !ALWAYS_LOADED.has(n));
for (const [where, text] of [
  ['instructions', INSTRUCTIONS],
  ['mcp-instructions', serverInstructions],
  ['claude-mention', await mentionBlock('claude')],
  ['acp-mention', await mentionBlock('cursor')],
]) {
  const named = onDemand(text);
  check(`${where}-names-only-always-loaded-tools`, named.length === 0, named.length ? `names ${named.join(', ')}, which load on demand` : '');
}

// `--static` stops here: the definitions and notes only, with no app booted,
// for a quick check while building.
if (process.argv.includes('--static')) {
  console.log(failures.length ? `\nFAILED: ${failures.join(', ')}` : '\nstatic part passed (the scenario was not run)');
  process.exit(failures.length ? 1 : 0);
}

// --- the scenario, through the real handlers -----------------------------------

const drive = await import(pathToFileURL(path.join(ROOT, '.claude/skills/verify/drive.mjs')).href);
const s = await drive.boot({ root: ROOT, xvfb: true });
let server;
try {
  server = spawn(process.execPath, ['server.mjs'], { cwd: s.project, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise((res, rej) => {
    server.stdout.on('data', (d) => { const m = /Local: (\S+)/.exec(String(d)); if (m) res(m[1]); });
    server.on('exit', () => rej(new Error('the shop server exited')));
  });
  await drive.invoke(s, 'state'); // starts the chat the handlers belong to

  // Each call goes through AgentSession.browserHandlers, the functions the SDK
  // server runs, so the text and pictures are exactly what the model gets.
  // Auto mode, as a single call the CLI had already approved would be.
  const call = (calls) => drive.evaluate(s, `(async () => {
    const { nativeImage } = electron;
    const a = globalThis.__agent;
    a.mode = 'auto';
    const hs = new Map(a.browserHandlers(req('zod').z).map((h) => [h.name, h]));
    const out = [];
    for (const [name, args] of ${J(calls)}) {
      const r = await hs.get(name).handler(args, { _meta: { 'claudecode/toolUseId': 'cost-' + out.length } });
      out.push({
        name, isError: !!r.isError,
        text: r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\\n'),
        images: r.content.filter((b) => b.type === 'image').map((b) => ({ mime: b.mimeType, ...nativeImage.createFromBuffer(Buffer.from(b.data, 'base64')).getSize() })),
      });
    }
    return out;
  })()`, { main: true, awaitPromise: true });

  const steps = [
    ['navigate', { url }],
    ['snapshot', {}],
    ['fill', { target: '#coupon', value: 'SAVE10' }],
    ['click', { target: '#apply' }],
    ['wait', { selector: '#message.ok', timeout: 3000 }],
    ['text', {}],
    ['screenshot', {}],
  ];
  const sum = (results) => ({
    calls: results.length,
    chars: results.reduce((n, r) => n + r.text.length, 0),
    images: results.flatMap((r) => r.images).map((i) => `${i.width}x${i.height} ${i.mime} ~${tokens(i)} tokens`),
    failed: results.some((r) => r.isError),
  });

  const single = sum(await call(steps.map(([tool, args]) => [`browser_${tool}`, args])));
  const batched = await call([['browser_batch', { actions: steps.map(([tool, args]) => ({ tool, ...args })) }]]);
  const batch = sum(batched);
  console.log(`scenario as single calls: ${single.calls} calls, ${single.chars} result chars, images ${J(single.images)} (before ${BEFORE.scenarioCalls} calls, ${BEFORE.scenarioChars} chars)`);
  console.log(`scenario as one batch: ${batch.calls} call, ${batch.chars} result chars, images ${J(batch.images)}`);
  console.log(`model calls: ${single.calls} single, ${batch.calls} batched; that is the batch's saving`);
  console.log(`result text: the batch ${batch.chars} chars, the same steps as single calls today ${single.chars} (${batch.chars - single.chars >= 0 ? '+' : ''}${batch.chars - single.chars}, its step numbers), single calls before this branch ${BEFORE.scenarioChars}`);
  console.log(`--- the batch result the model reads ---\n${batched[0].text}\n---`);
  check('scenario-runs', !single.failed && !batch.failed);
  check('batch-confirms-the-coupon', /SAVE10 applied: \$4\.00 off/.test(batched[0].text));
  check('batch-is-one-call', batch.calls === 1);
  check('batch-text-smaller-than-before', batch.chars < BEFORE.scenarioChars, `${batch.chars} < ${BEFORE.scenarioChars}`);
  check('batch-sends-its-screenshot', batch.images.length === 1);

  // The median pane in real transcripts was 1280x929; emulate it for one shot.
  await drive.invoke(s, 'setViewport', { width: 1280, height: 929 });
  const [low, high] = await call([['browser_screenshot', {}], ['browser_screenshot', { detail: 'high' }]]);
  await drive.invoke(s, 'clearViewport');
  const lowTokens = tokens(low.images[0]);
  console.log(`median-size screenshot: default ${low.images[0].width}x${low.images[0].height} ${low.images[0].mime} ~${lowTokens} tokens (before ~${BEFORE.medianShotTokens}), detail high ${high.images[0].width}x${high.images[0].height} ~${tokens(high.images[0])} tokens`);
  console.log(`  note: ${low.text}`);
  check('default-shot-at-most-650-tokens', lowTokens <= 650, `${lowTokens}`);
  check('default-shot-is-jpeg', low.images[0].mime === 'image/jpeg');
  check('high-detail-is-larger', tokens(high.images[0]) > lowTokens);
  const saved = /(\d+)x(\d+) saved to (.+)$/m.exec(low.text);
  check('full-png-kept', !!saved && saved[1] === '1280' && saved[3].endsWith('.png'), low.text);

  // Defaults for reading a long page: a page's worth, and a note that says how
  // much there was.
  await drive.invoke(s, 'evaluate', { code: `document.body.insertAdjacentHTML('beforeend', '<p>' + 'lorem ipsum '.repeat(5000) + '</p>')` });
  const [text, html] = await call([['browser_text', {}], ['browser_html', {}]]);
  console.log(`long page: text ${text.text.length} chars, html ${html.text.length} chars`);
  check('text-default-8000', /truncated at 8000 of \d+ characters/.test(text.text) && text.text.length < 8200);
  check('html-default-20000', /truncated at 20000 of \d+ characters/.test(html.text) && html.text.length < 20200);
} finally {
  server?.kill();
  await drive.stop(s);
}

if (failures.length) {
  console.log(`\n${failures.length} FAIL(s): ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\nbrowser-cost-check: all passed');
process.exit(0);
