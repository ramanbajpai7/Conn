#!/usr/bin/env node
'use strict';
// MCP front end to the preview pane, so an agent in the terminal can see and
// drive the page instead of guessing at it. The tools are the shared table in
// src/shared/browser-tools.js; this file only carries them over stdio.
const fs = require('fs');
const { execFileSync } = require('child_process');
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');

const state = require('../cli/state');
const { browserTools, toolContent, planBatch, batchContent } = require('../src/shared/browser-tools');
const threadTool = require('../src/shared/thread-tool');
const { computerTools, COMPUTER_INSTRUCTIONS } = require('../src/shared/computer-tools');
const teamMessage = require('../src/shared/team-message');
const routineTool = require('../src/shared/routine-tool');
const memoryTool = require('../src/shared/memory-tool');
const recallTool = require('../src/shared/recall-tool');
const skillTool = require('../src/shared/skill-tool');
const actionTool = require('../src/shared/action-tool');
const workTool = require('../src/shared/work-tool');
const hireTool = require('../src/shared/hire-tool');
const gmailTool = require('../src/shared/gmail-tool');
const gmailCapability = process.env.CONN_CHAT && process.env.CONN_GMAIL_CAPABILITY;
const githubTool = require('../src/shared/github-tool');
const githubCapability = process.env.CONN_CHAT && process.env.CONN_GITHUB_CAPABILITY;

// The app starts this server for a teammate's chat with CONN_COMPUTER set when
// that teammate has a computer Docker can run. Only then are its tools listed.
const computer = process.env.CONN_COMPUTER === '1' && !!process.env.CONN_CHAT;
// The preview pane is the person's browser. A teammate with a computer of its
// own (CONN_PANE=0) is offered none of its tools: its pages go in its
// computer's Chromium.
const pane = process.env.CONN_PANE !== '0';
// message_teammate: for a teammate's chat on a team of two or more with
// messaging on (CONN_TEAM, with what the team is in CONN_TEAM_NOTE), and for
// a server started from a shell, which belongs to no chat: its messages come
// from "a terminal agent" and get no reply. A plain project chat has neither.
const team = process.env.CONN_TEAM === '1' || !process.env.CONN_CHAT;
const teamNote = process.env.CONN_CHAT ? String(process.env.CONN_TEAM_NOTE || '').trim() : '';
// The routine tools: a teammate's chat only (CONN_ROUTINES), never a shell,
// which has no teammate whose routines they would be. CONN_ROUTINES_NOTE is
// the one sentence a teammate is told about them.
const routines = process.env.CONN_ROUTINES === '1' && !!process.env.CONN_CHAT;
const routinesNote = routines ? String(process.env.CONN_ROUTINES_NOTE || '').trim() : '';
// create_teammate: the lead's chat only (CONN_HIRE), never a shell.
const hire = process.env.CONN_HIRE === '1' && !!process.env.CONN_CHAT;
const hireNote = hire ? String(process.env.CONN_HIRE_NOTE || '').trim() : '';
// The memory tools: a teammate's chat with memory on only
// (CONN_MEMORY). CONN_MEMORY_NOTE carries the tool sentences alone; the notes
// themselves never ride in an environment variable.
const memory = process.env.CONN_MEMORY === '1' && !!process.env.CONN_CHAT;
const memoryNote = memory ? String(process.env.CONN_MEMORY_NOTE || '').trim() : '';
// The history tools (phase 5b): a teammate's chat whose history Conn keeps
// (CONN_RECALL). CONN_RECALL_NOTE is the paragraph it is told about them.
const recall = process.env.CONN_RECALL === '1' && !!process.env.CONN_CHAT;
const recallNote = recall ? String(process.env.CONN_RECALL_NOTE || '').trim() : '';
// Conn skills (phase 6): a teammate's chat while Conn skills are on
// (CONN_SKILLS), whatever its memory setting. CONN_SKILLS_SAVE=0 leaves
// save_skill out. CONN_SKILLS_NOTE is the tool sentence alone; the index of
// skills rides the stable notes, never an environment variable.
const skills = process.env.CONN_SKILLS === '1' && !!process.env.CONN_CHAT;
const skillsSave = skills && process.env.CONN_SKILLS_SAVE !== '0';
const skillsNote = skills ? String(process.env.CONN_SKILLS_NOTE || '').trim() : '';
// The messenger (phase 6c): ask_person for a teammate's chat with the
// messenger on (CONN_ACTIONS), the project work tools for one that has
// projects (CONN_WORK). The notes come with them; neither is for a shell.
const actions = process.env.CONN_ACTIONS === '1' && !!process.env.CONN_CHAT;
const actionsNote = actions ? String(process.env.CONN_ACTIONS_NOTE || '').trim() : '';
const work = process.env.CONN_WORK === '1' && !!process.env.CONN_CHAT;
const workNote = actions ? String(process.env.CONN_WORK_NOTE || '').trim() : '';

/* The flags that hand the claude CLI permission rules, hooks, or the skills
   and agents that declare hooks, none of which is in a settings file the
   window reads. The CLI weighs a browser_batch call, never its steps, so the
   window is the only check on them, and it cannot see these. Claude Code
   started with one is offered no batch: each browser action is then a call
   of its own, which the CLI weighs itself. --tools is not one of them: it
   picks the built-in tools and leaves MCP tools alone. */
const OWN_RULES = ['--disallowedTools', '--disallowed-tools', '--settings', '--plugin-dir', '--plugin-dir-no-mcp', '--plugin-url',
  '--agents', '--add-dir', '--managed-settings', '--managed-settings-in-initialize', '--project-config-root'];

// The command line of the agent that started this server, word by word, or
// null when it cannot be read. On Windows Conn's node is a .cmd shim, so a
// cmd.exe stands between the two.
function parentArgs() {
  const pid = process.ppid;
  try {
    if (process.platform === 'linux') return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const line = process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p.Name -eq 'cmd.exe') { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" }; $p.CommandLine`], { encoding: 'utf8' })
      : execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' });
    return line.trim() ? line.trim().split(/\s+/).map((w) => w.replace(/^"/, '')) : null;
  } catch {
    return null;
  }
}
const parent = parentArgs();
if (!parent) process.stderr.write('conn mcp: the command line of the agent that started this server could not be read, so browser_batch is offered as usual\n');
const ownRules = (parent || []).some((a) => OWN_RULES.some((f) => a === f || a.startsWith(`${f}=`)));

// Which project the agent is working in. The window may have several open, so
// the request has to say. The terminal that started this server exports
// CONN_CWD, and that is a better answer than the shell's cwd, which drifts
// as the agent moves around the tree.
const callerCwd = () => process.env.CONN_CWD || process.cwd();

function connection() {
  if (process.env.CONN_BRIDGE_URL && process.env.CONN_TOKEN) {
    return { url: process.env.CONN_BRIDGE_URL, token: process.env.CONN_TOKEN };
  }
  const s = state.find(callerCwd());
  if (!s) throw new Error('no conn window open for this folder. Run `conn .` first.');
  return { url: s.url, token: s.token };
}

// Answers { result, caused }: the window adds what a page-changing call left
// in the console and the network, so the agent need not ask in a call of its own.
// `signal` is the MCP request's: cancelling it closes the connection, which
// the window takes as the caller giving up.
async function call(tool, args = {}, signal) {
  const { url, token } = connection();
  const headers = { 'content-type': 'application/json', 'x-conn-token': token, 'x-conn-cwd': callerCwd(), 'x-conn-report': '1' };
  // Which chat this server speaks for. The app sets it when it starts the
  // server for a chat; a server started from a shell has none, and the window
  // falls back to the chat on screen. Chat keys built from folder names are
  // not header-safe as they are.
  if (process.env.CONN_CHAT) headers['x-conn-chat'] = encodeURIComponent(process.env.CONN_CHAT);
  if (tool === gmailTool.NAME && gmailCapability) headers['x-conn-gmail-capability'] = gmailCapability;
  if (tool === githubTool.NAME && githubCapability) headers['x-conn-github-capability'] = githubCapability;
  // The window holds a batch's steps to Claude Code's PreToolUse hooks when it
  // is the client.
  if (claudeCode()) headers['x-conn-claude-code'] = '1';
  const res = await fetch(`${url}/tool/${tool}`, { method: 'POST', headers, body: JSON.stringify(args), signal });
  const body = await res.json().catch(() => ({ error: `bad response (${res.status})` }));
  if (!res.ok || body.error) throw new Error(body.error || `request failed (${res.status})`);
  return { result: body.result, caused: body.caused };
}

// The instructions go out before the client gives its name, so they follow
// the command line alone and leave the batch out wherever it might be withheld.
const server = new McpServer(
  { name: 'conn', version: '0.1.0' },
  { instructions: [
    ...(pane ? [
      'Controls the preview browser pane next to this terminal.',
      'browser_snapshot returns [ref=eN] handles that browser_click and other actions take; browser_find returns only those matching a query.',
      ...(ownRules ? [] : ['Put steps you can plan ahead in one browser_batch call; any browser tool is a step there, named bare.']),
      'Action results list console errors and failed requests seen by the time they return; later ones show in browser_console.',
      'browser_preview_list and browser_preview_start list and start the dev servers the project names in .claude/launch.json.',
    ] : []),
    ...(computer ? [COMPUTER_INSTRUCTIONS] : []),
    ...(team && teamNote ? [teamNote] : []),
    ...(routinesNote ? [routinesNote] : []),
    ...(hireNote ? [hireNote] : []),
    ...(memoryNote ? [memoryNote] : []),
    ...(recallNote ? [recallNote] : []),
    ...(skillsNote ? [skillsNote] : []),
    ...(actionsNote ? [actionsNote] : []),
    ...(workNote ? [workNote] : []),
  ].join(' ') },
);

// Claude Code says its name when it connects. CLAUDECODE in the environment
// would not do: it is inherited, so Codex started from a shell inside a Claude
// session has it too.
const claudeCode = () => server.server.getClientVersion()?.name === 'claude-code';

const wrap = (fn) => async (args, extra) => {
  try { return await fn(args || {}, extra?.signal); }
  catch (e) { return { content: [{ type: 'text', text: `error: ${e.message}` }], isError: true }; }
};

const table = pane ? browserTools(z) : [];
let batch;
for (const t of table) {
  const tool = server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.schema }, wrap(async (a, signal) => {
    // Checked here against each tool's schema, then run by the window one step
    // at a time, each under its own route and its own permission check.
    if (t.format === 'batch') {
      const steps = planBatch(a.actions, z);
      const { result } = await call('batch', { actions: steps.map((st) => ({ tool: st.name, ...st.args })) }, signal);
      return batchContent(result, fs.readFileSync);
    }
    const { result, caused } = await call(t.route ? t.route(a) : t.bridgeTool, t.map ? t.map(a) : a, signal);
    return toolContent(t, result, fs.readFileSync, { args: a, caused });
  }));
  if (t.format === 'batch') batch = tool;
}
// Reading the chat this server was started for. A server started from a shell
// belongs to no chat, so it is not offered there.
if (process.env.CONN_CHAT) {
  server.registerTool(threadTool.NAME, { description: threadTool.DESCRIPTION, inputSchema: threadTool.schema(z) }, wrap(async (a, signal) => {
    const { result } = await call('thread_read', a, signal);
    return { content: [{ type: 'text', text: String(result ?? '') }] };
  }));
}

// The teammate's computer. The window judges each call by the chat's mode and
// asks on its own card, so the agent's own approval of these is a formality.
if (computer) {
  for (const t of computerTools(z)) {
    server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.schema }, wrap(async (a, signal) => {
      const { result } = await call(t.name, a, signal);
      return toolContent(t, result, fs.readFileSync, { args: a });
    }));
  }
}

// A refusal reads "Not sent: …" with nothing in front, as on every other
// path, so the transcript tells it from a message that went.
if (team) {
  server.registerTool(teamMessage.NAME, { description: teamMessage.DESCRIPTION, inputSchema: teamMessage.schema(z) }, async (a, extra) => {
    try {
      const { result } = await call(teamMessage.ROUTE, a || {}, extra?.signal);
      return { content: [{ type: 'text', text: String(result ?? '') }] };
    } catch (e) {
      const said = String(e?.message || e);
      return { content: [{ type: 'text', text: teamMessage.isRefusal(said) ? said : teamMessage.notSent(said) }], isError: true };
    }
  });
}

// A refusal reads "Not saved: …", as on every other path.
if (routines) {
  for (const name of routineTool.NAMES) {
    server.registerTool(name, { description: routineTool.DESCRIPTIONS[name], inputSchema: routineTool.schema(name, z) }, async (a, extra) => {
      try {
        const { result } = await call(name, a || {}, extra?.signal);
        return { content: [{ type: 'text', text: String(result ?? '') }] };
      } catch (e) {
        const said = String(e?.message || e);
        return { content: [{ type: 'text', text: routineTool.isRefusal(said) ? said : routineTool.notSaved(said) }], isError: true };
      }
    });
  }
}

// Notes, as the calling chat's teammate. A refusal reads "Not
// saved: …", as on every other path.
if (memory) {
  for (const name of memoryTool.NAMES) {
    server.registerTool(name, { description: memoryTool.DESCRIPTIONS[name], inputSchema: memoryTool.schema(name, z) }, async (a, extra) => {
      try {
        const id = extra?._meta?.['claudecode/toolUseId'];
        const { result } = await call(name, { ...(a || {}), ...(typeof id === 'string' && { __toolUseId: id }) }, extra?.signal);
        return { content: [{ type: 'text', text: String(result ?? '') }] };
      } catch (e) {
        const said = String(e?.message || e);
        return { content: [{ type: 'text', text: memoryTool.isRefusal(said) ? said : memoryTool.notSaved(said) }], isError: true };
      }
    });
  }
}

// The skill tools, as the calling chat's teammate. A refusal reads "Not
// saved: …", as on every other path.
if (skills) {
  for (const name of skillTool.NAMES) {
    if (name === skillTool.SAVE && !skillsSave) continue;
    server.registerTool(name, { description: skillTool.DESCRIPTIONS[name], inputSchema: skillTool.schema(name, z) }, async (a, extra) => {
      try {
        const id = extra?._meta?.['claudecode/toolUseId'];
        const { result } = await call(name, { ...(a || {}), ...(typeof id === 'string' && { __toolUseId: id }) }, extra?.signal);
        return { content: [{ type: 'text', text: String(result ?? '') }] };
      } catch (e) {
        const said = String(e?.message || e);
        return { content: [{ type: 'text', text: skillTool.isRefusal(said) ? said : skillTool.notSaved(said) }], isError: true };
      }
    });
  }
}

for (const tool of [githubCapability && githubTool, gmailCapability && gmailTool].filter(Boolean)) {
  server.registerTool(tool.NAME, {
    description: tool.DESCRIPTION,
    inputSchema: tool.schema(z),
    annotations: { readOnlyHint: true },
  }, async (args, extra) => {
    try {
      const { result } = await call(tool.NAME, args, extra?.signal);
      return { content: [{ type: 'text', text: result }] };
    } catch (err) {
      return { content: [{ type: 'text', text: err.message }], isError: true };
    }
  });
}

// The history tools, as the calling chat's teammate. A refusal says why.
if (recall) {
  for (const name of recallTool.NAMES) {
    server.registerTool(name, { description: recallTool.DESCRIPTIONS[name], inputSchema: recallTool.schema(name, z) }, async (a, extra) => {
      try {
        const id = extra?._meta?.['claudecode/toolUseId'];
        const { result } = await call(name, { ...(a || {}), ...(typeof id === 'string' && { __toolUseId: id }) }, extra?.signal);
        return { content: [{ type: 'text', text: String(result ?? '') }] };
      } catch (e) {
        return { content: [{ type: 'text', text: String(e?.message || e) }], isError: true };
      }
    });
  }
}

// A card for the person, and project work, as the calling chat's teammate.
// A refusal says why, as on every other path.
const own = (names, refuse) => {
  for (const [name, description, schemaOf] of names) {
    server.registerTool(name, { description, inputSchema: schemaOf(z) }, async (a, extra) => {
      try {
        const id = extra?._meta?.['claudecode/toolUseId'];
        const { result } = await call(name, { ...(a || {}), ...(typeof id === 'string' && { __toolUseId: id }) }, extra?.signal);
        return { content: [{ type: 'text', text: String(result ?? '') }] };
      } catch (e) {
        return { content: [{ type: 'text', text: refuse(String(e?.message || e)) }], isError: true };
      }
    });
  }
};
if (actions) own([[actionTool.NAME, actionTool.DESCRIPTION, actionTool.schema]], (said) => (actionTool.isRefusal(said) ? said : actionTool.notShown(said)));
if (hire) own([[hireTool.NAME, hireTool.DESCRIPTION, hireTool.schema]], (said) => (hireTool.isRefusal(said) ? said : hireTool.notAdded(said)));
if (work) own(workTool.NAMES.map((n) => [n, workTool.DESCRIPTIONS[n], (zz) => workTool.schema(n, zz)]), (said) => said);

// A client lists the tools only once it has said it is initialized, so the
// batch is gone before Claude Code looks.
server.server.oninitialized = () => {
  if (ownRules && claudeCode()) batch?.remove();
};

server.connect(new StdioServerTransport()).catch((e) => {
  process.stderr.write(`conn mcp: ${e.message}\n`);
  process.exit(1);
});
