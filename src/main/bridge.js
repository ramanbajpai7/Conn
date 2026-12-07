'use strict';
// Local control plane. The agent running inside the terminal reaches the
// preview pane through this: cli/conn.js and mcp/server.js are both clients.
// The window can hold several projects at once, so every request carries the
// project it was typed in and the bridge hands that along to the window.
const http = require('http');
const crypto = require('crypto');
const path = require('path');

const state = require('../../cli/state');
const { TOOLS } = require('./tools');
const { NAME: GMAIL_READ } = require('../shared/gmail-tool');
const { NAME: GITHUB_READ } = require('../shared/github-tool');
const { NAMES: COMPUTER_TOOLS } = require('../shared/computer-tools');

// conn_thread_read's route. Not a browser tool, so not in TOOLS: it reads the
// calling chat, which only the x-conn-chat header names.
const THREAD_ROUTE = 'thread_read';
// message_teammate's route, for the same reason: the calling chat (none for a
// terminal) says who is sending. See main/team-messages.js.
const { ROUTE: TEAM_ROUTE } = require('../shared/team-message');
// The routine tools' routes, and `routines`, the terminal's own (conn
// routines, conn routine run|off). The calling chat says whose routines.
const { ROUTES: ROUTINE_ROUTES } = require('../shared/routine-tool');
const ROUTINES_ROUTE = 'routines';
// The memory tools' routes, and `memories`, the terminal's own
// (conn memories <teammate>), which only reads.
const { ROUTES: MEMORY_ROUTES } = require('../shared/memory-tool');
const MEMORIES_ROUTE = 'memories';
// The recall tools' routes (phase 5b), and `history`, the terminal's own
// (conn history <teammate> [query]), which only reads.
const { ROUTES: RECALL_ROUTES } = require('../shared/recall-tool');
const HISTORY_ROUTE = 'history';
// The skill tools' routes (phase 6), and `skills`, the terminal's own
// (conn skills [teammate]), which only reads.
const { ROUTES: SKILL_ROUTES, SKILLS_ROUTE } = require('../shared/skill-tool');
// The messenger (phase 6c): ask_person, the project work tools, and
// `project_work`, the terminal's read-only list (conn work).
const { ROUTE: ACTION_ROUTE } = require('../shared/action-tool');
const { ROUTES: WORK_ROUTES, WORK_ROUTE } = require('../shared/work-tool');
// create_teammate: the lead's chat only; the calling chat says who.
const { ROUTE: HIRE_ROUTE } = require('../shared/hire-tool');

// The same folder can arrive spelled two ways, relative or with a trailing
// slash, and each spelling would earn its own state file. Settle on one form
// here so the set in memory matches the files on disk.
const normalize = (list) => [...new Set((list || []).filter(Boolean).map((c) => path.resolve(c)))];

// Which project is asking. The app's terminals export CONN_CWD and the
// clients send it on every request, so a command typed in project B lands in B
// even while another project is the one on screen. A caller from outside the
// app sends nothing and gets null, leaving the window to fall back to whatever
// it is showing.
const callerCwd = (req, url) => {
  const sent = req.headers['x-conn-cwd'] || url.searchParams.get('cwd');
  return sent ? path.resolve(sent) : null;
};

// Which chat is asking, when the caller is an MCP server the app started for
// one. A terminal sends nothing. The key travels URI-encoded because chat keys
// can be built from folder names.
const callerChat = (req) => {
  const sent = req.headers['x-conn-chat'];
  if (typeof sent !== 'string' || !sent) return null;
  try { return decodeURIComponent(sent); } catch { return null; }
};

class Bridge {
  constructor({ run, debug, captureWindow, command, ask, decide, cwd, cwds, focusWindow, board, clock, quit, recall }) {
    this.run = run || (() => { throw new Error('no window'); });
    this.debug = debug === true;
    this.focusWindow = focusWindow || null;
    // { cards(), open(card) }: what this window's Board shows of itself to the
    // others, and how another window's Board brings one of these chats up.
    this.board = board || null;
    this.cwds = normalize(cwds || [cwd || process.cwd()]);
    this.captureWindow = captureWindow || null;
    this.command = command || null;
    this.ask = ask || null;
    this.decideFn = decide || null;
    // The scheduler's debug clock (main/routines.js), and quitting the whole
    // app for `conn quit`.
    this.clock = clock || null;
    this.quit = quit || null;
    // Recall's debug hook (/debug/recall): wait for the indexer, age a chat.
    this.recallDebug = recall || null;
    this.token = crypto.randomBytes(24).toString('hex');
    this.debugToken = this.debug ? crypto.randomBytes(24).toString('hex') : null;
    this.server = null;
    this.port = null;
    this.started = null;
  }

  async start() {
    this.server = http.createServer((req, res) => this.#handle(req, res));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    this.port = this.server.address().port;
    this.started = Date.now();
    this.#publish();
    return this.port;
  }

  get url() { return `http://127.0.0.1:${this.port}`; }

  // The project the window opened with. Routes that can only name one path use
  // this, and so does anything written against the old one-folder shape.
  get cwd() { return this.cwds[0] || null; }

  get projects() { return [...this.cwds]; }

  // The whole set at once. The port and the token survive any change to it;
  // what moves is the set of files the CLI looks the window up by. Projects
  // that drop out lose their file, the rest keep theirs untouched.
  setProjects(list) {
    const next = normalize(list);
    const gone = this.cwds.filter((c) => !next.includes(c));
    if (this.state && gone.length) state.clear(this.state, gone);
    this.cwds = next;
    this.#publish();
    return this.projects;
  }

  addProject(cwd) { return this.setProjects([...this.cwds, cwd]); }

  removeProject(cwd) {
    const gone = path.resolve(cwd);
    return this.setProjects(this.cwds.filter((c) => c !== gone));
  }

  env() { return { CONN_BRIDGE_URL: this.url, CONN_TOKEN: this.token }; }

  stop() {
    try { this.server?.close(); } catch {}
    if (this.state) state.clear(this.state);
  }

  // Nothing is advertised before the port exists, so a project added during
  // construction waits for start() rather than writing a file with no url.
  #publish() {
    if (!this.port) return;
    this.state = { url: this.url, token: this.token, pid: process.pid, cwds: this.cwds, started: this.started };
    state.write(this.state);
  }

  #matches(sent, secret) {
    if (typeof sent !== 'string' || typeof secret !== 'string') return false;
    const a = Buffer.from(sent);
    const b = Buffer.from(secret);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  #tokenOk(sent) { return this.#matches(sent, this.token); }

  #debugOk(sent) { return this.#matches(sent, this.debugToken); }

  async #handle(req, res) {
    const send = (code, body) => {
      const payload = JSON.stringify(body);
      res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
      res.end(payload);
    };

    const url = new URL(req.url, 'http://127.0.0.1');
    const from = callerCwd(req, url);

    if (!this.#tokenOk(req.headers['x-conn-token'])) return send(401, { error: 'bad or missing x-conn-token' });

    // cwd stays alongside projects. It is the first of them, so a client built
    // against the old shape still reads a real path rather than nothing.
    if (url.pathname === '/health') {
      return send(200, { ok: true, cwd: this.cwd, projects: this.projects, tools: Object.keys(TOOLS) });
    }
    // `conn .` on a folder that already has a window raises that window, and
    // says which folder it meant so the window can bring that project forward.
    if (url.pathname === '/focus') {
      if (!this.focusWindow) return send(404, { error: 'no window' });
      this.focusWindow(from);
      return send(200, { ok: true, cwd: from || this.cwd });
    }

    // `conn quit`: quits Conn the whole way, background mode or not.
    if (url.pathname === '/quit' && req.method === 'POST') {
      if (!this.quit) return send(404, { error: 'not found' });
      send(200, { ok: true });
      setTimeout(() => this.quit(), 50);
      return undefined;
    }

    // Another window's Board reading this one's chats.
    if (url.pathname === '/board' && req.method === 'GET') {
      if (!this.board) return send(404, { error: 'no board' });
      return send(200, { cards: this.board.cards() });
    }
    // Another window's Board asking this one to open a chat it holds.
    if (url.pathname === '/board/open' && req.method === 'POST') {
      if (!this.board) return send(404, { error: 'no board' });
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 10000) return send(413, { error: 'body too large' });
      }
      let card;
      try { card = JSON.parse(body || '{}'); } catch (e) { return send(400, { error: 'invalid JSON body: ' + e.message }); }
      return send(200, this.board.open(card) || { ok: true });
    }

    if (url.pathname.startsWith('/debug/')) {
      if (!this.debug) return send(404, { error: 'not found' });
      if (!this.#debugOk(req.headers['x-conn-debug-token'])) {
        return send(401, { error: 'bad or missing x-conn-debug-token' });
      }
    }

    // Development aid: capture the app's own chrome, terminal side included.
    if (url.pathname === '/debug/window' && this.captureWindow) {
      const out = await this.captureWindow();
      return send(200, out);
    }

    // Development aid: run one of the window's view commands, the same ones the
    // menu bar and the keyboard go through. This is how the app gets driven
    // while it is being worked on, since its own chrome is not a web page the
    // preview tools can reach.
    if (url.pathname === '/debug/command' && this.command) {
      const name = url.searchParams.get('name');
      if (!name) return send(400, { error: 'name is required' });
      const arg = url.searchParams.get('arg');
      const open = url.searchParams.get('open');
      if (arg !== null) return send(200, this.command(name, arg, from));
      return send(200, this.command(name, open === null ? undefined : open === 'true', from));
    }

    // Development aid: push a prompt into the agent panel.
    if (url.pathname === '/debug/decide' && this.decideFn) {
      return send(200, this.decideFn(url.searchParams.get('decision') || 'deny', from));
    }

    /* Development aid: move the routine scheduler's clock and look at once.
       ?set=<ISO time>, ?advance=<minutes> or ?real=1. Answers { now,
       started, missed }. Only the scheduler reads this clock. */
    if (url.pathname === '/debug/clock' && this.clock) {
      const q = url.searchParams;
      return send(200, this.clock({ set: q.get('set'), advance: q.get('advance'), real: q.get('real') === '1' }));
    }

    /* Development aid for recall (phase 5b): ?wait=1 waits for the indexer to
       drain and answers { chats, chunks, vectors, pending };
       ?idle=<minutes>&chat=<key> ages a chat's last turn for the idle rule. */
    if (url.pathname === '/debug/recall' && this.recallDebug) {
      try {
        const q = url.searchParams;
        return send(200, await this.recallDebug({ wait: q.get('wait') === '1', idle: q.get('idle'), chat: q.get('chat') }));
      } catch (err) {
        return send(500, { error: err?.message || String(err) });
      }
    }

    if (url.pathname === '/debug/ask' && this.ask) {
      try {
        return send(200, await this.ask(url.searchParams.get('text') || 'hello', from));
      } catch (err) {
        return send(500, { error: err?.message || String(err) });
      }
    }

    if (url.pathname === '/tools') {
      return send(200, Object.entries(TOOLS).map(([name, t]) => ({ name, ...t })));
    }

    if (!url.pathname.startsWith('/tool/')) return send(404, { error: 'not found' });
    const name = url.pathname.slice('/tool/'.length);
    // A teammate's computer tools go by their own names; the window works out
    // whose computer from the calling chat.
    const known = Object.hasOwn(TOOLS, name) || name === THREAD_ROUTE || name === TEAM_ROUTE || ROUTINE_ROUTES.has(name) || name === ROUTINES_ROUTE || MEMORY_ROUTES.has(name) || name === MEMORIES_ROUTE || RECALL_ROUTES.has(name) || name === HISTORY_ROUTE || SKILL_ROUTES.has(name) || name === SKILLS_ROUTE || COMPUTER_TOOLS.has(name)
      || name === ACTION_ROUTE || name === HIRE_ROUTE || name === GITHUB_READ || name === GMAIL_READ || WORK_ROUTES.has(name) || name === WORK_ROUTE;
    if (!known) return send(404, { error: `unknown tool ${name}`, tools: Object.keys(TOOLS) });

    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 5e6) return send(413, { error: 'body too large' });
    }
    let args = {};
    if (body.trim()) {
      try { args = JSON.parse(body); } catch (e) { return send(400, { error: 'invalid JSON body: ' + e.message }); }
    }

    // The MCP server asks for what a page-changing call caused, to put in the
    // agent's copy of the result. The CLI does not, and gets the result alone.
    const report = req.headers['x-conn-report'] === '1';
    // The MCP server says when Claude Code is its client, whose hooks a
    // batch's steps answer to.
    const claudeCode = req.headers['x-conn-claude-code'] === '1';
    // A caller that hangs up before the answer, an MCP call cancelled or a
    // `conn batch` stopped with Ctrl-C, has given up on it.
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableFinished) gone.abort(); });
    try {
      const out = await this.run(name, args, from, callerChat(req), {
        report, claudeCode, signal: gone.signal,
        ...(name === GMAIL_READ && { gmailCapability: req.headers['x-conn-gmail-capability'] }),
        ...(name === GITHUB_READ && { githubCapability: req.headers['x-conn-github-capability'] }),
      });
      send(200, report ? { ok: true, ...out } : { ok: true, result: out });
    } catch (err) {
      send(500, { ok: false, error: err?.message || String(err) });
    }
  }
}

module.exports = { Bridge, TOOLS, THREAD_ROUTE, TEAM_ROUTE, ACTION_ROUTE, HIRE_ROUTE, WORK_ROUTES, WORK_ROUTE, ROUTINE_ROUTES, ROUTINES_ROUTE, MEMORY_ROUTES, MEMORIES_ROUTE, RECALL_ROUTES, HISTORY_ROUTE, SKILL_ROUTES, SKILLS_ROUTE };
