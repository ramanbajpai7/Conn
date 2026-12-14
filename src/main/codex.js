'use strict';
/* A chat backed by codex instead of claude.
 *
 * Same outward contract as AgentSession: the seven events index.js listens for,
 * and send/interrupt/decide/setModel/setMode/stop. The panel never learns which
 * one it is talking to.
 *
 * Inside, the two are nothing alike. claude comes through the Agent SDK, which
 * hands us messages already in the shape the renderer parses. codex speaks its
 * own JSON-RPC and thinks in thread items, so everything below #emit is a
 * translation: codex items in, claude-shaped messages out. That choice is worth
 * naming because it is load-bearing. It buys the whole renderer, the transcript
 * components and the tool rows for free, and it costs us anything codex can say
 * that claude cannot. Thread sections and review mode flatten or fall on the
 * floor here. When one of them starts mattering this is the file that has to
 * grow a real event shape.
 *
 * The preview browser is not built in the way it is for claude. codex reads MCP
 * servers from config, and Conn already ships one that reaches the pane over
 * the bridge, so the tools arrive the ordinary way. See mcp/server.js.
 */
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { AppServer } = require('./codex-rpc');
const { codexBinary, CLIENT } = require('./codex-driver');
const { configuredServers } = require('./codex-catalog');
const { INSTRUCTIONS, TOOL_PREFIX } = require('../shared/browser-tools');
const { CODEX_MODE, isMode, normalizeMode, decideCodex } = require('./modes');
const { refusal: guardRefusal, within } = require('../shared/project-guard');
const { classify } = require('../shared/turn-error');
const { codexFiles } = require('../shared/unified-diff');
const { todoInput } = require('../shared/plan');
const shellEnv = require('./shell-env');
const { wrapMessage, withDelivery } = require('../shared/handoff');
const { injectOutcome } = require('../shared/handoff-delivery');


/* Approval requests, old names and new. codex kept the flat ones working while
   the item/* shapes took over, and which pair a build sends depends on its
   version, so both are answered. `family` is which vocabulary the answer has to
   be written in, and they are not the same three words: the item/* pair says
   accept, the flat pair says approved, and a permissions request is not a yes
   or no at all but a profile handed back.

   Getting this wrong fails quietly, which is why it is a table rather than a
   guess. codex logs a deserialize error to stderr, the tool call dies with
   "approval request failed", and the turn carries on as though nobody had
   answered. */
const APPROVALS = {
  'item/commandExecution/requestApproval': { tool: 'Bash', family: 'item' },
  'item/fileChange/requestApproval': { tool: 'Edit', family: 'item' },
  execCommandApproval: { tool: 'Bash', family: 'flat' },
  applyPatchApproval: { tool: 'Edit', family: 'flat' },
  'item/permissions/requestApproval': { tool: 'Permissions', family: 'grant' },
  /* codex asks before every MCP tool call, as an MCP elicitation rather than
     an approval. Unanswered, or answered with an empty object, it reads as
     declined and the call fails "user rejected MCP tool call". */
  'mcpServer/elicitation/request': { tool: 'MCP', family: 'elicit' },
};

const ANSWER = {
  item: {
    allow: () => ({ decision: 'accept' }),
    always: () => ({ decision: 'acceptForSession' }),
    deny: () => ({ decision: 'decline' }),
  },
  flat: {
    allow: () => ({ decision: 'approved' }),
    always: () => ({ decision: 'approved_for_session' }),
    deny: () => ({ decision: { denied: { rejection: 'The human declined this action.' } } }),
  },
  // Widening the sandbox rather than allowing one call. Approving hands back
  // the profile that was asked for; declining hands back an empty one, which
  // grants nothing and lets the turn carry on.
  grant: {
    allow: (params) => ({ permissions: params.permissions || {}, scope: 'turn' }),
    always: (params) => ({ permissions: params.permissions || {}, scope: 'session' }),
    deny: () => ({ permissions: {} }),
  },
  // The MCP elicitation answer. A tool-call approval asks for no fields, so an
  // accept carries an empty form.
  elicit: {
    allow: () => ({ action: 'accept', content: {} }),
    always: () => ({ action: 'accept', content: {} }),
    deny: () => ({ action: 'decline' }),
  },
};

/* codex says the sandbox twice, in two vocabularies. thread/start takes the
   plain mode name, turn/start takes a policy object, and the turn is the only
   one of the two that can be moved once the thread exists. So the mode switcher
   only means anything mid-chat if the policy goes out with the turn.

   writableRoots is spelled out rather than left empty because an empty one is
   the ambiguous case: the workspace this session is for is the cwd, and saying
   so costs nothing and cannot be read two ways. */
const SANDBOX_POLICY = {
  'read-only': () => ({ type: 'readOnly' }),
  'workspace-write': (cwd) => ({ type: 'workspaceWrite', writableRoots: [cwd] }),
  'danger-full-access': () => ({ type: 'dangerFullAccess' }),
};

// How a codex thread item is named once it reaches the panel. The names on the
// right are claude's, because that is what the tool rows in the transcript know
// how to draw.
const TOOL_NAME = {
  commandExecution: 'Bash',
  fileChange: 'Edit',
  webSearch: 'WebSearch',
  imageView: 'Read',
  sleep: 'Bash',
};

const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v ?? null, null, 2));

/* What the session is told about the preview pane. claude gets the same words
   appended to its system prompt; codex takes them on thread/start.
 *
 * Two things are said here that claude never needs to hear. codex namespaces
 * every MCP tool as mcp__<server>__<tool>, so the bare names in INSTRUCTIONS
 * match nothing it can call. And codex ships a bundled `browser` skill that
 * drives ChatGPT's own in-app browser, which is not the window on screen: left
 * to itself the model reads "browser" in that skill's description, follows it,
 * and reports back that the browser is not connected while Conn's pane sits
 * there waiting. Naming ours and saying which one is on screen is the whole
 * fix. */
const CODEX_INSTRUCTIONS = [
  INSTRUCTIONS.replace(/\bbrowser_/g, `${TOOL_PREFIX.codex}browser_`),
  'These mcp__conn__ tools drive the preview pane inside this app, which is the browser the human is looking at.',
  'Prefer mcp__conn__browser_show after a change you want the human to see.',
  'Use them for anything to do with a page. Any other browser tool or skill you have drives a different window that nobody can see.',
].join(' ');

// Conn's notes and a teammate's instructions as one developerInstructions
// field, or nothing when there are neither. Additive, unlike baseInstructions.
function developer(...parts) {
  const said = parts.filter(Boolean).join('\n\n');
  return said ? { developerInstructions: said } : {};
}

// How long a turn waits for codex to start Conn's MCP server: once codex has
// said it is starting it, and when codex has said nothing about it. See
// #connReady.
const CONN_UP_MS = 10000;
const CONN_SAID_MS = 1500;

// How long an inject may go unanswered before the thread it was sent to is
// treated as one it may or may not have landed on. Appending to a thread is
// local work, so this is long only next to how fast it normally answers.
const INJECT_MS = 15000;

class CodexSession extends EventEmitter {
  // Tests shorten it; see scripts/handoff-inject-repro.mjs.
  static injectMs = INJECT_MS;

  constructor({ cwd, resume, model, mode, effort, bridgeEnv, previews, shared, server, instructions, pane, guard, cwdOf }) {
    super();
    // How a server is made, which a plain-node check swaps for a fake one.
    this.server = server || ((o) => new AppServer(o));
    this.cwd = cwd;
    // Where a resumed thread runs, when that is not `cwd`: see runsIn in
    // codex-history.js.
    this.cwdOf = cwdOf || null;
    this.resume = resume || null;
    this.model = model || null;
    this.effort = effort || null;
    this.bridgeEnv = bridgeEnv || {};
    this.previews = previews;
    // A teammate with a computer has no pane tools, so no pane instructions.
    this.pane = pane !== false;
    // A teammate's projects' folders, where it may not write (project-guard.js).
    this.guard = Array.isArray(guard) ? guard : [];
    this.shared = shared || [];
    this.mode = normalizeMode(mode);
    this.preface = null;
    // A teammate's standing instructions, handed over as developer
    // instructions beside Conn's own. See #boot.
    this.instructions = typeof instructions === 'string' ? instructions.trim() : '';

    this.closed = false;
    this.busy = false;
    this.sessionId = null;        // codex calls it a thread; the panel calls it a session
    this.turnId = null;
    this.rpc = null;
    this.pending = new Map();     // permission id -> { respond, input, tool }
    this.block = null;            // { item, kind: 'text' | 'thinking', summaryIndex }: the one block open
    this.streamed = new Set();    // item ids whose text already went out as deltas this turn
    this.openCalls = new Set();
    this.planSeq = 0;
    this.edits = new Map();       // fileChange item id -> its files, for the row and the approval
    this.usage = null;            // last thread/tokenUsage/updated, thread totals
    this.window = 0;              // how many tokens this model's window holds
    this.limits = null;           // last account/rateLimits/updated
    this.pendingError = null;
    this.startedAt = 0;
    this.starting = null;         // the turn/start still in flight, if there is one
    // What codex is set to right now, which is not always what the mode says.
    // #policy() below is what closes the gap.
    this.applied = { sandbox: null, approvalPolicy: null };
    // A handoff being handed over as thread items: while it is, a server that
    // dies is the delivery's to deal with, not the end of the chat.
    this.delivering = false;
    // Set once a thread/inject_items comes back as a method this codex lacks.
    this.noInject = false;
    // Threads an inject went unanswered on, which are never sent another.
    this.unsure = new Set();
  }

  async start() {
    await shellEnv.ready();
    const bin = codexBinary();
    if (!bin) throw new Error('No codex on your PATH. Install the Codex CLI, then open a new chat.');
    this.emit('stderr', `using codex binary at ${bin}\n`);
    this.bin = bin;
    if (this.resume && this.cwdOf) this.cwd = await this.cwdOf(this.resume, this.cwd).catch(() => this.cwd);
    await this.#boot(this.resume);
    this.emit('ready', { sessionId: this.sessionId, model: this.model, mode: this.mode });
    return this;
  }

  // A server and a thread on it: the one resumed, or a new one.
  async #boot(resume) {
    const { sandbox, approvalPolicy } = this.#mode();

    const rpc = this.server({ bin: this.bin, cwd: this.cwd, config: this.#config() });
    this.rpc = rpc;
    this.connStatus = null;
    rpc.on('stderr', (d) => this.emit('stderr', d));
    rpc.on('notification', (m, p) => this.#note(m, p));
    rpc.on('request', (m, p, respond) => this.#ask(m, p, respond));
    rpc.on('closed', (why) => {
      // A server this session has already moved off, or one that died while a
      // handoff was in flight on it, which starts a new one in its place.
      if (rpc !== this.rpc || this.delivering) return;
      if (!this.closed) this.emit('error', why);
      this.closed = true;
      this.busy = false;
      this.emit('closed');
    });

    // The one experimental thing we opt into. Without it codex never offers the
    // model a question tool, so it writes its questions out as prose and there
    // is nothing to click. Opting in exposes more of the protocol rather than
    // destabilising what we already use, and if codex ever stops sending these
    // the model falls back to prose on its own. See #question.
    await rpc.start({ clientInfo: CLIENT, capabilities: { experimentalApi: true } });

    const params = {
      cwd: this.cwd,
      sandbox,
      approvalPolicy,
      // Additive, unlike baseInstructions, which would replace the whole prompt
      // codex builds for itself and take its own tools with it.
      // A teammate's instructions go the same way, after Conn's.
      ...(developer(this.previews && this.pane ? CODEX_INSTRUCTIONS : '', this.instructions)),
      ...(this.model ? { model: this.model } : {}),
    };
    const res = resume
      ? await rpc.request('thread/resume', { ...params, threadId: resume })
      : await rpc.request('thread/start', params);

    this.applied = { sandbox, approvalPolicy };
    this.sessionId = res?.thread?.id || null;
    this.model = res?.model || this.model;
  }

  /* Everything codex cannot be told through the protocol: the preview tools and
     the servers from mcp-registry.js. codex spawns the preview server itself,
     so it needs the bridge's address and token in its own environment rather
     than ours. */
  #config() {
    // Values are parsed as TOML. A JSON string and a TOML string are the same
    // thing and so are the arrays, but a JSON object is not a TOML table, so
    // the environment goes in one dotted key per variable rather than whole.
    const out = [
      /* The question tool. Off by default in codex 0.150.1, which is why a codex
         chat used to answer "ask me something" with a numbered list and a
         "reply with 1, 2 or 3" rather than the card claude gets. Set per session
         rather than written to the person's config.toml: it is how Conn wants
         to run codex, not a change to how their codex runs. */
      'features.default_mode_request_user_input=true',
    ];
    if (this.previews) {
      /* The launch spec main builds for every agent: Electron run as node
         through the shim, and the server's unpacked path. A bare `node` on a
         path inside app.asar worked from a checkout and nowhere else. An
         installed Conn launched from the desktop has no node on its PATH, and
         a real node cannot read the archive, so the server never started and
         codex saw no browser tools. */
      // The chat this session belongs to rides in the server's environment, so
      // its calls name it rather than the chat on screen; conn_thread_read
      // reads only that chat.
      const { command, args } = this.previews;
      const env = { ...this.previews.env, ...this.bridgeEnv };
      out.push(`mcp_servers.conn.command=${JSON.stringify(command)}`);
      out.push(`mcp_servers.conn.args=${JSON.stringify(args)}`);
      for (const [k, v] of Object.entries(env)) {
        if (v != null) out.push(`mcp_servers.conn.env.${k}=${JSON.stringify(String(v))}`);
      }
    }
    // A -c override merges into a table config.toml already has rather than
    // replacing it, so a Conn server named like one of codex's own would give
    // codex a url and a command at once, and it refuses to start. Codex's own
    // server keeps the name.
    const home = shellEnv.env().CODEX_HOME || path.join(os.homedir(), '.codex');
    const own = configuredServers(home);
    for (const s of this.shared.filter((x) => !own.has(x.name))) {
      out.push(`mcp_servers.${s.name}.command=${JSON.stringify(s.command)}`);
      out.push(`mcp_servers.${s.name}.args=${JSON.stringify(s.args)}`);
      for (const [k, v] of Object.entries(s.env)) out.push(`mcp_servers.${s.name}.env.${k}=${JSON.stringify(String(v))}`);
    }
    return out;
  }

  // --- what the panel calls -------------------------------------------------

  send(textIn, images = []) {
    const body = this.#body(textIn);
    const input = this.#turnInput(body, images);
    this.#said(body);
    if (this.busy) this.#steer(input);
    else this.#start(input);
  }

  #body(textIn) {
    const body = this.preface ? `${this.preface}\n\n${textIn}` : textIn;
    this.preface = null;
    return body;
  }

  // Pictures ahead of the words, for the reason blocks() gives on the claude
  // side: a prompt that refers back to a picture the model has already seen
  // lands better than one that arrives first.
  #turnInput(body, images) {
    const input = [];
    for (const img of images || []) {
      // Two shapes and only these two. A data url is the one form that needs no
      // file on disk, and a picture that does have one goes as localImage so
      // codex reads the bytes itself: a file:// url is passed through to the API
      // untouched and comes back a 400 for an image_url of an invalid format.
      if (img?.data) input.push({ type: 'image', url: `data:${img.media || img.mediaType || 'image/png'};base64,${img.data}` });
      else if (img?.path) input.push({ type: 'localImage', path: img.path });
    }
    input.push({ type: 'text', text: body });
    return input;
  }

  #said(body) {
    this.#emit({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: body }] },
      parent_tool_use_id: null,
      session_id: this.sessionId || '',
    });
  }

  /* A message that carries a handoff. `handoff` is { text, items, whole }:
     the handoff as text, the same as thread items (see handoffItems), and for
     a chat this agent was in before, the whole chat as text, for a thread
     that has none of it.

     The items go onto the thread first and the turn carries only what was
     typed. A refusal sends the text in front of the message instead, in the
     same turn. An inject left unanswered leaves this thread in doubt, so the
     session moves to a new thread on a new server and the text goes there;
     the chat hears of the new thread as it hears of any, through 'ready'.
     Resolves, once the handoff has gone one of those ways and before the turn
     has run, to { delivery, whole, sessionId }, or { lost: true } when no new
     thread could be had.

     Busy from the first moment, with the turn's start promised, so a message
     sent meanwhile steers into this turn after the handoff rather than going
     ahead of it. #connReady still comes between the thread and the turn. */
  sendHandoff(textIn, images, handoff) {
    if (this.busy || this.noInject || !Array.isArray(handoff?.items) || !handoff.items.length) {
      this.send(wrapMessage(handoff.text, textIn), images);
      return Promise.resolve({ delivery: 'inline', sessionId: this.sessionId });
    }
    const typed = this.#body(textIn);
    const inline = (text) => this.#turnInput(wrapMessage(text, typed), images);
    this.#said(typed);
    let told;
    const answered = new Promise((resolve) => { told = resolve; });
    this.busy = true;
    this.startedAt = Date.now();
    this.starting = (async () => {
      let input = this.#turnInput(typed, images);
      const how = await this.#inject(handoff.items);
      if (how === 'injected') {
        told({ delivery: 'injected', sessionId: this.sessionId });
      } else if (how === 'refused') {
        input = inline(handoff.text);
        told({ delivery: 'inline', sessionId: this.sessionId });
      } else {
        try {
          await this.#newThread();
        } catch (e) {
          told({ lost: true });
          this.#gone(`codex could not start a new thread for the handoff: ${e?.message || e}`);
          throw e;
        }
        input = inline(withDelivery(handoff.whole || handoff.text, 'new-thread'));
        told({ delivery: 'new-thread', whole: !!handoff.whole, sessionId: this.sessionId });
      }
      await this.#connReady();
      return this.rpc?.request('turn/start', this.#turnParams(input));
    })();
    this.starting.then((res) => { this.turnId = res?.turn?.id || null; })
      .catch((e) => {
        this.busy = false;
        // Already told, unless it failed before the handoff went anywhere.
        told({ delivery: null, sessionId: this.sessionId });
        if (!this.closed) this.emit('error', e?.message || String(e));
      });
    return answered;
  }

  /* One thread/inject_items, as `injected`, `refused` or `unsure`. A thread
     whose inject went unanswered is never sent another one. */
  async #inject(items) {
    const thread = this.sessionId;
    if (this.unsure.has(thread)) return 'unsure';
    if (!thread || !this.rpc) return 'refused';
    this.delivering = true;
    try {
      await this.rpc.request('thread/inject_items', { threadId: thread, items }, CodexSession.injectMs);
      return 'injected';
    } catch (e) {
      const { how, unsupported } = injectOutcome(e);
      if (unsupported) this.noInject = true;
      if (how === 'unsure') this.unsure.add(thread);
      this.emit('stderr', `thread/inject_items ${how}: ${e?.message || e}\n`);
      return how;
    } finally {
      this.delivering = false;
    }
  }

  /* A new thread for this chat's stretch, on a new server: the old one either
     died or let a request go unanswered, and nothing more sent to it can be
     trusted to arrive. The chat learns the new thread through 'ready'. */
  async #newThread() {
    const old = this.rpc;
    this.delivering = true;
    try {
      old?.close();
      await this.#boot(null);
    } finally {
      this.delivering = false;
    }
    this.turnId = null;
    this.emit('ready', { sessionId: this.sessionId, model: this.model, mode: this.mode });
  }

  // The session ending the way a dead server ends it.
  #gone(why) {
    if (this.closed) return;
    this.emit('error', why);
    this.closed = true;
    this.busy = false;
    this.rpc?.close();
    this.emit('closed');
  }

  #turnParams(input) {
    return {
      threadId: this.sessionId,
      input,
      ...(this.model ? { model: this.model } : {}),
      ...(this.effort ? { effort: this.effort } : {}),
      ...this.#policy(),
    };
  }

  #start(input) {
    this.busy = true;
    this.startedAt = Date.now();
    this.starting = this.#connReady().then(() => this.rpc?.request('turn/start', this.#turnParams(input)));
    this.starting?.then((res) => { this.turnId = res?.turn?.id || null; })
      .catch((e) => {
        this.busy = false;
        this.emit('error', e?.message || String(e));
      });
  }

  /* A message typed while a turn is running. codex folds it into that turn,
     which is what the composer's queue was written against, but only if it is
     told which turn: expectedTurnId is required, and a steer without it is
     refused outright. That refusal is the whole reason this is not two lines.
     There is nothing on screen for a message that never arrived, so a steer
     that cannot land turns into a turn of its own instead. */
  async #steer(input) {
    try {
      const turnId = this.turnId || (await this.starting)?.turn?.id;
      if (!turnId) throw new Error('no turn to steer');
      await this.rpc.request('turn/steer', { threadId: this.sessionId, expectedTurnId: turnId, input });
    } catch {
      // Nearly always the turn ending between the human hitting enter and this
      // reaching codex, and what they meant by it does not change.
      this.#start(input);
    }
  }

  /* The sandbox and the approval policy this turn should run under, sent only
     when they are not what codex already has. Both are set at thread/start and
     an override on a turn sticks for the turns after it, so sending the
     difference is enough, and sending nothing while the mode has not moved
     leaves a config.toml that tunes workspace-write with its say. */
  #policy() {
    const { sandbox, approvalPolicy } = this.#mode();
    const out = {};
    if (sandbox !== this.applied.sandbox && SANDBOX_POLICY[sandbox]) {
      out.sandboxPolicy = SANDBOX_POLICY[sandbox](this.cwd);
      this.applied.sandbox = sandbox;
    }
    if (approvalPolicy !== this.applied.approvalPolicy) {
      out.approvalPolicy = approvalPolicy;
      this.applied.approvalPolicy = approvalPolicy;
    }
    return out;
  }

  /* Stopping is the one thing that has to work on the first press, and codex
     will only stop a turn it is given the id of. Pressed before turn/start has
     answered there is no id yet, so this waits for the one thing that has it.
     Nothing is emitted here: codex answers the interrupt with turn/completed,
     status interrupted, and that is what ends the turn on screen. */
  async interrupt() {
    const turnId = this.turnId || (await this.starting?.catch(() => null))?.turn?.id;
    if (!turnId) return { ok: true };
    try {
      await this.rpc?.request('turn/interrupt', { threadId: this.sessionId, turnId });
    } catch {}
    return { ok: true };
  }

  /* Conn's compaction (phase 5b, section 8.4): thread/compact/start on the
     live app-server (codex-cli 0.174's ThreadCompactStartParams). It runs as
     a turn of its own, so it ends the way any turn does, with a result, and
     codex puts the developer instructions back afterwards. */
  get canCompact() { return true; }

  async compact() {
    if (!this.rpc || !this.sessionId) throw new Error('this chat has no codex thread yet');
    if (this.busy) throw new Error('a turn is running');
    this.busy = true;
    this.compacting = true;
    this.startedAt = Date.now();
    try {
      await this.rpc.request('thread/compact/start', { threadId: this.sessionId });
    } catch (e) {
      this.busy = false;
      this.compacting = false;
      throw e;
    }
  }

  // No thread-level setter, and none is needed: turn/start says the model and
  // codex keeps it for every turn after. So this lands on the next message.
  async setModel(model) {
    this.model = model || null;
    return { model: this.model };
  }

  async setMode(mode) {
    if (!isMode(mode)) return { mode: this.mode };
    this.mode = mode;
    this.preface = null;
    this.emit('mode', { mode });
    return { mode };
  }

  // `input` is how an answer gets back from a question card: the panel returns
  // the whole tool input with `answers` filled in, the way claude's does.
  decide(id, decision, input) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    const say = entry.answer[decision] || entry.answer.deny;
    const reply = say(entry.params, input);
    this.pending.delete(id);
    entry.respond(reply);
    return true;
  }

  /* The panel asks these of every session it holds, so every one has to exist
     or the handler behind it throws rather than drawing an empty panel. The
     model list comes from codex-driver, not from here, and the skills and MCP
     panels read protocol methods this cut does not. */
  async models() { return []; }

  async commands() { return []; }

  async mcpStatus() { return []; }

  /* The MCP and skills panels drive these on every live session. codex takes
     its servers from config.toml at start and has no runtime setter for any of
     it, so the honest answer is that the panel changed nothing. Saying so beats
     returning ok and letting someone believe a server went away. */
  async toggleMcp() { return { error: 'codex reads its MCP servers from config.toml' }; }

  async reconnectMcp() { return { error: 'codex reads its MCP servers from config.toml' }; }

  async addMcpServer() { return { error: 'codex reads its MCP servers from config.toml' }; }

  async removeMcpServer() { return { error: 'codex reads its MCP servers from config.toml' }; }

  async setConnectors() { return { error: 'codex has no connectors to switch' }; }

  async setSkillOverrides() { return { error: 'codex reads its skills from config.toml' }; }

  // No subagent tracking in this cut: codex reports subAgentActivity items that
  // nothing here reads yet, so there is never an id to look one up by.
  async subagent() { return null; }

  async stopTask() { return { ok: false }; }

  async background() { return { ok: false }; }

  /* What the meter draws. codex sends both of these unprompted while a turn
     runs, so this is the last thing it said rather than a fresh question.

     The popover wants a breakdown of the window by category, which is the one
     thing codex does not report: it counts the window as one number. Saying so
     in the field the panel reads for it puts a sentence where the breakdown
     would be, rather than leaving "the breakdown arrives once this chat is
     idle" up forever on a chat where it never will. */
  async contextUsage() {
    if (!this.usage) return null;
    return {
      input_tokens: this.usage.inputTokens || 0,
      output_tokens: this.usage.outputTokens || 0,
      cache_read_input_tokens: this.usage.cachedInputTokens || 0,
      total_tokens: this.usage.totalTokens || 0,
      error: 'codex counts the window as one total, with no breakdown behind it',
    };
  }

  async planUsage() {
    const r = this.limits;
    if (!r) return null;
    // The meter draws claude's five-hour and weekly windows, and codex names
    // the same two primary and secondary, so they line up without inventing a
    // third. resets_at is read with new Date(), and codex counts in seconds, so
    // a raw number here would land the reset in 1970 and show nothing.
    const win = (w) => (w ? {
      utilization: w.usedPercent ?? 0,
      resets_at: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null,
    } : null);
    return {
      subscription_type: r.planType || null,
      rate_limits: { five_hour: win(r.primary), seven_day: win(r.secondary) },
    };
  }

  stop() {
    if (this.closed) return;
    this.closed = true;
    this.busy = false;
    this.rpc?.close();
  }

  // --- codex in, claude-shaped out ------------------------------------------

  #emit(msg) {
    this.emit('message', { ...msg, session_id: msg.session_id ?? (this.sessionId || '') });
  }

  #stream(event) {
    this.#emit({ type: 'stream_event', event, parent_tool_use_id: null });
  }

  #tool(id, name, input) {
    this.#close();
    this.openCalls.add(id);
    this.#emit({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
      parent_tool_use_id: null,
    });
  }

  #result(id, content, isError) {
    this.#emit({
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: text(content), is_error: !!isError }],
      },
      parent_tool_use_id: null,
    });
  }

  #settled(id, name, input) {
    this.#tool(id, name, input);
    this.openCalls.delete(id);
    this.#result(id, 'updated', false);
  }

  #open(item, kind) {
    this.#close();
    this.block = { item, kind, summaryIndex: null };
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

  #write(item, kind, said, summaryIndex = null) {
    if (this.block?.item !== item || this.block.kind !== kind) this.#open(item, kind);
    const text = summaryIndex !== null && this.block.summaryIndex !== null && summaryIndex !== this.block.summaryIndex ? `\n\n${said}` : said;
    if (summaryIndex !== null) this.block.summaryIndex = summaryIndex;
    this.streamed.add(item);
    this.#stream({
      type: 'content_block_delta',
      index: 0,
      delta: kind === 'text' ? { type: 'text_delta', text } : { type: 'thinking_delta', thinking: text },
    });
  }

  /* Codex starts the MCP servers it is given alongside the thread, and a turn
     sent before Conn's is up goes out without its tools, conn_thread_read
     among them, which the handoff on that very turn tells the agent to use.
     So a turn waits until codex says the conn server is ready, failed or gone:
     up to CONN_UP_MS once it has said it is starting, and only CONN_SAID_MS if
     it has said nothing at all, for a codex that does not report it. */
  #connReady() {
    if (!this.previews) return Promise.resolve();
    const settled = () => this.connStatus && this.connStatus !== 'starting';
    if (settled()) return Promise.resolve();
    const began = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        if (settled() || this.closed) return resolve();
        if (Date.now() - began >= (this.connStatus === 'starting' ? CONN_UP_MS : CONN_SAID_MS)) {
          // Waited once; the turns after this one go without waiting.
          this.connStatus = 'unconfirmed';
          return resolve();
        }
        setTimeout(tick, 50);
      };
      tick();
    });
  }

  #note(method, params) {
    if (method === 'mcpServer/startupStatus/updated') {
      if (params?.name === 'conn') this.connStatus = params.status;
      return;
    }
    if (method === 'item/agentMessage/delta') {
      if (params.itemId) this.#write(params.itemId, 'text', params.delta || '');
      return;
    }
    if (method === 'item/reasoning/summaryTextDelta') {
      if (params.itemId) this.#write(params.itemId, 'thinking', params.delta || '', params.summaryIndex ?? 0);
      return;
    }

    if (method === 'item/started') return this.#itemStarted(params.item || {});
    if (method === 'item/completed') return this.#itemDone(params.item || {});

    if (method === 'thread/tokenUsage/updated') {
      this.usage = params.tokenUsage?.total || null;
      this.window = params.tokenUsage?.modelContextWindow || this.window;
      // How full the window is, which the panel reads off the request an
      // assistant message came back from. Nothing to draw and everything to
      // count, so it goes out as a message with no content in it. Without this
      // the meter never appears at all on a codex chat: it hides itself until
      // something has been spent, and nothing else here says anything was.
      const last = params.tokenUsage?.last;
      if (last) {
        this.#emit({
          type: 'assistant',
          message: { role: 'assistant', content: [], usage: this.#apiUsage(last) },
          parent_tool_use_id: null,
        });
      }
      return;
    }

    if (method === 'account/rateLimits/updated') {
      this.limits = params.rateLimits || null;
      // The rail's plan meters read again (main's refreshPlans).
      this.emit('limits');
      return;
    }

    if (method === 'turn/completed') return this.#turnDone(params.turn || {});

    if (method === 'turn/plan/updated') {
      const input = todoInput((params.plan || []).map((p) => ({ content: p.step, status: p.status })), params.explanation);
      if (!input.todos.length) return;
      return this.#settled(`plan-${params.turnId || this.turnId}-${++this.planSeq}`, 'TodoWrite', input);
    }

    /* A turn that went wrong says so twice: this, and then turn/completed with
       a status of failed. Only the second one ends the turn, so while a turn
       runs this is kept for turn/completed to carry and touches nothing else.
       Clearing busy here instead would let the next message start a turn while
       this one is still running, and a retryable error is not the end of
       anything at all. */
    if (method === 'error') {
      const why = params.error?.message || 'the turn failed';
      // A retry is not a failure yet, so it goes where the log goes rather than
      // putting a red card in the transcript for something codex went on to do.
      if (params.willRetry) this.emit('stderr', `codex is retrying after: ${why}\n`);
      else if (this.busy) this.pendingError = params.error || { message: why };
      else this.emit('error', why);
      return;
    }

    // Worth showing, not worth a transcript row of its own.
    if (method === 'warning' || method === 'configWarning') {
      this.emit('stderr', `${params.message || params.summary || ''}\n`);
    }
  }

  #itemStarted(item) {
    if (item.type === 'reasoning') return this.#open(item.id, 'thinking');
    // Kept because the approval that follows a file change names the item and
    // says nothing about what is in it. See #askInput.
    if (item.type === 'fileChange') this.edits.set(item.id, codexFiles(item.changes));
    const name = TOOL_NAME[item.type];
    if (name) return this.#tool(item.id, name, this.#input(item));
    if (item.type === 'mcpToolCall') {
      return this.#tool(item.id, `mcp__${item.server}__${item.tool}`, item.arguments || {});
    }
  }

  #itemDone(item) {
    this.openCalls.delete(item.id);
    // codex compacted the thread, on Conn's asking (compact below) or on its
    // own. Said the way Claude says it, so the window and context-watch read
    // one shape; the size comes from the next token reading.
    if (item.type === 'contextCompaction') {
      this.#close();
      this.#emit({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: this.compacting ? 'manual' : 'auto' } });
      return;
    }
    if (item.type === 'reasoning') {
      const whole = (item.summary || []).join('\n\n');
      if (!this.streamed.has(item.id) && whole.trim()) this.#write(item.id, 'thinking', whole);
      if (this.block?.item === item.id) this.#close();
      return;
    }
    if (item.type === 'agentMessage') {
      if (this.block?.item === item.id) this.#close();
      else if (!this.streamed.has(item.id) && item.text) {
        // No deltas came for this one, so nothing is on screen yet. Happens on a
        // resumed thread and on short replies that arrive whole.
        this.#close();
        this.#emit({
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: item.text }] },
          parent_tool_use_id: null,
        });
      }
      return;
    }

    if (item.type === 'plan') {
      return item.text?.trim() ? this.#settled(item.id, 'ExitPlanMode', { plan: item.text }) : undefined;
    }

    if (item.type === 'commandExecution') {
      return this.#result(item.id, item.aggregatedOutput ?? '', item.exitCode !== 0 && item.exitCode != null);
    }
    if (item.type === 'fileChange') {
      const paths = codexFiles(item.changes).map((f) => f.path);
      return this.#result(item.id, paths.length ? paths.join('\n') : (item.status || 'done'), item.status === 'failed');
    }
    if (item.type === 'mcpToolCall') {
      const out = item.error ? (item.error.message || 'the tool failed') : item.result;
      return this.#result(item.id, out ?? '', !!item.error);
    }
    if (TOOL_NAME[item.type]) return this.#result(item.id, item.status || 'done', false);
  }

  #turnDone(turn) {
    // A block still open means the last message never got its stop event, and
    // the renderer would leave that bubble spinning for the rest of the chat.
    this.#close();
    this.streamed.clear();
    // An interrupt ends the turn without an item/completed for the command it
    // cut short (codex 0.158.0), so that row would run for the rest of the chat.
    for (const id of this.openCalls) this.#result(id, 'interrupted', true);
    this.openCalls.clear();

    this.busy = false;
    this.compacting = false;
    this.turnId = null;
    this.starting = null;
    this.edits.clear();
    const failed = turn.status && turn.status !== 'completed';
    const why = turn.error || this.pendingError;
    this.pendingError = null;
    this.#emit({
      type: 'result',
      subtype: failed ? (turn.error?.message ? 'error' : turn.status) : 'success',
      ...(failed && turn.status !== 'interrupted' ? { is_error: true, turnError: classify.codex(why, this.limits) } : {}),
      duration_ms: turn.durationMs ?? (this.startedAt ? Date.now() - this.startedAt : 0),
      usage: this.usage ? this.#apiUsage(this.usage) : undefined,
      // What the panel actually accounts from, and it wants the running total
      // rather than this turn's share: it replaces its copy whole every time.
      // codex counts one model per thread, so there is one row.
      modelUsage: this.usage
        ? {
          [this.model || 'codex']: {
            inputTokens: Math.max(0, (this.usage.inputTokens || 0) - (this.usage.cachedInputTokens || 0)),
            outputTokens: this.usage.outputTokens || 0,
            cacheReadInputTokens: this.usage.cachedInputTokens || 0,
            cacheCreationInputTokens: this.usage.cacheWriteInputTokens || 0,
            contextWindow: this.window || 0,
          },
        }
        : undefined,
    });
  }

  // codex keeps cached tokens inside the input count and claude keeps them
  // beside it. Splitting them back apart is what stops the window reading as
  // half again as full as it is, and it is the same arithmetic in both places.
  #apiUsage(u) {
    return {
      input_tokens: Math.max(0, (u.inputTokens || 0) - (u.cachedInputTokens || 0)),
      output_tokens: u.outputTokens || 0,
      cache_read_input_tokens: u.cachedInputTokens || 0,
    };
  }

  #input(item) {
    if (item.type === 'commandExecution') return { command: item.command, description: item.cwd };
    if (item.type === 'fileChange') return { files: this.edits.get(item.id) };
    if (item.type === 'webSearch') return { query: item.query };
    return {};
  }

  /* The sandbox and approvals for this mode. A teammate working in one of
     its projects runs read-only, so a write has to ask and #ask can refuse
     it; Full bypass, which would never ask, runs as Ask there. */
  #mode() {
    if (!this.guard.length) return CODEX_MODE[this.mode];
    const m = CODEX_MODE[this.mode === 'bypass' ? 'ask' : this.mode];
    const inside = this.guard.some((r) => r?.dir && within(r.dir, this.cwd));
    return inside && m.sandbox === 'workspace-write' ? { ...m, sandbox: 'read-only' } : m;
  }

  // --- approvals ------------------------------------------------------------

  #ask(method, params, respond) {
    if (method === 'item/tool/requestUserInput') return this.#question(params, respond);

    const spec = APPROVALS[method];
    if (!spec) {
      // Something this build asks for that this cut does not know. Hanging is
      // the one unacceptable answer, so say so and let the turn move on.
      this.emit('stderr', `codex asked for ${method}, which Conn does not handle yet\n`);
      return respond({});
    }

    const answer = ANSWER[spec.family];
    // Conn's own server is the preview pane, which claude drives without a
    // card. codex gets the same: the pane is the point of the chat.
    if (spec.family === 'elicit' && params.serverName === 'conn') return respond(answer.allow(params));
    const input = this.#askInput(spec, params);
    // A write into one of a teammate's projects is refused whatever the mode.
    if (spec.tool === 'Edit' && guardRefusal(this.guard, 'Edit', input, this.cwd)) return respond(answer.deny(params));
    const verdict = decideCodex(this.mode, spec.tool, input);
    if (verdict.action === 'allow') return respond(answer.allow(params));
    if (verdict.action === 'deny') return respond(answer.deny(params));

    const id = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    this.pending.set(id, { respond, answer, params, input, tool: spec.tool });
    this.emit('permission', {
      id, tool: spec.tool, input, reason: params.reason || verdict.reason, agent: null, forId: params.itemId || null,
    });
  }

  /* The agent asking the human something, which is not a permission whatever
     the transport says. The panel already draws this for claude's
     AskUserQuestion, so the two shapes are reconciled here rather than in a
     second card: codex names its options with a label and no value, keys its
     answers by a question id, and wants each answer as an array of strings.

     The id map is why this is not a pure function. The card answers by question
     text, because that is what claude's tool returns, and codex will only take
     the id it asked with. */
  #question(params, respond) {
    const asked = Array.isArray(params.questions) ? params.questions : [];
    if (!asked.length) return respond({ answers: {} });

    const ids = new Map();
    const questions = asked.map((q) => {
      ids.set(q.question, q.id);
      return {
        question: q.question,
        header: q.header,
        options: (q.options || []).map((o) => ({ label: o.label, value: o.label, description: o.description })),
        multiSelect: false,
      };
    });

    // The card hands back one string per question, comma-joined where it let
    // several be picked, so it is split apart again on the way out.
    const shape = (given) => ({
      answers: Object.fromEntries(
        Object.entries(given?.answers || {})
          .filter(([q]) => ids.has(q))
          .map(([q, a]) => [ids.get(q), { answers: String(a).split(',').map((v) => v.trim()).filter(Boolean) }]),
      ),
    });

    const id = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    this.pending.set(id, {
      respond,
      params,
      tool: 'AskUserQuestion',
      input: { questions },
      answer: { allow: (_p, g) => shape(g), always: (_p, g) => shape(g), deny: () => ({ answers: {} }) },
    });
    this.emit('permission', { id, tool: 'AskUserQuestion', input: { questions }, agent: null, forId: params.itemId || null });
  }

  /* What the dialog shows. Enough to judge the call by, in the keys the panel's
     tool rows already read for the claude tool of the same name.

     A file change is the awkward one. Its approval carries an item id, a reason
     and nothing else, so the changes have to come from the item/started that
     announced them; without that the human is asked to approve an edit with no
     edit in front of them. */
  #askInput(spec, params) {
    if (spec.tool === 'Edit') {
      return { files: this.edits.get(params.itemId) || [] };
    }
    if (spec.tool === 'Permissions') return { permissions: params.permissions, cwd: params.cwd };
    if (spec.tool === 'MCP') return { server: params.serverName, message: params.message, url: params.url };
    return {
      command: Array.isArray(params.command) ? params.command.join(' ') : params.command,
      cwd: params.cwd,
    };
  }
}

module.exports = { CodexSession };
