'use strict';
const { modelsFrom, configOption } = require('./acp-models');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { AcpRpc, HANDSHAKE_MS } = require('./acp-rpc');
const { isMode, normalizeMode, decideCodex, browserTool } = require('../modes');
const { READS } = require('../pane-lease');
const { INSTRUCTIONS, BROWSER_BY_TITLE } = require('../../shared/browser-tools');
const { refusal: guardRefusal } = require('../../shared/project-guard');
const { computerTool } = require('../../shared/computer-tools');
const { teamTool } = require('../../shared/team-message');
const { routineTool } = require('../../shared/routine-tool');
const { memoryTool } = require('../../shared/memory-tool');
const { recallTool } = require('../../shared/recall-tool');
const { skillTool } = require('../../shared/skill-tool');
const { gmailTool } = require('../../shared/gmail-tool');
const { githubTool } = require('../../shared/github-tool');
const { actionTool } = require('../../shared/action-tool');
const { workTool } = require('../../shared/work-tool');
const { hireTool } = require('../../shared/hire-tool');
const { classify } = require('../../shared/turn-error');
const shellEnv = require('../shell-env');
const { acpFiles } = require('../../shared/unified-diff');
const { todoInput } = require('../../shared/plan');

const CLIENT = {
  name: 'conn',
  title: 'Conn',
  version: (() => {
    try { return require('../../../package.json').version; } catch { return '0.0.0'; }
  })(),
};

const KIND_TOOL = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Edit',
  move: 'Edit',
  search: 'Grep',
  execute: 'Bash',
  think: 'Read',
  fetch: 'WebFetch',
  other: 'Tool',
};

/* What a mode needs from the process and from session/new, as opposed to the
   session mode, which can be switched at any time. A session started under
   other settings than its mode now needs is stale, and only a new one fixes it. */
const launchOf = ({ argv = [], env = {}, meta = null }) => JSON.stringify([argv, env, meta]);

/* The agent moved its own mode, as Cursor does when a plan is approved. Only
   entering or leaving plan says anything about Conn's mode, because one
   working mode on the agent's side stands for three on Conn's. Leaving plan
   lands on Ask, the same as approving a plan does for claude. */
function followAgent(mode, agentMode, table) {
  const plan = table.plan.session;
  if (!plan) return mode;
  if (agentMode === plan) return 'plan';
  return mode === 'plan' ? 'ask' : mode;
}

/* Same words Claude and Codex get, plus the disambiguation Codex needed when
   another browser skill was competing. ACP agents (Cursor, Grok, OpenCode)
   only see MCP tool lists unless we say this out loud on the first turn. */
const ACP_INSTRUCTIONS = [
  INSTRUCTIONS,
  'These browser_* tools from the conn MCP server drive the preview pane inside this app, which is the browser the human is looking at.',
  'Use them for anything to do with a page. Any other browser tool or skill you have drives a different window that nobody can see.',
].join(' ');

// Every preface a release has sent, word for word, newest first. A chat keeps
// the one it was started with, so history has to know them all to strip it.
const ACP_PREFACES = [
  ACP_INSTRUCTIONS,
  'You are working next to a live preview browser. It is a real Chromium view the human can see. Use browser_navigate to load a URL (bare ports work: "3000" becomes http://localhost:3000). Call browser_show when you want the human to see the pane; it starts hidden and the page keeps working while closed. Call browser_snapshot to perceive the page: it returns [ref=eN] handles that browser_click, browser_fill and browser_hover accept. browser_find returns only the refs matching a query. A ref from before a navigation or reload errors as stale, so snapshot again after loading a page. After any action that should have changed something, check browser_console and browser_network before concluding it worked. The pane has tabs. browser_tabs lists this chat\'s tabs, which one you are driving and which one the human is looking at. The tab you start on may hold the person\'s own app, so open another with browser_tab_new for anything unrelated, such as documentation or research, rather than navigating away from it. browser_tab_select changes which tab your other browser tools act on. A subagent\'s first browser_navigate opens a tab of its own. These browser_* tools from the conn MCP server drive the preview pane inside this app, which is the browser the human is looking at. Use them for anything to do with a page. Any other browser tool or skill you have drives a different window that nobody can see.',
  'You are working next to a live preview browser. It is a real Chromium view the human can see. Use browser_navigate to load a URL (bare ports work: "3000" becomes http://localhost:3000). Call browser_show when you want the human to see the pane; it starts hidden and the page keeps working while closed. Call browser_snapshot to perceive the page: it returns [ref=eN] handles that browser_click, browser_fill and browser_hover accept. browser_find returns only the refs matching a query. A ref from before a navigation or reload errors as stale, so snapshot again after loading a page. After any action that should have changed something, check browser_console and browser_network before concluding it worked. These browser_* tools from the conn MCP server drive the preview pane inside this app, which is the browser the human is looking at. Use them for anything to do with a page. Any other browser tool or skill you have drives a different window that nobody can see.',
];

const BROWSER_NAME = /^(?:mcp__(?:preview|conn)__)?browser_\w+$/;

// Copilot titles an MCP call server-tool, as in conn-browser_navigate, and
// asks permission for it under the title the server gave it, "Open a URL".
// The browser tool a name stands for, or null.
function browserNamed(raw) {
  const name = BROWSER_BY_TITLE.get(raw) ?? raw.replace(/^conn-(?=browser_)/, '');
  return browserTool(name) || BROWSER_NAME.test(name) ? name : null;
}

const textOf = (v) => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join('\n');
  if (typeof v === 'object') {
    if (v.type === 'diff' && typeof v.path === 'string') return v.path;
    if (typeof v.text === 'string') return v.text;
    if (v.content) return textOf(v.content);
    try { return JSON.stringify(v); } catch { return String(v); }
  }
  return String(v);
};

function mcpEnv(env) {
  return Object.entries(env || {})
    .filter(([, v]) => v != null)
    .map(([name, value]) => ({ name, value: String(value) }));
}

/* Prefer a concrete MCP / browser tool name over ACP's coarse kind bucket.
   kind "other" used to become "Tool" and skip browser READS auto-allow.
   The kind is what the row is called. The file and the title have to ride
   along on the input, or that row is just the word "Edit": ACP puts the
   path on `locations` or `path`, not on `file_path`. */
function callInput(update) {
  const raw = update?.rawInput && typeof update.rawInput === 'object' ? { ...update.rawInput } : {};
  const locations = Array.isArray(update?.locations) ? update.locations : [];
  if (locations.length && !raw.locations) raw.locations = locations;
  const loc = locations.map((l) => (typeof l === 'string' ? l : l?.path || l?.uri || '')).find(Boolean);
  if (loc && !raw.file_path && !raw.path && !raw.filePath) raw.path = String(loc);
  // A title that only names a browser tool says nothing the row does not.
  const title = typeof update?.title === 'string' ? update.title : '';
  if (title && raw.title == null && !browserNamed(title)) raw.title = title;
  // `files` is ours. OpenCode's rawInput has its own, a list of patches.
  const files = acpFiles(update?.content);
  if (files.length) raw.files = files;
  else delete raw.files;
  return raw;
}

/* Whether a call an ACP agent reports is one of Conn's own conn MCP tools,
   and which: the browser_* or computer_* name, or null. This is what the
   permission decision trusts, so it trusts only what the agent cannot dress
   up: the server-qualified name the CLI itself puts on an MCP call
   (mcp__conn__browser_click, conn-computer_exec from Copilot, conn_ the way
   OpenCode joins server and tool), and never
   on a call whose kind says it runs, edits or deletes something on this
   machine. A title is text the model can choose (a shell tool's description
   becomes its title), so "Run a command on the computer" or "Open a URL"
   alone names nothing; toolOf below still uses titles, for the row's label.
   message_teammate is Conn's the same way, by its server-qualified name
   only (teammates phase 3), and so are the routine tools (phase 4) and the
   memory tools (phase 5), the skill tools (phase 6) and the history tools
   (phase 5b). */
const OWN_NAME = /^(?:mcp__conn__|conn-|conn_)((?:browser|computer)_\w+|message_teammate|create_routine|list_routines|update_routine|create_teammate|remember|update_memory|list_memories|list_skills|read_skill|save_skill|search_history|read_history|work|ask_person|start_project_work|project_work_status|stop_project_work|github_read|gmail_read)$/;
const HOST_KINDS = new Set(['execute', 'edit', 'delete', 'move']);
function ownTool(call) {
  const kind = call?.kind || call?._meta?.['x.ai/tool']?.kind;
  if (HOST_KINDS.has(kind)) return null;
  const raw = call?.rawInput && typeof call.rawInput === 'object' ? call.rawInput : null;
  for (const n of [call?.title, raw?.name, raw?.tool, raw?.toolName, raw?.mcpTool]) {
    const m = typeof n === 'string' ? OWN_NAME.exec(n) : null;
    if (!m) continue;
    if (browserTool(m[1]) || BROWSER_NAME.test(m[1]) || computerTool(m[1]) || teamTool(m[1]) || routineTool(m[1]) || hireTool(m[1]) || memoryTool(m[1]) || skillTool(m[1]) || recallTool(m[1]) || actionTool(m[1]) || workTool(m[1]) || githubTool(m[1]) || gmailTool(m[1])) return m[1];
  }
  return null;
}

/* How a permission request is answered: 'allow' or 'deny' at once, or
   'card' for the person. `ownCalls` is the session's map of call ids whose
   row named a conn tool (Copilot asks under the title alone). */
function permissionOf(mode, call, ownCalls = new Map()) {
  // Ours only by a name the agent cannot choose (see ownTool). Anything else
  // that merely looks like ours by its title is judged as what it is, an
  // unknown tool: refused in Plan, asked about in Ask and Auto.
  const kind = call?.kind || call?._meta?.['x.ai/tool']?.kind;
  const own = ownTool(call) || (!HOST_KINDS.has(kind) && call?.toolCallId ? ownCalls.get(call.toolCallId) : null) || null;
  const shown = toolOf(call);
  const looksOurs = browserTool(shown) || BROWSER_NAME.test(shown) || computerTool(shown) || teamTool(shown) || routineTool(shown) || hireTool(shown) || memoryTool(shown) || skillTool(shown) || githubTool(shown) || gmailTool(shown);
  const tool = own || (looksOurs ? ((kind && kind !== 'other' && KIND_TOOL[kind]) || 'Tool') : shown);
  const input = callInput(call);
  const verdict = decideCodex(mode, tool, input);
  const browser = own && browserTool(tool);
  // A page change is asked once, on the preview bridge, so Grok, Cursor and
  // OpenCode get the same card a Claude chat gets. Approving here as well
  // would ask twice. The same for a teammate's computer: the bridge asks, with
  // the command or the action on the card, by the same mode. Only for calls
  // that really are the conn server's: the bridge never sees anyone else's.
  //
  // But every name an ACP agent reports, title and rawInput alike, is one the
  // agent chose, so a host tool can call itself mcp__conn__computer_exec. Ask
  // therefore always shows this card; `bridgePass` tells main that approving
  // it answers the bridge's own question too, so a real conn call is still
  // asked about once, and a look-alike host tool is asked about at all.
  const pageChange = browser && !READS.has(browser);
  const computerInput = !!(own && computerTool(tool));
  let answer = 'card';
  if (verdict.action === 'allow') answer = 'allow';
  else if (verdict.action === 'deny') answer = 'deny';
  const bridgePass = answer === 'card' && (pageChange || computerInput) ? tool : null;
  return { tool, input, verdict, answer, bridgePass };
}

function toolOf(call) {
  const title = typeof call?.title === 'string' ? call.title : '';
  const raw = call?.rawInput && typeof call.rawInput === 'object' ? call.rawInput : null;
  const named = [
    title,
    raw?.name, raw?.tool, raw?.toolName, raw?.mcpTool,
  ].filter((v) => typeof v === 'string' && v);
  for (const n of named) {
    const name = browserNamed(n) || computerTool(n) || teamTool(n) || routineTool(n) || hireTool(n) || memoryTool(n) || skillTool(n) || actionTool(n) || workTool(n);
    if (name) return name;
  }
  if (acpFiles(call?.content).length) return KIND_TOOL.edit;
  // Grok leaves `kind` empty on the first tool_call and names it in its own
  // _meta, seen from grok 1.0.70 (scripts/fixtures/acp-real/grok.json).
  const kind = call?.kind || call?._meta?.['x.ai/tool']?.kind;
  if (kind && kind !== 'other' && KIND_TOOL[kind]) return KIND_TOOL[kind];
  return title || KIND_TOOL[kind] || 'Tool';
}

const finite = (n, floor = 0) => Number.isFinite(n) && n >= floor;

/* The cost is the session's running total, so a reading that carries none
   (or one in a currency Conn will not convert) keeps the last dollar figure
   instead of blanking it. */
function readingOf(update, prev = null) {
  const { used, size, cost } = update || {};
  if (!finite(used) || !(finite(size) && size > 0)) return null;
  const usd = cost?.currency === 'USD' && finite(cost.amount);
  return { used, size, costUSD: usd ? cost.amount : prev?.costUSD ?? null };
}

const readingMessage = ({ used, size, costUSD }) => ({
  type: 'assistant',
  message: {
    role: 'assistant',
    content: [],
    usage: { input_tokens: used, context_window: size, ...(costUSD != null && { cost_usd: costUSD }) },
  },
  parent_tool_use_id: null,
});

/* PromptResponse.usage is a draft with no stated rule for whether inputTokens
   already holds the cached tokens. totalTokens settles it: when the parts add up
   to more than the total, the cache was counted inside input. */
function turnTokens(u) {
  if (!u || typeof u !== 'object') return null;
  const { inputTokens, outputTokens, totalTokens } = u;
  if (![inputTokens, outputTokens, totalTokens].every((n) => finite(n))) return null;
  const read = finite(u.cachedReadTokens) ? u.cachedReadTokens : 0;
  const write = finite(u.cachedWriteTokens) ? u.cachedWriteTokens : 0;
  const apart = inputTokens + outputTokens + read + write <= totalTokens;
  const fresh = apart ? inputTokens : Math.max(0, inputTokens - read - write);
  if (!(fresh + outputTokens + read + write)) return null;
  return { inputTokens: fresh, outputTokens, cacheReadInputTokens: read, cacheCreationInputTokens: write };
}

function optionFor(options, decision) {
  const want = decision === 'always' ? 'allow_always'
    : decision === 'deny' ? 'reject_once'
      : 'allow_once';
  return (options || []).find((o) => o.kind === want)
    || (decision === 'deny' ? (options || []).find((o) => String(o.kind || '').startsWith('reject')) : null)
    || (options || [])[0]
    || null;
}

class AcpSession extends EventEmitter {
  constructor({ spec, cwd, resume, model, mode, effort, bridgeEnv, mcp, shared, pane, guard }) {
    super();
    this.spec = spec;
    this.cwd = cwd;
    this.resume = resume || null;
    this.model = model || null;
    this.mode = normalizeMode(mode);
    this.effort = effort || null;
    this.bridgeEnv = bridgeEnv || {};
    this.mcp = mcp || null;
    this.pane = pane;
    // A teammate's projects' folders, where it may not write (project-guard.js).
    this.guard = Array.isArray(guard) ? guard : [];
    this.shared = shared || [];
    this.queue = [];
    this.closed = false;
    this.busy = false;
    this.pending = new Map();
    this.openCalls = new Set();
    this.ownCalls = new Map();         // tool call id -> the conn tool its row named
    this.planSeq = 0;
    this.sessionId = null;
    this.rpc = null;
    this.block = null;
    // Browser instructions ride ahead of the first turn only, the same way
    // Codex puts them on thread/start.
    // A teammate with a computer is offered no pane tools (`pane: false`),
    // so it hears nothing about the pane either.
    this.preface = this.mcp && this.pane !== false ? ACP_INSTRUCTIONS : null;
    this.modes = [];
    this.config = [];
    this.startedAt = 0;
    this.prompting = null;
    this.launched = null;
    this.loading = false;
    this.reading = null;
    this.spent = {};
  }

  // Whether this session was started under settings its mode no longer has.
  get stale() {
    return this.launched !== null && launchOf(this.#launch()) !== this.launched;
  }

  async start() {
    await shellEnv.ready();
    const bin = this.spec.binary();
    if (!bin) {
      throw new Error(this.spec.missing || `No ${this.spec.cli} on your PATH.`);
    }
    this.emit('stderr', `using ${this.spec.cli} binary at ${bin}\n`);

    const launch = this.#launch();
    // An agent whose spec puts the servers on its command line gets none on
    // session/new. See copilot.js.
    const servers = this.#servers();
    const viaArgv = this.spec.mcpArgv?.(servers);
    this.rpc = new AcpRpc({
      bin,
      argv: [...(launch.argv || []), ...(this.spec.argv || ['acp']), ...(viaArgv || [])],
      cwd: this.cwd,
      env: launch.env,
    });
    this.rpc.on('stderr', (d) => this.emit('stderr', d));
    this.rpc.on('notification', (m, p) => this.#note(m, p));
    this.rpc.on('request', (m, p, respond) => this.#ask(m, p, respond));
    this.rpc.on('closed', (why) => {
      if (!this.closed) this.emit('error', why);
      this.closed = true;
      this.busy = false;
      this.emit('closed');
    });

    await this.rpc.start();
    const init = await this.rpc.request('initialize', {
      protocolVersion: 1,
      clientInfo: CLIENT,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
    }, HANDSHAKE_MS);

    if (init?.authMethods?.length && this.spec.authenticate) {
      try { await this.spec.authenticate(this.rpc, init); } catch {}
    }

    const mcpServers = viaArgv ? [] : servers.map((x) => ({ ...x, env: mcpEnv(x.env) }));
    const params = { cwd: this.cwd, mcpServers, ...(launch.meta ? { _meta: launch.meta } : {}) };
    let res;
    // Loading a session replays it as updates, and the panel already has it.
    this.loading = !!(this.resume && init?.agentCapabilities?.loadSession);
    try {
      res = this.loading
        ? await this.rpc.request('session/load', { ...params, sessionId: this.resume })
        : await this.rpc.request('session/new', params);
    } catch (e) {
      const why = e?.message || String(e);
      if (/auth|login|unauthor/i.test(why)) {
        throw new Error(`${this.spec.cli} is installed but not logged in. Run \`${this.spec.login}\`, then open a new chat.`);
      }
      throw e;
    } finally {
      this.loading = false;
    }
    this.launched = launchOf(launch);

    this.sessionId = res?.sessionId || this.resume || null;
    this.config = res?.configOptions || [];
    this.modes = res?.modes?.availableModes
      || (configOption(res, 'mode')?.options || []).map((o) => ({ id: o.value }));
    const advertised = res?.models?.currentModelId || configOption(res, 'model')?.currentValue;
    if (advertised && !this.model) this.model = advertised;
    if (this.model) {
      try { await this.#set('model', this.model); } catch (e) {
        this.emit('error', `could not switch to ${this.model}: ${e?.message || e}`);
        if (advertised) this.model = advertised;
      }
    }
    await this.#selectMode();

    this.emit('ready', {
      sessionId: this.sessionId,
      model: this.model,
      mode: this.mode,
      models: modelsFrom(res),
    });
    return this;
  }

  #servers() {
    if (!this.mcp?.command) return this.shared;
    const env = { ...(this.mcp.env || {}), ...this.bridgeEnv, CONN_CWD: this.cwd };
    return [{
      name: this.mcp.name || 'conn',
      command: this.mcp.command,
      args: this.mcp.args || [],
      env,
    }, ...this.shared];
  }

  send(textIn, images = []) {
    let body = textIn;
    if (this.preface) { body = `${this.preface}\n\n${body}`; this.preface = null; }
    const prompt = [];
    for (const img of images || []) {
      if (img?.data) prompt.push({ type: 'image', data: img.data, mimeType: img.media || img.mediaType || 'image/png' });
    }
    prompt.push({ type: 'text', text: body });
    this.#run(prompt);
  }

  #run(prompt) {
    this.busy = true;
    this.startedAt = Date.now();
    this.prompting = this.rpc.request('session/prompt', { sessionId: this.sessionId, prompt })
      .then((res) => this.#promptDone(res))
      .catch((e) => {
        this.busy = false;
        this.#close();
        this.#emit({
          type: 'result',
          subtype: 'error',
          is_error: true,
          duration_ms: this.startedAt ? Date.now() - this.startedAt : 0,
          turnError: classify.acp(e, this.spec.id),
        });
      });
  }

  #promptDone(res) {
    this.#close();
    this.openCalls.clear();
    this.busy = false;
    this.prompting = null;
    const stop = res?.stopReason || 'end_turn';
    const cancelled = stop === 'cancelled';
    const tokens = turnTokens(res?.usage);
    if (tokens) {
      const key = this.model || this.spec.id;
      const mine = this.spent[key] || {};
      this.spent = {
        ...this.spent,
        [key]: Object.fromEntries(Object.entries(tokens).map(([k, n]) => [k, (mine[k] || 0) + n])),
      };
    }
    // A turn that ends any way but end_turn failed, and says so naming this
    // agent: the window's fallback would otherwise word it as Claude's.
    this.#emit({
      type: 'result',
      subtype: cancelled ? 'cancelled' : (stop === 'end_turn' ? 'success' : stop),
      ...(stop !== 'end_turn' && { turnError: classify.stopped(this.spec.id, stop) }),
      duration_ms: this.startedAt ? Date.now() - this.startedAt : 0,
      ...(Object.keys(this.spent).length && { modelUsage: this.spent }),
    });
  }

  /* Conn's compaction for an ACP agent that offers a compact command
     (section 8.4): sent as a prompt, like a typed /compact; the next usage
     reading gives the size. One that offers none is rolled over instead. */
  get canCompact() { return Array.isArray(this.commands) && this.commands.includes('compact'); }

  compact() {
    if (!this.canCompact) throw new Error(`${this.spec?.label || 'this agent'} offers no compact command`);
    this.send('/compact');
  }

  async interrupt() {
    for (const [id] of this.pending) this.decide(id, 'deny');
    this.rpc?.notify('session/cancel', { sessionId: this.sessionId });
    // ACP leaves it to the client to call a cancelled turn's open calls done.
    for (const id of this.openCalls) this.#result(id, 'interrupted', true);
    this.openCalls.clear();
    this.busy = false;
    return { ok: true };
  }

  async setModel(model) {
    this.model = model || null;
    if (this.sessionId && this.model) {
      try { await this.#set('model', this.model); } catch (e) {
        this.emit('error', `could not switch to ${model}: ${e?.message || e}`);
      }
    }
    return this.model;
  }

  // The session mode moves now. Anything the process was launched with moves
  // when main sees `stale` and starts a new session on the same transcript.
  async setMode(mode) {
    if (!isMode(mode)) return this.mode;
    this.mode = mode;
    if (this.sessionId) await this.#selectMode();
    this.emit('mode', { mode });
    return this.mode;
  }

  async #selectMode() {
    const want = this.spec.modes[this.mode].session;
    if (!want || !this.modes.some((m) => (m.id || m.value) === want)) return;
    try { await this.#set('mode', want); } catch {}
  }

  #set(category, value) {
    const option = this.config.find((o) => o?.category === category);
    if (option) return this.rpc.request('session/set_config_option', { sessionId: this.sessionId, configId: option.id, value });
    return category === 'model'
      ? this.rpc.request('session/set_model', { sessionId: this.sessionId, modelId: value })
      : this.rpc.request('session/set_mode', { sessionId: this.sessionId, modeId: value });
  }

  decide(id, decision, input) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    this.pending.delete(id);
    const opt = optionFor(entry.options, decision);
    if (!opt || decision === 'deny' && !String(opt.kind || '').startsWith('reject') && opt.kind !== 'reject_once') {
      entry.respond.result({ outcome: { outcome: 'cancelled' } });
      return true;
    }
    entry.respond.result({ outcome: { outcome: 'selected', optionId: opt.optionId } });
    if (entry.bridgePass && decision !== 'deny') this.emit('bridge-pass', { tool: entry.bridgePass });
    return true;
  }

  async models() { return []; }
  async commands() { return []; }
  async mcpStatus() { return []; }
  async toggleMcp() { return { error: 'this CLI takes MCP servers at session start' }; }
  async reconnectMcp() { return { error: 'this CLI takes MCP servers at session start' }; }
  async addMcpServer() { return { error: 'this CLI takes MCP servers at session start' }; }
  async removeMcpServer() { return { error: 'this CLI takes MCP servers at session start' }; }
  async setConnectors() { return { error: 'this CLI has no connectors to switch' }; }
  async setSkillOverrides() { return { error: 'this CLI turns skills off where they are installed' }; }
  async stopTask() { return { ok: false }; }
  async background() { return { ok: false }; }
  async contextUsage() {
    return {
      ...(this.reading && { totalTokens: this.reading.used, rawMaxTokens: this.reading.size }),
      error: 'this agent counts the window as one total, with no breakdown behind it',
    };
  }
  async planUsage() { return null; }

  stop() {
    if (this.closed) return;
    this.closed = true;
    this.busy = false;
    for (const [id] of this.pending) this.decide(id, 'deny');
    try { this.rpc?.request('session/close', { sessionId: this.sessionId }).catch(() => {}); } catch {}
    this.rpc?.close();
  }

  #emit(msg) {
    this.emit('message', { ...msg, session_id: msg.session_id ?? (this.sessionId || '') });
  }

  #stream(event) {
    this.#emit({ type: 'stream_event', event, parent_tool_use_id: null });
  }

  #result(id, content, isError) {
    this.#emit({
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
      parent_tool_use_id: null,
    });
  }

  #open(kind) {
    if (this.block === kind) return;
    this.#close();
    this.block = kind;
    this.#stream({
      type: 'content_block_start',
      index: 0,
      content_block: kind === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '' },
    });
  }

  #close() {
    if (!this.block) return;
    this.block = null;
    this.#stream({ type: 'content_block_stop', index: 0 });
  }

  #note(method, params) {
    if (method !== 'session/update') return;
    // The slash commands the agent offers, heard even while a session loads:
    // whether it can compact is what Conn's session size acts on (phase 5b).
    const said = params?.update || params;
    if (said?.sessionUpdate === 'available_commands_update') {
      this.commands = (said.availableCommands || []).map((c) => String(c?.name || '').replace(/^\//, '')).filter(Boolean);
      return;
    }
    if (this.loading) return;
    const update = said;
    const kind = update?.sessionUpdate;
    if (kind === 'agent_message_chunk') {
      const text = textOf(update.content);
      if (!text) return;
      this.#open('text');
      this.#stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
      return;
    }
    if (kind === 'agent_thought_chunk') {
      const thinking = textOf(update.content);
      if (!thinking) return;
      this.#open('thinking');
      this.#stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } });
      return;
    }
    if (kind === 'tool_call') {
      this.#close();
      const id = update.toolCallId;
      this.openCalls.add(id);
      const name = toolOf(update);
      // Copilot names a conn call conn-browser_navigate on the row and then
      // asks permission under the server's title alone, so the row's own name
      // is what the request is matched to later, by its call id.
      const own = ownTool(update);
      if (own && id) this.ownCalls.set(id, own);
      const input = callInput(update);
      this.#emit({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
        parent_tool_use_id: null,
      });
      return;
    }
    if (kind === 'plan') {
      const input = todoInput(update.entries);
      if (!input.todos.length) return;
      this.#close();
      const id = `plan-${++this.planSeq}`;
      this.#emit({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'TodoWrite', input }] },
        parent_tool_use_id: null,
      });
      this.#result(id, 'updated', false);
      return;
    }
    if (kind === 'tool_call_update') {
      const extra = callInput(update);
      if (update.toolCallId && Object.keys(extra).length) {
        this.#emit({ type: 'tool_input', tool_use_id: update.toolCallId, input: extra });
      }
      if (update.status !== 'completed' && update.status !== 'failed') return;
      this.openCalls.delete(update.toolCallId);
      const output = textOf(update.rawOutput) || textOf(update.content) || update.status;
      this.#result(update.toolCallId, output, update.status === 'failed');
      return;
    }
    if (kind === 'usage_update') {
      const reading = readingOf(update, this.reading);
      if (!reading) return;
      this.reading = reading;
      this.#emit(readingMessage(reading));
      return;
    }
    if (kind === 'current_mode_update' && update.currentModeId) {
      const ours = followAgent(this.mode, update.currentModeId, this.spec.modes);
      if (ours !== this.mode) {
        this.mode = ours;
        this.emit('mode', { mode: ours });
      }
    }
  }

  #ask(method, params, respond) {
    if (method === 'session/request_permission') return this.#permission(params, respond);
    if (method === 'fs/read_text_file') return this.#readFile(params, respond);
    if (method === 'fs/write_text_file') return this.#writeFile(params, respond);
    respond.error({ code: -32601, message: `unsupported ${method}` });
  }

  /* How the agent is started for this mode. Full bypass starts an agent
     that writes without asking, so a guarded chat starts it as Ask: every
     write then comes to #permission, and permissionOf still answers by the
     bypass mode, so nothing else is asked about. */
  // spec.env joins the mode's own, so a key saved since this session started
  // reads as stale and the next turn starts a process that has it.
  #launch() {
    const mode = this.spec.modes[this.guard.length && this.mode === 'bypass' && this.spec.modes.ask ? 'ask' : this.mode];
    const extra = this.spec.env?.();
    return extra && Object.keys(extra).length ? { ...mode, env: { ...(mode?.env || {}), ...extra } } : mode;
  }

  #permission(params, respond) {
    const call = params.toolCall || {};
    const { tool, input, verdict, answer, bridgePass } = permissionOf(this.mode, call, this.ownCalls);
    // A write into one of a teammate's projects is refused whatever the mode.
    if (guardRefusal(this.guard, KIND_TOOL[call?.kind] === 'Edit' ? 'Edit' : tool, input, this.cwd)) {
      const opt = optionFor(params.options || [], 'deny');
      return respond.result({ outcome: opt ? { outcome: 'selected', optionId: opt.optionId } : { outcome: 'cancelled' } });
    }
    // OpenCode sends an edit's diff on the permission request and the finished
    // update only (opencode 2.0.15, scripts/fixtures/acp-real/opencode.json), so
    // the row would wait for the answer before it could show what it asks.
    if (input.files?.length && call.toolCallId) {
      this.#emit({ type: 'tool_input', tool_use_id: call.toolCallId, input: { files: input.files } });
    }
    const options = params.options || [];
    if (answer !== 'card') {
      const opt = optionFor(options, answer);
      return respond.result({ outcome: opt ? { outcome: 'selected', optionId: opt.optionId } : { outcome: 'cancelled' } });
    }
    const id = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    this.pending.set(id, { respond, options, tool, input, bridgePass });
    this.emit('permission', { id, tool, input, reason: verdict.reason, agent: null, forId: call.toolCallId || null });
  }

  #readFile(params, respond) {
    try {
      const file = this.#within(params.path);
      const raw = fs.readFileSync(file, 'utf8');
      const lines = raw.split('\n');
      const start = Math.max(0, (params.line || 1) - 1);
      const slice = params.limit ? lines.slice(start, start + params.limit) : lines.slice(start);
      respond.result({ content: slice.join('\n') });
    } catch (e) {
      respond.error({ message: e.message });
    }
  }

  #writeFile(params, respond) {
    try {
      const file = this.#within(params.path);
      const guarded = guardRefusal(this.guard, 'write', { path: file }, this.cwd);
      if (guarded) throw new Error(guarded);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, params.content ?? '');
      respond.result({});
    } catch (e) {
      respond.error({ message: e.message });
    }
  }

  #within(rel) {
    const root = path.resolve(this.cwd);
    const abs = path.resolve(root, rel || '');
    const relTo = path.relative(root, abs);
    if (relTo.startsWith('..') || path.isAbsolute(relTo)) throw new Error('that path is outside the project folder');
    return abs;
  }
}

module.exports = {
  AcpSession, CLIENT, mcpEnv, toolOf, ownTool, permissionOf, callInput, textOf, followAgent, ACP_INSTRUCTIONS, ACP_PREFACES,
  readingOf, readingMessage, turnTokens,
};
