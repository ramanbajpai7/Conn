'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, webContents, Tray, nativeImage, Menu, Notification, nativeTheme, powerMonitor, safeStorage } = require('electron');
const path = require('path');

// Electron 38+ picks native Wayland on a Wayland session. CONN_X11=1 keeps
// the old XWayland path for a compositor where native misbehaves.
if (process.platform === 'linux' && process.env.CONN_X11 === '1') app.commandLine.appendSwitch('ozone-platform', 'x11');
const { pathToFileURL } = require('url');
const { randomBytes } = require('crypto');
const { spawn } = require('child_process');
const { BrowserPane, normalizeUrl, searchSuggestions, modelCopy, COOKIE_MODES } = require('./browser');
const chromeCookies = require('./chrome-cookies');
const htmlServer = require('./html-server');
const { abortAll: abortAllRecordings } = require('./recorder');
const { Terminal } = require('./terminal');
const launchConfig = require('./launch-config');
const { Bridge } = require('./bridge');
const { startMobileGate } = require('./mobile-gate');
const { runTool, TAB_TOOLS, LAUNCH_TOOLS, CAUSES, SETTLES } = require('./tools');
const { createTabRouter } = require('./tab-router');
const { AgentSession } = require('./agent');
const { SHOT_NOTE, planBatch, runBatch } = require('../shared/browser-tools');
const { claudeBinary, isLong, withLong, withoutLong, hasLong } = require('./driver');
const { commandLine } = require('./launch');
const { createRegistry, isProviderId } = require('./providers');
const { AppServer } = require('./codex-rpc');
const { AcpRpc } = require('./providers/acp-rpc');
const { Settings } = require('./settings');
const { createVault, registerVaultIpc } = require('./vault');
const { createOpenRouter, registerOpenRouterIpc } = require('./openrouter');
const { createGitHubApp, registerGitHubIpc, capabilityMatches, DENIED: GITHUB_DENIED } = require('./github-app');
const githubTool = require('../shared/github-tool');
const { createGmailApp, registerGmailIpc, DENIED: GMAIL_DENIED } = require('./gmail-app');
const marketplaceOAuth = require('./marketplace-oauth');
const gmailTool = require('../shared/gmail-tool');
const { Updates } = require('./updates');
const shellEnv = require('./shell-env');
const { applyMenu } = require('./menu');
const git = require('./git');
const diff = require('./diff');
const permissionRules = require('./permission-rules');
const editors = require('./editors');
const files = require('./files');
const canvas = require('./canvas');
const canvasIds = require('./canvas-ids');
const chatSegments = require('./chat-segments');
const hiddenSessions = require('./hidden-sessions');
const { deleteChat } = require('./delete-chat');
const { hideParts, showAgain, afterRetry } = require('./hidden-chats');
const { createStitchCache } = require('./stitch-cache');
const { createRelay } = require('./window-relay');
const { createThreadReader } = require('./thread-read');
const { THREAD_ROUTE, TEAM_ROUTE, ACTION_ROUTE, HIRE_ROUTE, WORK_ROUTES, WORK_ROUTE, ROUTINE_ROUTES, ROUTINES_ROUTE, MEMORY_ROUTES, MEMORIES_ROUTE, RECALL_ROUTES, HISTORY_ROUTE, SKILL_ROUTES, SKILLS_ROUTE } = require('./bridge');
const { createTeamMessages, FILE_NAME: TEAM_FILE } = require('./team-messages');
// The messenger (teammates phase 6c): cards for the person and project work.
const { createActions, FILE_NAME: ACTIONS_FILE } = require('./actions');
const { createDelegations, FILE_NAME: DELEGATIONS_FILE } = require('./delegations');
const chatDelegations = require('./chat-delegations');
const actionTools = require('../shared/action-tool');
const workTools = require('../shared/work-tool');
const { teamInstructions } = require('../shared/team-message');
const { createRoutines, FILE_NAME: ROUTINES_FILE, LEDGER_NAME: ROUTINE_RUNS_FILE, LOCK_NAME: ROUTINES_LOCK } = require('./routines');
const { createBackground } = require('./background');
const routineTools = require('../shared/routine-tool');
// The lead adds teammates (create_teammate). See hire.js.
const hireTools = require('../shared/hire-tool');
const { createHire } = require('./hire');
const routineRules = require('../shared/routine');
const { createMemory, FILE_NAME: MEMORIES_FILE } = require('./memory');
const { createReviewer, claudeRunner, codexRunner, acpRunner, cleanupDays } = require('./memory-review');
const { createContextWatch } = require('./context-watch');
const { createSessionSize } = require('./session-size');
const { buildRollover } = require('../shared/handoff');
const { mask: maskSecrets } = require('../shared/recall-text');
const { createLibrary } = require('./skills/library');
const { installInboxTriage } = require('./skills/inbox-triage');
const { buildPluginView } = require('./skills/plugin-view');
const skillImport = require('./skills/import');
const { CLIENT: CODEX_CLIENT } = require('./codex-driver');
const memoryTools = require('../shared/memory-tool');
const recallTools = require('../shared/recall-tool');
const skillTools = require('../shared/skill-tool');
const { createMirror } = require('./recall/mirror');
const { createRecall } = require('./recall/recall');
const { createEmbedder } = require('./recall/embedder');
const { readThread: replayThread } = require('../shared/replay');
const { cleanSegments, collapseRows, foldHits, followers, persistable, recordOf, stitch } = require('../shared/chat-segments');
const { mayApplyModel } = require('../shared/model-pick');
const { carriesHandoff, unwrapHandoff, wrapMessage } = require('../shared/handoff');
const { CANVAS_ID, CANVAS_DIR, boardDir } = require('../shared/canvas');
const attachments = require('./attachments');
const dictation = require('./dictation');
const speech = require('./builtin-speech');
const projects = require('./projects');
const mcpRegistry = require('./mcp-registry');
const { MCP_GALLERY } = require('../shared/mcp-gallery');
const completed = require('./completed');
const { phoneChat, phoneFolders } = require('./phone-folders');
const { createPhoneTeam } = require('./phone-team');
const { chatTitle } = require('../shared/chat-title');
const prState = require('./pr-state');
const pinned = require('./pinned');
const chatTitles = require('./chat-titles');
const chatTeammates = require('./chat-teammates');
const { Teammates, Refusal } = require('./teammates');
const { Computers, MODES: COMPUTER_MODES, mountProblem, plainError: plainComputerError } = require('./computers');
const { computerTool, computerGrants: makeComputerGrants, computerInstructions } = require('../shared/computer-tools');
const { BROWSER_BY_ROUTE } = require('../shared/browser-tools');
const { takesInstructions, splitInstructions, withInstructions } = require('../shared/teammate');
const { isMode, normalizeMode, decide } = require('./modes');
const { createChatPrefs } = require('./chat-prefs');
const { reuseLive } = require('../shared/run-choice');
const { accentHex } = require('../shared/accents');
const { ensurePrivateDir } = require('./private-dir');
const { createUsageLedger } = require('./usage-ledger');
const { createUsageHistory } = require('./usage-history');
const { accountFor } = require('./provider-accounts');
const { recentRepos, ownFolder, ownRoot } = require('./onboarding');
const { exportChat } = require('./chat-export');
const { LANDS_WITHIN } = require('./history');
const { createAgentSearch } = require('./search-handler');
const planLimits = require('./plan-limits');
const { createBoard } = require('./board');
const pipelines = require('./pipelines');
// What the CLI takes for --effort. Anything else is refused rather than passed on.
const EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'];
const { PaneLease, READS } = require('./pane-lease');
const { ControlOverlay } = require('./control-overlay');
const { ComposerFloat, FLOAT_NAME } = require('./composer-float');
const { mcpServerPath, binDir } = require('../../cli/packaged-path');
const bridgeState = require('../../cli/state');

const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..');
const RENDERER_FILE = path.join(ROOT, 'build', 'renderer', 'index.html');
const HOME_URL = 'about:blank';
const isDev = process.argv.includes('--dev');

let win = null;
let github = null;
let gmail = null;
let mobileGate = {
  card() { return { status: 'off', note: 'Phone link is off.' }; },
  renew() { return this.card(); },
  follow() {},
  publish() {},
  pushTeam() {},
  stop() {},
};
// The phone's view of the team (phone-team.js), made once the stores it
// reads are up.
let phoneTeam = null;
// One preview per preview tab. The right column is a strip of tabs and a folder
// can have several previews open at once, so the tab is what a page belongs to;
// the folder it is filed under is only what decides whether it goes when that
// folder closes. Made on first use, because a WebContents is not a bill to run
// up on a tab nobody has opened.
const panes = new Map(); // tab id -> { pane, project }
// Which preview is in the box. The shell says, because it owns the strip and
// knows which tab is active in the folder on screen.
let shownTab = null;
let paneSeq = 0;
// One AgentSession per chat, keyed by whatever the panel calls that chat. A
// chat that is working keeps working while you read another one, which is the
// whole reason this is a map and not a single session.
const sessions = new Map();
// The Board's view past this window: other windows' chats and the CLI's own
// sessions. This window's cards are whatever its renderer last published.
const board = createBoard({ claudeBin: () => claudeBinary() });
let bridge = null;
let registry = null;
// Set once the vault opens, in registerIpc. OpenCode asks for the key at each
// probe and session, the first of which waits for the shell anyway.
let openrouter = null;
const rowOf = (p) => registry?.get(p) || registry?.get('claude');
const cat = () => rowOf(provider)?.catalog;
const claudeCatalog = () => rowOf(provider)?.catalogKind === 'claude';
const settings = new Settings();
let updates = null;
const UPDATE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let provider = isProviderId(settings.get('agent').provider) ? settings.get('agent').provider : 'claude';
const chosenModels = {};
let chosenMode = normalizeMode(settings.get('agent').mode);
if (settings.get('agent').mode !== chosenMode) settings.patch({ agent: { mode: chosenMode } });
// How hard the model thinks. Empty means the CLI's own default, which is the
// right starting point: naming a level here would pin every chat to whatever
// today's default happens to be and never follow it.
let chosenEffort = EFFORT.includes(settings.get('agent').effort) ? settings.get('agent').effort : '';
const chatPrefs = createChatPrefs();
// The saved agents the rail lists first. See teammates.js.
const teammates = new Teammates();
// create_teammate, judged against what this computer has installed.
const hire = createHire({
  teammates,
  agents: () => providerStates(),
  models: () => allModels(),
  labelOf: (id) => registry?.get(id)?.label || id,
  ownFolder,
});
// Each teammate's own Linux desktop, in a local container. See computers.js.
// The agent's copy of a screenshot is made the way the browser's is.
// The panel's live picture is a small JPEG, so a thumbnail every few seconds
// costs the window a few kilobytes rather than a full-size PNG.
const computerThumb = (png) => {
  const img = nativeImage.createFromBuffer(png);
  return `data:image/jpeg;base64,${img.resize({ width: 480, quality: 'good' }).toJPEG(70).toString('base64')}`;
};
// The settings as the computers read them, whatever was written by hand.
const computerSettings = () => {
  const c = settings.get('computers') || {};
  return {
    mode: COMPUTER_MODES.includes(c.mode) ? c.mode : 'shared',
    idleMinutes: Math.min(24 * 60, Math.max(1, Math.round(Number(c.idleMinutes) || 15))),
  };
};
const computers = new Computers({
  teammate: (id) => teammates.get(id),
  teammates: () => teammates.list(),
  mode: () => computerSettings().mode,
  shotDir: ensurePrivateDir('conn-shots'),
  // A teammate's Library keeps its screenshots with the rest of Conn's data,
  // per teammate, so they outlive the temp folder the model's copies are in.
  libraryDir: path.join(app.getPath('userData'), 'computer-library'),
  shrink: (png, file) => modelCopy(png, file),
  thumbnail: computerThumb,
  // What this Conn makes is labelled with its own data folder, so its sweep
  // for leftovers never touches a container another Conn (a dev build, a
  // second profile) is using.
  owner: require('crypto').createHash('sha256').update(app.getPath('userData')).digest('hex').slice(0, 12),
});
computers.setIdle(computerSettings().idleMinutes * 60 * 1000);
// The mode can change from Settings (computers:setMode) or any settings
// write; either way what is up goes to sleep so the next start is the new kind.
let computerMode = computerSettings().mode;
settings.on('changed', () => {
  computers.setIdle(computerSettings().idleMinutes * 60 * 1000);
  if (computerSettings().mode !== computerMode) {
    computerMode = computerSettings().mode;
    computers.switchMode().catch(() => {});
  }
});
let ledger = null;
const usageLedger = () => (ledger ||= createUsageLedger(app.getPath('userData')));
let history = null;
const usageHistory = () => (history ||= createUsageHistory(app.getPath('userData')));
let driverReady = null;
let fileWatcher = null;
let lastBounds = null; // the renderer measures before the pane exists
// The shell hangs a photograph over the pane while a menu is open above it,
// and that is the only thing outside this file with a say in whether the
// preview in the box is on screen. Everything else follows from `shownTab`: a
// pane made after the fact, or brought forward by a focus change, shows
// because it is the one in the box and for no other reason. It used to follow
// a flag the shell set, and the shell stopped setting it, so every preview was
// born hidden and stayed that way until the first menu closed over it.
let paneCovered = false;
// The preview moved out into a window of its own, and the tab it is showing.
// While it is out, that window is the box: whatever tab the shell puts in the
// box is flown there, and the main window draws a placeholder in the hole.
let popout = null;
let poppedTab = null;
const terms = new Map();

// Which chat the panel is showing. `conn ask` from a terminal has to land in
// the chat the human is looking at rather than opening one they cannot see.
let activeChat = { chat: 'main', session: null };

// One lease per preview, because a lease guards one page. Two agents pointed at
// the same tab take turns; two working in different tabs never had anything to
// argue about. See pane-lease.js for why looking is free and changing the page
// is not.
const leases = new Map(); // tab id -> PaneLease

function leaseFor(tab) {
  const key = tab || 'none';
  let l = leases.get(key);
  if (!l) {
    l = new PaneLease({
      onChange: (holder) => {
        send('preview:driver', { holder, tab: key, project: panes.get(key)?.project || focused });
        syncOverlays();
      },
    });
    leases.set(key, l);
  }
  return l;
}

// One per window that can show a page: the box in the main window, and the
// browser's own window when the page has been moved out.
const overlays = { box: new ControlOverlay(), popout: new ControlOverlay() };
// The overlay is its own document, so it is told the theme the window
// resolved to. nativeTheme is what the window's prefers-color-scheme reads.
function overlayLook() {
  const { theme: pref, accent } = settings.get('appearance');
  const theme = pref === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : pref;
  return { theme, brand: accentHex(accent, theme) };
}
/* The colour a window shows before and between its page's frames: the
   theme's --ground (styles.css), so a resize or a slow first paint is the
   page's own colour rather than a flash of another. */
const groundHex = () => (overlayLook().theme === 'light' ? '#eeeeec' : '#0b0b0c');
const restyleOverlays = () => {
  for (const o of Object.values(overlays)) o.setLook(overlayLook());
  const bg = groundHex();
  if (win && !win.isDestroyed() && !ROUND_CORNERS) win.setBackgroundColor(bg);
  if (popout && !popout.isDestroyed()) popout.setBackgroundColor(bg);
};
settings.on('changed', restyleOverlays);
app.whenReady().then(() => {
  restyleOverlays();
  nativeTheme.on('updated', restyleOverlays);
});
// The chat box over a full-width page, above the page and its overlay.
const composerFloat = new ComposerFloat();

// The agent with this page for the rest of its turn, or null. The lease's own
// idle timeout is about who may go next, not about whether the agent is done,
// so it is not consulted: an agent thinking between two clicks still has the
// page, and the person scrolling it meanwhile would still undo its work.
function agentOn(tab) {
  const h = tab ? leases.get(tab)?.holder : null;
  return h && h.id !== 'human' ? h : null;
}

const captionOf = (h) => (String(h.id).startsWith('main:') ? 'The agent is using this page' : `${h.label} is using this page`);

const humanOn = (tab) => !!tab && leases.get(tab)?.human;

// The Hand back pill, floating at the bottom of the page. The view is only
// the pill's size, so every click on the rest of the page reaches the page.
// It stays at the bottom while the page is the person's: in the middle it
// would sit on whatever they took the page to use.
const PILL = { width: 352, height: 60, bottom: 10 };
const PERSON_LOADS = new Set(['navigate', 'back', 'forward', 'reload', 'hardReload']);

// One line for the page's own overlay: what the agent is doing to it now.
const STEP_VERBS = {
  navigate: 'Opening', click: 'Clicking', fill: 'Filling', type: 'Typing', press: 'Pressing', hover: 'Pointing at',
  select: 'Choosing', scroll: 'Scrolling', scrollTo: 'Scrolling to', back: 'Going back', forward: 'Going forward',
  reload: 'Reloading', evaluate: 'Running a script', waitFor: 'Waiting', setViewport: 'Resizing the page to',
  clearViewport: 'Restoring the page size', drag: 'Dragging',
};
function stepLine(tool, args) {
  const a = args || {};
  const point = a.x !== undefined && a.y !== undefined ? `${a.x}, ${a.y}` : '';
  let detail = a.url || a.target || a.selector || a.key || a.text || a.device || point || '';
  if (tool === 'navigate') detail = String(detail).replace(/^https?:\/\//, '');
  if (tool === 'type' && a.text) detail = `"${a.text}"`;
  if (tool === 'evaluate' || tool === 'scroll') detail = '';
  if (tool === 'setViewport') detail = a.device || (a.width && a.height ? `${a.width} × ${a.height}` : '');
  const text = String(detail);
  if (tool === 'setViewport' && !text) return 'Changing the page settings';
  return `${STEP_VERBS[tool] || tool}${text ? ` ${text.length > 60 ? `${text.slice(0, 59)}…` : text}` : ''}`;
}
function pillBox(box) {
  const width = Math.min(PILL.width, box.width);
  return {
    x: Math.round(box.x + (box.width - width) / 2),
    y: Math.round(box.y + Math.max(0, box.height - PILL.height - PILL.bottom)),
    width,
    height: Math.min(PILL.height, box.height),
  };
}

// The last thing an agent did to each page. A page's first step lands before
// the shell has put that page in the box, so the overlay is told when it gets
// there, while the step is still news.
const steps = new Map(); // tab id -> { text, at }
const STEP_FRESH_MS = 2500;
function tellStep(o) {
  const step = o.tab && steps.get(o.tab);
  if (!step || step === o.told || Date.now() - step.at > STEP_FRESH_MS) return;
  o.told = step;
  o.act(step.text);
}

function placeOverlay(o, host, box, tab) {
  const agent = agentOn(tab);
  if (agent) {
    o.show(host, box, { tab, caption: captionOf(agent), mode: 'agent' });
    return tellStep(o);
  }
  if (humanOn(tab)) return o.show(host, pillBox(box), { tab, caption: '', mode: 'human' });
  return o.hide();
}

function syncOverlays() {
  const boxTab = shownTab && shownTab !== poppedTab && panes.has(shownTab) ? shownTab : null;
  if (!paneCovered && lastBounds && boxTab && win && !win.isDestroyed()) placeOverlay(overlays.box, win, lastBounds, boxTab);
  else overlays.box.hide();

  if (popout && !popout.isDestroyed() && poppedTab) placeOverlay(overlays.popout, popout, popoutBox(), poppedTab);
  else overlays.popout.hide();

  // Keys the person types should not reach a page they cannot click either.
  // A page that is theirs keeps its keys. A page that only has the keyboard
  // because its load took it (focusGuard) is giving it back to where it was.
  for (const o of Object.values(overlays)) {
    const pane = o.tab && panes.get(o.tab)?.pane;
    const wc = pane?.wc;
    if (o.mode === 'agent' && wc && !wc.isDestroyed() && wc.isFocused() && !pane.focusGuard) o.focus();
  }
  // The person can still talk to the agent while it has the page.
  composerFloat.raise();
}

// Whichever driver answers for the provider in use. Both keep the same shape:
// a cached snapshot with models on it, refreshed behind the caller.
const driverFor = (p) => rowOf(p)?.driver;
const activeDriver = () => driverFor(provider);

const owners = new Map();
// The title each listed chat last showed under, for a search hit that has to
// answer under another session's name.
const railTitles = new Map();
// When each listed session was last written, which is what says a stitched
// read of a switched chat is still current.
const sessionAt = new Map();
const ownerOf = (id) => rowOf(owners.get(id) || provider)?.history;

async function sessionsIn(dir) {
  const lists = await Promise.all((registry?.all() || []).filter((row) => row.hasHistory && row.has()).map(async (row) => {
    const rows = await Promise.resolve()
      .then(() => row.history.listSessions(dir))
      .catch(() => []);
    return rows.map((r) => ({ ...r, provider: row.id }));
  }));
  const out = lists.flat();
  for (const r of out) {
    owners.set(r.id, r.provider);
    sessionAt.set(r.id, r.at || 0);
  }
  // A chat that changed agent is one row, under the session it started on.
  // Review passes an ACP agent kept in its own history (memory-review.js)
  // are left out with the deleted chats' parts.
  const hidden = { ...memory.hidden(), ...hiddenSessions.all() };
  return collapseRows(out.filter((r) => !hidden[r.id]), chatSegments.all()).map((s) => {
    const title = chatTitles.get(s.id);
    const board = canvasIds.get(s.id);
    const tag = chatTeammates.get(s.id);
    if (s.title || title) railTitles.set(s.id, title || s.title);
    return {
      ...s,
      ...(title && { title }),
      ...(board && { canvas: board }),
      ...(tag && { teammate: tag.teammate, ...(tag.reply && { reply: tag.reply }), replyAt: tag.replyAt || tag.at || 0 }),
    };
  });
}

const PHONE_MESSAGES = 60;
const PHONE_TEXT = 4000;
// The gate closes a frame larger than 1MB, so the messages stop short of that.
const PHONE_BYTES = 700_000;

function phoneBlock(block) {
  if (!block || typeof block !== 'object') return block;
  if (block.type === 'image') return { type: 'text', text: '[image]' };
  let next = block;
  if (typeof block.text === 'string' && block.text.length > PHONE_TEXT) {
    next = { ...next, text: `${block.text.slice(0, PHONE_TEXT)}\n…` };
  }
  if (typeof block.thinking === 'string' && block.thinking.length > PHONE_TEXT) {
    next = { ...next, thinking: `${block.thinking.slice(0, PHONE_TEXT)}\n…` };
  }
  if (typeof block.content === 'string' && block.content.length > PHONE_TEXT) {
    next = { ...next, content: `${block.content.slice(0, PHONE_TEXT)}\n…` };
  }
  if (Array.isArray(block.content)) {
    next = { ...next, content: block.content.map(phoneBlock) };
  }
  return next;
}

// The phone shows what was typed, not the history a switch sent along with it.
/* Which agent a stored message was sent to, for a chat read across several
   sessions: readStitched marks each message as it reads it. A message not
   marked belongs to the one session the caller read, whose agent it knows. */
const sentBy = new WeakMap();
// Whether a message carries a teammate's instructions block: only one sent
// to an ACP agent can, since Claude and codex take them on the session.
// An agent nobody can name is taken as not ACP: what was typed is kept whole.
const acpMessage = (fallback) => (m) => {
  const p = sentBy.get(m) || fallback;
  return !!p && !takesInstructions(p);
};

// What was typed: not the history a handoff carried, and, for a message an
// ACP agent was sent, not the teammate instructions it was handed ahead of a
// first message. The phone skips those; the window draws them folded.
function typedOnly(msg, acp) {
  if (msg?.type !== 'user' || !msg.message) return msg;
  const typed = (t) => {
    const said = unwrapHandoff(t).text;
    return acp(msg) ? splitInstructions(said).text : said;
  };
  const c = msg.message.content;
  if (typeof c === 'string') return { ...msg, message: { ...msg.message, content: typed(c) } };
  if (!Array.isArray(c)) return msg;
  return { ...msg, message: { ...msg.message, content: c.map((b) => (b?.type === 'text' ? { ...b, text: typed(b.text) } : b)) } };
}

function phoneMessages(messages, acp = () => false) {
  const tail = Array.isArray(messages) ? messages.slice(-PHONE_MESSAGES).map((m) => typedOnly(m, acp)) : [];
  const mapped = tail.map((msg) => {
    if (!msg || typeof msg !== 'object' || !msg.message || !Array.isArray(msg.message.content)) return msg;
    return { ...msg, message: { ...msg.message, content: msg.message.content.map(phoneBlock) } };
  });
  while (mapped.length > 1 && JSON.stringify(mapped).length > PHONE_BYTES) mapped.shift();
  return mapped;
}

/* A teammate's chat is tagged by the window between turns, so one still on
   its first turn, or one the phone started that the window never had, is
   told by the live session's own teammate. */
function withLiveTeammate(rows) {
  const live = new Map();
  for (const [key, agent] of sessions) {
    const id = agent && !agent.closed ? agent.sessionId : null;
    const mate = id ? chatPrefs.teammateOf(key) : null;
    if (mate) live.set(recordOf(chatSegments.all(), id)?.head || id, mate);
  }
  return rows.map((r) => (r.teammate || !live.has(r.id) ? r : { ...r, teammate: live.get(r.id) }));
}

async function listChatsForPhone(dir) {
  const sessions = withLiveTeammate(await sessionsIn(dir));
  return {
    folder: path.basename(dir) || dir,
    chats: sessions.map(phoneChat),
  };
}

function phoneLive() {
  const live = {};
  // A switched chat is one row on the phone, under its first session, so a
  // turn on a later one lights that row.
  const heads = followers(chatSegments.all());
  for (const agent of sessions.values()) {
    if (!agent || agent.closed || typeof agent.sessionId !== 'string' || agent.sessionId === '') continue;
    const id = heads.get(agent.sessionId) || agent.sessionId;
    const waiting = agent.pending && typeof agent.pending.size === 'number' && agent.pending.size > 0;
    const working = !!(agent.working ?? agent.busy);
    if (waiting) live[id] = 'waiting';
    else if (working && live[id] !== 'waiting') live[id] = 'working';
  }
  return live;
}

/* Every session a switched chat ran on, read whole and put back in the order
   it happened, as stored messages. Each session after the first of its stretch
   splits at the message that carried a handoff, the same cut the window makes.
   The chat's first session has to be readable; a later one that is not leaves
   its stretch out. */
/* The same for the phone, which asks again on every refresh. A session's
   stamp is what has touched it: every message a session run here has sent,
   counted as it arrives, and for a transcript on disk its size and when it was
   written, statted on each read. An ACP agent keeps no file Conn can stat, so
   its stamp is the messages and the listing alone. A session with neither, one this run has
   never seen that the rail has not listed, is read fresh. */
const sessionWrites = new Map();
const wrote = (session) => { if (session) sessionWrites.set(session, (sessionWrites.get(session) || 0) + 1); };
function sessionStamp(dir, session, p) {
  const file = rowOf(p)?.history?.stamp?.(dir, session) || null;
  const seen = sessionWrites.get(session) || 0;
  const listed = sessionAt.get(session) || 0;
  if (!file && !seen && !listed) return null;
  return `${file || ''}#${seen}@${listed}`;
}
const readStitchedCached = createStitchCache({ read: (dir, segs) => readStitched(dir, segs), stampOf: sessionStamp });

/* conn_thread_read, for the chat whose agent calls it. The sessions a chat ran
   on come from the window when it has the chat open, since a switch it has not
   written down yet is still this chat's, and otherwise from what is on disk. */
const threadSegments = new Map();
async function threadSessionsOf(chat) {
  const dir = cwdOfChat(chat);
  const listed = threadSegments.get(chat);
  if (listed?.length) return { dir, segments: listed };
  const live = sessions.get(chat);
  let session = live?.sessionId || null;
  let p = live?.provider || chatPrefs.providerOf(chat, null);
  if (!session && chat.startsWith('h:')) {
    // A phone's name for a saved chat. Only one this window's rail lists, as
    // its own row or a part of a switched chat's, never any session id that
    // happens to be spelled into a key.
    const [, named, id] = chat.match(/^h:([^:]+):(.+)$/) || [];
    const rows = id ? await sessionsIn(dir) : [];
    if (rows.some((r) => r.id === id || r.segments?.some((x) => x.session === id))) [p, session] = [named, id];
  }
  if (!session) throw new Error(`No chat ${chat} in this window.`);
  const rec = recordOf(chatSegments.all(), session);
  return { dir, segments: rec ? rec.segments : [{ provider: p || owners.get(session), session }] };
}
const threadRead = createThreadReader({
  sessionsOf: threadSessionsOf,
  readSession: async (dir, session, p) => {
    const h = (isProviderId(p) && rowOf(p)?.history) || ownerOf(session);
    const t = await h.readSession(dir, session, { whole: true });
    return { ...t, subagents: h.listSubagents?.(dir, session) || [] };
  },
  stampOf: sessionStamp,
});

// Whether a session on this CLI can call conn_thread_read: Claude has it among
// its own in-process tools, and every other agent through Conn's MCP server,
// which offers it when it is started for a chat.
const hasThreadRead = (row) => row.catalogKind === 'claude' || (!row.noConnServer && fs.existsSync(mcpServerPath(ROOT)));

async function readStitched(dir, segs) {
  const read = {};
  for (const session of new Set(segs.map((x) => x.session))) {
    const p = segs.find((x) => x.session === session).provider;
    const h = (isProviderId(p) && rowOf(p)?.history) || ownerOf(session);
    try {
      const t = await h.readSession(dir, session, { whole: true });
      for (const m of t?.messages || []) if (m && typeof m === 'object') sentBy.set(m, p || owners.get(session));
      read[session] = (t?.messages || []).map((m) => ({ kind: carriesHandoff(m) ? 'handoff' : 'message', m }));
    } catch (e) {
      if (session === segs[0].session) throw e;
    }
  }
  return stitch(segs, read).items.map((x) => x.m);
}

async function listProjectsForPhone() {
  const entries = [];
  for (const dir of openDirs()) {
    if (dir === CHATS_DIR) continue;
    entries.push({
      dir,
      name: path.basename(dir) || dir,
      sessions: withLiveTeammate(await sessionsIn(dir)),
    });
  }
  return {
    folders: phoneFolders(entries, {
      completed: completed.all(),
      pinned: pinned.all(),
      live: phoneLive(),
    }),
  };
}

async function transcriptForPhone(dir, id, provider) {
  const segs = chatSegments.get(id);
  if (segs) {
    try {
      return { id, messages: phoneMessages(await readStitchedCached(dir, segs), acpMessage(null)) };
    } catch {
      return { error: 'No transcript for that chat.' };
    }
  }
  const row = (registry?.all() || []).find((candidate) => candidate.id === provider && candidate.history);
  let history = row?.history;
  if (!history) {
    await sessionsIn(dir);
    history = ownerOf(id);
  }
  if (!history || typeof history.readSession !== 'function') {
    return { error: 'No transcript for that chat.' };
  }
  const read = await history.readSession(dir, id, { limit: PHONE_MESSAGES });
  return { id, messages: phoneMessages(read && read.messages, acpMessage(row?.id || owners.get(id))) };
}

// A pick made in the picker, distinguished from an older automatic choice.
const rememberModel = (p, model) => {
  const key = rowOf(p)?.modelKey;
  if (key) settings.patch({ agent: { [key]: model || '', ...(p === 'claude' ? { modelPicked: !!model } : {}) } });
};

function allModels() {
  const ids = (registry?.ids || []).slice();
  ids.sort((a, b) => (a === provider ? -1 : b === provider ? 1 : 0));
  return ids.flatMap((p) => {
    const listed = driverFor(p)?.current({ refresh: false }).models || [];
    const row = rowOf(p);
    return (row?.annotate ? row.annotate(listed, driverFor(p).current({ refresh: false })) : listed).map((m) => ({ ...m, provider: p }));
  });
}

/* Someone who chose their OpenCode models before Conn kept `seen` has no
   record of what was listed then. The list as it stands now becomes that
   record, so models added from here on show instead of arriving hidden. */
function noteOpencodeSeen() {
  const { shown, seen } = settings.get('opencode') || {};
  if (!shown || seen) return;
  const ids = (driverFor('opencode')?.current({ refresh: false }).models || []).map((m) => m.value);
  if (ids.length) settings.patch({ opencode: { seen: ids } });
}

const providerOf = (model) => allModels().find((m) => m.value === model)?.provider || provider;

function providerStates() {
  return (registry?.all() || []).map((row) => {
    const d = row.driver?.current({ refresh: false }) || {};
    return {
      id: row.id,
      installed: !!d.installed,
      version: d.version || null,
      path: d.binaryPath || null,
      status: d.status || null,
      account: accountFor(row.id),
      message: d.message || (!d.installed ? row.missing : null) || null,
      count: (d.models || []).length,
      threadRead: hasThreadRead(row),
    };
  });
}

// With no Claude pick, omit the model and let the CLI choose its account
// default. A stale catalogue must never choose a model for the person.
function modelFor(p) {
  if (p === 'claude') return chosenModels[p] === 'default' ? null : chosenModels[p] || null;
  return chosenModels[p] || driverFor(p)?.current({ refresh: false }).models[0]?.value || null;
}

// Old unflagged Opus settings can be real picks. Ask rather than clear them.
function defaultModelNotice() {
  const agent = settings.get('agent');
  const saved = chosenModels.claude;
  if (agent.modelPicked || agent.defaultModelAcknowledged || !/^(?:claude-)?opus(?:$|[-\[])/.test(saved || '')) return null;
  const models = rowOf('claude')?.driver.current({ refresh: false }).models || [];
  const alias = models.find((m) => m.value === 'default');
  if (!alias?.defaultValue || !alias.defaultName || alias.defaultValue === saved) return null;
  const picked = models.find((m) => m.value === saved);
  if (picked?.resolved && picked.resolved === alias.resolved && isLong(saved) === isLong(alias.defaultValue)) return null;
  return { model: saved, name: picked?.displayName || saved, defaultName: alias.defaultName };
}

// The same question for whichever CLI the picker is pointed at.
const settleModel = () => modelFor(provider);

const liveSessions = () => [...sessions.values()].filter((a) => !a.closed);
// Anything that asks the CLI a question rather than driving one chat: any live
// session can answer, and the cache answers when none is up.
const anySession = () => liveSessions()[0] || null;

// Catalog toggles write the focused folder's config, then poke running sessions
// so an open turn picks the change up. Only Claude sessions rooted at that
// folder: Codex stubs always error, and a chat in another project must keep its
// own servers.
const catalogSessions = (dir) => liveSessions().filter((a) => a instanceof AgentSession && a.cwd === dir);

function stopChat(chat) {
  const a = sessions.get(chat);
  stopBridgeChat(chat);
  if (!a) return false;
  a.stop();
  sessions.delete(chat);
  releaseChatEverywhere(chat);
  return true;
}

// A chat that has been parked keeps its folder. Only closing the project drops
// that, because the panel can hand a parked chat a message months later and it
// has to resume in the folder it was written in.
function forgetChat(chat) {
  stopChat(chat);
  teamMessages.forgetChat(chat);
  routines.chatGone(chat);
  reviewer.forget(chat);
  sessionSize.forget(chat);
  contextWatch.forget(chat);
  chatProjects.delete(chat);
  chatPrefs.forget(chat);
  router.forgetChat(chat);
}

function stopAllChats() {
  for (const a of sessions.values()) a.stop();
  sessions.clear();
  chatProjects.clear();
  chatPrefs.clear();
  for (const l of leases.values()) l.stop();
  leases.clear();
}

// Everything rooted at one folder, stopped. The other projects in this window
// carry on, which is the difference between closing a project and the old
// switch that took the whole window with it.
function stopProject(dir) {
  for (const [chat, cwd] of chatProjects) if (cwd === dir) forgetChat(chat);
  for (const [id, t] of terms) {
    if (t.project !== dir) continue;
    t.kill();
    terms.delete(id);
  }
  fileWatcher?.drop(dir);
  cat()?.invalidate(dir);
  for (const [tab, rec] of [...panes]) if (rec.project === dir) dropPane(tab);
}

function send(channel, payload) {
  // Before the window hears it, so the rail it refreshes on this finds the tag.
  tagPhoneChat(channel, payload);
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  mobileGate.publish(channel, forPhone(payload));
  phoneTeam?.note(channel, payload);
}

/* A teammate's chat the phone started has no tab in the window to tag it,
   so main files it under the teammate by its first session once it has
   one, and keeps its latest reply beside it as each turn ends. */
function tagPhoneChat(channel, payload) {
  const chat = payload?.chat;
  if (typeof chat !== 'string' || !phoneChats.has(chat)) return;
  const mateId = chatPrefs.teammateOf(chat);
  if (!mateId || !teammates.get(mateId)) return;
  try {
    if (channel === 'agent:ready' && typeof payload.sessionId === 'string' && payload.sessionId) {
      const sid = payload.sessionId;
      const head = recordOf(chatSegments.all(), sid)?.head || sid;
      if (!chatTeammates.get(head)) chatTeammates.record(head, { teammate: mateId, dir: cwdOfChat(chat) });
    } else if (channel === 'agent:message' && payload.msg?.type === 'result') {
      const head = headOfChat(chat);
      const reply = typeof payload.msg.result === 'string' ? payload.msg.result : '';
      if (head && reply.trim()) chatTeammates.record(head, { teammate: mateId, reply, dir: cwdOfChat(chat), at: Date.now() });
    }
  } catch {}
}

// The phone names a saved chat h:<provider>:<session>, and a chat it started
// itself by its own key. The window names chats by tab. Events leave for the
// phone under the phone's name, so they land in the chat it has open.
const phoneChats = new Set();

function phoneChatOf(chat) {
  if (typeof chat !== 'string' || chat.startsWith('h:') || phoneChats.has(chat)) return chat;
  const agent = sessions.get(chat);
  const sid = agent?.sessionId;
  const runs = agent?.provider || chatPrefs.providerOf(chat, provider);
  // The phone knows a switched chat by its first session.
  const head = sid && followers(chatSegments.all()).get(sid);
  if (head) return `h:${chatSegments.get(head)?.[0]?.provider || runs}:${head}`;
  return sid && runs ? `h:${runs}:${sid}` : chat;
}

function forPhone(payload) {
  if (!payload || typeof payload.chat !== 'string') return payload;
  const chat = phoneChatOf(payload.chat);
  // A teammate's chat says whose it is, so the phone draws it as theirs.
  const mate = teammateOfChat(payload.chat, sessions.get(payload.chat)?.sessionId || null);
  if (chat === payload.chat && !mate) return payload;
  return { ...payload, chat, ...(mate && { teammate: mate.id }) };
}

// One running agent per session: whichever side sends, the turn goes to the
// agent already holding that session, so the conversation does not fork.
function liveChatFor(session, except) {
  if (!session) return null;
  for (const [chat, agent] of sessions) {
    if (chat !== except && agent && !agent.closed && agent.sessionId === session) return chat;
  }
  return null;
}

// An agent can reveal its own chat's panel, but only the person switches the
// focused project or chat. The renderer remembers a background chat's tab for
// when the person returns to it. `tab` is the one the caller drives.
//
// It never raises the window. An agent loading a page while you are working in
// another app used to pull Conn in front of it.
function showPreview(show, project, chat = null, tab = null) {
  const foreground = (!project || project === focused) && (!chat || chat === activeChat.chat);
  // A preview in its own window shows the page there, and leaves the main
  // window's folder and column the way the person left them.
  if (foreground && popout && show === true && tab && panes.has(tab)) {
    popTo(tab);
    return { ok: true, preview: 'open' };
  }
  send('app:command', { name: 'preview', open: show, project, chat, tab });
  return { ok: true, preview: !foreground ? 'background' : show === undefined ? 'toggled' : show ? 'open' : 'closed' };
}

const popoutBox = () => {
  const [width, height] = popout.getContentSize();
  return { x: 0, y: 0, width, height };
};

const popoutTitle = (st) => `${st?.title || st?.url || 'Browser'} · Conn`;

/* Flies `tab` into the popout, and sends the page that was there back to the
   main window, parked. It never focuses the popout: an agent changing pages
   should not take the keyboard away from whatever you are typing in. */
function popTo(tab) {
  if (!popout || popout.isDestroyed() || !tab || tab === poppedTab) return;
  const next = panes.get(tab)?.pane;
  if (!next) return;
  const prev = poppedTab && panes.get(poppedTab)?.pane;
  if (prev && win && !win.isDestroyed()) {
    prev.moveTo(win);
    prev.setVisible(false);
  }
  poppedTab = tab;
  next.moveTo(popout);
  next.setBounds(popoutBox());
  next.setVisible(true);
  popout.setTitle(popoutTitle(next.state()));
  send('browser:popout', { tab });
  applyShown();
}

function detachBrowser(tab) {
  if (!tab || !panes.has(tab) || !win || win.isDestroyed()) return { error: 'no preview to move' };
  if (!popout) {
    const [w, h] = win.getSize();
    popout = new BrowserWindow({
      width: Math.max(640, Math.round(w * 0.6)),
      height: Math.max(480, Math.round(h * 0.85)),
      minWidth: 320,
      minHeight: 240,
      backgroundColor: groundHex(),
      icon: iconPath(),
      autoHideMenuBar: true,
      title: 'Browser · Conn',
      // The window shows nothing of its own: the page is a view laid over it.
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    popout.setMenuBarVisibility(false);
    const fit = () => {
      if (popout) panes.get(poppedTab)?.pane.setBounds(popoutBox());
      syncOverlays();
    };
    for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) popout.on(ev, fit);
    // The page goes home before the window is torn down, so closing the window
    // is the same as bringing the browser back.
    popout.on('close', () => returnPopped());
    popout.on('closed', () => overlays.popout.dispose());
  }
  popTo(tab);
  return { ok: true, detached: true };
}

function returnPopped() {
  const rec = poppedTab && panes.get(poppedTab);
  poppedTab = null;
  popout = null;
  if (rec && win && !win.isDestroyed()) {
    rec.pane.moveTo(win);
    rec.pane.setVisible(false);
  }
  send('browser:popout', { tab: null });
  applyShown();
}

function attachBrowser() {
  const w = popout;
  if (!w) return { ok: true, detached: false };
  returnPopped();
  if (!w.isDestroyed()) w.close();
  return { ok: true, detached: false };
}

// browser:action calls that answer without the page, so a discarded tab stays
// let go when the shell only asks about it. Detach brings it back by showing it.
const PANE_READS = new Set(['state', 'console', 'network', 'still', 'bounds', 'normalize', 'detach', 'attach', 'openExternal']);

const cookieMode = () => {
  const m = settings.get('browser').cookieMode;
  return COOKIE_MODES.includes(m) ? m : 'project';
};

// The preview one tab is showing, made on first use. Everything that can reach
// a page goes through here, so a tool call from a chat in one folder can never
// land on another folder's tab.
function paneOf(tab, { create = true, project = focused, chat = null } = {}) {
  const held = panes.get(tab);
  if (held) return held.pane;
  if (!create || !tab || !win || win.isDestroyed()) return null;

  const made = new BrowserPane(win, HOME_URL, { project, cookieMode: cookieMode(), searchEngine: () => settings.get('browser').searchEngine });
  made.on('state', (st) => {
    send('browser:state', { ...st, tab, project });
    if (tab === poppedTab && popout && !popout.isDestroyed()) popout.setTitle(popoutTitle(st));
  });
  made.on('console', (c) => send('browser:console', { ...c, tab, project }));
  made.on('recorded', (r) => send('browser:recorded', { ...r, tab, project }));
  panes.set(tab, { pane: made, project, chat });
  // Born parked. It comes on screen only when the shell says it is the tab in
  // the box, and the shell has already said where the box is.
  if (tab === shownTab) {
    if (lastBounds) made.setBounds(lastBounds);
    made.setVisible(!paneCovered);
  } else {
    made.setVisible(false);
  }
  return made;
}

/* The preview a chat should drive when its agent has not picked one. Each chat
   has its own panel, so an agent in a chat drives a preview from that chat's
   panel and never the page another chat in the same folder has open. The one in
   the box if it is one of those, otherwise the first, otherwise a new one. With
   no chat named, any preview in the folder will do. */
function previewOf(dir, chat = null) {
  const key = dir && open.has(dir) ? dir : focused;
  const fits = (rec) => rec?.project === key && (!chat || rec.chat === chat);
  if (shownTab && fits(panes.get(shownTab))) return { tab: shownTab, pane: paneOf(shownTab) };
  for (const [tab, rec] of panes) if (fits(rec)) return { tab, pane: rec.pane };
  return newTab(dir, chat);
}

/* A fresh preview for a chat. The shell is told to draw a tab for it, because a
   page nobody can click to is a page nobody can take back off the agent.
   `activate` is whether that tab comes to the front of its strip: a page the
   main thread opens does, a subagent's waits behind the one the person has. */
function newTab(dir, chat, { activate = true } = {}) {
  const key = dir && open.has(dir) ? dir : focused;
  const tab = `mn${++paneSeq}`;
  const pane = paneOf(tab, { project: key, chat });
  send('preview:tab', { project: key, tab, chat, activate });
  return { tab, pane };
}

// One preview in the box, the rest parked. Parked is not stopped: they go on
// loading, go on logging, and keep their place in history.
function applyShown() {
  for (const [tab, rec] of panes) {
    if (tab === poppedTab) continue;
    if (tab === shownTab) {
      if (lastBounds) rec.pane.setBounds(lastBounds);
      rec.pane.setVisible(!paneCovered);
    } else {
      rec.pane.setVisible(false);
    }
  }
  syncOverlays();
}

function owner(project, tab) {
  if (project && open.has(project)) {
    const rec = tab && panes.get(tab);
    if (rec) rec.project = project;
    return project;
  }
  return (tab && panes.get(tab)?.project) || focused;
}

function dropPane(tab) {
  const rec = panes.get(tab);
  // Closing the tab in the popout closes the popout with it. The page is
  // disposed straight after, so it is not sent home first.
  const w = tab === poppedTab ? popout : null;
  if (w) {
    poppedTab = null;
    popout = null;
    send('browser:popout', { tab: null });
  }
  rec?.pane.dispose();
  if (w && !w.isDestroyed()) w.destroy();
  panes.delete(tab);
  leases.get(tab)?.stop();
  leases.delete(tab);
  steps.delete(tab);
  if (shownTab === tab) shownTab = null;
  router.forgetTab(tab);
  syncOverlays();
  // A tab with no page behind it was never more than a row the strip already
  // took down.
  if (rec) send('preview:closed', { tab });
}

// A hold belongs to a chat or a task rather than to a page, and one chat can
// have driven more than one preview, so letting go is asked of all of them.
/* A screen size an agent asked for ends with its turn. Left on, the person
   came back to their page shrunk into a device frame with a gutter beside and
   under it, and no idea who had done it. One the person set from the toolbar
   is theirs and stays (browser:action clears the mark). */
function restoreViewports(mine) {
  for (const rec of panes.values()) {
    if (!rec.pane.viewportBy || !mine(rec.pane.viewportBy)) continue;
    rec.pane.viewportBy = null;
    rec.pane.clearViewport().catch(() => {});
  }
}
const releaseChatEverywhere = (chat) => {
  restoreViewports((by) => by.chat === chat);
  for (const l of leases.values()) l.releaseChat(chat);
};
const releaseTaskEverywhere = (id) => {
  restoreViewports((by) => by.id === id);
  for (const l of leases.values()) l.release(id);
};

const tabsOfChat = (chat) => [...panes].filter(([, rec]) => rec.chat === chat).map(([tab]) => tab);

// Which tab each actor drives. The rule is tab-router.js's; what it needs from
// here is the set of panes and the two ways of picking a tab for a chat.
const router = createTabRouter({
  has: (tab) => panes.has(tab),
  ofChat: tabsOfChat,
  defaultTab: (cwd, chat) => previewOf(cwd, chat).tab,
  newTab: (cwd, chat, opts) => newTab(cwd, chat, opts).tab,
});

// The agent SDK and the MCP server both spawn `node`. A packaged app cannot
// assume the user has one, so leave a shim at the end of PATH that runs this
// binary as node.
function nodeShimDir() {
  const dir = path.join(app.getPath('userData'), 'bin');
  fs.mkdirSync(dir, { recursive: true });

  // A shebang is not a thing on Windows. What a shell there looks for is
  // node.cmd, which PATHEXT makes answer to plain `node`.
  const win = process.platform === 'win32';
  const shim = path.join(dir, win ? 'node.cmd' : 'node');
  const body = win
    ? `@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" %*\r\nexit /b %errorlevel%\r\n`
    : `#!/usr/bin/env sh\nELECTRON_RUN_AS_NODE=1 exec ${JSON.stringify(process.execPath)} "$@"\n`;
  try {
    if (!fs.existsSync(shim) || fs.readFileSync(shim, 'utf8') !== body) {
      fs.writeFileSync(shim, body, { mode: 0o755 });
    }
  } catch {}
  return dir;
}

const nodeBin = () => process.env.CONN_NODE
  || path.join(nodeShimDir(), process.platform === 'win32' ? 'node.cmd' : 'node');

function previewMcp(cwd) {
  return {
    name: 'conn',
    command: nodeBin(),
    args: [mcpServerPath(ROOT)],
    env: { ...(bridge?.env() || {}), CONN_CWD: cwd },
  };
}

const os = require('os');

// The folders this window has open. A project is a folder plus everything
// rooted at it: its chats, its shells, its file tree, and the catalog of skills
// and servers it can reach. Several are open at once and all of them keep
// working, because the point of holding two projects is leaving a turn running
// in one while you read the other.
//
// `focused` is a smaller claim than it looks. There is one preview pane and one
// terminal panel in the window, so exactly one project can be showing its files,
// its changes and its shells. That is all focus decides. Agents ignore it.
const open = new Map(); // dir -> { dir, chosen }
let focused = null;

// A teammate's own folder, ~/Conn/<name>, is open so the teammate's chats have
// a folder to run in, with their terminal, files and changes, but it is not one
// of the person's projects: no list of projects shows it and it does not take
// one of the MAX_OPEN places. A folder counts when a teammate on the list has
// it as its folder and it sits where ownFolder makes them. The list is asked
// each time rather than a mark saved with the folder, so folders saved before
// this was told apart drop out at once, a teammate set up on a real project
// leaves that project a project, and a removed teammate's folder, with its
// chats now plain chats, is a project again.
function isOwnFolder(dir) {
  if (typeof dir !== 'string' || !dir) return false;
  const full = path.resolve(dir);
  if (path.dirname(full) !== ownRoot()) return false;
  return teammates.list().some((t) => t.dir && path.resolve(t.dir) === full);
}
projects.setOwnFolders(isOwnFolder);
// The folders the person has open, the ones the cap and the lists are about.
const listedDirs = () => [...open.keys()].filter((d) => !isOwnFolder(d));

const seed = projects.startProjects({ reopen: settings.get('startup').reopenProject });
for (const dir of seed.open) open.set(dir, { dir, chosen: true });
// Nothing to reopen and nothing named: the window comes up on the empty state
// rather than rooted at somebody's home directory, and that folder is still the
// one open so the panes have something to read.
if (!open.size) open.set(seed.focus, { dir: seed.focus, chosen: seed.chosen });
focused = open.has(seed.focus) ? seed.focus : listedDirs()[0] || openDirs()[0];

// The project the right-hand column is looking at. Files, changes, the terminal
// and the catalog page all mean "the one on screen" when they ask for a folder.
const focusedCwd = () => focused;

// Which project a chat belongs to. The panel names a chat by its own key and
// says which folder it opened it in; a chat mid-turn in a project nobody is
// looking at still has to run against that project's files.
const chatProjects = new Map(); // chat key -> dir
const cwdOfChat = (chat) => (chat && chatProjects.get(chat)) || focused;

// Where a chat with no project runs. It is a real folder because every CLI
// needs a working directory and files its transcripts under it, but it is not a
// project: it is never in `open`, the recents or the strip, and the tree and
// the terminal never look at it.
const CHATS_DIR = path.join(projects.DIR, 'chats');
fs.mkdirSync(CHATS_DIR, { recursive: true });

// Whether a folder a chat names is one it may run in.
const known = (dir) => open.has(dir) || dir === CHATS_DIR;

// The one place a chat's folder and board id become the folder frames live in.
// null for a folder no chat may run in or an id the renderer made up, so a
// window cannot reach a board by naming a path.
function boardRoot(project, canvasId) {
  if (typeof project !== 'string' || !project || typeof canvasId !== 'string' || !CANVAS_ID.test(canvasId)) return null;
  if (!known(path.resolve(project))) return null;
  return path.join(path.resolve(project), boardDir(canvasId));
}
const legacyRoot = (project) => path.join(path.resolve(project), CANVAS_DIR);

const openDirs = () => [...open.keys()];

const oneProject = (dir) => ({
  dir,
  name: path.basename(dir) || dir,
  branch: git.branch(dir),
  repo: git.githubUrl(dir),
  chosen: open.get(dir)?.chosen ?? true,
  // Every list of projects the person sees leaves these out. They stay in
  // `projects` because the panes and chats ask it whether a folder is open.
  own: isOwnFolder(dir),
});

const projectInfo = () => ({
  projects: openDirs().map(oneProject),
  focused,
  home: os.homedir(),
  recents: projects.recents().filter((r) => !open.has(r.path)),
  chats: CHATS_DIR,
  // The single-folder shape the panel still reads in places that only ever
  // meant the one on screen.
  ...oneProject(focused),
});

/* Starts the next Conn once this one has exited. It re-execs process.execPath
   with this process's argv, which for a tree or .deb install is the same path
   an update just replaced, so the next process is the new build with no path
   of its own to work out. An AppImage's execPath is inside a mount that goes
   away with this process, so that one re-runs the AppImage itself.

   Not app.relaunch() on Linux: its helper starts the new process with
   no_new_privs set, so the setuid chrome-sandbox cannot take root and the new
   build aborts at "zygote_host_impl_linux.cc Check failed". The shell waits for
   this process to exit, as Electron's helper does, then execs the command. */
function relaunchWhenGone() {
  if (process.platform !== 'linux') return app.relaunch();
  const appImage = process.env.APPIMAGE && fs.existsSync(process.env.APPIMAGE) ? process.env.APPIMAGE : null;
  spawn('/bin/sh', [
    '-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.1; done; exec "$@"',
    String(process.pid), appImage || process.execPath, ...process.argv.slice(1),
  ], { detached: true, stdio: 'ignore' }).unref();
}

// Ctrl+Shift+R. A quit rather than an exit, so chats, servers and recordings
// shut down the way they do when the window is closed.
function restartApp() {
  relaunchWhenGone();
  app.quit();
}

function refreshMenu() {
  applyMenu({
    recents: projectInfo().recents,
    keys: settings.get('keybindings'),
    actions: {
      command: (name) => send('app:command', { name }),
      openFolder: (opts) => openFolder(opts),
      openRecent: (dir) => addProject(dir),
      clearRecents: () => { projects.clearRecents(); announce(); },
      restart: restartApp,
    },
  });
}

// Point the agent at the claude the settings page named, if it named one. Chats
// already running keep the binary they started with; a new one gets this. The
// driver cache is re-probed because the model list is filtered by the CLI's
// version, and a hand-picked binary is rarely the version PATH offers.
async function applyBinaries() {
  if (registry) {
    for (const row of registry.all()) {
      row.preferBinary(settings.get(row.settingsKey)?.binary);
    }
  }
  const d = await activeDriver()?.refresh().catch(() => null);
  if (d) send('agent:driver', { ...d, provider, providers: providerStates(), models: allModels(), current: settleModel() });
  return d;
}

/* The button in Settings, and the two moments nobody presses it: opening an
   agent's page and bringing the window back into focus. All three push the
   same shape 'agent:driver' already sends after every other refresh, so the
   picker and the provider rows update themselves without a special case.
   Overlapping callers share one run rather than asking the login shell twice.

   force is the button: every driver is re-probed, spawn and all, because
   someone asked on purpose. The automatic callers do not force it, since
   alt-tabbing back or opening a CLI's page happens far more often than a
   CLI actually changes underneath the app. Each driver's own `stale` getter
   already says whether its binary moved or went missing, so the quiet path
   only pays for a spawn where that is true; a version bump behind the same
   path changes the binary's file, which `stale` also reads, and a model
   added to the account with no CLI change is caught when the hour-long TTL
   runs out. */
let recheckInflight = null;
function recheckAgents({ force = false } = {}) {
  if (!recheckInflight) {
    recheckInflight = (async () => {
      await shellEnv.reask();
      let changed = false;
      if (registry) {
        for (const row of registry.all()) {
          if (!force && !row.driver.stale) continue;
          await row.driver.refresh().catch(() => null);
          changed = true;
        }
      }
      if (!changed) return null;
      const payload = {
        ...(activeDriver()?.current({ refresh: false }) || {}),
        provider, providers: providerStates(), models: allModels(), current: settleModel(),
      };
      send('agent:driver', payload);
      return payload;
    })().finally(() => { recheckInflight = null; });
  }
  return recheckInflight;
}

/* One driver listed again on purpose, such as OpenCode once an OpenRouter
   key is saved or removed, pushed the way recheckAgents pushes. */
async function reprobe(id) {
  const driver = driverFor(id);
  if (!driver) return null;
  await driver.refresh();
  const payload = {
    ...(activeDriver()?.current({ refresh: false }) || {}),
    provider, providers: providerStates(), models: allModels(), current: settleModel(),
  };
  send('agent:driver', payload);
  return payload;
}

async function applyProvider(next) {
  if (!isProviderId(next)) return provider;
  if (next === provider) return provider;
  provider = next;
  settings.patch({ agent: { provider } });
  send('agent:catalog', cat().current(focusedCwd()));
  const d = await activeDriver()?.refresh().catch(() => null);
  send('agent:driver', {
    ...(d || activeDriver().current({ refresh: false })),
    provider, providers: providerStates(), models: allModels(), current: settleModel(),
  });
  return provider;
}

// Adding a folder to the window. Nothing that was already open is disturbed:
// the chats in the other projects keep their turns, their shells stay up, and
// the preview pane and the bridge port belong to the window rather than to any
// one folder.
//
// The window holds MAX_OPEN folders. Opening one more used to drop the oldest,
// whatever it was doing, and the oldest is usually the repository a stack of
// worktrees was cut from. Now the oldest folder that is safe to close goes:
// not one with a chat still working, not the one on screen, and not the main
// checkout of a worktree that is open. When every folder is one of those,
// nothing closes and the open is refused.
// Folders a pipeline run in this window still needs: one running a stage or
// waiting at a gate. The renderer says which, whenever a run moves.
let pipelineFolders = new Set();

function folderBusy(dir) {
  if (pipelineFolders.has(dir)) return true;
  for (const [chat, cwd] of chatProjects) {
    if (cwd !== dir) continue;
    const a = sessions.get(chat);
    if (a && !a.closed && (a.working ?? a.busy)) return true;
  }
  return false;
}

const WORKTREE_DIR = `${path.sep}.claude${path.sep}worktrees${path.sep}`;
const hostsWorktree = (dir) => openDirs().some((d) => d.startsWith(dir + WORKTREE_DIR));

// Which folder to close to make room for one more, null when there is room,
// or { error } when every open folder has to stay.
function roomFor() {
  const listed = listedDirs();
  if (listed.length < projects.MAX_OPEN) return null;
  // A pinned folder is one the person asked to keep; close it only when every
  // other candidate is in use. A teammate's own folder is never a candidate:
  // it holds no place, so closing it would make no room.
  const spares = listed.filter((d) => d !== focused && !folderBusy(d) && !hostsWorktree(d));
  const spare = spares.find((d) => !pinned.isProjectPinned(d)) || spares[0];
  if (spare) return { evict: spare };
  return { error: `${projects.MAX_OPEN} folders are open and each is in use: a chat is working, it is on screen, or a worktree is open from it. Close a folder first.` };
}

// `focus: false` opens it without moving the window to it: a teammate
// message reaching a chat in a folder the window has not got.
function addProject(dir, { focus = true, evict = true } = {}) {
  const target = path.resolve(dir);
  if (!projects.isDir(target)) return { error: `${target} is not a folder` };
  if (open.has(target)) return focus ? focusProject(target) : projectInfo();
  // A teammate's own folder takes no place, so it neither waits for room nor
  // makes any by closing one of the person's.
  const own = isOwnFolder(target);
  // A folder opened in the background for a teammate's project work never
  // pushes out one the person has open (phase 6c): refused instead.
  if (!own && evict === false && listedDirs().length >= projects.MAX_OPEN) return { error: `Conn already has ${projects.MAX_OPEN} folders open` };

  const room = own ? null : roomFor();
  if (room?.error) return { error: room.error };
  if (room?.evict) {
    stopProject(room.evict);
    open.delete(room.evict);
    projects.closeProject(room.evict);
    bridge?.removeProject?.(room.evict);
  }

  open.set(target, { dir: target, chosen: true });
  projects.remember(target);
  const strip = projects.openProject(target);
  for (const dir of openDirs()) {
    if (strip.includes(dir)) continue;
    stopProject(dir);
    open.delete(dir);
    bridge?.removeProject?.(dir);
  }
  bridge?.addProject?.(target);
  announce();
  return focus ? focusProject(target) : projectInfo();
}

// Which project the right-hand column is showing. Cheap on purpose: no process
// starts or stops here, because the folder you are looking at and the folders
// that are working are two different questions now.
function focusProject(dir) {
  const target = path.resolve(dir);
  if (!open.has(target)) return { error: `${target} is not open` };
  focused = target;
  projects.remember(target);
  // The shell names the new tab a beat later. Until then the box is empty
  // rather than still showing the folder you just left.
  if (panes.get(shownTab)?.project !== target) shownTab = null;
  applyShown();
  if (win && !win.isDestroyed()) win.setTitle(`${path.basename(target)} · Conn`);
  announce();
  send('agent:catalog', cat().current(target));
  return projectInfo();
}

// Closing one. Its chats stop, its shells die and its watches go, and the rest
// of the window does not notice. The last project cannot be closed: a window
// with no folder in it has nothing to draw and nowhere to put the next message.
function closeProject(dir) {
  const target = path.resolve(dir);
  if (!open.has(target)) return projectInfo();
  // Teammates' own folders do not count: they are not something to fall back
  // to that the person can see.
  if (open.size === 1 || (!isOwnFolder(target) && listedDirs().length === 1)) return { error: 'that is the only folder open in this window' };

  stopProject(target);
  open.delete(target);
  projects.closeProject(target);
  bridge?.removeProject?.(target);
  if (focused === target) return focusProject(listedDirs()[0] || openDirs()[0]);
  announce();
  return projectInfo();
}

// One place that tells the menu, the title and the panel that the set of open
// folders or the focused one has moved.
function announce() {
  refreshMenu();
  send('project:changed', projectInfo());
  mobileGate.follow();
  send('phone:card', mobileGate.card());
}

async function pickFolder(newWindow) {
  const res = await dialog.showOpenDialog(win, {
    title: newWindow ? 'Open folder in a new window' : 'Open folder',
    buttonLabel: 'Open',
    defaultPath: open.get(focused)?.chosen ? path.dirname(focused) : os.homedir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  return res.canceled ? null : res.filePaths[0];
}

async function openFolder({ dir, newWindow, focus, evict } = {}) {
  const target = dir || await pickFolder(newWindow);
  if (!target) return { canceled: true };
  return newWindow ? openInNewWindow(target) : addProject(target, { focus: focus !== false, evict: evict !== false });
}

// Same rule the CLI uses: a folder that already has a window gets that window
// raised rather than a second one opened on it.
async function openInNewWindow(dir) {
  const target = path.resolve(dir);
  if (!projects.isDir(target)) return { error: `${target} is not a folder` };

  const open = bridgeState.forDir(target);
  if (open) {
    try {
      const res = await fetch(`${open.url}/focus`, { method: 'POST', headers: { 'x-conn-token': open.token } });
      if (res.ok) return { ok: true, focused: true, dir: target };
    } catch { /* dead or wedged: start a new one */ }
  }

  const viaAppImage = process.env.APPIMAGE && fs.existsSync(process.env.APPIMAGE);
  const bin = viaAppImage ? process.env.APPIMAGE : process.execPath;
  const args = !viaAppImage && process.defaultApp ? [app.getAppPath()] : [];
  // An install that never had root cannot set up the sandbox helper, so this
  // window was started with --no-sandbox. The next one has to be told too, or
  // it aborts on launch instead of opening.
  if (!viaAppImage && process.argv.includes('--no-sandbox')) args.push('--no-sandbox');

  const env = { ...process.env, CONN_CWD: target };
  delete env.CONN_BRIDGE_URL;
  delete env.CONN_TOKEN;
  delete env.CONN_MCP_SERVER;
  delete env.ELECTRON_RUN_AS_NODE;

  try {
    spawn(bin, args, { cwd: target, env, detached: true, stdio: 'ignore' }).unref();
  } catch (e) {
    return { error: `could not start a second window: ${e.message}` };
  }
  projects.remember(target);
  refreshMenu();
  return { ok: true, dir: target };
}

// The model needs screenshots as base64; the panel does not. Forwarding them
// left a megabyte per shot pinned in React state for the life of the chat, on
// top of the decoded bitmap. Send the path instead and let the renderer load it
// off disk, where Chromium can evict it.
const MAX_TOOL_TEXT = 20000;

// The file behind each picture in a result, by the picture's place in it. A
// screenshot's path is read only from its note, the block right before it,
// so text a page put in the result cannot name the file. A recording's stills
// follow its JSON, in order. The path is the full file, which is what the
// transcript shows.
function imagePaths(content) {
  const stills = [];
  for (const b of content) {
    if (typeof b?.text !== 'string' || !b.text.startsWith('{')) continue;
    try {
      const { keyframes } = JSON.parse(b.text);
      if (Array.isArray(keyframes)) stills.push(...keyframes);
    } catch {}
  }
  return content.map((b, at) => (b?.type === 'image'
    ? SHOT_NOTE.exec(content[at - 1]?.text ?? '')?.[1] ?? stills.shift() ?? null
    : null));
}

function lighten(msg) {
  const content = msg?.message?.content;
  if (!Array.isArray(content)) return msg;

  let touched = false;
  const mapped = content.map((block) => {
    if (block?.type !== 'tool_result' || !Array.isArray(block.content)) return block;

    const paths = imagePaths(block.content);
    let hit = false;
    const inner = block.content.map((b, at) => {
      if (b?.type === 'image') {
        hit = true;
        // No path means no way to show it later, so say that rather than
        // silently dropping the block.
        const file = paths[at];
        return file ? { type: 'image', path: file } : { type: 'text', text: '[screenshot]' };
      }
      if (typeof b?.text === 'string' && b.text.length > MAX_TOOL_TEXT) {
        hit = true;
        return { ...b, text: b.text.slice(0, MAX_TOOL_TEXT) + '\n… truncated' };
      }
      return b;
    });

    if (!hit) return block;
    touched = true;
    return { ...block, content: inner };
  });

  return touched ? { ...msg, message: { ...msg.message, content: mapped } } : msg;
}

/* The instructions of the teammate a chat belongs to. The window says which
   teammate when it starts the chat; a chat the phone resumes has only its
   session id, so the tag written against that session answers instead. */
function teammateOfChat(chat, resume) {
  // The tag is written against the chat's first session, and a chat that
  // changed agent resumes on a later one, so the head is found first.
  const head = resume ? (recordOf(chatSegments.all(), resume)?.head || resume) : null;
  const id = chatPrefs.teammateOf(chat) || (head && chatTeammates.get(head)?.teammate) || null;
  return (id && teammates.get(id)) || null;
}

const PANE_REFUSED = 'Not done: the browser pane is the person\'s own. Open pages in your computer\'s Chromium with computer_open, and look with computer_screenshot.';
// Whether the chat's teammate has a computer now, which an edit can change
// under a running session.
const ownsComputer = (chat) => !!teammateOfChat(chat, sessions.get(chat)?.sessionId || null)?.computer;

function teammateInstructions(chat, resume) {
  return teammateOfChat(chat, resume)?.instructions?.trim() || '';
}

/* What a teammate's chat is told about its team, with the tool named the way
   this agent sees it, or '' when it has nobody to message: not a teammate's
   chat, alone on the team, or messaging turned off. Read when a session
   starts, like the teammate's own instructions, so a change to the team
   reaches the next session. A chat that gets '' is not offered the tool. */
function teamNoteFor(chat, resume, prefix = '') {
  const me = teammateOfChat(chat, resume);
  if (!me || !settings.get('team').messaging) return '';
  return teamInstructions({ me, team: teammates.list(), prefix });
}

/* What a teammate's chat is told about routines, with the tool named the way
   this agent sees it, or '' for a chat that is not a teammate's. A teammate
   alone on its team still has routines, so this is apart from the team note. */
function routinesNoteFor(chat, resume, prefix = '') {
  return teammateOfChat(chat, resume) ? routineTools.routinesNote(prefix) : '';
}

/* What a teammate's chat is told about its Conn skills (phase 6), or '' for
   a chat that is not a teammate's or with Conn skills off. Its own part of
   the stable notes, apart from memory, so skills work with memory off.
   `native` is a Claude session loading the conn-skills plugin view, which
   lists the skills itself. Read once at a session start, so the order holds
   for the session and the prompt cache with it. */
function skillsNoteFor(chat, resume, prefix = '', native = false, gmailAccess) {
  const mate = teammateOfChat(chat, resume);
  const connectedApps = (gmailAccess ?? gmail?.grantFor(mate?.id)) ? ['gmail'] : [];
  return mate ? library.note(mate.id, { prefix, native, connectedApps }) : '';
}

/* The messenger (phase 6c): what a teammate's chat is told about talking
   in plain messages and cards, and about its projects, with the tools named
   the way this agent sees them. '' for a chat that is not a teammate's, or
   with the messenger off. The work note is there with no projects too: it
   says there are none, so the teammate does small things itself. */
function messengerOn() {
  return settings.get('messenger').on !== false;
}
function messengerNoteFor(chat, resume, prefix = '') {
  return teammateOfChat(chat, resume) && messengerOn() ? actionTools.messengerNote(prefix) : '';
}
function workNoteFor(chat, resume, prefix = '') {
  const mate = teammateOfChat(chat, resume);
  if (!mate || !messengerOn()) return '';
  const on = settings.get('work').on !== false;
  return workTools.workNote({ projects: on ? projectsOf(mate) : [], prefix });
}
/* A teammate's projects: the ones it was given, and its own folder when that
   is a git repo, so a teammate set up on a repo hands its changes to a
   project session there rather than making them itself. */
function projectsOf(mate) {
  const list = Array.isArray(mate?.projects) ? mate.projects : [];
  const dir = mate?.dir;
  if (!dir || path.resolve(dir) === path.resolve(os.homedir()) || list.some((p) => p?.dir && path.resolve(p.dir) === path.resolve(dir))) return list;
  return isRepo(dir) ? [...list, { dir, name: path.basename(dir) || dir }] : list;
}
function isRepo(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (d === path.resolve(os.homedir())) return fs.existsSync(path.join(d, '.git'));
    if (fs.existsSync(path.join(d, '.git'))) return true;
    if (path.dirname(d) === d) return false;
  }
}
/* The folders a teammate's chat may not write in: its projects', while
   project work is on. With it off the teammate has nowhere to hand a change,
   so it makes it itself as before. */
function guardOf(chat, resume) {
  return offersWork(chat, resume) ? projectsOf(teammateOfChat(chat, resume)).map(({ dir, name }) => ({ dir, name })) : [];
}
/* What the lead's chat is told about adding teammates, with the tool named
   the way this agent sees it, or '' for any other chat. A lead alone on its
   team has it too: that is when it is needed most. */
function hireNoteFor(chat, resume, prefix = '') {
  const mate = teammateOfChat(chat, resume);
  return mate?.lead || mate?.hires ? hireTools.hireNote(prefix, !!mate.lead) : '';
}
// Whether this teammate's chat is offered the project work tools.
function offersWork(chat, resume) {
  const mate = teammateOfChat(chat, resume);
  return !!mate && messengerOn() && settings.get('work').on !== false && projectsOf(mate).length > 0;
}

/* The Claude plugin view of the skills a teammate is given, rebuilt at each
   session start so it matches the assignment, or null. */
function skillsPluginFor(mate) {
  if (!mate || !library.settings().on) return null;
  return buildPluginView({
    teammatesRoot: path.join(projects.DIR, 'teammates'),
    skillsDir: library.dir,
    teammate: mate.id,
    names: library.givenTo(mate.id).map((s) => s.name),
    log: (line) => console.log(line),
  });
}

/* Whether a session starting now is offered the computer tools: the chat is a
   teammate's, the teammate has a computer, and Docker can run one. Settled at
   the start, since a session's tools are fixed then; a computer that is only
   asleep still counts, because a tool call wakes it. */
async function offersComputer(mate) {
  if (!mate?.computer) return false;
  return (await computers.availability()).ok;
}

// A computer_* call from a chat's agent, in-process or over the bridge. The
// chat says whose computer; nothing the agent passes can name another.
async function runComputerTool(chat, tool, args) {
  const name = computerTool(tool);
  const mate = chat ? teammateOfChat(chat, sessions.get(chat)?.sessionId || null) : null;
  if (!name) throw new Error(`no computer tool ${tool}`);
  if (!mate?.computer) throw new Error('This chat has no computer. Its teammate needs Computer turned on.');
  return computers.tool(mate.id, name, args || {});
}

/* Each teammate's newest chat as main has it written down, whether or not its
   folder is open in this window: the rail draws the preview and the time from
   this, and opens the folder to reach the chat. */
function teammateLatest() {
  const out = {};
  for (const [session, tag] of Object.entries(chatTeammates.all())) {
    if (!teammates.get(tag.teammate)) continue;
    const had = out[tag.teammate];
    const at = tag.replyAt || tag.at || 0;
    if (had && (had.at || 0) >= at) continue;
    out[tag.teammate] = {
      id: session,
      at,
      reply: tag.reply || '',
      dir: tag.dir || null,
      title: chatTitles.get(session) || railTitles.get(session) || '',
    };
  }
  return out;
}

// `chat` is the panel's name for one conversation and outlives the session
// under it: a chat the panel parked is resumed on the next message, under the
// same key. Every event carries the key back so the panel knows which chat it
// belongs to.
async function ensureAgent({ chat = 'main', resume, project, provider: want } = {}) {
  const live = sessions.get(chat);
  const started = live && !live.closed ? (live.provider || chatPrefs.providerOf(chat, provider)) : null;
  const requested = isProviderId(want) ? want : null;
  // A session's tools are fixed when it starts, so one started before its
  // teammate's computer was switched on or off is resumed with the right ones.
  const stale = live && !live.closed && live.ownComputer !== ownsComputer(chat);
  if (live && !live.closed && !stale && reuseLive(started, requested)) return live;
  if (live && !live.closed) {
    if (live.working ?? live.busy) return live;
    stopChat(chat);
  }

  // The panel says which CLI this chat is on, because it knows whether the chat
  // was just forked or switched. Failing that it is whatever the chat already ran on, and
  // only a chat that has never sent falls through to the picker's choice.
  const runs = isProviderId(want) ? want : chatPrefs.providerOf(chat, provider);
  chatPrefs.setProvider(chat, runs);

  const cwd = project && known(project) ? project : cwdOfChat(chat);
  chatProjects.set(chat, cwd);

  const prefs = chatPrefs.resolve(chat, {
    mode: chosenMode,
    model: modelFor(runs),
    effort: chosenEffort || undefined,
    provider: runs,
  });

  const row = rowOf(runs);
  const computer = await offersComputer(teammateOfChat(chat, resume));
  // A teammate given a computer never drives the person's pane, even while
  // Docker is down and the computer cannot be offered: it says so instead.
  const ownComputer = !!teammateOfChat(chat, resume)?.computer;
  // Codex reaches the tool through the conn MCP server, so it is told its
  // full name there; Claude's in-process tool and the ACP agents' go bare.
  const teamNote = teamNoteFor(chat, resume, runs === 'codex' ? 'mcp__conn__' : '');
  const routinesNote = routinesNoteFor(chat, resume, runs === 'codex' ? 'mcp__conn__' : '');
  const hireNote = hireNoteFor(chat, resume, runs === 'codex' ? 'mcp__conn__' : '');
  // A teammate's Conn skills (phase 6), after the routines note and before
  // its memory note, then its own instructions, which keep the last word.
  // Claude also loads the skills it is given as the conn-skills plugin view.
  const mate = teammateOfChat(chat, resume);
  const githubAccess = appAccessFor(github, mate, runs);
  const gmailAccess = appAccessFor(gmail, mate, runs);
  const skillsOn = !!mate && library.settings().on;
  const plugin = runs === 'claude' && skillsOn ? skillsPluginFor(mate) : null;
  const skillsNote = skillsOn ? skillsNoteFor(chat, resume, runs === 'codex' ? 'mcp__conn__' : '', !!plugin, !!gmailAccess) : '';
  const skillsSave = skillsOn && library.settings().teammatesSave !== false;
  // Its history tools (phase 5b) are offered while Keep history is on for it.
  // The notes are split in two (section 6.1): the stable notes go before its
  // instructions, the essential block and open work after them, so a note
  // changing does not invalidate the cached copy of the instructions.
  const recallOn = !!mate && recall.isOn(mate);
  const memoryParts = mate ? memory.parts(mate.id, { prefix: runs === 'codex' ? 'mcp__conn__' : '', recall: recallOn }) : { notes: '', blocks: '' };
  const memoryNote = memoryParts.notes;
  const memoryOn = !!mate && memory.isOn(mate);
  // The messenger (phase 6c): its notes after the skills note, in the stable
  // part, and its tools while it is on.
  const own = runs === 'codex' ? 'mcp__conn__' : '';
  const messengerNote = messengerNoteFor(chat, resume, own);
  const workNote = workNoteFor(chat, resume, own);
  const workOn = offersWork(chat, resume);
  // A Claude teammate without Full Claude setup starts light: none of the
  // person's own settings, MCP servers or connectors, and a few reading tools.
  const light = runs === 'claude' && !!mate && !mate.fullSetup;
  const agent = row.createSession({
    resume: resume || null,
    // A teammate's standing instructions, read when the session starts so an
    // edit reaches the next session without the chat being started again. Only
    // an agent with a channel for them gets them here; the window puts them
    // ahead of the first message for the rest. Codex hears about the computer
    // the same way; Claude's in-process session adds it itself, and the ACP
    // agents read it off the conn MCP server.
    instructions: takesInstructions(runs)
      ? [runs === 'codex' && computer ? computerInstructions('mcp__conn__') : '', teamNote, routinesNote, hireNote, skillsNote, messengerNote, workNote, memoryNote, teammateInstructions(chat, resume), memoryParts.blocks].filter(Boolean).join('\n\n')
      : '',
    computer,
    // A teammate with a computer browses there, never in the person's pane.
    pane: !ownComputer,
    // Its projects' folders, where its writes are refused: a change there
    // goes to a project session (project-guard.js).
    guard: guardOf(chat, resume),
    actions: !!messengerNote,
    work: workOn,
    team: !!teamNote,
    routines: !!routinesNote,
    hire: !!hireNote,
    memory: memoryOn,
    recall: recallOn,
    skills: skillsOn ? { save: skillsSave } : null,
    github: !!githubAccess,
    gmail: !!gmailAccess,
    ...(plugin && { plugins: [plugin] }),
    model: runs === 'claude' && prefs.model === 'default' ? null : prefs.model,
    mode: prefs.mode,
    effort: prefs.effort || undefined,
    cwd,
    settings: row.catalogKind === 'claude' ? { ...row.catalog.sessionSettings(cwd), ...(light && { disableClaudeAiConnectors: true }) } : undefined,
    light,
    mcpOff: row.catalogKind === 'claude' ? row.catalog.offAtRuntime(cwd) : undefined,
    // The chat rides into the conn MCP server's environment, so its calls come
    // back naming this chat instead of being guessed from the folder.
    bridgeEnv: {
      ...bridge.env(),
      CONN_CHAT: chat,
      ...(gmailAccess?.capability && { CONN_GMAIL_CAPABILITY: gmailAccess.capability }),
      ...(githubAccess?.capability && { CONN_GITHUB_CAPABILITY: githubAccess.capability }),
      ...(computer ? { CONN_COMPUTER: '1' } : {}),
      ...(ownComputer ? { CONN_PANE: '0' } : {}),
      ...(teamNote ? { CONN_TEAM: '1', CONN_TEAM_NOTE: teamNoteFor(chat, resume) } : {}),
      ...(routinesNote ? { CONN_ROUTINES: '1', CONN_ROUTINES_NOTE: routinesNoteFor(chat, resume) } : {}),
      ...(hireNote ? { CONN_HIRE: '1', CONN_HIRE_NOTE: hireNoteFor(chat, resume) } : {}),
      ...(memoryOn ? { CONN_MEMORY: '1', CONN_MEMORY_NOTE: memoryTools.memoryNote() } : {}),
      ...(recallOn ? { CONN_RECALL: '1', CONN_RECALL_NOTE: recallTools.recallNote() } : {}),
      ...(skillsOn ? { CONN_SKILLS: '1', CONN_SKILLS_SAVE: skillsSave ? '1' : '0', CONN_SKILLS_NOTE: skillTools.toolsNote('', skillsSave) } : {}),
      ...(messengerNote ? { CONN_ACTIONS: '1', CONN_ACTIONS_NOTE: messengerNoteFor(chat, resume), CONN_WORK_NOTE: workNoteFor(chat, resume) } : {}),
      ...(workOn ? { CONN_WORK: '1' } : {}),
    },
    mcp: previewMcp(cwd),
    shared: light ? [] : mcpRegistry.launchList(nodeBin()),
    invoke: (tool, args, actor, opts) => (tool === THREAD_ROUTE
      ? threadRead(chat, args).then((result) => (opts?.report ? { result } : result))
      : tool === githubTool.NAME
        ? readAppForChat(chat, 'githubAccess', github, GITHUB_DENIED, githubAccess, args, opts?.signal).then((result) => (opts?.report ? { result } : result))
      : tool === gmailTool.NAME
        ? readAppForChat(chat, 'gmailAccess', gmail, GMAIL_DENIED, gmailAccess, args, opts?.signal).then((result) => (opts?.report ? { result } : result))
      : tool === TEAM_ROUTE
        ? teamMessages.send({ chat, args }).then((result) => (opts?.report ? { result } : result))
      : ROUTINE_ROUTES.has(tool)
        ? Promise.resolve(routineToolCall(chat, tool, args)).then((result) => (opts?.report ? { result } : result))
      : tool === HIRE_ROUTE
        ? Promise.resolve(hireToolCall(chat, args)).then((result) => (opts?.report ? { result } : result))
      : MEMORY_ROUTES.has(tool)
        ? Promise.resolve(memoryToolCall(chat, tool, args, opts?.toolUseId)).then((result) => (opts?.report ? { result } : result))
      : RECALL_ROUTES.has(tool)
        ? recallToolCall(chat, tool, args, opts?.toolUseId).then((result) => (opts?.report ? { result } : result))
      : SKILL_ROUTES.has(tool)
        ? Promise.resolve(skillToolCall(chat, tool, args, opts?.toolUseId)).then((result) => (opts?.report ? { result } : result))
      : tool === ACTION_ROUTE || WORK_ROUTES.has(tool)
        ? messengerToolCall(chat, tool, args, opts?.toolUseId).then((result) => (opts?.report ? { result } : result))
      : computerTool(tool)
        ? runComputerTool(chat, tool, args).then((result) => (opts?.report ? { result } : result))
        : ownsComputer(chat)
          ? Promise.reject(new Error(PANE_REFUSED))
          : driveTool(tool, args, { cwd, actor: actorOf(chat, actor), ...opts })),
  });
  agent.provider = runs;
  agent.ownComputer = ownComputer;
  agent.githubAccess = githubAccess;
  agent.gmailAccess = gmailAccess;
  sessions.set(chat, agent);

  // A turn ending or the account saying its limits moved: the rail's plan
  // meters read again.
  agent.on('limits', soonPlans);
  agent.on('message', (m) => {
    if (m?.type === 'result' || m?.type === 'rate_limit_event') soonPlans();
    wrote(agent.sessionId);
    // How full the chat is, for Conn's session size (phase 5b).
    contextWatch.feed(chat, m, { provider: runs });
    // Conn's own copy of a teammate chat (phase 5b): the turn tap.
    if (mate) {
      if (agent.sessionId && !agent.recallStarted) {
        agent.recallStarted = true;
        const head = headOfChat(chat);
        recall.markStretch(chat, { mate, head });
        // What this session was told at its start, so later changes go as
        // deltas. Claude and codex are told again on every start, resumed
        // or not; an ACP agent only when the window sent its preamble.
        if (takesInstructions(runs) || toldPending.delete(chat)) memory.markTold(agent.sessionId, mate.id);
      }
      // Claude running one of its Conn skills natively (conn-skills:<name>)
      // counts as a use, the same as a read_skill (phase 6).
      if (m?.type === 'assistant' && Array.isArray(m.message?.content)) {
        for (const b of m.message.content) {
          if (b?.type === 'tool_use' && b.name === 'Skill' && /^conn-skills:/.test(String(b.input?.skill || ''))) {
            library.loaded({ skill: b.input.skill, teammate: mate.id, chat, item: b.id ? `row-${b.id}` : null, origin: turnOrigin(chat) });
          }
        }
      }
      // Conn's own /compact turn is not a turn of the chat: it is never mirrored.
      if (!sessionSize.state(chat)?.compacting) mirror.message(chat, m, { session: agent.sessionId || null, head: headOfChat(chat), mate });
    }
    // A subagent that finishes has stopped touching the page, whether or not
    // the turn around it has, so hand the pane on at that point rather than
    // making the next agent wait out the idle timer.
    if (m?.type === 'system' && m.subtype === 'task_notification') {
      releaseTaskEverywhere(m.task_id);
      router.forgetActor({ chat, id: m.task_id });
    }
    if (m?.type === 'result') releaseChatEverywhere(chat);
    // Project work (phase 6c): main keeps a delegated turn's text and files.
    delegations.message(chat, m);
    send('agent:message', { chat, msg: lighten(m) });
    // A routine run ends with its turn, decided here rather than in the
    // window, so a hidden window that paints slowly cannot hold a run open.
    if (m?.type === 'result') {
      const failed = m.is_error === true || (m.subtype && m.subtype !== 'success');
      routines.turnEnded({ chat, failed, error: failed ? (m.turnError?.message || (m.subtype === 'error_during_execution' ? 'The turn was stopped or broke off.' : 'The turn ended with an error.')) : '' });
      // A project session's turn: its teammate gets the report (phase 6c).
      delegations.turnEnded({ chat, failed, error: failed ? (m.turnError?.message || (m.subtype === 'error_during_execution' ? 'The turn was stopped or broke off.' : 'The turn ended with an error.')) : '' });
      // A turn that finished counts toward the chat's next memory review.
      if (!failed) reviewer.turnEnded({ chat });
      // Past the threshold: compact soon, or arm a fresh session (phase 5b).
      if (sessions.get(chat) === agent) sessionSize.turnEnded({ chat, failed });
    }
    // The mode moved mid-turn to one this session was not launched for.
    if (m?.type === 'result' && agent.stale && sessions.get(chat) === agent) stopChat(chat);
  });
  agent.on('ready', (r) => {
    // A session on a CLI the chat has since left says nothing about the
    // model the chat is on now. The window drops its id for the same reason.
    if (runs !== 'claude' && r?.model && chatPrefs.providerOf(chat, runs) === runs) chatPrefs.setModel(chat, r.model);
    send('agent:ready', { ...r, chat, provider: runs,
      ...(runs === 'claude' ? { modelChoice: chatPrefs.modelOf(chat, modelFor(runs)) || 'default' } : {}),
    });
    // A running session knows the account's real entitlements; the catalogue in
    // driver.js can only infer them from a version number.
    if (runs === 'claude') agent.models().then((m) => row.driver.learn(m)).catch(() => {});
    if (r?.models?.length) row.driver.learn?.(r.models);
    // Same trade for skills and servers: the disk scan cannot see the built-in
    // commands or whether a server actually came up, but a session can.
    learnCatalog();
  });
  agent.on('permission', (p) => {
    send('agent:permission', { ...p, chat });
    // A run with a card or a question waits for the person, with no timeout.
    routines.waiting(chat, true);
    // A project session waiting on the person (phase 6c): its teammate's chat
    // shows the card too, and the work line turns amber.
    if (delegations.waiting(chat, true)) send('work:ask', { chat, id: p?.id || null });
  });
  agent.on('bridge-pass', (p) => { if (p?.tool) grantPass(chat, p.tool); });
  agent.on('mode', (m) => {
    if (m?.mode) chatPrefs.setMode(chat, m.mode);
    send('agent:mode', { ...m, chat });
  });
  agent.on('error', (e) => send('agent:error', { error: e, chat }));
  agent.on('closed', () => {
    // A project session that went away mid-turn reports as failed (phase 6c).
    if (sessions.get(chat) === agent || !sessions.has(chat)) delegations.chatClosed(chat);
    mirror.closed(chat);
    send('agent:closed', { chat });
  });
  agent.on('stderr', (d) => send('agent:stderr', { data: String(d).slice(0, 2000), chat }));
  try {
    await agent.start();
  } catch (e) {
    // start() threw, so nothing is reading the queue and nothing ever will.
    // Left in the map this corpse is handed back on every later message and the
    // chat sits there looking busy forever. The CLI may already be running.
    sessions.delete(chat);
    agent.stop();
    agent.closed = true;
    throw e;
  }
  return agent;
}

const BRIDGE_ACTOR = Object.freeze({ id: 'bridge', label: 'a terminal agent' });

/* Every actor is built here. A chat's main thread is one actor whether it runs
   Claude in-process or reached the bridge from a Codex or ACP chat that named
   itself. A Claude subagent is a background actor: its page loads stay off
   screen. A terminal caller has no chat of its own, so it borrows the one it
   was matched to and keeps its own name. */
function actorOf(chat, raw) {
  if (raw?.id === 'bridge') return { ...BRIDGE_ACTOR, chat };
  if (raw?.id && raw.id !== 'main') return { ...raw, chat, background: true };
  return { id: `main:${chat}`, label: 'the main thread', chat };
}

// What the tab tools can do, bound to one call. Each answer carries what
// browser_state says of a page, url and title, so the agent need not ask twice.
function tabOps(cwd, actor) {
  const row = (tab) => {
    const st = panes.get(tab).pane.state();
    return {
      id: tab, url: st.url, title: st.title, onScreen: tab === shownTab,
      driver: router.current(actor) === tab ? 'you' : router.driverOf(tab)?.label ?? null,
    };
  };
  const page = (tab) => { const { url, title } = row(tab); return { tab, url, title }; };
  return {
    list: () => ({ current: router.current(actor), tabs: tabsOfChat(actor.chat).map(row) }),
    open: async (url) => {
      const tab = router.open(actor, cwd);
      // The load is an ordinary navigate on the tab just pinned: leased,
      // announced and brought forward the same way. A load that failed says
      // so, as navigate's own answer does.
      const loaded = url ? await driveTool('navigate', { url }, { cwd, actor }) : null;
      return loaded?.error ? { ...page(tab), error: loaded.error } : page(tab);
    },
    select: (tab) => page(router.select(actor, tab)),
    close: (tab) => {
      const gone = router.closable(actor, tab);
      dropPane(gone);
      return { closed: gone, current: router.current(actor) };
    },
  };
}

/* Dev servers from a project's .claude/launch.json. A configuration that is
   started runs in a terminal tab of its own: main asks the window for the tab
   (launch:open), the window's term:create names the pending run, and the pty
   is the server itself. Running means that pty is alive, or, for one started
   some other way, that its port answers. */
const launchRuns = new Map();      // `${project}\0${name}` -> Terminal
const launchPending = new Map();   // token -> { key, project, cmd, started }
const launchProgress = new Map();  // key -> what the start is waiting for
const launchWatches = new Map();   // project -> stop watching
const LAUNCH_WAIT_MS = 60000;
const launchKey = (project, name) => `${project}\0${name}`;

function launchChanged(project) { send('launch:changed', { project }); }

async function launchList(project) {
  if (!project) return { file: launchConfig.FILE, exists: false, configurations: [] };
  if (!launchWatches.has(project) && open.has(project)) {
    launchWatches.set(project, launchConfig.watch(project, () => launchChanged(project)));
  }
  const read = launchConfig.read(project);
  const configurations = await Promise.all(read.configurations.map(async (c) => {
    if (c.error) return c;
    const key = launchKey(project, c.name);
    const ours = launchRuns.has(key);
    const up = c.port ? await launchConfig.listening(c.port) : false;
    const status = launchProgress.has(key) ? 'starting' : ours || up ? 'running' : 'stopped';
    return { ...c, status, ours, url: launchConfig.urlOf(c), progress: launchProgress.get(key) || null };
  }));
  return { file: launchConfig.FILE, exists: read.exists, error: read.error, configurations };
}

// Starts a configuration, unless it is already up, and answers once its port
// takes connections, with the URL to open. One with no port is ready when its
// terminal prints a local URL.
async function launchStart(project, name) {
  if (!project) throw new Error('no project is open');
  const { configurations, error } = launchConfig.read(project);
  const c = configurations.find((x) => x.name === name);
  if (!c) {
    const names = configurations.map((x) => x.name).filter(Boolean);
    throw new Error(error || `no configuration named ${JSON.stringify(name)} in ${launchConfig.FILE}${names.length ? `; there are: ${names.join(', ')}` : ''}`);
  }
  if (c.error) throw new Error(`${c.name}: ${c.error}`);
  const key = launchKey(project, c.name);
  if (c.port && await launchConfig.listening(c.port)) return { name: c.name, url: launchConfig.urlOf(c), already: true };

  launchProgress.set(key, 'starting');
  launchChanged(project);
  try {
    let t = launchRuns.get(key);
    if (!t) {
      const token = randomBytes(8).toString('hex');
      t = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { launchPending.delete(token); reject(new Error('the window did not open a terminal for it')); }, 10000);
        launchPending.set(token, {
          key, project, cmd: launchConfig.command(project, c),
          started: (term) => { clearTimeout(timer); resolve(term); },
        });
        send('launch:open', { project, token, name: c.name });
      });
    }
    const url = await new Promise((resolve, reject) => {
      const since = Date.now();
      let tick = null;
      const finish = (fn, v) => { clearInterval(tick); clearTimeout(limit); t.off('exit', exited); t.off('url', printed); fn(v); };
      const exited = (code) => finish(reject, new Error(`${c.name} exited (code ${code}) before ${c.port ? `port ${c.port} opened` : 'it printed a URL'}`));
      const printed = (u) => { if (!c.port) finish(resolve, c.url || u); };
      const limit = setTimeout(() => finish(reject, new Error(`${c.name} did not ${c.port ? `open port ${c.port}` : 'print a local URL'} within ${LAUNCH_WAIT_MS / 1000} s; its terminal tab says why`)), LAUNCH_WAIT_MS);
      t.on('exit', exited);
      t.on('url', printed);
      if (c.port) {
        tick = setInterval(async () => {
          launchProgress.set(key, `waiting for port ${c.port}, ${Math.round((Date.now() - since) / 1000)} s`);
          launchChanged(project);
          if (await launchConfig.listening(c.port)) finish(resolve, launchConfig.urlOf(c));
        }, 500);
      }
    });
    return { name: c.name, url };
  } finally {
    launchProgress.delete(key);
    launchChanged(project);
  }
}

function launchStop(project, name) {
  const t = launchRuns.get(launchKey(project, name));
  if (!t) return { error: `${name} was not started from Conn, so Conn cannot stop it` };
  t.kill();
  return { stopped: name };
}

// Permission is already settled by the caller; this never asks. With
// `report` the answer is { result, caused }: the pane's report of what a
// page-changing tool left in the console and the network, or null, for the
// agent's copy of the result. Without it the result is as it always was, for
// the CLI and anything else reading it.
async function driveTool(tool, args, { cwd, actor, report = false }) {
  if (LAUNCH_TOOLS.has(tool)) {
    send('agent:activity', { tool, args, t: Date.now(), actor, project: cwd || focused, tab: router.current(actor), reveal: false });
    const result = await runTool(tool, args, {
      launch: {
        list: () => launchList(cwd || focusedCwd()),
        // Ready, then an ordinary navigate on the agent's tab, which leases,
        // reveals and reports the way a navigate called alone does.
        start: async (name) => {
          const started = await launchStart(cwd || focusedCwd(), name);
          const loaded = await driveTool('navigate', { url: started.url }, { cwd, actor, report });
          return report ? { result: { ...started, page: loaded.result }, caused: loaded.caused } : { ...started, page: loaded };
        },
      },
    });
    if (tool === 'previewStart') return result;
    return report ? { result, caused: null } : result;
  }
  if (TAB_TOOLS.has(tool)) {
    send('agent:activity', { tool, args, t: Date.now(), actor, project: cwd || focused, tab: router.current(actor), reveal: false });
    const since = Date.now();
    const result = await runTool(tool, args, { tabs: tabOps(cwd, actor) });
    if (!report) return result;
    // A tab opened on a url loaded a page there, which reports like a navigate.
    const pane = tool === 'tabNew' && args?.url ? panes.get(router.current(actor))?.pane : null;
    return { result, caused: pane ? await pane.caused(since) : null };
  }
  const pageChange = !READS.has(tool);
  const tab = router.tabFor(actor, tool, cwd, { pageChange });
  const l = leaseFor(tab);
  const busy = await l.acquire(tool, actor);
  if (busy) throw new Error(busy);
  const held = new Set();
  try {
    // Reveal a main thread's tab in its own panel. A background chat's panel
    // waits there until the person selects it; it cannot take the window.
    const wanted = tool === 'navigate' && !actor.background;
    if (wanted) showPreview(true, cwd, actor.chat, tab);
    const reveal = wanted && tab !== poppedTab;
    send('agent:activity', { tool, args, t: Date.now(), actor, project: cwd || focused, tab, reveal });
    // What it is doing is said on the page it is doing it to, and nowhere else.
    if (pageChange) {
      steps.set(tab, { text: stepLine(tool, args), at: Date.now() });
      for (const o of Object.values(overlays)) tellStep(o);
    }
    // The pane is the one leased above, resolved once. Resolving again after
    // the wait could land on a tab this call never leased.
    const since = Date.now();
    // A tab whose page was discarded while idle loads it again first, so the
    // tool finds the page it left rather than a blank one.
    await panes.get(tab)?.pane.revive();
    // Each pane this call touches stays unthrottled while the call runs (and a
    // grace after), so waits and timers on a hidden tab run at full speed.
    const result = await runTool(tool, args, {
      getPane: () => {
        const p = panes.get(tab)?.pane || null;
        if (p && !held.has(p)) { held.add(p); p.hold(); }
        return p;
      },
      showPreview: (show) => showPreview(show, cwd, actor.chat, tab),
    });
    const pane = panes.get(tab)?.pane;
    if (pane && tool === 'setViewport') pane.viewportBy = { id: actor.id, chat: actor.chat };
    if (pane && tool === 'clearViewport') pane.viewportBy = null;
    if (!report) return result;
    return { result, caused: pane && CAUSES.has(tool) ? await pane.caused(since, { settle: SETTLES.has(tool) }) : null };
  } finally {
    for (const p of held) p.release();
    l.done(tool, actor);
  }
}

function refusal(tool, verdict) {
  const err = new Error(verdict.reason || `${tool} was refused.`);
  err.code = 'PERMISSION_DENIED';
  return err;
}

// Page changes the human already approved for this chat with Always. Cleared
// when the chat changes mode, so a later Plan or Ask starts clean.
const pageGrants = new Set();
// The same for a chat's computer, by chat and tool: Always on a click covers
// that chat's later clicks and nothing else, and on computer_exec only that
// exact command (computerGrant). Kept in memory only, never in a settings file.
const computerGrants = makeComputerGrants();
/* A conn computer or browser call an ACP agent's own card already asked
   about: chat -> tool -> expiry. The person approved it there, so the bridge
   lets the very next such call through once instead of asking again. One use
   and a short window, because the ACP card cannot prove which call it was. */
const bridgePasses = new Map();
const PASS_MS = 30 * 1000;
function grantPass(chat, tool) {
  if (!bridgePasses.has(chat)) bridgePasses.set(chat, new Map());
  bridgePasses.get(chat).set(tool, Date.now() + PASS_MS);
}
function takePass(chat, tool) {
  const until = bridgePasses.get(chat)?.get(tool);
  if (!until) return false;
  bridgePasses.get(chat).delete(tool);
  return until > Date.now();
}
const bridgePending = new Map();
// Bridge batches still running, each with its chat, so Stop on the chat ends
// them between steps: an agent's CLI need not cancel the call it stopped in.
const bridgeBatches = new Map(); // AbortController -> chat

function modeOfChat(chat) {
  const live = sessions.get(chat);
  const raw = (live && !live.closed && live.mode) || chatPrefs.modeOf(chat, chosenMode);
  return normalizeMode(raw);
}

// The preview call arrived from a project. Use the chat on screen when that
// chat is in the project, otherwise the live session working in it.
function chatForTool(cwd) {
  const resolved = cwd ? path.resolve(cwd) : null;
  const screen = activeChat.chat;
  const screenDir = cwdOfChat(screen);
  if (!resolved || (screenDir && path.resolve(screenDir) === resolved)) return screen;
  let fallback = null;
  for (const [key, agent] of sessions) {
    if (agent.closed) continue;
    const dir = agent.cwd || cwdOfChat(key);
    if (!dir || path.resolve(dir) !== resolved) continue;
    if (agent.working || agent.busy) return key;
    fallback = key;
  }
  return fallback || screen;
}

/* `chat` is the chat a decision came from, when it came from the person: a
   card is answered only in the chat it belongs to. Main's own settling (a
   timeout, a Stop, a caller that gave up) names none. */
function settleBridge(id, decision, chat = null) {
  const entry = bridgePending.get(id);
  if (!entry) return false;
  if (chat !== null && entry.chat !== chat) return false;
  bridgePending.delete(id);
  clearTimeout(entry.timer);
  if (decision === 'always' && entry.computer) computerGrants.add(entry.chat, entry.computer.tool, entry.computer.args);
  else if (decision === 'always') pageGrants.add(entry.chat);
  send('agent:decided', { chat: entry.chat, id, decision });
  entry.resolve(decision === 'allow' || decision === 'always');
  settleWaiting(entry.chat);
  return true;
}

// The last card in a chat answered: a run waiting in it is running again.
function settleWaiting(chat) {
  const left = sessions.get(chat)?.pending?.size || [...bridgePending.values()].some((b) => b.chat === chat);
  if (!left) routines.waiting(chat, false);
}

function stopBridgeChat(chat) {
  for (const [halt, of] of bridgeBatches) if (of === chat) halt.abort();
  for (const id of [...bridgePending.keys()]) {
    if (bridgePending.get(id)?.chat === chat) settleBridge(id, 'deny');
  }
}

// A card whose caller gave up, or whose batch was stopped, is denied. A batch
// step's card says which step of which batch, since it has no call id the
// transcript could find its row by.
function askBridge(chat, tool, args, { reason, signal, batch }) {
  const computer = computerTool(tool) ? { tool, args } : null;
  return new Promise((resolve) => {
    const id = `b${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const timer = setTimeout(() => settleBridge(id, 'deny'), 5 * 60 * 1000);
    bridgePending.set(id, { resolve, timer, chat, computer });
    routines.waiting(chat, true);
    signal?.addEventListener('abort', () => settleBridge(id, 'deny'), { once: true });
    send('agent:permission', {
      chat,
      id,
      tool: computer ? tool : `browser_${tool}`,
      input: args,
      reason,
      agent: { id: 'bridge', label: computer ? 'computer' : 'preview' },
      batch,
    });
  });
}

function appAccessFor(app, mate, provider) {
  const grant = app?.grantFor(mate?.id);
  return grant ? {
    grant, teammate: mate.id,
    capability: provider === 'claude' ? null : randomBytes(32).toString('hex'),
  } : null;
}

async function readAppForChat(chat, key, app, denied, access, args, signal) {
  const authorized = () => {
    const session = sessions.get(chat);
    return access && session && !session.closed && session[key] === access
      && teammateOfChat(chat, session.sessionId || session.resume)?.id === access.teammate;
  };
  if (!authorized()) throw new Error(denied);
  const result = await app.run(access.teammate, access.grant, args, signal);
  if (!authorized()) throw new Error(denied);
  return result;
}

/* `named` is the chat whose MCP server is calling, when the app started that
   server. That chat's mode judges the call and that chat's tabs take it. A name
   this window has never seen is a stale or hand-started server and is refused
   rather than guessed at. No name is a terminal, which drives the chat on
   screen as it always has. */
async function runBridgeTool(tool, args, from, named = null, { report = false, signal = null, ask = false, batch, claudeCode = false, githubCapability, gmailCapability } = {}) {
  if (tool === githubTool.NAME || tool === gmailTool.NAME) {
    const isGmail = tool === gmailTool.NAME;
    const key = isGmail ? 'gmailAccess' : 'githubAccess';
    const denied = isGmail ? GMAIL_DENIED : GITHUB_DENIED;
    const access = named && sessions.get(named)?.[key];
    if (!capabilityMatches(access?.capability, isGmail ? gmailCapability : githubCapability)) throw new Error(denied);
    const result = await readAppForChat(named, key, isGmail ? gmail : github, denied, access, args, signal);
    return report ? { result } : result;
  }
  // Read only the chat the calling server was started for, never one on screen.
  if (tool === THREAD_ROUTE) {
    const result = await threadRead(named, args);
    return report ? { result } : result;
  }
  /* A message to a teammate, sent as the chat whose server is calling, which
     must be one this window has. No name is a terminal: its message comes
     from "a terminal agent" and no reply goes back to it. The mode is
     judged inside send(), the same for every path. */
  /* The routine tools, as the calling chat's teammate. A terminal has no
     teammate, so it has only the `routines` route (conn routines, conn
     routine run|off), which can list, run and turn off, never set one up. */
  if (ROUTINE_ROUTES.has(tool)) {
    if (!named || !chatProjects.has(named)) throw new Error(routineTools.notSaved(routineTools.REFUSE.notTeammate()));
    const out = routineToolCall(named, tool, args);
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  /* create_teammate, as the calling chat's teammate, which must be the
     lead. A terminal belongs to no teammate, so it cannot add one. */
  if (tool === HIRE_ROUTE) {
    if (!named || !chatProjects.has(named)) throw new Error(hireTools.notAdded(hireTools.REFUSE.notTeammate()));
    const out = hireToolCall(named, args);
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  if (tool === ROUTINES_ROUTE) {
    const out = routinesFromTerminal(args || {});
    return report ? { result: out } : out;
  }
  /* The memory tools, as the calling chat's teammate. A terminal has none,
     so it has only `memories` (conn memories <teammate>), which lists one
     teammate's notes and changes nothing. */
  if (MEMORY_ROUTES.has(tool)) {
    if (!named || !chatProjects.has(named)) throw new Error(memoryTools.notSaved('only a teammate\'s chat has a memory.'));
    const { __toolUseId: toolUseId, ...rest } = args || {};
    const out = memoryToolCall(named, tool, rest, typeof toolUseId === 'string' ? toolUseId : null);
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  /* The skill tools (phase 6), as the calling chat's teammate. A terminal
     belongs to no teammate, so it has only `skills` (conn skills
     [teammate]), which lists and changes nothing. */
  if (SKILL_ROUTES.has(tool)) {
    if (!named || !chatProjects.has(named)) throw new Error(skillTools.notSaved(skillTools.REFUSE.notTeammate()));
    const { __toolUseId: toolUseId, ...rest } = args || {};
    const out = skillToolCall(named, tool, rest, typeof toolUseId === 'string' ? toolUseId : null);
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  if (tool === SKILLS_ROUTE) {
    const out = skillsFromTerminal(args || {});
    return report ? { result: out } : out;
  }
  if (tool === MEMORIES_ROUTE) {
    const out = memoriesFromTerminal(args || {});
    return report ? { result: out } : out;
  }
  /* The recall tools, as the calling chat's teammate. A terminal has none of
     its own history, so it has only `history`, which searches and reads. */
  if (RECALL_ROUTES.has(tool)) {
    if (!named || !chatProjects.has(named)) throw new Error('Not available: only a teammate\'s chat has a history.');
    const { __toolUseId: toolUseId, ...rest } = args || {};
    const out = await recallToolCall(named, tool, rest, typeof toolUseId === 'string' ? toolUseId : null);
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  if (tool === HISTORY_ROUTE) {
    const out = await historyFromTerminal(args || {});
    return report ? { result: out } : out;
  }
  /* The messenger's tools (phase 6c), as the calling chat's teammate. A
     terminal has no chat for a card to show in and no teammate to start work
     for, so it has only `project_work` (conn work), which lists. */
  if (tool === ACTION_ROUTE || WORK_ROUTES.has(tool)) {
    if (!named) throw new Error(tool === ACTION_ROUTE ? actionTools.notShown(actionTools.REFUSE.terminal()) : workTools.REFUSE.terminal());
    if (!chatProjects.has(named)) throw new Error(`Not available: no chat ${named} in this window.`);
    const { __toolUseId: toolUseId, ...rest } = args || {};
    const out = await messengerToolCall(named, tool, rest, typeof toolUseId === 'string' ? toolUseId : null);
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  if (tool === WORK_ROUTE) {
    const out = workFromTerminal(args || {});
    return report ? { result: out } : out;
  }
  if (tool === TEAM_ROUTE) {
    if (named && !chatProjects.has(named)) throw new Error(`Not sent: no chat ${named} in this window.`);
    const out = await teamMessages.send({ chat: named || null, args });
    if (out.isError) throw new Error(out.text);
    return report ? { result: out.text } : out.text;
  }
  /* A computer call is judged by the calling chat's mode, exactly as a page
     change is, and asked about on the same kind of card. Only a server the
     app started for a chat can name a computer: a terminal has no teammate. */
  if (computerTool(tool)) {
    if (!named || !chatProjects.has(named)) throw new Error('Only a teammate\'s chat can use its computer.');
    const verdict = decide(modeOfChat(named), tool, args);
    if (verdict.action === 'deny') throw refusal(tool, verdict);
    if (verdict.action === 'ask' && !computerGrants.has(named, tool, args) && !takePass(named, tool)) {
      const ok = await askBridge(named, tool, args, { reason: verdict.reason, signal });
      if (!ok) throw refusal(tool, { reason: `${tool} was not approved.` });
    }
    const result = await runComputerTool(named, tool, args);
    return report ? { result, caused: null } : result;
  }
  if (named && !chatProjects.has(named)) throw new Error(`no chat ${named} in this window`);
  // The pane is the person's browser. A teammate with a computer is offered
  // none of its tools; a call that arrives anyway (an old server, a guess)
  // is refused, pointing at its own browser.
  // Read off the chat's teammate, not its session: a parked chat has none.
  if (named && ownsComputer(named)) {
    throw new Error(PANE_REFUSED);
  }
  const chat = named || chatForTool(from);
  // Each step comes back through here under its own route, so it is judged,
  // asked about and leased exactly as the same call made alone would be.
  // The CLI weighed its settings rules against the batch and never sees a
  // step, so they are weighed here: a deny refuses the step, an ask forces
  // its card. An allow changes nothing, as for a call made alone, which the
  // window asks about by its mode whatever the CLI allowed. When Claude Code
  // is the caller, a step one of its PreToolUse hooks watches, or that a
  // skill's or an agent's tool list takes away, refuses the whole batch. The
  // window cannot tell which agent is calling, so every agent's list binds.
  // Other agents run no Claude hooks and read no Claude lists.
  if (tool === 'batch') {
    const project = from || cwdOfChat(chat);
    const conn = (test) => (name) => test(`mcp__conn__${name}`);
    const steps = claudeCode
      ? planBatch(args?.actions, require('zod').z, conn(permissionRules.hookWatch(project)), conn(permissionRules.toolLists(project, () => true)))
      : planBatch(args?.actions, require('zod').z);
    const id = `bb${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const halt = new AbortController();
    bridgeBatches.set(halt, chat);
    const stop = signal ? AbortSignal.any([signal, halt.signal]) : halt.signal;
    try {
      const out = await runBatch(steps, (step, i) => {
        const name = `mcp__conn__${step.name}`;
        const rule = permissionRules.ruleFor(project, name);
        if (rule === 'deny') throw refusal(step.route, { reason: `a permission rule in your settings denies ${name}.` });
        return runBridgeTool(step.route, step.mapped, from, named, {
          report: true, signal: stop, ask: rule === 'ask', batch: { id, step: i + 1, total: steps.length },
        });
      }, stop);
      return report ? { result: out, caused: null } : out;
    } finally {
      bridgeBatches.delete(halt);
    }
  }
  const mode = modeOfChat(chat);
  const verdict = decide(mode, tool, args);
  if (verdict.action === 'deny') throw refusal(tool, verdict);
  if (ask || (verdict.action === 'ask' && !pageGrants.has(chat) && !takePass(chat, BROWSER_BY_ROUTE.get(tool) || `browser_${tool}`))) {
    const ok = await askBridge(chat, tool, args, { reason: verdict.reason, signal, batch });
    if (!ok) throw refusal(tool, { reason: `browser_${tool} was not approved.` });
  }
  return driveTool(tool, args, { cwd: from, actor: named ? actorOf(chat) : actorOf(chat, BRIDGE_ACTOR), report });
}

// Ask the running session what it ended up with, fold it into the cached
// listing, and push the result at the panel.
async function learnCatalog() {
  const dir = focusedCwd();
  const agent = anySession();
  if (!agent) return cat().current(dir);
  const [commands, mcp] = await Promise.all([agent.commands(), agent.mcpStatus()]);
  cat().learn(dir, { commands, mcp });
  const next = cat().current(dir);
  send('agent:catalog', next);
  return next;
}

// The panel, the window, and the desktop menu all use this file. The tray
// cannot read a path inside the asar, so the packaged copy is unpacked.
function iconPath() {
  const inside = path.join(ROOT, 'build', 'icon.png');
  const unpacked = inside.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  return fs.existsSync(unpacked) ? unpacked : inside;
}

function connIcon(size) {
  const image = nativeImage.createFromPath(iconPath());
  if (image.isEmpty()) return null;
  return size ? image.resize({ width: size, height: size }) : image;
}

function showWindow() {
  if (!win || win.isDestroyed()) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return null;
}

/* Rounded window corners. macOS rounds a frameless window itself, and
   Windows 11 does for one with its resize frame, which frameless keeps; Linux
   leaves it square until Electron 43. Square it stays: rounding there needs a
   transparent window, and the compositor then blends the whole window every
   frame, which is jank on every scroll and stream. CONN_ROUND_CORNERS=1 brings
   the old way back: a transparent window whose page draws the corners
   (styles.css, html[data-round]), square again while maximized or full
   screen. Only the main window: the flag reaches its preload as an argument. */
const ROUND_CORNERS = process.platform === 'linux' && process.env.CONN_ROUND_CORNERS === '1';

async function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 980,
    /* A floor. There was none, so the window could be dragged down to a size
       where the rail, the chat and the right column are all at their minimums
       at once and none of them has room to be what it is. This is the width
       where the chat still reads and the column can still collapse out of the
       way, and below it there is nothing left to show. */
    minWidth: 800,
    minHeight: 520,
    backgroundColor: ROUND_CORNERS ? '#00000000' : groundHex(),
    ...(ROUND_CORNERS && { transparent: true }),
    icon: iconPath(),
    title: `${path.basename(focusedCwd())} · Conn`,
    // `--background` (start at login) makes the window hidden; the tray, a
    // relaunch or a notification shows it.
    show: !background.startHidden(),
    // The window draws its own title bar: the menu, the folder, the view tabs
    // and the three window buttons all live in one strip at the top.
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // A hidden window still runs routines: its timers and streaming must
      // not stall (spec section 7.1). The end of a run never waits on it.
      backgroundThrottling: false,
      ...(ROUND_CORNERS && { additionalArguments: ['--conn-round'] }),
    },
  });

  const icon = connIcon();
  if (icon) win.setIcon(icon);
  background.attachTray();
  // In background mode, in the scheduler's process, closing hides.
  background.attachClose(win);

  // A link that slips past its click handler must not turn the app window into
  // a web page or spawn a bare window. Links open through links:openExternal
  // or the Browser pane. The one window the shell opens itself is the blank
  // one it floats the chat box in, and that goes in a view, not a window.
  win.webContents.setWindowOpenHandler(({ frameName, url }) => (frameName.startsWith(`${FLOAT_NAME}-`) && url === 'about:blank'
    // Electron 45 sandboxes a popup from an unsandboxed window by default,
    // which puts it in its own process and hands the shell a null window.
    // This one has to share the shell's process to be drawn into.
    ? {
      action: 'allow',
      overrideBrowserWindowOptions: { webPreferences: { sandbox: false, contextIsolation: true, nodeIntegration: false } },
      createWindow: (options) => composerFloat.adopt(win, options.webContents, frameName),
    }
    : { action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // The renderer is a Vite build: the chat pane is React, the shell is not.
  await win.loadFile(RENDERER_FILE);

  // A reloaded page names its chats with fresh keys and never speaks the old
  // ones again. Sessions left under the old keys would run on with nobody
  // watching, and reopening one of those chats would resume a second CLI on
  // the same transcript.
  win.webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    // Project work running now is taken up again once the page is back
    // (phase 6c), so its sessions stopping here do not fail it.
    delegations.reloading();
    for (const chat of [...sessions.keys()]) stopChat(chat);
    phoneRelay.failAll('Conn reloaded before it took the message. Send it again.');
    teamRelay.failAll('the window reloaded before it took it');
    routineRelay.failAll('the window reloaded before it took the run');
    actionRelay.failAll('the window reloaded before it took the answer');
    workRelay.failAll('the window reloaded before it took the work');
    routines.failAll('the window reloaded during the run');
    // The floating box is drawn by the page that is going away.
    composerFloat.dispose();
  });
  if (isDev) win.webContents.openDevTools({ mode: 'detach' });

  // The probe usually lands before the window does, and that push has nowhere
  // to go. Repeat it once there is something to receive it.
  driverReady?.then((d) => {
    if (d) send('agent:driver', { ...d, provider, providers: providerStates(), models: allModels(), current: settleModel() });
  });

  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    win.on(ev, () => send('win:state', windowState()));
  }

  // Coming back to the window is when someone who just installed or updated a
  // CLI in another terminal is most likely to look at Conn again. Throttled
  // so alt-tabbing back and forth does not spawn a login shell every time.
  let lastFocusRecheck = 0;
  win.on('focus', () => {
    const now = Date.now();
    if (now - lastFocusRecheck < 30000) return;
    lastFocusRecheck = now;
    recheckAgents().catch(() => {});
  });
  // The system installer runs outside this process, so coming back to the
  // window is the moment an update finished outside Conn's own Install
  // button (a terminal `apt upgrade`, or install.sh run by hand) is most
  // likely to be caught.
  win.on('focus', () => updates?.checkRestart().catch(() => {}));
  win.on('focus', () => win.flashFrame(false));

  win.on('closed', () => {
    overlays.box.dispose();
    composerFloat.dispose();
    for (const t of terms.values()) t.kill();
    terms.clear();
    fileWatcher?.clear();
    const w = popout;
    popout = null;
    poppedTab = null;
    for (const rec of panes.values()) rec.pane.dispose();
    panes.clear();
    if (w && !w.isDestroyed()) w.destroy();
    win = null;
  });
}

const windowState = () => ({
  maximized: !!win && !win.isDestroyed() && win.isMaximized(),
  fullScreen: !!win && !win.isDestroyed() && win.isFullScreen(),
});

// Hands one of Conn's servers to the live claude chats in a folder. One that
// is still waiting on a sign-in is not in the launch list, so it joins once
// Authenticate has run; a chat that already has it reconnects to pick up the
// new token.
function shareLive(dir, name) {
  const spec = mcpRegistry.launchList(nodeBin()).find((s) => s.name === name);
  if (!spec) return Promise.resolve([]);
  const { name: runtime, ...launch } = spec;
  return Promise.all(catalogSessions(dir).map((a) => (a.dynamic[runtime]
    ? a.reconnectMcp(runtime)
    : a.addMcpServer(runtime, { type: 'stdio', ...launch }))));
}

// Chats the window has switched to another agent and not sent on yet, by the
// session the phone knows each as: first session -> window chat key.
const pendingHandoffs = new Map();
const phoneRelay = createRelay({
  send: (payload) => {
    if (!win || win.isDestroyed()) return false;
    win.webContents.send('agent:phoneTurn', payload);
    return true;
  },
});

/* Teammates messaging each other. The window owns the queues, so a message
   is handed to it the way a phone message is, and is only sent once the
   window says it is in a chat's queue. See team-messages.js. */
const teamRelay = createRelay({
  send: (payload) => {
    if (!win || win.isDestroyed()) return false;
    win.webContents.send('team:deliver', payload);
    return true;
  },
  late: 'the window did not take it within 8 s',
});
const teamMessages = createTeamMessages({
  teammates,
  settings: () => settings.get('team'),
  setMessaging: (on) => send('settings:changed', settings.patch({ team: { messaging: on } })),
  relay: teamRelay,
  file: path.join(projects.DIR, TEAM_FILE),
  teammateOf: (chat) => teammateOfChat(chat, sessions.get(chat)?.sessionId || null),
  sessionOf: (chat) => sessions.get(chat)?.sessionId || null,
  dirOf: (chat) => chatProjects.get(chat) || null,
  modeOf: (chat) => modeOfChat(chat),
  // The sessions other windows are running, so a message does not resume a
  // second agent on the same transcript here.
  elsewhere: async () => (await board.peers()).flatMap((p) => (p.cards || [])
    .flatMap((c) => [c.session, ...(c.segments || []).map((x) => x.session)]).filter(Boolean)),
  emit: (event, payload) => send(`team:${event}`, payload),
  // Work started while answering a request holds the reply (phase 6c).
  workOwedFor: (request) => delegations.owedFor(request),
  workRequestOf: (id) => delegations.requestOf(id),
});

/* One main-side notification, for the window's agent:notify and the
   scheduler. Shown, as before, only while the window is not focused (a
   hidden window never is), and always written to the log as
   `[conn] notify: <title>`, so a run under Xvfb can see what was said. A
   click shows the window and goes to the chat, or to the Schedule page. */
const heldNotes = new Set();
function notifyMain(title, body, { chat = null, page = null, filter = null } = {}) {
  const shown = settings.get('notifications').enabled && !!win && !win.isDestroyed() && !win.isFocused();
  console.log(`[conn] notify: ${String(title)}${shown ? '' : ' (not shown: the window is focused or notifications are off)'}`);
  if (!shown) return;
  if (win.isVisible()) win.flashFrame(true);
  if (!Notification.isSupported()) return;
  const note = new Notification({ title: String(title), body: String(body || ''), icon: iconPath(), silent: settings.get('notifications').sound === false });
  heldNotes.add(note);
  note.on('close', () => heldNotes.delete(note));
  note.on('click', () => {
    heldNotes.delete(note);
    showWindow();
    if (chat) send('agent:reveal', { chat });
    if (page === 'schedule') toWindow('routines:open', { filter });
  });
  note.show();
}

// Straight to the window, not the phone: the schedule is the window's.
function toWindow(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  if (/^(actions|routines|skills|work):/.test(channel)) phoneTeam?.dirty();
}

/* Routines (routines.js). The window owns the chats, so a run is handed to
   it the way a teammate's message is, and is only under way once the window
   says it is in a chat's queue. Opening a teammate's folder or a chat off
   disk can take a while in a hidden window, hence the longer wait. */
const routineRelay = createRelay({
  send: (payload) => {
    if (!win || win.isDestroyed()) return false;
    win.webContents.send('routine:deliver', payload);
    return true;
  },
  timeoutMs: 20000,
  late: 'the window did not take the run within 20 s',
});
const routines = createRoutines({
  teammates,
  settings: () => settings.get('routines'),
  setSettings: (patch) => send('settings:changed', settings.patch({ routines: patch })),
  file: path.join(projects.DIR, ROUTINES_FILE),
  ledgerFile: path.join(projects.DIR, ROUTINE_RUNS_FILE),
  lockFile: path.join(projects.DIR, ROUTINES_LOCK),
  // The sessions other windows are running go along, so a kept chat live
  // elsewhere is not resumed here a second time.
  start: async (payload) => {
    const busyElsewhere = await Promise.race([
      board.peers().then((peers) => peers.flatMap((p) => (p.cards || [])
        .flatMap((c) => [c.session, ...(c.segments || []).map((x) => x.session)]).filter(Boolean))).catch(() => []),
      new Promise((r) => setTimeout(() => r([]), 1500)),
    ]);
    return routineRelay.forward({ ...payload, elsewhere: busyElsewhere });
  },
  notify: (title, body, opts) => notifyMain(title, body, opts),
  emit: (event, payload) => {
    toWindow(`routines:${event}`, payload);
    if (event === 'changed') background.refreshTray();
  },
  // Work handed to teammates or to project sessions (phase 6c) keeps a run open.
  owed: (chat) => teamMessages.owed(chat) || delegations.owed(chat),
  sessionOf: (chat) => sessions.get(chat)?.sessionId || null,
  // What a second launch reads to find this process (background.js): the
  // token rides here too, since bridge.json may name another window.
  lockInfo: () => ({ url: bridge?.url || null, token: bridge?.token || null, background: !!settings.get('routines').background }),
});

/* The messenger (teammates phase 6c). A card's answer and a piece of project
   work are handed to the window the way a teammate's message is: the window
   owns the queues. A work report goes back over the team relay, so it lands
   in the teammate's chat by the same rules a reply does. */
const actionRelay = createRelay({
  send: (payload) => {
    if (!win || win.isDestroyed()) return false;
    win.webContents.send('action:deliver', payload);
    return true;
  },
  late: 'the window did not take the answer within 8 s',
});
const actions = createActions({
  file: path.join(projects.DIR, ACTIONS_FILE),
  relay: actionRelay,
  teammateOf: (chat) => teammateOfChat(chat, sessions.get(chat)?.sessionId || null),
  sessionOf: (chat) => sessions.get(chat)?.sessionId || null,
  messengerOn: () => messengerOn(),
  emit: (event, payload) => {
    toWindow(`actions:${event}`, payload);
    if (event === 'changed') {
      for (const c of payload || []) {
        if (c.state === 'open' && Date.now() - c.at < 5000) notifyMain(`${c.name || 'A teammate'} asks: ${c.title}`, c.text || '', { chat: c.chat });
      }
    }
  },
});
/* The phone's team view (phone-team.js) and the ops behind it. A chat is
   named to the phone the way its live frames name it: a chat the phone
   started by its own key, any other by h:<provider>:<first session>. */
const providerOfSession = (session, fallback = null) => owners.get(session) || chatSegments.get(session)?.[0]?.provider || fallback || 'claude';
const phoneTitle = (key, head) => (head && (chatTitles.get(head) || railTitles.get(head))) || turnTitles.get(key) || 'New chat';

function phoneDescribe(key) {
  const agent = sessions.get(key);
  const named = typeof key === 'string' && key.startsWith('h:') ? key.split(':').slice(2).join(':') : null;
  const session = agent?.sessionId || named || null;
  const head = session ? (recordOf(chatSegments.all(), session)?.head || session) : null;
  const mate = teammateOfChat(key, session);
  return { chat: phoneChatOf(key), session: head, teammate: mate?.id || null, project: cwdOfChat(key), title: phoneTitle(key, head) };
}

function phoneHeadChat(head, mate = null) {
  const live = liveChatFor(head);
  if (live) return { chat: phoneChatOf(live), session: head };
  return { chat: `h:${providerOfSession(head, mate?.provider)}:${head}`, session: head };
}

function phoneLiveChats() {
  const out = [];
  for (const [key, agent] of sessions) {
    if (!agent || agent.closed) continue;
    const waiting = (agent.pending?.size || 0) > 0 || [...bridgePending.values()].some((b) => b.chat === key);
    const working = !!(agent.working ?? agent.busy);
    out.push({ ...phoneDescribe(key), key, provider: agent.provider || chatPrefs.providerOf(key, provider), state: waiting ? 'waiting' : working ? 'working' : 'idle' });
  }
  return out;
}

phoneTeam = createPhoneTeam({
  describe: phoneDescribe,
  describeSession: (key, session, mateId) => {
    if (key && sessions.has(key)) return phoneDescribe(key);
    const head = session ? (recordOf(chatSegments.all(), session)?.head || session) : null;
    const mate = mateId ? teammates.get(mateId) : null;
    const tag = head ? chatTeammates.get(head) : null;
    return head
      ? { ...phoneHeadChat(head, mate), project: tag?.dir || mate?.dir || null }
      : { chat: null, session: null, project: mate?.dir || null };
  },
  headChat: (head, mate) => phoneHeadChat(head, mate),
  stillPending: (chat, id) => !!sessions.get(chat)?.pending?.has?.(id) || bridgePending.has(id),
  openCards: () => actions.list({ state: 'open' }),
  teammates: () => teammates.list(),
  teammateTags: () => Object.entries(chatTeammates.all()).map(([head, v]) => ({ head, ...v })),
  liveChats: phoneLiveChats,
  routines: () => routines.list({}),
  runById: (id) => routines.ledger().find((e) => e.id === id) || null,
  projects: (live) => openDirs().filter((dir) => dir !== CHATS_DIR).map((dir) => ({
    dir,
    name: path.basename(dir) || dir,
    branch: git.branch(dir),
    working: live.filter((c) => c.project === dir && c.state === 'working').length,
    waiting: live.filter((c) => c.project === dir && c.state === 'waiting').length,
  })),
});

/* A card answered from the phone. actions.js takes the decision once under
   its lock; a card answered elsewhere first comes back as `already`. */
async function answerForPhone({ id, labels, other, dismissed }) {
  if (!actions.get(id)) return { error: 'That card is gone.', gone: true };
  const res = await actions.answer(id, { labels, other, dismissed, by: 'phone' });
  phoneTeam.dirty();
  if (res?.ok) return { delivered: !!res.delivered, ...(res.error && { warning: res.error }) };
  const now = actions.get(id);
  if (now && now.state !== 'open') return { error: res?.error || 'That card was already answered.', already: true, state: now.state, by: now.by || null };
  return { error: res?.error || 'Could not save that answer. Try again.' };
}

/* A teammate's conversations, newest first: the chats filed under it, and
   any still on a first turn the window has not tagged yet. Its folder is
   opened in the background so the phone can read them (transcript). */
async function conversationsForPhone(id) {
  const mate = teammates.get(id);
  if (!mate) return { error: 'That teammate is no longer on your team.' };
  if (!known(mate.dir)) addProject(mate.dir, { focus: false, evict: false });
  const tags = Object.entries(chatTeammates.all()).filter(([, v]) => v.teammate === id);
  const rows = new Map();
  for (const dir of new Set([mate.dir, ...tags.map(([, v]) => v.dir).filter(Boolean)])) {
    if (!known(dir)) continue;
    try { for (const r of await sessionsIn(dir)) rows.set(r.id, r); } catch {}
  }
  const live = phoneLive();
  const chats = tags.map(([head, v]) => {
    const r = rows.get(head);
    const at = v.replyAt || v.at || r?.at || 0;
    return {
      id: head,
      chat: phoneHeadChat(head, mate).chat,
      provider: r?.provider || providerOfSession(head, mate.provider),
      title: (r?.title && r.title.trim()) || chatTitles.get(head) || 'Chat',
      at: Math.round(Math.max(at, r?.at || 0)),
      reply: v.reply || '',
      project: v.dir || mate.dir,
      state: live[head] || 'idle',
    };
  });
  for (const c of phoneLiveChats()) {
    if (c.teammate !== id || (c.session && chats.some((x) => x.id === c.session))) continue;
    chats.push({ id: c.session, chat: c.chat, provider: c.provider, title: c.title, at: Date.now(), reply: '', project: c.project, state: c.state });
  }
  chats.sort((a, b) => b.at - a.at);
  return { chats };
}

// A folder's branch and what is not committed yet. A git status and a
// numstat, so asked for when the phone opens the folder, not on every push.
async function factsForPhone(dir) {
  const res = await diff.status(dir);
  const files = Array.isArray(res.files) ? res.files : [];
  return {
    branch: git.branch(dir),
    repo: !!res.repo,
    files: files.length,
    added: files.reduce((n, f) => n + (Number(f.added) || 0), 0),
    removed: files.reduce((n, f) => n + (Number(f.removed) || 0), 0),
  };
}

const workRelay = createRelay({
  send: (payload) => {
    if (!win || win.isDestroyed()) return false;
    win.webContents.send('work:deliver', payload);
    return true;
  },
  timeoutMs: 20000,
  late: 'the window did not take the work within 20 s',
});
const delegations = createDelegations({
  file: path.join(projects.DIR, DELEGATIONS_FILE),
  settings: () => settings.get('work'),
  teammates,
  teammateOf: (chat) => teammateOfChat(chat, sessions.get(chat)?.sessionId || null),
  projectsOf: (mate) => projectsOf(mate),
  modeOf: (chat) => modeOfChat(chat),
  // What a bot may name for its work is held to these, as create_teammate is.
  models: () => allModels(),
  labelOf: (id) => registry?.get(id)?.label || id,
  agents: () => providerStates(),
  sessionOf: (chat) => sessions.get(chat)?.sessionId || null,
  originOf: (chat) => teamMessages.originOf(chat),
  relay: workRelay,
  report: (payload) => teamRelay.forward(payload),
  interrupt: async (chat) => {
    stopBridgeChat(chat);
    await sessions.get(chat)?.interrupt();
    releaseChatEverywhere(chat);
  },
  // The project chat wears its teammate's badge from its first session on.
  tag: (e) => {
    const head = (e.chat && headOfChat(e.chat)) || e.session;
    if (head && !chatDelegations.get(head)) {
      try { chatDelegations.set(head, { teammate: e.teammate, work: e.id, dir: e.project.dir, at: Date.now() }); } catch {}
      toWindow('work:tagged', { session: head, teammate: e.teammate, work: e.id });
    }
  },
  emit: (event, payload) => toWindow(`work:${event}`, payload),
});
// A report the window could not take (it was reloading) goes again.
setInterval(() => delegations.retryReports(), 15000).unref?.();

const background = createBackground({
  app,
  Tray,
  Menu,
  settings,
  routines,
  iconImage: (size) => connIcon(size),
  showWindow: () => showWindow(),
  openSchedule: () => {
    showWindow();
    toWindow('routines:open', {});
  },
  notify: (title, body) => notifyMain(title, body),
  setPaused: (on) => routines.pause(on),
});

// Background mode, start at login and pause follow the setting.
let routinePrefs = JSON.stringify(settings.get('routines'));
settings.on('changed', () => {
  const now = JSON.stringify(settings.get('routines'));
  if (now === routinePrefs) return;
  routinePrefs = now;
  background.syncLogin();
  routines.refreshLock();
  background.refreshTray();
  toWindow('routines:changed', { settings: true });
});

/* A routine tool call from a teammate's chat. The teammate is the chat's, so
   nothing in the arguments can reach another's routines; what the turn was
   started by (the person, a routine run, a teammate's message) and the
   chat's mode are what problems() in shared/routine.js judges. */
function routineToolCall(chat, tool, args) {
  const mate = teammateOfChat(chat, sessions.get(chat)?.sessionId || null);
  const o = teamMessages.originOf(chat) || {};
  return routines.tool({
    name: tool,
    args: args && typeof args === 'object' ? args : {},
    origin: { mate, mode: modeOfChat(chat), routine: !o.request && o.routine ? o.routine : null, message: !!o.request },
  });
}

/* create_teammate from a teammate's chat. The chat says who is asking;
   hire.js refuses anyone but the lead, and any turn the person did not
   start. */
function hireToolCall(chat, args) {
  const mate = teammateOfChat(chat, sessions.get(chat)?.sessionId || null);
  return hire.call({ mate, origin: turnOrigin(chat), args: args && typeof args === 'object' ? args : {} });
}

/* A messenger tool call (phase 6c) from a teammate's chat: ask_person, or
   start / status / stop of project work. The chat says whose; nothing in the
   arguments can reach another teammate's cards or work. */
async function messengerToolCall(chat, tool, args, toolUseId = null) {
  const a = args && typeof args === 'object' ? args : {};
  if (tool === ACTION_ROUTE) {
    const o = teamMessages.originOf(chat) || {};
    return actions.open({ chat, args: a, toolUseId, origin: o.routine && !o.request ? 'routine' : o.request ? 'teammate' : 'person' });
  }
  const name = workTools.workTool(tool);
  if (name === workTools.START) return delegations.start({ chat, args: a });
  if (name === workTools.STATUS) return delegations.status({ chat, args: a });
  if (name === workTools.STOP) return delegations.stop({ chat, args: a });
  return { text: `no tool ${tool}`, isError: true };
}

/* `conn work [teammate]`: every teammate's project work, or one's, read-only. */
function workFromTerminal({ teammate } = {}) {
  const team = teammates.list();
  const want = typeof teammate === 'string' ? teammate.trim().toLowerCase() : '';
  const mate = want ? team.find((t) => t.id === teammate || t.name.trim().toLowerCase() === want) : null;
  if (want && !mate) return `Nobody on the team is called "${teammate}".`;
  const list = delegations.list({ teammate: mate?.id || null }).slice(-40).reverse();
  if (!list.length) return mate ? `${mate.name} has no project work.` : 'No project work yet.';
  return list.map((e) => `${e.id}  ${e.name}  ${e.project.name}  ${workTools.STATE_WORDS[e.state] || e.state}  "${e.title}"${e.chat ? `  chat ${e.chat}` : ''}`).join('\n');
}

/* `conn routines [teammate]`, `conn routine run|off|on <name or id>`. */
function routinesFromTerminal({ action = 'list', teammate, name } = {}) {
  const team = teammates.list();
  const nameOf = (id) => team.find((t) => t.id === id)?.name || 'a teammate';
  const all = routines.routines();
  if (action === 'list') {
    const want = typeof teammate === 'string' ? teammate.trim().toLowerCase() : '';
    const mate = want ? team.find((t) => t.id === teammate || t.name.trim().toLowerCase() === want) : null;
    if (want && !mate) throw new Error(`nobody on the team is called "${teammate}"`);
    const mine = mate ? all.filter((r) => r.teammate === mate.id) : all;
    if (!mine.length) return mate ? `${mate.name} has no routines.` : 'No routines yet.';
    const t = routines.now();
    return mine.map((r) => {
      const next = r.on ? routineRules.next(r.schedule, t, 1)[0] : null;
      return [nameOf(r.teammate), r.id, r.name, routineRules.sentence(r.schedule), r.on ? 'on' : 'off', next ? `next ${routineRules.soon(next, t, { zone: routineRules.zoneOf(r.schedule.timezone) })}` : '']
        .filter(Boolean).join(' · ');
    }).join('\n');
  }
  const want = String(name || '').trim();
  const folded = want.toLowerCase();
  const hits = all.filter((r) => r.id === want || r.name.trim().toLowerCase() === folded);
  if (!hits.length) throw new Error(`no routine called "${want}". conn routines lists them.`);
  if (hits.length > 1) throw new Error(`${hits.length} routines are called "${want}": ${hits.map((r) => `${r.id} (${nameOf(r.teammate)})`).join(', ')}. Name one by its id.`);
  const r = hits[0];
  if (action === 'run') {
    const res = routines.runNow(r.id);
    if (res.error) throw new Error(res.error);
    return `Started a run of "${r.name}" for ${nameOf(r.teammate)}.`;
  }
  if (action === 'off' || action === 'on') {
    const res = routines.update(r.id, { on: action === 'on' }, { by: 'person' });
    if (res.error) throw new Error(res.error);
    return `"${r.name}" is ${action}.`;
  }
  throw new Error(`conn routine takes run, off or on, not ${action}`);
}

/* A teammate's memory (memory.js), in Conn's data dir. The window hears
   every change on memory:changed and asks again; nothing about a note rides
   in the event but its ids. */
const memory = createMemory({
  file: path.join(projects.DIR, MEMORIES_FILE),
  teammates,
  settings: () => settings.get('memory'),
  emit: (event, payload) => toWindow('memory:changed', payload),
});

/* Conn's skill library (phase 6, skills/library.js): skills of Conn's own in
   its data dir, given to teammates whatever CLI they run on. The window
   hears skills:changed with the names that changed and skills:proposal when
   a teammate suggests a change or the person decides one. */
const library = createLibrary({
  root: projects.DIR,
  teammates,
  settings: () => settings.get('skills'),
  emit: (event, payload) => {
    if (event === 'proposal') toWindow('skills:proposal', payload);
    else toWindow('skills:changed', payload);
  },
});

/* Recall (phase 5b): Conn's own copy of every teammate chat (the mirror, in
   teammates/<id>/history/), indexed and searched on this machine by a worker
   process, and the history tools. The process holding recall.lock in the
   data dir indexes; every process searches. */
const RECALL_ROOT = path.join(projects.DIR, 'teammates');
// A session whose ACP preamble just went: what it was told is recorded once
// its id is known.
const toldPending = new Set();
const mirror = createMirror({
  root: RECALL_ROOT,
  teammates,
  on: (mate) => recall.isOn(mate),
  // One chat read from its CLI's own store, as the window replays it: every
  // session it ran on, stitched. Null when the CLI no longer has it.
  readStore: async ({ head, dir, teammate }) => {
    const mate = teammates.get(teammate);
    const rec = recordOf(chatSegments.all(), head);
    const where = dir || mate?.dir;
    if (!where) return null;
    const read = async (session, p) => {
      const h = (isProviderId(p) && rowOf(p)?.history) || ownerOf(session);
      return h.readSession(where, session, { whole: true });
    };
    // A chat that never changed agent does not say which agent it ran on;
    // the rail's owner, the teammate's agent, then the others are tried.
    const tries = rec ? [rec.segments] : [...new Set([owners.get(head), mate?.provider, 'claude', 'codex'].filter(Boolean))].map((p) => [{ provider: p, session: head }]);
    let out = null;
    let segs = null;
    for (const t of tries) {
      try {
        out = await replayThread(t, read);
        if (out?.items?.length) { segs = t; break; }
      } catch {}
    }
    if (!segs) return null;
    const segments = out.segments || [];
    const providerAt = (i) => {
      let pr = segments[0]?.provider || null;
      for (const sg of segments) if (sg.from <= i) pr = sg.provider;
      return pr;
    };
    return { items: out.items, provider: segs[segs.length - 1].provider, providerAt };
  },
  allChats: () => Object.entries(chatTeammates.all()).map(([head, tag]) => ({ head, teammate: tag.teammate, dir: tag.dir || null, at: tag.at || 0 })),
  titleOf: (head) => chatTitles.get(head) || railTitles.get(head) || '',
  log: (line) => console.log(line),
  emit: (event) => { if (event === 'appended' || event === 'backfill' || event === 'removed') recall.kick(); recall.publish(); },
});
const recallEmbedder = createEmbedder({
  cacheDir: () => path.join(app.getPath('userData'), 'embeddings'),
  // The test embedder, never in a packaged build.
  fake: process.env.CONN_RECALL_EMBED === 'fake' && !app.isPackaged,
  log: (line) => console.log(line),
});
const recall = createRecall({
  root: RECALL_ROOT,
  mirror,
  embedder: recallEmbedder,
  memory,
  teammates,
  settings: () => settings.get('recall'),
  lockFile: path.join(projects.DIR, 'recall.lock'),
  // recall:download is the window's cue for its one-time toast.
  emit: (channel, payload) => toWindow(channel, payload),
  log: (line) => console.log(line),
  onBattery: () => { try { return powerMonitor.isOnBatteryPower(); } catch { return false; } },
  busy: () => [...sessions.values()].some((a) => !a.closed && (a.working ?? a.busy)),
});

/* Claude's own transcript retention, for Settings' one line (section 10):
   Conn reads it and never writes it. */
function claudeCleanup() {
  const days = cleanupDays();
  return { days: days || 30, set: !!days };
}

// A change to recall's settings: a model switch re-embeds in the background,
// turning it on starts the backfill, and the window hears the new status.
let recallPrefs = JSON.stringify(settings.get('recall'));
settings.on('changed', () => {
  const now = JSON.stringify(settings.get('recall'));
  if (now === recallPrefs) return;
  const was = JSON.parse(recallPrefs);
  recallPrefs = now;
  const cur = settings.get('recall');
  if (cur.on && (!was.on || was.model !== cur.model)) {
    if (recall.holder()) mirror.backfill({ pause: () => false }).then(() => recall.kick(0)).catch(() => {});
    recall.kick(0);
  }
  recall.publish();
});

/* Each signed-in plan's windows, for the meters in the left rail: Claude's
   and Codex's five-hour and weekly use. A live chat of that CLI answers
   first; else Claude's idle probe (no tokens) and Codex's last transcript.
   Read again when a turn ends or an account says its limits moved, and every
   two minutes for use made outside Conn, then pushed to the window. The
   other CLIs report no limits. */
const PLANS_EVERY_MS = 2 * 60 * 1000;
let plansNow = null;
let plansAt = 0;
let plansReading = null;
let plansAgain = false;
let plansSoon = null;
async function readPlans() {
  const live = (on) => {
    const a = [...sessions.entries()].find(([chat, s]) => !s.closed && (s.provider || chatPrefs.providerOf(chat, provider)) === on)?.[1];
    return a ? Promise.race([Promise.resolve(a.planUsage()).catch(() => null), new Promise((r) => { setTimeout(() => r(null), 5000); })]) : null;
  };
  const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => { setTimeout(() => r(null), ms); })]);
  const [claudeLive, codexLive] = await Promise.all([live('claude'), live('codex')]);
  const claude = planLimits.fromClaude(claudeLive && !claudeLive.error ? claudeLive : await within(planLimits.claudeIdleProbe(), 16000));
  const codex = planLimits.fromCodex(codexLive && !codexLive.error ? codexLive : (await within(usageHistory().summary(), 20000))?.codex?.limits);
  const out = {};
  if (claude?.windows?.length) out.claude = claude;
  if (codex?.windows?.length) out.codex = codex;
  return out;
}
function refreshPlans() {
  if (plansReading) { plansAgain = true; return plansReading; }
  plansReading = readPlans()
    .then((plans) => { plansNow = plans; plansAt = Date.now(); send('usage:plans', plans); return plans; })
    .catch(() => plansNow || {})
    .finally(() => {
      plansReading = null;
      if (plansAgain) { plansAgain = false; refreshPlans(); }
    });
  return plansReading;
}
function soonPlans() {
  clearTimeout(plansSoon);
  plansSoon = setTimeout(refreshPlans, 1500);
}
setInterval(() => { if (win && !win.isDestroyed()) refreshPlans(); }, PLANS_EVERY_MS).unref?.();

/* How full the person's plan is, for the review's skip (section 7.4): the
   newest reading a live chat of that CLI gives, else for Claude the idle
   probe (cached, costs no tokens). Null where Conn cannot know. */
const planSeen = new Map();
async function planUsageOf(provider) {
  const had = planSeen.get(provider);
  if (had && Date.now() - had.at < 10 * 60 * 1000) return had.plan;
  const live = [...sessions.values()].find((a) => !a.closed && a.provider === provider);
  const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => { setTimeout(() => r(null), ms); })]);
  let plan = null;
  if (provider === 'claude') {
    const raw = live ? await within(live.planUsage(), 5000) : null;
    plan = planLimits.fromClaude(raw && !raw.error ? raw : await within(planLimits.claudeIdleProbe(), 16000));
  } else if (provider === 'codex') {
    const raw = live ? await within(live.planUsage(), 5000) : null;
    plan = planLimits.fromCodex(raw && !raw.error ? raw : null);
  }
  if (plan) planSeen.set(provider, { plan, at: Date.now() });
  return plan;
}

/* The review pass (memory-review.js), on the teammate's own CLI. A chat's
   agent, model and session are read off its live session or its prefs. It
   reads Conn's mirror by a cursor per chat (version 2). */
const reviewChatInfo = (chat, { session = null } = {}) => {
  const live = sessions.get(chat);
  const resume = live?.sessionId || session || null;
  const mate = teammateOfChat(chat, resume);
  if (!mate) return null;
  const runs = (live && !live.closed && live.provider) || chatPrefs.providerOf(chat, mate.provider) || mate.provider;
  return { mate, provider: runs, model: (live && live.model) || chatPrefs.modelOf(chat, mate.model || null) || null, session: resume };
};
const reviewer = createReviewer({
  memory,
  mirror,
  chatInfo: reviewChatInfo,
  mateInfo: (id) => {
    const mate = teammates.get(id);
    return mate ? { mate, provider: mate.provider, model: mate.model || null } : null;
  },
  planUsage: planUsageOf,
  pauseAt: () => settings.get('recall').reviewPauseAt,
  onUsage: ({ teammate, provider: p, models }) => usageLedger().add(`review:${teammate}:${new Date().toISOString().slice(0, 10)}`, p, models, { teammate, source: 'review' }),
  runners: {
    claude: claudeRunner({
      sdk: () => import('@anthropic-ai/claude-agent-sdk'),
      binary: () => claudeBinary(),
      env: () => shellEnv.env(),
      log: (line) => console.log(line),
      // The lowest effort, where the account's model list says Haiku takes one.
      effortOf: (model) => {
        const list = registry?.get('claude')?.driver?.current?.({ refresh: false })?.models || [];
        const m = list.find((x) => String(x.value || '').includes(model));
        return m?.supportsEffort ? 'low' : null;
      },
    }),
    codex: codexRunner({
      AppServer,
      binary: () => registry?.get('codex')?.binary?.() || null,
      models: () => registry?.get('codex')?.driver?.current?.({ refresh: false })?.models || [],
      client: CODEX_CLIENT,
      pauseAt: () => settings.get('recall').reviewPauseAt,
    }),
    acp: acpRunner({
      createSession: (provider, opts) => (registry?.get(provider) ? registry.get(provider).createSession(opts) : null),
      hide: (id) => memory.hideSession(id),
    }),
  },
  log: (line) => console.log(line),
  emit: (event, payload) => toWindow(`memory:${event}`, payload),
});

/* Session size (phase 5b, section 8): how full each chat is
   (context-watch.js) and what Conn does about it (session-size.js). The
   rollover packet is built from Conn's own copy of the chat, never from the
   CLI's transcript, and costs no model call. */
const contextWatch = createContextWatch();
// The chat's head session and its teammate, for the mirror.
function headOfChat(chat) {
  const known = mirror.headFor(chat);
  if (known) return known;
  const session = sessions.get(chat)?.sessionId || null;
  return session ? (recordOf(chatSegments.all(), session)?.head || session) : null;
}
function rolloverPacket({ teammate, head, idle = false, idleFor = '', provider = null, window = 0, kept = false }) {
  const m = mirror;
  if (!teammate || !head) return null;
  const records = m.records(teammate, head);
  if (!records.length) return null;
  const tag = m.list(teammate)?.chats?.[head]?.tag || '';
  const from = provider || records[records.length - 1].provider || 'claude';
  return buildRollover({ records, tag, from, to: from, window, idle, kept, idleFor, mask: maskSecrets });
}
const sessionSize = createSessionSize({
  watch: contextWatch,
  sessions,
  settings: () => settings.get('recall'),
  chatPrefs,
  reviewer,
  teammateOf: (chat) => teammateOfChat(chat, sessions.get(chat)?.sessionId || null),
  packetFor: (chat, { idle, idleFor }) => {
    const mate = teammateOfChat(chat, sessions.get(chat)?.sessionId || null);
    const st = contextWatch.get(chat) || {};
    return rolloverPacket({ teammate: mate?.id, head: headOfChat(chat), idle, idleFor, provider: st.provider, window: st.window });
  },
  record: (chat, provider, models, teammate) => usageLedger().add(`compact:${chat}`, provider, models, { teammate, source: 'compact' }),
  emit: (channel, payload) => {
    // After a compaction the chat's current stretch starts again: what came
    // before is no longer in the agent's context, so search finds it.
    if (channel === 'session:shrunk' && payload?.kind === 'compact' && payload.ok) {
      const mate = teammateOfChat(payload.chat, sessions.get(payload.chat)?.sessionId || null);
      if (mate) recall.markStretch(payload.chat, { mate, head: headOfChat(payload.chat) });
    }
    send(channel, payload);
  },
  log: (line) => console.log(line),
});

/* What started a chat's current turn, as memory and skills record it: the
   person, a teammate's message or a routine run, and who or which. */
function originOf(chat) {
  const o = teamMessages.originOf(chat) || {};
  if (o.request) return { origin: 'teammate', from: teamMessages.entry(o.request)?.from?.label || null };
  if (o.routine) return { origin: 'routine', from: routines.ledger().find((e) => e.id === o.routine)?.name || null };
  return { origin: 'person', from: null };
}
const turnOrigin = (chat) => originOf(chat).origin;

/* A memory tool call from a teammate's chat, as that chat's teammate. What
   started the turn (the person, a teammate's message, a routine run) is
   read off main's turn origin, so the Profile can say where a note came
   from. */
function memoryToolCall(chat, tool, args, toolUseId = null) {
  const resume = sessions.get(chat)?.sessionId || null;
  const mate = teammateOfChat(chat, resume);
  const { origin, from } = originOf(chat);
  return memory.tool({
    name: tool,
    args: args && typeof args === 'object' ? args : {},
    ctx: { mate, chat, session: resume, item: toolUseId ? `row-${toolUseId}` : null, origin, from, mode: modeOfChat(chat) },
  });
}

/* A skill tool call (list_skills, read_skill, save_skill) from a teammate's
   chat, as that chat's teammate, on Conn's library. The chat's mode decides
   whether a save may happen, and its CLI whether read_skill names the
   folder (Claude and codex can read outside the project). */
function skillToolCall(chat, tool, args, toolUseId = null) {
  const session = sessions.get(chat);
  const resume = session?.sessionId || null;
  const mate = teammateOfChat(chat, resume);
  const { origin, from } = originOf(chat);
  return library.tool({
    name: tool,
    args: args && typeof args === 'object' ? args : {},
    ctx: {
      mate, chat, session: resume, item: toolUseId ? `row-${toolUseId}` : null, origin, from, mode: modeOfChat(chat),
      provider: session?.provider || chatPrefs.providerOf(chat, provider),
      connectedApps: session?.gmailAccess && gmail?.grantFor(mate?.id) === session.gmailAccess.grant ? ['gmail'] : [],
    },
  });
}

/* `conn skills [teammate]`: the library, or what one teammate is given,
   with where each came from. Read only. */
function skillsFromTerminal({ teammate = '' } = {}) {
  const want = String(teammate || '').trim().toLowerCase();
  const nameOf = (id) => teammates.get(id)?.name || 'a teammate';
  const from = (s) => (s.source === 'teammate' ? `made by ${nameOf(s.owner)}` : s.source === 'imported' ? 'imported' : s.source === 'builtin' ? 'built in' : 'yours');
  if (!want) {
    const all = library.list();
    if (!all.length) return 'Conn\'s skill library is empty.';
    return all.map((s) => [s.name, from(s), s.enabled ? '' : 'off', s.problem ? 'needs fixing' : '', `v${s.version}`].filter(Boolean).join(' · ')).join('\n');
  }
  const mate = teammates.list().find((t) => t.id === teammate || t.name.trim().toLowerCase() === want);
  if (!mate) throw new Error(`no teammate called "${teammate}".`);
  if (!library.settings().on) return 'Conn skills are off in Conn\'s settings.';
  const mine = library.givenTo(mate.id);
  if (!mine.length) return `${mate.name} is given no skills yet.`;
  return mine.map((s) => `${s.name} · ${s.yours ? 'its own' : from(s)} · ${s.description}`).join('\n');
}

/* A recall tool call (search_history, read_history, work) from a teammate's
   chat, as that chat's teammate. The teammate is the chat's; nothing in the
   arguments can name another. */
async function recallToolCall(chat, tool, args, toolUseId = null) {
  const resume = sessions.get(chat)?.sessionId || null;
  const mate = teammateOfChat(chat, resume);
  const out = await recall.tool({
    name: tool,
    args: args && typeof args === 'object' ? args : {},
    ctx: { mate, chat, head: headOfChat(chat), session: resume, item: toolUseId ? `row-${toolUseId}` : null },
  });
  return out;
}

/* `conn history <teammate> [query]`: the same search a teammate gets, read
   only, from a terminal. */
async function historyFromTerminal({ teammate, query = '' } = {}) {
  const want = String(teammate || '').trim().toLowerCase();
  const mate = teammates.list().find((t) => t.id === teammate || t.name.trim().toLowerCase() === want);
  if (!mate) throw new Error(`no teammate called "${teammate || ''}".`);
  if (!recall.isOn(mate)) return `${mate.name}'s history is off in Conn's settings.`;
  return (await recall.search(mate, { query })).text;
}

/* `conn memories <teammate>`: one teammate's notes, read only. */
function memoriesFromTerminal({ teammate } = {}) {
  const want = String(teammate || '').trim().toLowerCase();
  const mate = teammates.list().find((t) => t.id === teammate || t.name.trim().toLowerCase() === want);
  if (!mate) throw new Error(`no teammate called "${teammate || ''}".`);
  const list = memory.list(mate.id);
  if (!list.length) return `${mate.name} has no memories yet.`;
  return memoryTools.listText(list, { max: 100 });
}

/* A handoff as the window sends it with a message: its text, the same as
   thread items for an agent that takes them, and for a chat the agent was in
   before, the whole chat as text. Anything else is no handoff. */
const HANDOFF_BYTES = 8 << 20;
function handoffOf(h) {
  if (!h || typeof h.text !== 'string' || !h.text || h.text.length > HANDOFF_BYTES) return null;
  const items = Array.isArray(h.items) && h.items.every((it) => it && typeof it === 'object' && it.type === 'message') ? h.items : null;
  const whole = typeof h.whole === 'string' && h.whole && h.whole.length <= HANDOFF_BYTES ? h.whole : null;
  return { text: h.text, items, whole };
}

/* A message with a handoff. An agent that can take it as thread items says
   how it went (see CodexSession.sendHandoff); every other one is handed the
   text in front of the message, as before. */
async function sendWithHandoff(agent, text, images, handoff) {
  if (typeof agent.sendHandoff === 'function') return { forkAt: null, how: await agent.sendHandoff(text, images, handoff) };
  return { forkAt: agent.send(wrapMessage(handoff.text, text), images), how: { delivery: 'inline' } };
}

/* The chat moves to a fresh session of the same agent (section 8.4): the old
   one is parked for good, the teammate and the mirror's head are kept on the
   chat key (the fresh session has no tag of its own yet), and the window
   hears agent:rollover to open the new segment and draw its seam. An agent
   with no instruction channel of its own gets the teammate's preamble again,
   since the fresh session has never seen it. */
// What an agent with no instruction channel of its own is told ahead of a
// teammate chat's first message.
async function preambleFor(chat, mate) {
  const computer = mate.computer && (await offersComputer(mate)) ? computerInstructions('') : '';
  const parts = memory.parts(mate.id, { prefix: '', recall: recall.isOn(mate) });
  return [computer, teamNoteFor(chat, null, ''), routinesNoteFor(chat, null, ''), skillsNoteFor(chat, null, ''), parts?.notes || '', (mate.instructions || '').trim(), parts?.blocks || ''].filter(Boolean).join('\n\n');
}

async function rollOver(chat, { roll, text, session, provider: want }) {
  const resume = session || sessions.get(chat)?.sessionId || null;
  const mate = teammateOfChat(chat, resume);
  const head = headOfChat(chat) || (resume ? (recordOf(chatSegments.all(), resume)?.head || resume) : null);
  const runs = isProviderId(want) ? want : chatPrefs.providerOf(chat, provider);
  if (mate) chatPrefs.setTeammate(chat, mate.id);
  if (head) mirror.setHead(chat, head);
  stopChat(chat);
  let said = text;
  if (mate && !takesInstructions(runs)) {
    const told = await preambleFor(chat, mate);
    if (told) said = withInstructions(text, told);
  }
  send('agent:rollover', {
    chat, why: roll.why, provider: runs, head, carried: roll.carried, total: roll.total, turns: roll.turns,
    tokens: roll.tokens, idleFor: roll.idleFor, before: roll.before,
  });
  return { text: said, session: null, handoff: { text: roll.packet, items: null, whole: null } };
}

// The first thing typed in a chat, its name until the window has one.
const turnTitles = new Map();

/* A message from the phone. One naming a teammate starts or carries on that
   teammate's chat in its folder, opened in the background if the window has
   not got it, on the teammate's agent, model and mode. A new chat takes the
   mode and model the phone picked, if it picked one. */
async function phoneTurn(turn) {
  const { chat, session } = turn;
  let { project, provider: runs, text } = turn;
  let mate = null;
  if (turn.teammate) {
    mate = teammates.get(turn.teammate);
    if (!mate) return { error: 'That teammate is no longer on your team.' };
    project = mate.dir;
    if (!known(project)) {
      const res = addProject(project, { focus: false, evict: false });
      if (res?.error || !known(project)) return { error: res?.error || `${mate.name}'s folder could not be opened.` };
    }
    if (!isProviderId(runs)) runs = mate.provider || 'claude';
  }
  if (!isProviderId(runs)) runs = 'claude';
  const live = sessions.get(chat);
  const fresh = !session && !(live && !live.closed) && !chatPrefs.teammateOf(chat);
  if (fresh && mate) {
    chatPrefs.setTeammate(chat, mate.id);
    chatPrefs.setProvider(chat, runs);
    chatPrefs.setMode(chat, turn.mode || mate.mode || 'ask');
    // No model is the CLI's own pick, as on the desktop.
    chatPrefs.setModel(chat, typeof turn.model === 'string' ? turn.model : mate.model || '');
    chatPrefs.setEffort(chat, mate.effort || '');
    if (!takesInstructions(runs)) {
      const told = await preambleFor(chat, mate);
      if (told) text = withInstructions(text, told);
    }
  } else if (fresh) {
    if (turn.mode) chatPrefs.setMode(chat, turn.mode);
    if (typeof turn.model === 'string') chatPrefs.setModel(chat, turn.model);
  }
  const res = await deliverTurn({ ...turn, text, project, provider: runs, from: 'phone' });
  if (!res || res.error) return res;
  return { ...res, project, ...(mate && { teammate: mate.id }) };
}

async function deliverTurn({ chat, text, images, project, session, provider, from, nonce, handoff: rawHandoff, team, routine, work }) {
  let handoff = handoffOf(rawHandoff);
  try {
    const phone = from === 'phone';
    // The handoff such a chat owes its next message lives in the window, so a
    // phone message for it is sent from there, to the agent it was switched to.
    // The phone hears back only once the window has the message in the chat.
    const pendingKey = phone && session ? pendingHandoffs.get(session) : null;
    if (pendingKey) {
      // The phone's own id for this send, so a repeat of it is not sent twice.
      const res = await phoneRelay.forward({ chat: pendingKey, text, images, ...(typeof nonce === 'string' && nonce && { turnId: nonce.slice(0, 200) }) });
      return res.ok ? { ok: true, forwarded: true } : res;
    }
    // The phone names a switched chat by its first session, but the chat is
    // on its newest one now, on whichever agent that is.
    const segs = phone && session ? chatSegments.get(session) : null;
    if (segs) ({ session, provider } = segs[segs.length - 1]);
    const held = liveChatFor(session, chat);
    let target = chat;
    if (phone && held) {
      target = held;
    } else if (!phone && held && held.startsWith('h:')) {
      // The phone left an agent on this session. The window takes it over.
      const other = sessions.get(held);
      if (!(other?.working ?? other?.busy)) stopChat(held);
    }
    if (phone && target === chat && !chat.startsWith('h:')) phoneChats.add(chat);
    // Session size (phase 5b): a compaction under way is waited for, and an
    // armed rollover or a long chat back from an idle break moves to a fresh
    // session first, with the last turns in front of this message.
    const before = sessions.get(target);
    if (!handoff && !(before && !before.closed && (before.working ?? before.busy))) {
      const roll = await sessionSize.beforeSend(target, { resumes: !!(session || before?.sessionId) });
      if (roll) ({ text, session, handoff } = await rollOver(target, { roll, text, session, provider }));
    }
    const agent = await ensureAgent({
      chat: target,
      resume: session || null,
      project,
      provider,
    });
    // What this turn is for, before anything is sent: a call it makes to
    // message_teammate is judged by it. A message the person typed or sent
    // from the phone starts a new chain; a teammate's message or reply
    // carries its id.
    // A message the person adds to a turn already running joins that turn,
    // and leaves what it is for as it was.
    const teamId = !phone && typeof team?.id === 'string' ? team.id : null;
    // A routine run's message starts a new chain at depth 0, like the
    // person's own, marked as the run's (spec section 6).
    const runId = !phone && typeof routine?.id === 'string' ? routine.id : null;
    // Project work (phase 6c): a task for a project session, a report back
    // in its teammate's chat (run at the depth and chain of the turn that
    // started the work, as a reply is), and the person typing.
    const workId = !phone && typeof work?.id === 'string' && workTools.ID.test(work.id) ? work.id : null;
    const reportId = teamId && workTools.ID.test(teamId) ? teamId : null;
    const idle = !(agent.working ?? agent.busy);
    if (runId) {
      teamMessages.started({ chat: target, team: null, routine: runId });
      routines.started({ chat: target, run: runId });
    } else if (reportId) {
      teamMessages.adopt(target, delegations.reportStarted(reportId));
    } else if (teamId || idle) teamMessages.started({ chat: target, team: teamId ? { id: teamId } : null });
    if (workId) delegations.started({ chat: target, work: { id: workId } });
    else if (idle && !teamId && !runId) delegations.started({ chat: target });
    // The person wrote to a teammate (an answer to a card counts): its
    // follow-ups without the person count from zero again.
    if (!teamId && !runId && !workId) {
      const writer = teammateOfChat(target, agent.sessionId || session || null);
      if (writer) delegations.personWrote(writer.id);
    }
    // Conn's copy of the turn starts with its prompt (phase 5b), and a live
    // or resumed session hears what changed in its notes since it was told,
    // ahead of the message so the cached prefix stays valid (section 6.2).
    const mateT = teammateOfChat(target, agent.sessionId || session || null);
    const joins = !!(agent.working ?? agent.busy) && !teamId && !runId;
    mirror.prompt(target, text, {
      mate: mateT, origin: runId ? 'routine' : teamId && !reportId ? 'teammate' : 'person', provider: agent.provider,
      cwd: cwdOfChat(target), session: agent.sessionId || session || null, joins, resumes: !!(agent.sessionId || session),
    });
    const fresh = /^\s*<conn-instructions>/.test(text);
    if (fresh && mateT) toldPending.add(target);
    // An ACP agent that compacted (its own or Conn's) kept its preamble only
    // in the first message, so the whole block goes again (section 6.2).
    const compacted = !takesInstructions(agent.provider) && contextWatch.takeAgentCompacted(target);
    let delta = !mateT || fresh || !agent.sessionId ? ''
      : compacted ? memory.wholeFor(agent.sessionId, mateT.id) : memory.deltaFor(agent.sessionId, mateT.id);
    // What the person decided on this chat's skill suggestions (phase 6),
    // said once, on the same channel, never mid-turn.
    const skillNews = mateT && !fresh && agent.sessionId
      ? [...library.noticesFor(target), ...actions.noticesFor(mateT.id), ...delegations.noticesFor(mateT.id)]
      : [];
    if (skillNews.length) {
      delta = delta
        ? delta.replace(/\n<\/conn-memory-update>$/, `\n${skillNews.join('\n')}\n</conn-memory-update>`)
        : `<conn-memory-update>\n${skillNews.join('\n')}\n</conn-memory-update>`;
    }
    // A message the person started with /<skill> from the composer's menu
    // goes to the agent as its way of running that Conn skill; the mirror
    // and the transcript keep what was typed (phase 6, spec section 7.5).
    let asked = text;
    if (mateT && !phone) {
      const pre = /^(\s*<conn-instructions>[\s\S]*?<\/conn-instructions>\s*)?([\s\S]*)$/.exec(text);
      const run = library.slash({ text: pre[2], teammate: mateT.id, chat: target, provider: agent.provider, origin: runId ? 'routine' : teamId ? 'teammate' : 'person' });
      if (run) asked = `${pre[1] || ''}${run}`;
    }
    const said = delta ? `${delta}\n\n${asked}` : asked;
    if (!turnTitles.has(target)) {
      const typed = splitInstructions(unwrapHandoff(text).text).text;
      if (typed.trim()) turnTitles.set(target, chatTitle(typed));
    }
    if (idle) phoneTeam?.began(target);
    // A review waiting for this chat to go idle waits for this turn instead.
    reviewer.busy(target);
    sessionSize.busy(target);
    const { forkAt, how } = handoff ? await sendWithHandoff(agent, said, images, handoff) : { forkAt: agent.send(said, images), how: null };
    // No new thread could be had for a handoff whose inject went unanswered:
    // the session is gone, and the window carries the whole chat next time.
    if (how?.lost) return { error: 'codex stopped while the chat was being handed to it', lost: true };
    if (handoff && !how?.delivery) return { error: 'the message never reached the agent' };
    const echo = { text, chat: target, project: cwdOfChat(target), id: `echo:${Date.now()}`, ...(forkAt && { forkAt }) };
    if (phone) {
      // The window shows the phone's prompt only in a tab it already has.
      if (target !== chat && win && !win.isDestroyed()) win.webContents.send('agent:echo', echo);
    } else {
      // The window sends an ACP agent's first message with the teammate's
      // instructions in front; the phone shows what was typed.
      mobileGate.publish('agent:echo', forPhone({ ...echo, text: takesInstructions(agent.provider) ? text : splitInstructions(text).text }));
    }
    return {
      ok: true,
      sessionId: agent.sessionId || null,
      ...(forkAt && { forkAt }),
      ...(how?.delivery && { delivery: how.delivery, ...(how.whole && { whole: true }) }),
    };
  } catch (err) {
    return { error: err.message };
  }
}

/* The person's answer to a card, from the window or the phone, for the chat
   it names: only that chat's own cards can be answered by it, bridge cards
   included. Nothing an agent sends reaches here. */
function deliverDecision({ chat, id, decision, input, from = null }) {
  const named = typeof chat === 'string' && chat.startsWith('h:') && !sessions.has(chat)
    ? chat.split(':').slice(2).join(':')
    : null;
  // A switched chat is asking from its newest session, not the one it is named by.
  const held = named ? liveChatFor(chatSegments.get(named)?.at(-1).session || named) : null;
  const owner = held || chat;
  if (typeof owner !== 'string' || !owner) return false;
  if (settleBridge(id, decision, owner)) return true;
  const ok = sessions.get(owner)?.decide(id, decision, input) === true;
  if (ok) settleWaiting(owner);
  // The window draws its own answers; one from the phone it has to be told,
  // or its copy of the card would wait for an answer already given.
  if (ok && from === 'phone') send('agent:decided', { chat: owner, id, decision });
  if (ok) phoneTeam?.dirty();
  // A project session's card answered anywhere: the relayed copy in its
  // teammate's chat goes, and the work line is no longer amber (phase 6c).
  if (ok && delegations.waiting(owner, false)) send('work:askGone', { chat: owner, id });
  return ok;
}

function registerIpc() {
  ipcMain.handle('bridge:info', () => ({
    url: bridge.url,
    token: bridge.token,
    mcp: mcpServerPath(ROOT),
    node: path.join(nodeShimDir(), process.platform === 'win32' ? 'node.cmd' : 'node'),
    root: ROOT,
  }));
  ipcMain.handle('phone:card', () => mobileGate.card());
  ipcMain.handle('phone:renew', () => { const card = mobileGate.renew(); send('phone:card', card); return card; });

  // --- window frame ---
  ipcMain.handle('win:state', () => windowState());
  ipcMain.on('win:action', (_e, { action }) => {
    if (action === 'restart') return restartApp();
    if (!win || win.isDestroyed()) return;
    if (action === 'minimize') return win.minimize();
    if (action === 'close') return win.close();
    // Hide to tray: the window goes, Conn and its routines keep running, and
    // the tray, a relaunch or a notification brings it back. Whatever the
    // background setting says (the owner's decision).
    if (action === 'hide') return background.hide(win, { why: 'button' });
    // The app menu's Quit, the frameless window's stand-in for the menu bar's.
    // It quits the whole way, background mode or not.
    if (action === 'quit') return background.quit();
    if (action === 'maximize') return win.isMaximized() ? win.unmaximize() : win.maximize();
    if (action === 'fullScreen') return win.setFullScreen(!win.isFullScreen());
    // Clipboard and undo belong to whatever has focus, which may well be the
    // page in the preview rather than the app shell.
    const wc = webContents.getFocusedWebContents() || win.webContents;
    if (['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(action)) wc[action]();
  });

  // --- project folders ---
  ipcMain.handle('project:info', () => projectInfo());
  ipcMain.handle('project:open', (_e, opts) => openFolder(opts || {}));
  ipcMain.handle('project:focus', (_e, { dir } = {}) => focusProject(dir));
  ipcMain.handle('project:close', (_e, { dir } = {}) => closeProject(dir));
  ipcMain.handle('project:reorder', (_e, { dirs } = {}) => {
    // The renderer reorders what it lists, which leaves out teammates' own
    // folders; they go on the end so they are still there after a restart.
    const kept = projects.setOpenProjects([...dirs.filter((d) => open.has(d)), ...openDirs().filter(isOwnFolder)]);
    const reordered = new Map(kept.map((d) => [d, open.get(d)]));
    for (const [dir, rec] of open) if (!reordered.has(dir)) reordered.set(dir, rec);
    open.clear();
    for (const [dir, rec] of reordered) open.set(dir, rec);
    announce();
    return projectInfo();
  });
  ipcMain.handle('project:forget', (_e, { dir }) => { projects.forget(dir); refreshMenu(); return projectInfo(); });
  // The branch picker. Only a folder this window has open, and only a name
  // git.js has already decided is a branch, so the arguments cannot wander.
  const openDir = (dir) => {
    const target = path.resolve(dir || focused);
    return open.has(target) ? target : null;
  };
  ipcMain.handle('project:branches', (_e, { dir } = {}) => {
    const root = openDir(dir);
    if (!root) return { branches: [], current: null };
    return { branches: git.branches(root), current: git.branch(root) };
  });
  ipcMain.handle('project:checkout', async (_e, { dir, name, create } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.' };
    const res = await git.useBranch(root, name, !!create);
    if (res.ok) announce();
    return res;
  });

  // A branch in its own folder, opened next to the one it was cut from, so a
  // chat there edits files no other chat is touching.
  ipcMain.handle('project:worktree', async (_e, { dir, name } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.' };
    // Asked before git makes anything, so a full window does not leave a
    // worktree on disk that never opened.
    const full = roomFor();
    if (full?.error) return { ok: false, error: full.error };
    const res = await git.addWorktree(root, name);
    if (!res.ok) return res;
    const opened = addProject(res.dir);
    if (opened?.error) return { ok: false, error: opened.error };
    return res;
  });

  ipcMain.handle('project:worktrees', async (_e, { dir } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.', worktrees: [] };
    const res = await git.listWorktrees(root);
    for (const w of res.worktrees) w.open = open.has(w.dir);
    return res;
  });
  // The folder is closed in this window first, so its chats and shells stop
  // before git deletes the files under them.
  ipcMain.handle('project:worktree-remove', async (_e, { dir, target, force } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.' };
    const at = path.resolve(target || '');
    // Refused before anything closes, so a dirty worktree is not shut in the
    // window only for git to decline to remove it.
    if (!force) {
      const w = (await git.listWorktrees(root)).worktrees.find((x) => x.dir === at);
      if (w?.dirty) return { ok: false, dirty: true, error: 'It has uncommitted changes.' };
    }
    if (open.has(at)) {
      const closed = closeProject(at);
      if (closed?.error) return { ok: false, error: closed.error };
    }
    const res = await git.removeWorktree(root, at, !!force);
    announce();
    return res;
  });

  ipcMain.handle('project:worktree-merge', async (_e, { dir, target } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.' };
    const res = await git.mergeWorktree(root, target);
    if (res.ok) announce();
    return res;
  });
  // Pushing goes to origin and cannot be taken back from here, so the pane
  // asks first; these only run once it has.
  ipcMain.handle('project:worktree-push', async (_e, { dir, target } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.' };
    const res = await git.pushToMain(root, target);
    if (res.merged || res.ok) announce();
    return res;
  });
  ipcMain.handle('project:push-base', async (_e, { dir } = {}) => {
    const root = openDir(dir);
    if (!root) return { ok: false, error: 'That folder is not open.' };
    const res = await git.pushBase(root);
    if (res.ok) announce();
    return res;
  });

  // The permission rules Claude has saved for this folder and for the person.
  // Only a folder this window has open, so the paths cannot be steered.
  ipcMain.handle('rules:list', (_e, { project } = {}) => {
    const dir = project ? openDir(project) : null;
    return permissionRules.list(dir);
  });
  ipcMain.handle('rules:remove', (_e, { project, ...rule } = {}) => {
    const dir = project ? openDir(project) : null;
    const res = permissionRules.remove(dir, rule);
    // Always on a card wrote the rule and a grant together, so the grant goes
    // with it. A user rule spans every project, so every chat forgets.
    if (res.ok) for (const live of liveSessions()) live.grants?.clear();
    return res;
  });

  // --- terminal ---
  ipcMain.handle('term:create', (_e, { cwd, cols, rows, shell: sh, project, computer, launch } = {}) => {
    const id = 't' + (terms.size + 1) + '-' + Date.now().toString(36);
    const extraPath = binDir(ROOT);
    // A shell belongs to the project it was opened in, so closing that project
    // takes its shells with it and leaves the other projects' alone.
    const home = project && open.has(project) ? project : focusedCwd();
    // A shell on a teammate's computer: the window names the teammate and
    // main builds the docker command, so nothing the window sends is run.
    const inside = typeof computer === 'string' && teammates.get(computer)?.computer ? computers.terminalArgs(computer) : null;
    if (computer && !inside) return { error: 'That computer is not running.' };
    // A dev server from launch.json runs as the tab's own process, not typed
    // into a shell, so stopping it is killing the pty.
    const run = launch ? launchPending.get(launch) : null;
    if (launch && !run) return { error: 'That server was already started or given up on.' };
    const t = new Terminal({
      id, cwd: run?.cmd.cwd || cwd || home, cols, rows,
      shell: run?.cmd.file || (inside ? inside.file : sh), args: run?.cmd.args || inside?.args,
      env: {
        ...run?.cmd.env,
        ...bridge.env(),
        // What `conn ask` typed in here reads to find its way back to the
        // right project's chat.
        CONN_CWD: home,
        CONN_MCP_SERVER: mcpServerPath(ROOT),
        // `conn` first, then whatever the user's shell has, then the node shim.
        PATH: shellEnv.merge([extraPath], [...shellEnv.cached().split(path.delimiter), nodeShimDir()]),
        CONN_NODE: process.env.CONN_NODE || path.join(nodeShimDir(), process.platform === 'win32' ? 'node.cmd' : 'node'),
      },
    });
    t.on('data', (data) => send('term:data', { id, data }));
    t.on('exit', (code) => { send('term:exit', { id, code }); terms.delete(id); if (inside) computers.dropHolder(`term:${id}`); });
    // A launch.json server is opened by launchStart once it is up, so its
    // printed URL offers nothing the window should toast about.
    t.on('url', (url) => { if (!t.launch) send('term:url', { id, url, project: home }); });
    t.project = home;
    terms.set(id, t);
    if (run) {
      launchPending.delete(launch);
      t.launch = run.key;
      launchRuns.set(run.key, t);
      t.on('exit', () => { if (launchRuns.get(run.key) === t) launchRuns.delete(run.key); launchChanged(run.project); });
      run.started(t);
      launchChanged(run.project);
    }
    // A shell open on a computer is someone using it: it does not idle off
    // to sleep under them. The count goes when the shell does.
    if (inside) computers.viewer(computer, true, `term:${id}`);
    return { id, shell: inside ? 'computer' : path.basename(t.shell), project: home };
  });
  ipcMain.on('term:input', (_e, { id, data }) => terms.get(id)?.write(data));
  ipcMain.on('term:resize', (_e, { id, cols, rows }) => terms.get(id)?.resize(cols, rows));
  ipcMain.on('term:kill', (_e, { id }) => { terms.get(id)?.kill(); terms.delete(id); computers.dropHolder(`term:${id}`); });

  // --- dev servers (.claude/launch.json) ---
  ipcMain.handle('launch:list', (_e, { project } = {}) => launchList(openDir(project) || focusedCwd()));
  ipcMain.handle('launch:start', async (_e, { project, name } = {}) => {
    try { return await launchStart(openDir(project) || focusedCwd(), name); } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('launch:stop', (_e, { project, name } = {}) => launchStop(openDir(project) || focusedCwd(), name));
  ipcMain.handle('launch:ensure', (_e, { project } = {}) => {
    try { return { path: launchConfig.ensure(openDir(project) || focusedCwd()) }; } catch (e) { return { error: e.message }; }
  });

  // --- agent ---
  // `session` is what the chat was last known as. A chat parked while idle has
  // no session under it any more, so the first message back resumes that
  // transcript rather than opening a second one beside it.
  ipcMain.handle('agent:send', (_e, { chat, session, text, images, project, provider: on, handoff, team, routine, work }) => deliverTurn({
    chat,
    text,
    images,
    project,
    session,
    provider: on,
    handoff,
    team,
    routine,
    work,
  }));
  ipcMain.handle('agent:rewind-files', async (_e, { chat, session, uuid, project, provider: on, dryRun } = {}) => {
    const live = sessions.get(chat);
    const up = live && !live.closed;
    const otherCli = up && !(live instanceof AgentSession);
    const nothingToResume = !up && !session;
    if (on !== 'claude' || otherCli) return { error: 'only Claude chats keep file checkpoints' };
    if (!uuid || nothingToResume) return { error: 'nothing to undo yet' };
    let a;
    try {
      a = await ensureAgent({ chat, resume: session, project, provider: 'claude' });
    } catch (e) {
      return { error: e.message };
    }
    return dryRun ? a.editsSince(uuid) : a.undoEdits(uuid);
  });
  // Forks before stopping the session: the CLI may not have written the last
  // turn to its transcript yet, and a stopped one never will.
  ipcMain.handle('agent:rewind', async (_e, { chat, session, uuid, project } = {}) => {
    const live = sessions.get(chat);
    if (live && !live.closed && (live.working ?? live.busy)) return { error: 'this chat is still working' };
    try {
      const dir = project && known(project) ? project : cwdOfChat(chat);
      const res = await rowOf('claude').history.forkBefore(dir, session, uuid);
      // The panel reads the old session closing as the chat going idle, so
      // the close has to reach it before this reply sends the next message.
      const gone = live && !live.closed
        ? Promise.race([new Promise((r) => live.once('closed', r)), new Promise((r) => setTimeout(r, 1000))])
        : null;
      stopChat(chat);
      await gone;
      if (res.sessionId) owners.set(res.sessionId, 'claude');
      return res;
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('agent:interrupt', async (_e, { chat } = {}) => {
    // The person pressed Stop: a routine run in this chat is stopped, whether
    // or not the agent still sends a result for the turn.
    routines.turnEnded({ chat, stopped: true });
    // A project session's work turn: its report says the person stopped it.
    delegations.stopping(chat);
    stopBridgeChat(chat);
    await sessions.get(chat)?.interrupt();
    releaseChatEverywhere(chat);
    return { ok: true };
  });
  // Stopping one agent, not the turn it belongs to. `id` is the task id, which
  // is what task_started and the permission callback both call the agent.
  ipcMain.handle('agent:stopTask', async (_e, { chat, id } = {}) => {
    releaseTaskEverywhere(id);
    return sessions.get(chat)?.stopTask(id) ?? { error: 'that chat is not running' };
  });
  // Hand a blocking agent to the background so the turn carries on without it.
  ipcMain.handle('agent:background', async (_e, { chat, toolUseId } = {}) =>
    sessions.get(chat)?.background(toolUseId) ?? { error: 'that chat is not running' });
  // The human taking the preview back off whichever agent is driving it, from
  // the toolbar chip or the overlay's Take control, and handing it back.
  ipcMain.handle('preview:seize', (_e, { tab } = {}) => {
    leaseFor(tab || shownTab).seize();
    return { ok: true };
  });
  ipcMain.on('overlay:take', (e) => {
    const tab = Object.values(overlays).find((o) => o.owns(e.sender))?.tab;
    if (!tab) return;
    leaseFor(tab).seize();
    // Straight onto the page, so the scroll that follows the click lands.
    const wc = panes.get(tab)?.pane.wc;
    if (wc && !wc.isDestroyed()) wc.focus();
  });
  ipcMain.on('overlay:handBack', (e) => {
    const tab = Object.values(overlays).find((o) => o.owns(e.sender))?.tab;
    if (tab) leaseFor(tab).handBack();
  });
  ipcMain.handle('preview:handBack', (_e, { tab } = {}) => {
    leaseFor(tab || shownTab).handBack();
    return { ok: true };
  });
  ipcMain.handle('preview:driver', (_e, { tab } = {}) => {
    const key = tab || shownTab;
    return { holder: leaseFor(key).current(), tab: key, project: panes.get(key)?.project || focused };
  });
  ipcMain.handle('agent:mode', async (_e, { chat, mode }) => {
    // A mode picked in the composer is for that chat only. New chats start on
    // the one chosen in Settings, so switching one chat to bypass never makes
    // every chat after it run without asking.
    if (isMode(mode)) {
      chatPrefs.setMode(chat, mode);
      pageGrants.delete(chat);
      computerGrants.clear(chat);
      bridgePasses.delete(chat);
    }
    const live = sessions.get(chat);
    if (!live) return { mode: chatPrefs.modeOf(chat, chosenMode) };
    const next = await live.setMode(mode);
    // Some agents take bypass only at launch. The next message resumes this
    // transcript in a session started for the new mode, same as a new effort.
    if (live.stale && !(live.working ?? live.busy)) stopChat(chat);
    return { mode: next };
  });
  // Answered from the driver cache. Asking the SDK would mean starting a
  // session, and the picker is drawn before anyone has said anything.
  ipcMain.handle('agent:models', (_e, { chat, provider: hint } = {}) => {
    // Both drivers, so the picker can offer both. current() refreshes a stale
    // snapshot behind the caller; the idle one costs a spawn every hour
    // and nothing at all when its CLI is not installed.
    activeDriver().current();
    for (const row of registry?.all() || []) {
      if (row.id !== provider) row.driver.current();
    }
    const d = { ...activeDriver().current({ refresh: false }), models: allModels() };
    const runs = chat ? chatPrefs.providerOf(chat, isProviderId(hint) ? hint : provider) : provider;
    const fallback = runs === 'claude' ? modelFor(runs) : modelFor(runs) || anySession()?.model || '';
    const current = (chat
      ? chatPrefs.modelOf(chat, runs === 'claude' ? fallback : sessions.get(chat)?.model || fallback)
      : runs === 'claude' ? fallback : settleModel() || anySession()?.model || '') || (runs === 'claude' ? 'default' : '');
    // A name pinned against a proxy is not always one this app can see. Keep it
    // on the list rather than move someone to a different model without saying so.
    // A session reports the id its alias resolved to (claude-opus-5-5 for
    // opus), and that row is already listed under the alias.
    const bare = current.replace(/\[1m\]$/, '');
    const models = current && !d.models.some((m) => m.value === current || m.resolved === bare)
      ? [...d.models, { value: current, displayName: current, custom: true }]
      : d.models;
    // Codex reports the levels each model takes, and they are not the same set
    // for every model: the 5.6 line adds `ultra`, the older ones stop at xhigh.
    // Falling back to the fixed list keeps claude drawing what it always did.
    const row = models.find((m) => m.value === current);
    const effort = chat ? chatPrefs.effortOf(chat, chosenEffort) : chosenEffort;
    return {
      provider: runs,
      providers: providerStates(),
      models,
      current,
      effort,
      efforts: row?.effortLevels?.length ? row.effortLevels : EFFORT,
      // Whether the name in the picker is the long-context half of a pair, and
      // what the other half is called. The suffix is the whole difference.
      long: isLong(current),
      longCapable: hasLong(current),
      installed: d.installed,
      version: d.version,
      message: d.message,
      endpoint: d.endpoint,
      binaryPath: d.binaryPath || null,
    };
  });
  // The Settings re-check button (force: true, every driver) and the quiet
  // call an agent's page makes on mount (force left off, stale drivers only).
  // Resolves with what it sent on 'agent:driver', so the button's spinner has
  // something to await.
  ipcMain.handle('agent:recheck', (_e, { force } = {}) => recheckAgents({ force: !!force }));
  ipcMain.handle('agent:defaultModelNotice', () => defaultModelNotice());
  ipcMain.handle('agent:resolveDefaultModel', (_e, { keep } = {}) => {
    const notice = defaultModelNotice();
    if (!notice) return { stale: true };
    if (!keep) chosenModels.claude = null;
    settings.patch({ agent: { model: chosenModels.claude || '', modelPicked: !!keep, defaultModelAcknowledged: true } });
    return { model: keep ? notice.model : 'default' };
  });

  /* Effort has no live setter: the SDK takes it when a session starts and there
     is no equivalent of setModel for it. So this chat's idle session is stopped
     and the next message on it resumes its transcript at the new level. A chat
     mid-turn is left alone, because pulling the session out from under a
     running turn to change how hard it thinks is a worse trade than the turn
     finishing at the old level. */
  ipcMain.handle('agent:setEffort', async (_e, { chat, effort } = {}) => {
    const key = chat || activeChat.chat;
    // Codex reports its own levels per model and the 5.6 line has one claude
    // does not, so the fixed list cannot be the only thing that says yes.
    const model = chatPrefs.modelOf(key, settleModel());
    const row = allModels().find((m) => m.value === model);
    const allowed = row?.effortLevels?.length ? row.effortLevels : EFFORT;
    const next = allowed.includes(effort) ? effort : '';
    chatPrefs.setEffort(key, next);
    chosenEffort = next;
    settings.patch({ agent: { effort: next } });
    const a = sessions.get(key);
    // Background agents live in that process, so a chat still running any
    // picks the new effort up on its next session instead.
    if (a && !(a.working ?? a.busy)) stopChat(key);
    return { effort: next, restarted: true };
  });

  /* The million-token window is not a setting on a model, it is a different
     name for one: `opus` and `opus[1m]`. The CLI lists whichever it defaults
     to, so switching means asking for the other name. */
  ipcMain.handle('agent:setLongContext', async (_e, { chat, on } = {}) => {
    const key = chat || activeChat.chat;
    const from = chatPrefs.modelOf(key, settleModel() || anySession()?.model || '');
    if (!from || !hasLong(from)) return { error: 'that model has no long-context twin' };
    const model = on ? withLong(from) : withoutLong(from);
    chatPrefs.setModel(key, model);
    chosenModels.claude = model;
    rememberModel('claude', model);
    // The CLI lists one half of the pair and not the other, so the name we just
    // switched to is usually not on its list. Remember it the way a hand-typed
    // name is remembered, or the picker goes blank on a model that is running
    // perfectly well.
    rowOf('claude').driver.remember(model);
    await sessions.get(key)?.setModel(model);
    return { model, long: isLong(model), models: allModels() };
  });
  ipcMain.handle('agent:setModel', async (_e, { chat, model, provider: picked }) => {
    const key = chat || activeChat.chat;
    const choice = model || null;
    // Picking a codex model while claude is running is how someone switches
    // CLI. Doing it here rather than behind a separate control is the whole
    // point of one list: the model is the choice, the CLI follows it. The
    // picker says which CLI, because two can offer the same name; looking it
    // up by name is only for a caller that did not say.
    const nextProvider = isProviderId(picked) ? picked : choice ? providerOf(choice) : null;
    const next = nextProvider === 'claude' && choice === 'default' ? null : choice;
    const had = chatPrefs.providerOf(key, provider);
    const live = sessions.get(key);
    if (live && !live.closed && nextProvider && nextProvider !== had) {
      if (live.working ?? live.busy) {
        return { model: live.model || chatPrefs.modelOf(key, settleModel()) || '', provider: had, models: allModels(), busy: true };
      }
      stopChat(key);
    }
    // The CLI this call is about, fixed now: two picks in quick succession each
    // await applyProvider, and the global moves under the first while it waits.
    const runs = nextProvider || had;
    if (nextProvider) await applyProvider(runs);
    chatPrefs.setModel(key, next);
    if (nextProvider) chatPrefs.setProvider(key, runs);
    chosenModels[runs] = next;
    rememberModel(runs, next);
    if (runs === 'claude' && next) rowOf('claude').driver.remember(next);
    // One CLI's model name means nothing to another's session. A session that
    // came up under this chat while the switch was in flight keeps its model,
    // and the next message, which names the new CLI, parks it.
    const now = sessions.get(key);
    if (mayApplyModel(now, runs, had)) await now.setModel(next);
    // The window pills are a property of the name, not a setting on the session,
    // and a codex model has no long twin. Without these the pill keeps whatever
    // the last claude model made it say and offers 1M on a model that has none.
    return { model: runs === 'claude' && !next ? 'default' : next, provider: runs, models: allModels(), long: isLong(next), longCapable: hasLong(next) };
  });
  // A switch the window took back after main had moved the chat on. Only the
  // chat's own record changes: a turn may be running, and the next session
  // this chat starts has to be on the model it is back on.
  ipcMain.handle('agent:restoreModel', (_e, { chat, model, provider: was } = {}) => {
    if (!chat || !isProviderId(was)) return { error: 'which chat and which CLI' };
    chatPrefs.setProvider(chat, was);
    if (model) chatPrefs.setModel(chat, model);
    return { ok: true };
  });
  ipcMain.handle('agent:setProvider', async (_e, { chat, provider: next } = {}) => {
    const key = chat || activeChat.chat;
    await applyProvider(next);
    if (key) chatPrefs.setProvider(key, provider);
    return { provider, models: allModels(), current: settleModel() || '' };
  });
  ipcMain.handle('agent:forgetModel', (_e, { model }) => {
    rowOf('claude').driver.forget(model);
    if (chosenModels.claude === model) {
      chosenModels.claude = null;
      rememberModel('claude', null);
    }
    return { model: modelFor('claude'), models: allModels() };
  });
  // The two reports the meter opens onto. Both come off the live session, and
  // both are asked for only when someone opens the panel: the running totals it
  // draws first come from the message stream and cost nothing.
  ipcMain.handle('agent:usage', async (_e, { chat } = {}) => {
    const a = sessions.get(chat);
    if (!a) return { context: null, plan: null };
    const [context, plan] = await Promise.all([a.contextUsage(), a.planUsage()]);
    return { context, plan };
  });
  // The Usage page. Claude and Codex spend comes from their own transcripts, so
  // it goes back further than Conn does; the other CLIs keep none Conn can
  // read, so theirs is what Conn's chats recorded. Plan limits come from a
  // running chat when there is one, and otherwise from an idle Claude session
  // (no turn, no tokens) or the limits Codex last wrote to disk.
  ipcMain.handle('usage:record', (_e, { chat, provider: on, models } = {}) => {
    // Filed under the chat's teammate too, for the per-teammate cost (phase 5b).
    const mate = typeof chat === 'string' ? teammateOfChat(chat, sessions.get(chat)?.sessionId || null) : null;
    usageLedger().record(chat, on || chatPrefs.providerOf(chat, provider), models, { teammate: mate?.id || null, source: 'chat' });
  });
  ipcMain.handle('usage:plans', () => (plansNow && Date.now() - plansAt < PLANS_EVERY_MS ? plansNow : refreshPlans()));
  ipcMain.handle('usage:all', async () => {
    const one = new Map();
    for (const [chat, a] of sessions) {
      const on = chatPrefs.providerOf(chat, provider);
      if (!a.closed && !one.has(on)) one.set(on, a);
    }
    const within = (p, ms) => Promise.race([p.catch(() => null), new Promise((r) => { setTimeout(() => r(null), ms); })]);
    const live = (on) => (one.has(on) ? within(one.get(on).planUsage(), 5000) : Promise.resolve(null));
    const [history, claudeLive, codexLive] = await Promise.all([usageHistory().summary(), live('claude'), live('codex')]);
    const claudePlan = claudeLive && !claudeLive.error ? claudeLive : await within(planLimits.claudeIdleProbe(), 16000);
    const recorded = usageLedger().summary();
    const out = {};
    for (const row of registry?.all() || []) {
      const read = history[row.id];
      out[row.id] = {
        source: read ? 'transcripts' : 'conn',
        byDay: (read || recorded[row.id])?.byDay || {},
        byProject: (read || recorded[row.id])?.byProject || {},
        plan: row.id === 'claude' ? planLimits.fromClaude(claudePlan)
          : row.id === 'codex' ? planLimits.fromCodex(codexLive && !codexLive.error ? codexLive : read?.limits)
          : null,
      };
    }
    return { providers: out };
  });
  // Closing one chat, not the window, or parking it when the panel moves away.
  // Parking asks for idleOnly: a chat whose background agents are still going
  // keeps its process, since stopping it would stop them and the next message
  // would start their work over.
  ipcMain.handle('agent:reset', (_e, { chat, idleOnly } = {}) => {
    const a = sessions.get(chat);
    if (idleOnly && a && (a.working ?? a.busy)) return { ok: false, working: true };
    return { ok: stopChat(chat) };
  });

  // --- settings ---
  // The shell wants the theme, the zoom and the terminal font before it paints
  // anything, and a round trip through invoke() would show one frame of the
  // wrong theme. This is the one blocking read in the app.
  ipcMain.on('settings:sync', (e) => { e.returnValue = settings.all(); });
  ipcMain.handle('settings:get', () => settings.all());
  const vault = createVault(path.join(app.getPath('userData'), 'vault'), safeStorage);
  const contents = () => win?.webContents;
  const rendererUrl = pathToFileURL(RENDERER_FILE).href;
  registerVaultIpc(ipcMain, vault, contents, rendererUrl);
  openrouter = createOpenRouter({ vault });
  registerOpenRouterIpc(ipcMain, openrouter, contents, rendererUrl, () => reprobe('opencode'));
  const oauth = marketplaceOAuth.load(app.isPackaged ? process.resourcesPath : undefined);
  github = createGitHubApp({
    file: path.join(app.getPath('userData'), 'apps', 'github.json'),
    vault,
    teammate: (id) => teammates.hasSaved(id),
    oauth: oauth.github,
    openExternal: (url) => shell.openExternal(url),
  });
  registerGitHubIpc(ipcMain, github, contents, rendererUrl);
  gmail = createGmailApp({
    file: path.join(app.getPath('userData'), 'apps', 'gmail.json'),
    vault,
    teammate: (id) => teammates.hasSaved(id),
    oauth: oauth.gmail,
    openExternal: (url) => shell.openExternal(url),
  });
  registerGmailIpc(ipcMain, gmail, contents, rendererUrl);
  installInboxTriage(library);
  // Where all of this actually lives, for the About panel and for anyone who
  // would rather edit the file than click.
  ipcMain.handle('settings:paths', () => ({
    settings: settings.file,
    userData: app.getPath('userData'),
    downloads: app.getPath('downloads'),
    ...Object.fromEntries(registry.all().map((row) => [row.id, row.binary?.() || null])),
  }));
  ipcMain.handle('settings:reveal', () => {
    shell.showItemInFolder(settings.file);
    return { ok: true };
  });
  // While a shortcut is being recorded the menu must not run the old one.
  // The switch lives on the page, not the window.
  ipcMain.on('keys:capture', (e, { on } = {}) => {
    e.sender.setIgnoreMenuShortcuts(!!on);
  });
  ipcMain.handle('settings:set', async (_e, partial) => {
    const next = settings.patch(partial || {});
    if (partial?.agent?.mode) {
      const mode = normalizeMode(partial.agent.mode);
      chosenMode = mode;
      if (mode !== partial.agent.mode) settings.patch({ agent: { mode } });
    }
    for (const row of registry.all()) {
      if (partial?.agent?.[row.modelKey] !== undefined) chosenModels[row.id] = partial.agent[row.modelKey] || null;
    }
    const binaryTouched = registry.all().some((row) => partial?.[row.settingsKey]?.binary !== undefined);
    if (binaryTouched) {
      await applyBinaries();
    }
    if (partial?.agent?.provider !== undefined) await applyProvider(partial.agent.provider);
    if (partial?.keybindings) refreshMenu();
    if (partial?.browser?.devtoolsDetached !== undefined) {
      for (const rec of panes.values()) rec.pane.redockDevTools(next.browser.devtoolsDetached);
    }
    send('settings:changed', next);
    return next;
  });
  ipcMain.handle('settings:reset', async () => {
    const next = settings.reset();
    await applyBinaries();
    refreshMenu();
    send('settings:changed', next);
    return next;
  });

  ipcMain.handle('updates:info', () => updates.current());
  ipcMain.handle('updates:check', () => updates.check());
  // Offline is not worth an error here: the dialog is asked for again on the
  // next launch, since nothing was recorded as seen.
  ipcMain.handle('updates:whatsNew', () => updates.whatsNew(settings.get('notices').whatsNew).catch(() => null));
  ipcMain.handle('updates:download', async () => {
    try {
      const res = await updates.download((p) => send('updates:progress', p));
      return res;
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('updates:install', (_e, { path: file } = {}) => {
    if (!file) return { error: 'nothing downloaded yet' };
    return updates.install(file);
  });
  ipcMain.handle('updates:openPage', () => {
    const page = updates.snapshot().app?.page;
    if (page) shell.openExternal(page);
    return { ok: !!page };
  });
  // Same shape as a normal quit: chats are resumable transcripts on disk
  // already, not state this process is the only holder of.
  ipcMain.handle('updates:relaunch', () => {
    relaunchWhenGone();
    app.exit(0);
  });

  // --- attachments ---
  ipcMain.handle('attach:pick', () => attachments.pick(win));
  ipcMain.handle('attach:add', (_e, { paths } = {}) => attachments.add(paths));
  ipcMain.handle('attach:paste', (_e, payload = {}) => attachments.fromDataUrl(payload));

  // --- dictation ---
  // The command comes from settings, never from the renderer, so a page cannot
  // name a program for main to run.
  ipcMain.handle('dictation:arm', () => dictation.arm(settings.all().dictation));
  ipcMain.handle('dictation:transcribe', (_e, { audio } = {}) => dictation.transcribe(settings.all().dictation, audio));
  // The model download, for the bar in Settings. Fetching starts on the first
  // take, or straight away from Settings so the first take does not wait.
  speech.watch((p) => send('dictation:progress', p));
  ipcMain.handle('dictation:status', () => speech.status());
  ipcMain.handle('dictation:download', () => speech.warm(settings.all().dictation.model)
    .then(() => ({ ok: true }), (e) => ({ ok: false, reason: e.message })));

  // --- skills and MCP servers ---
  // Read off disk, so the panel can draw the list before any session exists.
  ipcMain.handle('catalog:info', () => cat().current(focusedCwd()));
  ipcMain.handle('catalog:refresh', async () => {
    cat().invalidate(focusedCwd());
    // Claude is the only catalog a live session can be asked about. The others
    // answer from their own probe (or a stub) and have nothing to learn.
    if (!claudeCatalog()) return cat().refresh(focusedCwd());
    return learnCatalog();
  });
  ipcMain.handle('catalog:connectors', async (_e, { enabled }) => {
    const dir = focusedCwd();
    const next = cat().setConnectors(dir, enabled);
    if (!claudeCatalog()) return next;
    await Promise.all(catalogSessions(dir).map((a) => a.setConnectors(enabled, cat().offAtRuntime(dir))));
    return next;
  });
  ipcMain.handle('catalog:skill', async (_e, { name, enabled }) => {
    const dir = focusedCwd();
    const next = await cat().setSkill(dir, name, enabled);
    if (!claudeCatalog()) return next;
    const overrides = cat().sessionSettings(dir).skillOverrides || {};
    await Promise.all(catalogSessions(dir).map((a) => a.setSkillOverrides(overrides)));
    return next;
  });
  ipcMain.handle('catalog:mcpToggle', async (_e, { name, enabled }) => {
    const dir = focusedCwd();
    const runtime = cat().runtimeName(dir, name);
    const next = await cat().setMcp(dir, name, enabled);
    if (!claudeCatalog()) return next;
    const done = await Promise.all(catalogSessions(dir).map((a) => a.toggleMcp(runtime, enabled)));
    return { ...next, error: done.find((r) => r?.error)?.error || null };
  });
  // An HTTP or SSE server behind OAuth cannot be authenticated from inside a
  // session: the SDK has no control request for it. The CLI does, so hand back
  // the command and let it run in one of the app's own shells, where the user
  // can see the browser prompt and answer it. The token it writes is the same
  // one the next chat reads.
  ipcMain.handle('catalog:mcpLogin', (_e, { name }) => {
    if (!claudeCatalog()) return cat().mcpLogin(focusedCwd(), name);
    const server = cat().current(focusedCwd()).mcp.find((s) => s.name === name);
    if (!server) return { error: `${name} is not a server this folder knows about` };
    if (server.type === 'stdio') return { error: `${name} runs as a local process, so there is nothing to sign in to` };
    return { command: commandLine(claudeBinary() || 'claude', ['mcp', 'login', server.runtime]) };
  });

  // Conn's own remote servers sign in through mcp-remote, which runs the
  // browser step itself and saves a token every agent's proxy reads. A live
  // claude chat reconnects afterwards so its proxy picks the token up now.
  ipcMain.handle('catalog:mcpAuth', async (_e, { name }) => {
    const res = await mcpRegistry.authenticate(name);
    const dir = focusedCwd();
    if (res.error) return { ...cat().current(dir), error: res.error };
    if (!claudeCatalog()) return cat().current(dir);
    await shareLive(dir, name);
    return learnCatalog();
  });
  // A gallery server that takes a token, from the CLI's sign-in or pasted.
  ipcMain.handle('catalog:mcpCliSignedIn', (_e, { name }) => mcpRegistry.cliSignedIn(name));
  ipcMain.handle('catalog:mcpAddToken', async (_e, { name, token }) => {
    const res = await mcpRegistry.addWithToken(name, token);
    const dir = focusedCwd();
    if (res.error) return { ...cat().current(dir), error: res.error };
    if (!claudeCatalog()) return cat().current(dir);
    const done = await shareLive(dir, name);
    return { ...cat().current(dir), error: done.find((r) => r?.error)?.error || null };
  });
  ipcMain.handle('catalog:mcpTokenPage', (_e, { name }) => {
    const page = MCP_GALLERY.find((g) => g.id === name)?.token?.create;
    if (page) shell.openExternal(page);
    return { ok: !!page };
  });
  ipcMain.handle('catalog:mcpReconnect', async (_e, { name }) => {
    const dir = focusedCwd();
    const agent = catalogSessions(dir)[0] || null;
    const res = agent
      ? await agent.reconnectMcp(cat().runtimeName(dir, name))
      : { error: 'no chat is running yet' };
    const next = await learnCatalog();
    return { ...next, error: res.error || null };
  });
  ipcMain.handle('catalog:mcpAdd', async (_e, { name, scope, config }) => {
    const dir = focusedCwd();
    if (scope === 'conn') {
      let added;
      try {
        added = mcpRegistry.add(name, config);
      } catch (e) {
        return { error: e.message };
      }
      // Only a claude session can take a server mid-chat. The other CLIs are
      // handed the list when a chat starts, so they pick it up on the next one.
      if (!claudeCatalog()) return cat().current(dir);
      const done = await shareLive(dir, added);
      return { ...cat().current(dir), error: done.find((r) => r?.error)?.error || null };
    }
    try {
      await cat().addServer(dir, { name, scope, config });
    } catch (e) {
      return { error: e.message };
    }
    if (!claudeCatalog()) return cat().current(dir);
    const done = await Promise.all(catalogSessions(dir).map((a) => a.addMcpServer(name, config)));
    const res = done.find((r) => r?.error) || {};
    const next = cat().current(dir);
    return { ...next, error: res.error || null };
  });
  ipcMain.handle('catalog:mcpRemove', async (_e, { name, scope }) => {
    const dir = focusedCwd();
    if (scope === 'conn') {
      mcpRegistry.remove(name);
      if (claudeCatalog()) await Promise.all(catalogSessions(dir).map((a) => a.removeMcpServer(name)));
      return cat().current(dir);
    }
    const runtime = cat().runtimeName(dir, name);
    try {
      await cat().removeServer(dir, name, scope);
    } catch (e) {
      return { error: e.message };
    }
    if (!claudeCatalog()) return cat().current(dir);
    await Promise.all(catalogSessions(dir).map((a) => a.removeMcpServer(runtime)));
    return cat().current(dir);
  });

  // --- agent history ---
  // Every open project, because the rail is one list of folders now rather than
  // one folder's list. Each transcript is read once and its title cached, so the
  // cost of a refresh is a readdir and a stat per project.
  // The Board. This window's cards come from its own renderer and are kept
  // here only so the other windows can read them over the bridge.
  ipcMain.handle('board:publish', (_e, { cards } = {}) => ({ ok: true, count: board.publish(cards) }));
  ipcMain.handle('board:peers', () => board.peers());
  ipcMain.handle('board:openPeer', (_e, { pid, card } = {}) => board.openOn(Number(pid), card));
  ipcMain.handle('board:outside', () => board.outside());
  ipcMain.handle('board:logs', (_e, { id } = {}) => board.logs(id));
  ipcMain.handle('board:stop', (_e, { id } = {}) => board.stop(id));
  ipcMain.handle('board:remove', (_e, { id } = {}) => board.remove(id));

  // Pipelines. The files are read fresh on every list, so an edit shows on the
  // next open. A folder this window does not have open gets only yours.
  ipcMain.handle('pipelines:list', (_e, { dir } = {}) => {
    const root = typeof dir === 'string' && open.has(path.resolve(dir)) ? path.resolve(dir) : null;
    return { pipelines: pipelines.list(root), userDir: pipelines.userDir(), ran: pipelines.ranOnce() };
  });
  ipcMain.handle('pipelines:example', () => {
    try { return pipelines.writeExample(); } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('pipelines:starter', () => {
    try { return pipelines.writeStarter(); } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('runs:list', () => pipelines.listRuns());
  ipcMain.handle('pipelines:hold', (_e, { dirs } = {}) => {
    pipelineFolders = new Set((Array.isArray(dirs) ? dirs : []).filter((d) => typeof d === 'string' && d).map((d) => path.resolve(d)));
    return { ok: true };
  });
  ipcMain.handle('runs:save', (_e, { run } = {}) => {
    try { return pipelines.saveRun(run); } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('runs:remove', (_e, { id } = {}) => pipelines.removeRun(id));
  // A pipeline stage's mode, model and CLI, set on its chat before the first
  // message. The composer's own pickers also change what new chats start on;
  // a stage must not, so this only writes the chat's own preferences.
  ipcMain.handle('agent:prefs', (_e, { chat, mode, model, provider: runs, effort, teammate, cliDefault } = {}) => {
    if (typeof chat !== 'string' || !chat) return { error: 'no chat' };
    if (isMode(mode)) chatPrefs.setMode(chat, mode);
    if (typeof model === 'string' && model) chatPrefs.setModel(chat, model);
    // A teammate on Default runs on whatever its CLI picks. An empty model is
    // a real choice in chat-prefs, so it beats the composer's last pick that
    // modelFor would otherwise hand the session.
    else if (cliDefault === true) chatPrefs.setModel(chat, '');
    if (isProviderId(runs)) chatPrefs.setProvider(chat, runs);
    // A teammate's level, which the composer's own picker would otherwise
    // set for every chat after it. Unknown levels are dropped, as there.
    if (typeof effort === 'string' && (!effort || EFFORT.includes(effort))) chatPrefs.setEffort(chat, effort);
    if (teammate === null || (typeof teammate === 'string' && teammates.get(teammate))) chatPrefs.setTeammate(chat, teammate);
    return { ok: true };
  });
  // The team. Every change goes out whole on teammates:changed, so the rail
  // and the editor never have to merge.
  // Each with `workProjects`, its projects with its own folder when that is a
  // repo, which the window needs for the ACP agents' first-message notes.
  const withWork = (list) => list.map((t) => ({ ...t, workProjects: projectsOf(t) }));
  teammates.on('changed', (list) => {
    if (win && !win.isDestroyed()) win.webContents.send('teammates:changed', withWork(list));
    phoneTeam?.dirty();
  });
  // Whether an open folder is a teammate's own is read off this list, so a
  // teammate removed or moved to another folder can turn one back into a
  // project; the lists hear about it the way they hear about an open.
  teammates.on('changed', () => announce());
  const refused = (e) => (e instanceof Refusal ? { error: e.message, fields: e.fields } : { error: e.message });
  ipcMain.handle('teammates:list', () => withWork(teammates.list()));
  ipcMain.handle('teammates:create', (_e, { teammate } = {}) => {
    try { return { teammate: teammates.create(teammate) }; } catch (e) { return refused(e); }
  });
  ipcMain.handle('teammates:update', (_e, { id, teammate } = {}) => {
    try {
      const had = !!teammates.get(id)?.computer;
      const saved = teammates.update(id, teammate);
      // Its chats' sessions were offered the pane or the computer when they
      // started, so each starts fresh at its next message with the other.
      if (!!saved?.computer !== had) for (const chat of chatPrefs.chatsOf(id)) sessionSize.freshNow(chat, 'computer');
      return { teammate: saved };
    } catch (e) { return refused(e); }
  });
  // Its chats stay where they are on disk and in their folders; only the tag
  // that drew them under the teammate goes.
  ipcMain.handle('teammates:remove', (_e, { id } = {}) => {
    const ok = teammates.remove(id);
    if (ok) chatTeammates.forgetTeammate(id);
    // Its project chats stay as plain project chats; its open cards expire
    // and its queued work leaves the queue (phase 6c).
    if (ok) {
      chatDelegations.forgetTeammate(id);
      actions.forgetTeammate(id);
      delegations.forgetTeammate(id);
    }
    // A teammate that is gone has no computer to keep going, in whatever
    // state it is: a build or a start under way is cancelled too (settle).
    // Its home stays unless the window asked for it to go (computers:remove).
    if (ok) computers.settle().catch(() => {});
    // Its routines go with it; the delete dialog said how many.
    const routinesGone = ok ? routines.removeTeammate(id) : 0;
    // Its notes go too: they were its alone, kept in Conn's folder. The
    // skills it made go from the library (the owner's decision 3 of phase
    // 6), and it is taken off every skill it was only given. The dialog said
    // how many.
    const memoriesGone = ok ? memory.forgetAll(id).forgotten : 0;
    const skillsGone = ok ? library.removeTeammate(id) : 0;
    // And the copy Conn kept of its chats (phase 5b); the dialog said how many.
    const history = ok ? mirror.wipe(id) : { chats: 0, bytes: 0 };
    // What is left of its folder in the data dir (phase 5's skills backup).
    if (ok && /^tm_[a-z0-9]{6,32}$/.test(id)) try { fs.rmSync(path.join(projects.DIR, 'teammates', id), { recursive: true, force: true }); } catch {}
    return { ok, routines: routinesGone, memories: memoriesGone, skills: skillsGone, history: { chats: history.chats || 0, bytes: history.bytes || 0 } };
  });

  /* Each teammate's computer. Every change of state goes out on
     computers:status, so the panel, the Screen tab, the rail's avatars and
     the editor all follow one source; computers:computer is the same for
     Settings, by computer rather than by teammate. */
  computers.on('status', (st) => send('computers:status', st));
  computers.on('computer', (st) => send('computers:computer', st));
  computers.on('library', ({ id }) => send('computers:library', { id }));
  // An image build, for Update computer in Settings: its latest line, or null
  // once it is over.
  computers.on('build', (b) => send('computers:build', b));
  // Computer switched off, or a teammate gone: what nobody may use stops.
  teammates.on('changed', () => { computers.settle().catch(() => {}); });
  const mate = (id) => (typeof id === 'string' && teammates.get(id)) || null;
  const COMPUTER_KEY = /^(shared|tm_[a-z0-9]{6,32})$/;
  const failed = (e) => ({ error: plainComputerError(e) });
  ipcMain.handle('computers:available', async () => computers.availability({ fresh: true }));
  ipcMain.handle('computers:status', async (_e, { id } = {}) => {
    if (!mate(id)) return { id, state: 'absent' };
    try { return await computers.refresh(id); } catch (e) { return { id, state: 'error', reason: plainComputerError(e) }; }
  });
  ipcMain.handle('computers:start', async (_e, { id } = {}) => {
    if (!mate(id)) return { error: 'That teammate is no longer on your team.' };
    try { return await computers.start(id); } catch (e) { return failed(e); }
  });
  // Stop, remove and size take only an id of the shape main makes, so the
  // window can never name some other container or volume.
  ipcMain.handle('computers:stop', async (_e, { id } = {}) => {
    if (!mate(id)) return { error: 'That teammate is no longer on your team.' };
    try { return await computers.stop(id); } catch (e) { return failed(e); }
  });
  ipcMain.handle('computers:restart', async (_e, { id } = {}) => {
    if (!mate(id)) return { error: 'That teammate is no longer on your team.' };
    try { return await computers.restart(id); } catch (e) { return failed(e); }
  });
  // The container, and with `volume` its home too. Asked by the delete
  // dialog, which shows the home's size first. The teammate may already be
  // gone by then, so only the id's shape is checked.
  ipcMain.handle('computers:remove', async (_e, { id, volume = false } = {}) => {
    if (typeof id !== 'string' || !/^tm_[a-z0-9]{6,32}$/.test(id)) return { error: 'not a teammate id' };
    try { return await computers.remove(id, { volume: volume === true }); } catch (e) { return failed(e); }
  });
  ipcMain.handle('computers:size', async (_e, { id } = {}) => {
    if (typeof id !== 'string' || !/^tm_[a-z0-9]{6,32}$/.test(id)) return null;
    return computers.volumeSize(id).catch(() => null);
  });
  ipcMain.handle('computers:connectInfo', (_e, { id } = {}) => (mate(id) ? computers.connectInfo(id) : null));
  /* A window showing a computer counts as use, so it is not put to sleep
     under someone watching. Counted per window: a window that reloads or
     closes takes its count with it, so a reload never leaves a computer
     awake for good. */
  const watching = new Set();
  ipcMain.handle('computers:viewer', (e, { id, on } = {}) => {
    if (!mate(id)) return 0;
    const wc = e.sender;
    const holder = `wc:${wc.id}`;
    if (!watching.has(holder)) {
      watching.add(holder);
      const drop = () => { watching.delete(holder); computers.dropHolder(holder); };
      wc.once('destroyed', drop);
      wc.on('did-start-navigation', (_ev, _url, inPage, mainFrame) => { if (mainFrame && !inPage) computers.dropHolder(holder); });
    }
    return computers.viewer(id, !!on, holder);
  });
  // Take control and Hand back. While the person has it, the agent's input
  // and commands are refused without touching the screen, and whatever was
  // under way in there when they took it is ended.
  ipcMain.handle('computers:control', async (_e, { id, on } = {}) => ({ control: mate(id) ? await computers.setControl(id, !!on) : false }));
  // The panel's picture: a small JPEG, at most every few seconds.
  ipcMain.handle('computers:thumb', async (_e, { id } = {}) => (mate(id) ? computers.thumb(id) : null));
  // Whether a folder may be shared with a computer, for the editor's inline
  // error. Main judges it again right before every start.
  ipcMain.handle('computers:checkFolder', (_e, { dir } = {}) => {
    if (typeof dir !== 'string' || !dir) return { problem: null };
    const { problem } = mountProblem(dir);
    return { problem: problem || null };
  });

  // A teammate's Library: its screenshots and the files in its Downloads.
  const libraryItem = (item) => (item && typeof item === 'object' && ['screenshot', 'download'].includes(item.kind) && typeof item.name === 'string'
    ? { kind: item.kind, name: item.name } : null);
  ipcMain.handle('computers:library', async (_e, { id } = {}) => {
    if (!mate(id)) return [];
    try { return (await computers.library(id)).map(({ path: _p, ...rest }) => rest); } catch { return []; }
  });
  // A screenshot as a picture the window may show: a data URL, small for
  // the grid or whole for the preview. Downloads have no picture.
  ipcMain.handle('computers:libraryImage', async (_e, { id, item, size } = {}) => {
    const it = libraryItem(item);
    if (!mate(id) || it?.kind !== 'screenshot') return null;
    try {
      const file = await computers.libraryFile(id, it);
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) return null;
      return size === 'full' ? img.toDataURL() : `data:image/jpeg;base64,${img.resize({ width: 360, quality: 'good' }).toJPEG(72).toString('base64')}`;
    } catch { return null; }
  });
  ipcMain.handle('computers:libraryOpen', async (_e, { id, item, reveal = false } = {}) => {
    const it = libraryItem(item);
    if (!mate(id) || !it) return { error: 'not a library item' };
    try {
      const file = await computers.libraryFile(id, it);
      if (reveal) shell.showItemInFolder(file);
      else {
        const err = await shell.openPath(file);
        if (err) return { error: err };
      }
      return { ok: true };
    } catch (e) { return failed(e); }
  });
  ipcMain.handle('computers:libraryDelete', async (_e, { id, item } = {}) => {
    const it = libraryItem(item);
    if (!mate(id) || !it) return { error: 'not a library item' };
    try { await computers.deleteItem(id, it); send('computers:library', { id }); return { ok: true }; } catch (e) { return failed(e); }
  });

  // Settings' Computer section: every computer with a home, the image, the
  // mode, and what can be done to them.
  ipcMain.handle('computers:inventory', async () => {
    try { return await computers.inventory(); } catch (e) { return failed(e); }
  });
  // Switching between one shared computer and one each: what is up goes to
  // sleep so the next start is the new kind. The window asked first. No
  // home is deleted.
  ipcMain.handle('computers:setMode', async (_e, { mode } = {}) => {
    if (!COMPUTER_MODES.includes(mode)) return { error: 'not a computer mode' };
    if (computerSettings().mode === mode) return { mode, stopped: [] };
    const up = computers.all().filter((st) => ['running', 'starting', 'building'].includes(st.state)).map((st) => st.computer);
    computerMode = mode;
    send('settings:changed', settings.patch({ computers: { mode } }));
    await computers.switchMode().catch(() => []);
    return { mode, stopped: up };
  });
  // Update computer: the image built again, the homes kept. Computers that
  // are up keep running the old one until they next start.
  ipcMain.handle('computers:update', async () => {
    try { return { tag: await computers.update() }; } catch (e) { return failed(e); }
  });
  ipcMain.handle('computers:restartKey', async (_e, { key } = {}) => {
    if (typeof key !== 'string' || !COMPUTER_KEY.test(key)) return { error: 'not a computer' };
    try { return await computers.restartKey(key); } catch (e) { return failed(e); }
  });
  ipcMain.handle('computers:removeKey', async (_e, { key, volume = false } = {}) => {
    if (typeof key !== 'string' || !COMPUTER_KEY.test(key)) return { error: 'not a computer' };
    try { return await computers.removeKey(key, { volume: volume === true }); } catch (e) { return failed(e); }
  });
  // The folder a teammate works in, picked without opening it: the window
  // opens it once there is a chat to run there.
  // First-run setup's folder step: recent git work under home, offered in a click.
  ipcMain.handle('onboarding:recentRepos', () => recentRepos().catch(() => []));
  // A first teammate with no project gets a folder of its own under ~/Conn.
  ipcMain.handle('onboarding:ownFolder', (_e, { name } = {}) => {
    try { return { dir: ownFolder(name) }; } catch (e) { return { error: e.message }; }
  });
  ipcMain.handle('teammates:pickFolder', async (_e, { dir } = {}) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Folder for this teammate',
      buttonLabel: 'Choose',
      defaultPath: typeof dir === 'string' && path.isAbsolute(dir) ? dir : os.homedir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });
  // A chat started as a teammate, written against its first session once it
  // has one, and its latest reply when a turn ends, for the rail's preview.
  ipcMain.handle('teammates:tag', (_e, { session, teammate, reply, dir, at } = {}) => {
    try {
      if (!teammate) return { ok: chatTeammates.forget(session) };
      // A tag naming nobody would file the chat under a row that is not there.
      if (!teammates.get(teammate)) return { error: 'That teammate is no longer on your team.' };
      return { ok: !!chatTeammates.record(session, { teammate, reply, dir, at }) };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('agent:history', async () => ({
    // codex answers over a round trip rather than a readdir, so the projects
    // are asked about together instead of one after another.
    projects: await Promise.all([
      { dir: CHATS_DIR, name: 'Chats', folderless: true },
      ...openDirs().map((dir) => ({ dir, name: path.basename(dir) || dir, own: isOwnFolder(dir) })),
    ].map(async (p) => ({ ...p, sessions: await sessionsIn(p.dir) }))),
    running: liveSessions().map((a) => a.sessionId).filter(Boolean),
    // Which of those the person has marked done, so the rail can fold them away.
    completed: completed.all(),
    pinned: pinned.all(),
    pinnedProjects: pinned.allProjects(),
    teammateLatest: teammateLatest(),
  }));
  ipcMain.handle('agent:search', createAgentSearch({
    rows: () => (registry?.all() || []).filter((row) => row.hasHistory && row.has()),
    dirs: () => [CHATS_DIR, ...openDirs()],
    owners,
    fold: (hits) => foldHits(hits, { records: chatSegments.all(), hidden: hiddenSessions.all(), titleOf: (id) => chatTitles.get(id) || railTitles.get(id) }),
  }));
  // The sessions a switched chat is made of, written once the newest one has
  // an id. Ownership is learned here too, so a session the rail has not listed
  // yet still reads through the right agent.
  // The chat a session id belongs to, for a caller that holds only an id: a
  // Board card, a pipeline stage. A later session of a switched chat answers
  // with the chat's first one, so it is never opened as a chat of its own.
  ipcMain.handle('agent:segmentsOf', (_e, { id } = {}) => recordOf(chatSegments.all(), id));
  ipcMain.handle('agent:setSegments', (_e, { head, segments } = {}) => {
    try {
      if (!Array.isArray(segments) || segments[0]?.session !== head) throw new Error('the first segment must be the chat\'s own session');
      for (const s of segments) if (isProviderId(s.provider)) owners.set(s.session, s.provider);
      return { ok: !!chatSegments.set(head, segments) };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('agent:rename', (_e, { id, title } = {}) => {
    try {
      return { ok: true, title: chatTitles.set(id, title) };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('agent:pin', (_e, { id, pinned: on } = {}) => {
    try {
      return { ok: pinned.setPinned(id, on !== false) };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('agent:pinProject', (_e, { dir, pinned: on } = {}) => {
    try {
      return { ok: pinned.setProjectPinned(dir, on !== false) };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('agent:complete', (_e, { id, done } = {}) => {
    try {
      return { ok: completed.setCompleted(id, done !== false) };
    } catch (e) {
      return { error: e.message };
    }
  });
  // `whole` reads every message as stored, long texts and pictures included,
  // for a handoff, which copies them word for word; drawing a chat does not
  // need that and reads a lighter window.
  ipcMain.handle('agent:transcript', async (_e, { id, project, limit, end, provider: on, whole }) => {
    const dir = project && known(project) ? project : focusedCwd();
    const h = (isProviderId(on) && rowOf(on)?.history) || ownerOf(id);
    const t = await h.readSession(dir, id, whole === true ? { whole: true } : { limit, end });
    // Which agents ran, so a replayed chat draws their rows straight away. The
    // transcripts behind them are only read if someone opens one.
    return { ...t, subagents: h.listSubagents(dir, id) };
  });
  ipcMain.handle('agent:subagent', (_e, { session, agentId, project }) =>
    ownerOf(session).readSubagent(project && known(project) ? project : focusedCwd(), session, agentId));
  // Deleting a chat. A session still running would write its transcript
  // straight back after the unlink, so the process behind it goes first.
  ipcMain.handle('agent:deleteSession', async (_e, { id, project } = {}) => {
    // A switched chat is deleted whole: every session it ran on goes with it.
    const segs = chatSegments.get(id) || [];
    const ids = new Set([id, ...segs.map((s) => s.session)]);
    for (const [chat, a] of sessions) if (ids.has(a.sessionId)) stopChat(chat);
    // The transcript is what each mark was about, so they go with it. So does
    // the board binding; the board itself goes once nothing names it.
    const forgetMarks = (session) => {
      owners.delete(session);
      completed.forget(session);
      pinned.forget(session);
      chatTitles.forget(session);
      canvasIds.forget(session);
      chatTeammates.forget(session);
      // Phase 6c: its cards can no longer be answered, its work not continued.
      chatDelegations.forget(session);
      actions.forgetChat(null, session);
      delegations.forgetChat(null, session);
    };
    try {
      const dir = project && known(project) ? project : focusedCwd();
      const board = canvasIds.get(id);
      const title = chatTitles.get(id) || railTitles.get(id) || null;
      const { removed, left } = await deleteChat({
        id,
        segments: segs.length ? segs : [{ session: id, provider: owners.get(id) }],
        remove: (session, p) => ((isProviderId(p) && rowOf(p)?.history) || ownerOf(session)).deleteSession(dir, session),
      });
      // Conn's own copy goes too (phase 5b), even when a CLI could not delete
      // its part: the person asked for the chat to go.
      recall.removeChat(id);
      // The row goes whatever happened. A part its agent would not delete
      // stays on disk, hidden, so it does not come back as a chat of its own;
      // the record of what the chat was goes, since it would only name
      // sessions that are gone or hidden.
      const agentOf = (session) => segs.find((x) => x.session === session)?.provider || owners.get(session) || null;
      const deleted = removed.map(agentOf);
      const kept = left.map((l) => ({ ...l, provider: l.provider || agentOf(l.session) }));
      removed.forEach(forgetMarks);
      // Hidden together, as the chat they were, so Show again gives back one
      // chat. The record itself goes: it would name sessions that are gone.
      hideParts({
        hidden: hiddenSessions, head: id, segments: segs, left: kept,
        meta: { project: dir, title, atOf: (session) => sessionAt.get(session) || null },
      });
      kept.forEach((l) => forgetMarks(l.session));
      chatSegments.forget(id);
      // A chat forked onto another model carries the board of the one it came
      // from, and that one is still there to draw on.
      const root = board && !Object.values(canvasIds.all()).includes(board) ? boardRoot(dir, board) : null;
      if (root) await canvas.trashBoard(root);
      return { ok: true, deleted, ...(kept.length && { left: kept.map(({ session, provider: p, error }) => ({ session, provider: p, error })) }) };
    } catch (e) {
      return { error: e.message };
    }
  });
  // --- teammates messaging each other (team-messages.js) ---
  // The window's answer to a message handed to it: in which chat's queue,
  // its session if it has one, how many wait ahead and whether a turn runs.
  ipcMain.on('team:taken', (_e, { id, ok, error, chat, session, ahead, busy } = {}) => {
    teamRelay.settle(id, ok
      ? { ok: true, chat: typeof chat === 'string' ? chat : null, session: typeof session === 'string' ? session : null, ahead: Number.isInteger(ahead) ? ahead : 0, busy: !!busy }
      : { error: typeof error === 'string' ? error : 'the window could not take it' });
  });
  ipcMain.on('team:turnEnded', (_e, { chat, id, text, failed, stopped, error } = {}) => {
    if (typeof chat !== 'string' || typeof id !== 'string') return;
    teamMessages.turnEnded({
      chat, id, text: typeof text === 'string' ? text.slice(0, 64000) : '', failed: !!failed, stopped: !!stopped, error: typeof error === 'string' ? error.slice(0, 2000) : '',
    });
  });
  ipcMain.on('team:removed', (_e, { id } = {}) => { if (typeof id === 'string') teamMessages.removed(id); });
  ipcMain.handle('team:carryOn', (_e, { id, go } = {}) => teamMessages.carryOn(id, go !== false));
  // Stop teammate messages takes queued project work out too, and turns
  // project work off, since a runaway team is the case it is for (phase 6c).
  ipcMain.handle('team:stopAll', () => {
    const res = teamMessages.stopAll();
    const work = delegations.stopQueued();
    send('settings:changed', settings.patch({ work: { on: false } }));
    return { ...res, work };
  });

  // --- the messenger (actions.js, delegations.js, phase 6c) ---
  ipcMain.handle('actions:list', (_e, filter = {}) => actions.list({
    teammate: typeof filter?.teammate === 'string' ? filter.teammate : null,
    state: typeof filter?.state === 'string' ? filter.state : null,
    chat: typeof filter?.chat === 'string' ? filter.chat : null,
  }));
  ipcMain.handle('actions:answer', (_e, { id, labels, other, dismissed, by } = {}) => actions.answer(String(id || ''), {
    labels: Array.isArray(labels) ? labels.filter((l) => typeof l === 'string') : [],
    other: typeof other === 'string' ? other : '',
    dismissed: !!dismissed,
    by: ['chat', 'home'].includes(by) ? by : 'chat',
  }));
  ipcMain.handle('actions:refresh', () => { actions.refresh(); return { ok: true }; });
  ipcMain.on('action:taken', (_e, { id, ok, error, chat } = {}) => {
    actionRelay.settle(id, ok ? { ok: true, chat: typeof chat === 'string' ? chat : null } : { error: typeof error === 'string' ? error : 'the window could not take it' });
  });
  ipcMain.on('work:taken', (_e, { id, ok, error, chat, session, ahead, busy } = {}) => {
    workRelay.settle(id, ok
      ? { ok: true, chat: typeof chat === 'string' ? chat : null, session: typeof session === 'string' ? session : null, ahead: Number.isInteger(ahead) ? ahead : 0, busy: !!busy }
      : { error: typeof error === 'string' ? error : 'the window could not take the work' });
  });
  ipcMain.handle('work:list', (_e, { teammate } = {}) => delegations.list({ teammate: typeof teammate === 'string' ? teammate : null }));
  ipcMain.handle('work:stop', (_e, { id } = {}) => delegations.personStop(String(id || '')));
  ipcMain.handle('work:tags', () => chatDelegations.all());
  ipcMain.handle('team:ledger', () => teamMessages.ledger());

  // --- memory (memory.js, memory-review.js) ---
  const person = { kind: 'person' };
  ipcMain.handle('memory:entries', (_e, { teammate } = {}) => memory.entries(teammate));
  ipcMain.handle('memory:counts', () => ({ memories: memory.counts() }));
  ipcMain.handle('memory:add', (_e, { teammate, text } = {}) => {
    const res = memory.add({ teammate, text, source: person });
    if (res.memory) memory.changed(teammate, [res.memory.id]);
    return res;
  });
  ipcMain.handle('memory:update', (_e, { id, text } = {}) => {
    const res = memory.update(id, { text }, person);
    if (res.memory) memory.changed(res.memory.teammate, [id]);
    return res;
  });
  ipcMain.handle('memory:remove', (_e, { id } = {}) => {
    const res = memory.remove(id, person);
    if (res.ok) memory.changed(res.memory.teammate, [id]);
    return res;
  });
  ipcMain.handle('memory:pin', (_e, { id, on } = {}) => {
    const res = memory.pin(id, on !== false);
    if (res.memory) memory.changed(res.memory.teammate, [id]);
    return res;
  });
  ipcMain.handle('memory:undo', (_e, { items } = {}) => memory.undo(Array.isArray(items) ? items.slice(0, 200) : []));
  ipcMain.handle('memory:forgetAll', (_e, { teammate } = {}) => memory.forgetAll(teammate));
  ipcMain.handle('memory:note', (_e, { teammate, prefix } = {}) => memory.note(teammate, { prefix: typeof prefix === 'string' ? prefix : '' }));
  // --- session size (context-watch.js, session-size.js, phase 5b) ---
  ipcMain.handle('session:state', (_e, { chat } = {}) => (typeof chat === 'string' ? sessionSize.state(chat) : null));
  ipcMain.handle('session:compact', (_e, { chat } = {}) => (typeof chat === 'string' ? sessionSize.compactNow(chat) : { ok: false }));
  ipcMain.handle('session:fresh', (_e, { chat } = {}) => (typeof chat === 'string' ? sessionSize.freshNow(chat) : { ok: false }));
  ipcMain.handle('session:manage', (_e, { chat, on } = {}) => (typeof chat === 'string' ? sessionSize.manage(chat, on !== false) : null));
  // A kept chat's rollover packet, for Continue in a new chat (section 1.5).
  ipcMain.handle('recall:packet', (_e, { teammate, head } = {}) => {
    if (typeof teammate !== 'string' || typeof head !== 'string' || !teammates.get(teammate)) return null;
    const built = rolloverPacket({ teammate, head, kept: true });
    return built ? { text: built.text, carried: built.carried, total: built.total, turns: built.turns } : null;
  });
  ipcMain.handle('memory:review', (_e, { chat, session } = {}) => reviewer.reviewNow(chat, { session: typeof session === 'string' ? session : null }));
  // Phase 5b: tiers (the person's move locks a note there), end dates, the
  // open-work list, and where the review stands.
  const announced = (res) => { if (res?.memory) memory.changed(res.memory.teammate, [res.memory.id]); return res; };
  ipcMain.handle('memory:tier', (_e, { id, tier } = {}) => announced(memory.setTier(id, tier === 'essential' ? 'essential' : 'searchable')));
  ipcMain.handle('memory:until', (_e, { id, until } = {}) => announced(memory.setUntil(id, typeof until === 'string' ? until : '')));
  ipcMain.handle('memory:restore', (_e, { id } = {}) => announced(memory.restore(id)));
  ipcMain.handle('memory:parts', (_e, { teammate, prefix } = {}) => {
    const mate = teammates.get(teammate);
    return memory.parts(teammate, { prefix: typeof prefix === 'string' ? prefix : '', recall: !!mate && recall.isOn(mate) });
  });
  ipcMain.handle('memory:work', (_e, { teammate, action, id, text } = {}) => {
    if (!action) return { work: memory.work(teammate) };
    if (!['add', 'done', 'drop', 'edit', 'reopen'].includes(action)) return { error: 'Unknown action.' };
    return memory.workDo(teammate, action, { id, text, source: person });
  });
  ipcMain.handle('memory:reviewState', (_e, { teammate } = {}) => ({
    behind: reviewer.behind(teammate),
    paused: reviewer.pausedOf(teammate),
    every: memory.settings().every,
  }));

  // --- recall (recall/, phase 5b) ---
  const mateById = (id) => (typeof id === 'string' ? teammates.get(id) : null);
  ipcMain.handle('recall:status', () => ({ ...recall.status(), claudeCleanup: claudeCleanup() }));
  ipcMain.handle('recall:search', async (_e, { teammate, query, limit } = {}) => {
    const mate = mateById(teammate);
    if (!mate) return { hits: [], notes: [], total: 0 };
    const res = await recall.search(mate, { query: typeof query === 'string' ? query : '', limit });
    return { hits: res.hits, notes: res.notes, total: res.total, indexing: res.indexing, keywordOnly: res.keywordOnly };
  });
  ipcMain.handle('recall:chats', (_e, { teammate, offset = 0, limit = 20 } = {}) => (mateById(teammate)
    ? recall.chatsPage(teammate, { offset: Math.max(0, Number(offset) || 0), limit: Math.min(200, Math.max(1, Number(limit) || 20)) })
    : { chats: [], total: 0, bytes: 0, since: 0 }));
  ipcMain.handle('recall:kept', (_e, { teammate, head } = {}) => (mateById(teammate) ? recall.kept(teammate, head) : { error: 'No such teammate.' }));
  ipcMain.handle('recall:wipe', (_e, { teammate } = {}) => (mateById(teammate) ? recall.wipe(teammate) : { ok: false }));
  ipcMain.handle('recall:rebuild', (_e, { teammate } = {}) => (mateById(teammate) ? recall.rebuild(teammate) : { ok: false }));
  ipcMain.handle('recall:reviewAll', (_e, { teammate, dry } = {}) => (mateById(teammate) ? reviewer.reviewAll(teammate, { dry: !!dry }) : { error: 'No such teammate.' }));
  ipcMain.handle('recall:download', () => recallEmbedder.warm(settings.get('recall').model).then(() => ({ ok: true }), (e) => ({ error: e.message })));
  ipcMain.handle('recall:pause', (_e, { paused } = {}) => {
    settings.patch({ recall: { ...settings.get('recall'), indexPaused: !!paused } });
    if (!paused) recall.kick(0);
    recall.publish();
    return recall.status();
  });
  ipcMain.handle('recall:usage', (_e, { days = 30 } = {}) => usageLedger().byTeammate({ days: Math.min(400, Math.max(1, Number(days) || 30)) }));
  // --- Conn skills (skills/library.js, phase 6) ---
  // Every handler answers plain data or { error }; the library says what
  // changed on skills:changed, so each list asks again rather than merging.
  const skillName = (n) => (typeof n === 'string' ? n.trim() : '');
  const failedSkill = (fn) => { try { return fn(); } catch (e) { return { error: e.message }; } };
  ipcMain.handle('skills:list', () => failedSkill(() => ({ skills: library.list(), proposals: library.proposals(), undone: library.undone(), counts: library.counts(), settings: library.settings() })));
  ipcMain.handle('skills:get', (_e, { name } = {}) => failedSkill(() => library.get(skillName(name))));
  ipcMain.handle('skills:file', (_e, { name, file } = {}) => failedSkill(() => library.readFile(skillName(name), file)));
  ipcMain.handle('skills:save', (_e, { skill, from, create, force } = {}) => failedSkill(() => library.save(skill || {}, { from: from || null, create: create === true, force: force === true })));
  ipcMain.handle('skills:rename', (_e, { from, to } = {}) => failedSkill(() => library.rename(skillName(from), skillName(to))));
  ipcMain.handle('skills:remove', (_e, { name } = {}) => failedSkill(() => library.remove(skillName(name))));
  ipcMain.handle('skills:undo', (_e, { name, version } = {}) => failedSkill(() => (Number.isInteger(version) ? library.undoSave(skillName(name), version) : library.undoRemove(skillName(name)))));
  ipcMain.handle('skills:enabled', (_e, { name, on } = {}) => failedSkill(() => library.setEnabled(skillName(name), on !== false)));
  ipcMain.handle('skills:assign', (_e, { name, assign } = {}) => failedSkill(() => library.assign(skillName(name), assign || {})));
  ipcMain.handle('skills:assignTeammate', (_e, { teammate, names } = {}) => failedSkill(() => library.assignTeammate(teammate, Array.isArray(names) ? names.slice(0, 400) : [])));
  ipcMain.handle('skills:makeMine', (_e, { name } = {}) => failedSkill(() => library.makeMine(skillName(name))));
  ipcMain.handle('skills:versions', (_e, { name, version } = {}) => failedSkill(() => (Number.isInteger(version)
    ? { text: library.version(skillName(name), version) }
    : library.versions(skillName(name)))));
  ipcMain.handle('skills:restore', (_e, { name, version } = {}) => failedSkill(() => library.restore(skillName(name), Number(version))));
  ipcMain.handle('skills:duplicate', (_e, { name } = {}) => failedSkill(() => library.duplicate(skillName(name))));
  ipcMain.handle('skills:export', async (_e, { name } = {}) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Export the skill into a folder',
      buttonLabel: 'Export here',
      defaultPath: os.homedir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    return failedSkill(() => library.exportTo(skillName(name), res.filePaths[0]));
  });
  // The import's review step reads what would come in; nothing is written
  // until skills:importApply. `pick` is 'folder' or 'file' to ask the person,
  // or a path (Copy to Conn hands the CLI skill's folder).
  ipcMain.handle('skills:importScan', async (_e, { pick, path: given } = {}) => {
    let source = typeof given === 'string' && path.isAbsolute(given) ? given : null;
    if (!source) {
      const res = await dialog.showOpenDialog(win, pick === 'file'
        ? { title: 'Import a SKILL.md', buttonLabel: 'Import', defaultPath: os.homedir(), properties: ['openFile'], filters: [{ name: 'Skill', extensions: ['md'] }] }
        : { title: 'Import a skill folder, or a folder of skills', buttonLabel: 'Import', defaultPath: os.homedir(), properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths[0]) return { canceled: true };
      source = res.filePaths[0];
    }
    return failedSkill(() => ({ source, ...skillImport.scan(source, { library }) }));
  });
  ipcMain.handle('skills:importApply', (_e, { choices } = {}) => failedSkill(() => skillImport.apply(Array.isArray(choices) ? choices.slice(0, 100) : [], { library })));
  // A file to copy into a skill from the editor's Add file…: only its path
  // comes back; the copy happens when the skill is saved.
  ipcMain.handle('skills:pickFile', async () => {
    const res = await dialog.showOpenDialog(win, { title: 'Add a file to the skill', buttonLabel: 'Add', defaultPath: os.homedir(), properties: ['openFile'] });
    if (res.canceled || !res.filePaths[0]) return null;
    try {
      const st = fs.statSync(res.filePaths[0]);
      return { path: res.filePaths[0], name: path.basename(res.filePaths[0]), size: st.size };
    } catch { return null; }
  });
  ipcMain.handle('skills:open', async (_e, { name, reveal } = {}) => {
    const s = library.get(skillName(name));
    if (!s) return { error: 'That skill is gone.' };
    const file = path.join(s.path, 'SKILL.md');
    if (reveal) { shell.showItemInFolder(file); return { ok: true }; }
    const err = await shell.openPath(file);
    return err ? { error: err } : { ok: true };
  });
  ipcMain.handle('skills:note', (_e, { teammate, prefix, native } = {}) => failedSkill(() => library.note(teammate, { prefix: typeof prefix === 'string' ? prefix : '', native: native === true })));
  ipcMain.handle('skills:usage', (_e, { name } = {}) => failedSkill(() => {
    const u = library.usage.of(skillName(name));
    return { count: u.count || 0, byTeammate: u.byTeammate || {}, recent: (u.recent || []).slice(-10).reverse() };
  }));
  ipcMain.handle('skills:given', (_e, { teammate } = {}) => failedSkill(() => library.givenTo(teammate)));
  ipcMain.handle('skills:proposals', (_e, filter = {}) => failedSkill(() => library.proposals({ chat: typeof filter?.chat === 'string' ? filter.chat : null, teammate: typeof filter?.teammate === 'string' ? filter.teammate : null })));
  ipcMain.handle('skills:decide', (_e, { id, action, edits } = {}) => failedSkill(() => library.decide(String(id || ''), action === 'save' ? 'save' : 'discard', edits && typeof edits === 'object' ? edits : null)));
  ipcMain.handle('skills:search', (_e, { query } = {}) => failedSkill(() => library.search(String(query || '').slice(0, 200))));

  // --- routines (routines.js) ---
  ipcMain.handle('routines:list', (_e, range = {}) => routines.list(range || {}));
  ipcMain.handle('routines:history', (_e, q = {}) => routines.history(q || {}));
  ipcMain.handle('routines:create', (_e, input = {}) => routines.create(input || {}, { by: 'person' }));
  ipcMain.handle('routines:update', (_e, { id, patch } = {}) => routines.update(id, patch || {}, { by: 'person' }));
  ipcMain.handle('routines:remove', (_e, { id } = {}) => routines.remove(id));
  ipcMain.handle('routines:runNow', (_e, { id } = {}) => routines.runNow(id));
  ipcMain.handle('routines:skip', (_e, { id, at, undo } = {}) => routines.skip(id, Number(at), !!undo));
  ipcMain.handle('routines:pause', (_e, { on } = {}) => routines.pause(on));
  ipcMain.handle('routines:counts', () => routines.counts());
  // The window's answer to a run handed to it: in which chat, and whether it
  // waits behind something there.
  ipcMain.on('routines:taken', (_e, { id, ok, error, chat, session, ahead, busy, replaced } = {}) => {
    routineRelay.settle(id, ok
      ? { ok: true, chat: typeof chat === 'string' ? chat : null, session: typeof session === 'string' ? session : null, ahead: Number.isInteger(ahead) ? ahead : 0, busy: !!busy, replaced: !!replaced }
      : { error: typeof error === 'string' ? error : 'the window could not take the run' });
  });
  ipcMain.on('routines:replied', (_e, { run, text } = {}) => {
    if (typeof run === 'string' && typeof text === 'string') routines.replied(run, text.slice(0, routineRules.LIMITS.reply));
  });
  ipcMain.on('routines:unqueued', (_e, { run, why } = {}) => { if (typeof run === 'string') routines.unqueued(run, typeof why === 'string' ? why : ''); });

  // The window's answer to a phone message handed to it: in the chat, or why not.
  ipcMain.on('agent:phoneTurnTaken', (_e, { id, ok, error } = {}) => {
    phoneRelay.settle(id, { ok: !!ok, error });
  });
  // The sessions each open chat ran on, current one included, as the window
  // has them, for conn_thread_read. Replaced whole on every change.
  ipcMain.on('agent:threadSegments', (_e, { list } = {}) => {
    threadSegments.clear();
    for (const t of Array.isArray(list) ? list : []) {
      const segs = (t?.segments || []).filter((s) => isProviderId(s?.provider) && typeof s?.session === 'string' && s.session);
      if (typeof t?.key === 'string' && segs.length) threadSegments.set(t.key, segs.map(({ provider: p, session, cut }) => ({ provider: p, session, ...(Number.isInteger(cut) && { cut }) })));
    }
  });
  ipcMain.on('agent:pendingHandoffs', (_e, { list } = {}) => {
    pendingHandoffs.clear();
    for (const p of Array.isArray(list) ? list : []) {
      if (typeof p?.head === 'string' && typeof p?.key === 'string') pendingHandoffs.set(p.head, p.key);
    }
  });
  // Settings › Hidden chats: what a delete left on disk, to show again or to
  // try deleting again once its agent can.
  ipcMain.handle('agent:hidden', () => hiddenSessions.list());
  // Every hidden part of the chat comes back, joined again into one chat.
  ipcMain.handle('agent:unhide', (_e, { session } = {}) => showAgain({ hidden: hiddenSessions, records: chatSegments, titles: chatTitles, session }));
  // Each hidden part of the chat is asked once more; what still will not go
  // stays hidden, as what is left of that chat.
  ipcMain.handle('agent:deleteHidden', async (_e, { session } = {}) => {
    const parts = hiddenSessions.group(session);
    if (!parts.length) return { error: 'That chat is not hidden.' };
    const removed = [];
    let error = null;
    for (const part of parts) {
      const p = part.provider || owners.get(part.session);
      const dir = part.project || focusedCwd();
      try {
        await ((isProviderId(p) && rowOf(p)?.history) || ownerOf(part.session)).deleteSession(dir, part.session);
        removed.push(part.session);
        owners.delete(part.session);
      } catch (e) {
        error = error || e.message;
      }
    }
    const { left } = afterRetry({ hidden: hiddenSessions, session, removed });
    return left.length ? { error } : { ok: true };
  });
  ipcMain.on('agent:active', (_e, { chat, session } = {}) => {
    activeChat = { chat: chat || 'main', session: session || null };
  });
  ipcMain.handle('agent:resume', async (_e, { chat, id, project }) => {
    const a = await ensureAgent({ chat, resume: id, project });
    return { ok: true, sessionId: a.sessionId || id };
  });
  ipcMain.on('agent:decide', (_e, { chat, id, decision, input }) => {
    deliverDecision({ chat, id, decision, input });
  });
  ipcMain.on('agent:notify', (_e, { chat, title, body }) => notifyMain(title, body, { chat }));
  ipcMain.handle('agent:info', (_e, { chat } = {}) => {
    const a = sessions.get(chat);
    const cwd = cwdOfChat(chat);
    return {
      cwd,
      chosen: open.get(cwd)?.chosen ?? true,
      running: !!(a && !a.closed),
      sessionId: a?.sessionId || null,
      mode: a?.mode || chatPrefs.modeOf(chat, chosenMode),
    };
  });

  // --- project files ---
  // The tree reads on demand: one folder per call, and a watch on each folder
  // that is open so the agent writing a file redraws the row rather than
  // leaving a stale one until someone hits refresh.
  // `project` on these is the tree the pane is drawing. It is normally the
  // focused one, and it is sent rather than assumed because a reply that raced
  // a project switch would otherwise fill one project's tree with another's
  // folders.
  const treeCwd = (dir) => (dir && open.has(dir) ? dir : focusedCwd());
  ipcMain.handle('files:list', (_e, { path: rel, project } = {}) => files.list(treeCwd(project), rel || ''));
  ipcMain.handle('files:read', (_e, { path: rel, project } = {}) => files.read(treeCwd(project), rel || ''));
  ipcMain.handle('files:search', (_e, { query, project } = {}) => files.search(treeCwd(project), query));
  ipcMain.on('files:watch', (_e, { dirs, project } = {}) => {
    // Which tree the change landed in. Every project has a src/, so the folder
    // on its own no longer says whose it is.
    if (!fileWatcher) fileWatcher = new files.Watcher((dir, root) => send('files:changed', { dir, root }));
    fileWatcher.sync(treeCwd(project), dirs);
  });
  ipcMain.handle('files:reveal', (_e, { path: rel } = {}) => {
    const abs = files.within(focusedCwd(), rel);
    if (!abs) return { error: 'that path is outside the project folder' };
    shell.showItemInFolder(abs);
    return { ok: true };
  });
  ipcMain.handle('files:openExternal', async (_e, { path: rel } = {}) => {
    const abs = files.within(focusedCwd(), rel);
    if (!abs) return { error: 'that path is outside the project folder' };
    const err = await shell.openPath(abs);
    return err ? { error: err } : { ok: true };
  });
  // Anything else the renderer names, file: above all, stays inside the app.
  // The state of each PR the chat overview lists, read through gh.
  ipcMain.handle('prs:states', (_e, { prs } = {}) => prState.states(prs));
  ipcMain.handle('links:openExternal', async (_e, { url } = {}) => {
    const protocol = URL.canParse(url) ? new URL(url).protocol : '';
    if (!['http:', 'https:', 'mailto:'].includes(protocol)) return { error: 'only web and mail links open outside Conn' };
    await shell.openExternal(url);
    return { ok: true };
  });
  ipcMain.handle('files:absolute', (_e, { path: rel } = {}) => {
    const abs = files.within(focusedCwd(), rel);
    return abs ? { path: abs } : { error: 'that path is outside the project folder' };
  });

  // --- design canvas ---
  // An export lands wherever the person picks. The name is only a suggestion
  // for the dialog, so it is cut to a bare file name before it gets there.
  ipcMain.handle('canvas:save', async (_e, { name, text, project } = {}) => {
    const file = path.basename(String(name || 'design.html'));
    const ext = path.extname(file).slice(1);
    const res = await dialog.showSaveDialog(win, {
      title: 'Export design',
      defaultPath: path.join(known(project) ? project : focusedCwd(), file),
      filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    try {
      await fs.promises.writeFile(res.filePath, String(text ?? ''));
      return { path: res.filePath };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('chat:export', async (_e, { id, project, title, lastText, segments } = {}) => {
    const dir = project && known(project) ? project : focusedCwd();
    // A switched chat exports whole: every session it ran on, in order.
    const segs = persistable(segments);
    try {
      return await exportChat({
        title,
        project: dir,
        lastText,
        dropsCommands: ((segs ? segs.at(-1).provider : owners.get(id)) || provider) === 'claude',
        landsWithin: LANDS_WITHIN,
        instructionsIn: acpMessage(segs ? null : (owners.get(id) || provider)),
        proposalState: (pid) => library.proposals().find((p) => p.id === pid) || null,
        read: segs
          ? async () => ({ messages: await readStitched(dir, segs) })
          : () => ownerOf(id).readSession(dir, id, { whole: true }),
        pick: async (name) => {
          const res = await dialog.showSaveDialog(win, {
            title: 'Export chat',
            defaultPath: path.join(dir, name),
            filters: [{ name: 'MARKDOWN', extensions: ['md'] }],
          });
          return res.canceled ? null : res.filePath || null;
        },
      });
    } catch (e) {
      return { error: e.message };
    }
  });
  // Every board call names the chat's folder and its board id, and gets the
  // same refusal when they do not add up to a board this window may reach.
  const onBoard = (fn) => (_e, { project, canvas: id, ...rest } = {}) => {
    const root = boardRoot(project, id);
    return root ? fn(root, rest, project) : { error: 'that board is not one this window can reach' };
  };
  ipcMain.handle('canvas:frames', onBoard((root) => canvas.list(root)));
  ipcMain.handle('canvas:frame', onBoard((root, { file }) => canvas.read(root, file)));
  ipcMain.handle('canvas:patch', onBoard((root, { file, geometry }) => canvas.patch(root, file, geometry)));
  ipcMain.handle('canvas:duplicate', onBoard((root, { file, at }) => canvas.duplicate(root, file, at)));
  ipcMain.handle('canvas:trash', onBoard((root, { files: list }) => canvas.trash(root, list)));
  ipcMain.handle('canvas:adopt', onBoard((root, _args, project) => canvas.adopt(legacyRoot(project), root)));
  // Written on every session start, so it only touches the file when the pair
  // is new or changed.
  ipcMain.handle('canvas:bind', (_e, { session, canvas: id } = {}) => {
    try {
      if (canvasIds.get(session) !== id) canvasIds.set(session, id);
      return { ok: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  // --- uncommitted changes ---
  // The list is cheap enough to ask for on a timer while the pane is showing;
  // the patch for one file is only fetched when that file is opened.
  ipcMain.handle('changes:list', (_e, { project, since } = {}) => diff.status(treeCwd(project), { since }));
  ipcMain.handle('changes:patch', (_e, { path: rel, context, project, since } = {}) =>
    diff.patch(treeCwd(project), rel, { context, since }));

  // --- editors ---
  // What is installed, and handing the project folder to one of them.
  ipcMain.handle('editors:list', (_e, { fresh } = {}) => editors.detect({ fresh: !!fresh }));
  ipcMain.handle('editors:open', (_e, { id } = {}) => editors.open(id, focusedCwd()));

  // --- browser panes ---
  // The box belongs to the window and holds one preview at a time. Which one is
  // the shell's to say: it owns the tab strip and knows which tab is active in
  // the folder on screen.
  // A tab in the popout is sized by the popout, and no menu in the main window
  // is over it.
  const inBox = () => (shownTab === poppedTab ? null : paneOf(shownTab, { create: false }));
  ipcMain.on('browser:bounds', (_e, b) => { lastBounds = b; inBox()?.setBounds(b); syncOverlays(); });
  ipcMain.on('composer:float', (_e, place) => composerFloat.place(place));
  ipcMain.on('composer:focus', () => composerFloat.focus());
  ipcMain.on('composer:close', (_e, name) => composerFloat.dispose(name));
  ipcMain.on('browser:visible', (_e, v) => {
    paneCovered = !v;
    inBox()?.setVisible(!paneCovered);
    syncOverlays();
  });
  ipcMain.on('browser:show', (_e, { tab, project, chat } = {}) => {
    shownTab = tab || null;
    // The cover was of the page that was in the box when the menu opened, so
    // another preview arriving retires it. This is also the way back from a
    // cover nobody lifted, which a menu unmounted while open would leave up.
    paneCovered = false;
    // A tab the shell knows about and main has never made a page for: opening
    // the column on a fresh preview tab is the ordinary way here.
    if (shownTab) {
      paneOf(shownTab, { project: owner(project), chat });
      if (chat) panes.get(shownTab).chat = chat;
      popTo(shownTab);
    }
    applyShown();
  });
  ipcMain.on('browser:closeTab', (_e, { tab } = {}) => { if (tab) dropPane(tab); });
  ipcMain.handle('browser:action', async (_e, { action, arg, tab, project }) => {
    // Needs no page, and must not make one just to ask.
    if (action === 'suggest') {
      const { searchEngine, searchSuggestions: on } = settings.get('browser');
      return on ? searchSuggestions(arg, searchEngine) : [];
    }
    // The import dialog's reads: profile names and host names, no values and
    // no keyring.
    if (action === 'chromeProfiles') return process.platform === 'linux' ? chromeCookies.listProfiles() : [];
    if (action === 'chromeSites') {
      try { return { sites: chromeCookies.listSites(arg || {}) }; } catch (e) { return { error: e.message }; }
    }
    // Every open tab onto the store Keep cookies now names.
    if (action === 'rehomeAll') {
      const mode = cookieMode();
      await Promise.all([...panes.values()].map((rec) => rec.pane.rehome(mode).catch(() => {})));
      return { ok: true, mode };
    }
    // No tab named means the one in the box, and failing that the focused
    // folder's, which is what a bare `conn go` from a shell means.
    const pane = tab
      ? paneOf(tab, { project: owner(project, tab) })
      : (paneOf(shownTab, { create: false }) || previewOf(focused).pane);
    if (!pane) return { error: 'no pane' };
    // Reads answer from a discarded tab's memory; anything else needs the page.
    if (!PANE_READS.has(action)) await pane.revive();
    // The person's own load takes the keyboard to the page, as in any browser.
    if (PERSON_LOADS.has(action)) pane.byPerson = true;
    if (action === 'setViewport') pane.viewportBy = null;
    switch (action) {
      case 'navigate': return pane.navigate(arg);
      case 'back': return pane.back();
      case 'forward': return pane.forward();
      case 'reload': return pane.reload();
      case 'hardReload': return pane.hardReload();
      case 'clearData': return pane.clearData(arg);
      // The person picked the profile and sites in the import dialog, which
      // told them the keyring may be asked; that pick is the consent.
      case 'importCookies':
        try {
          const { cookies, skipped, note } = await chromeCookies.readCookies(arg || {});
          const res = await pane.importCookies(cookies);
          return { ...res, skipped: skipped + res.failed, note };
        } catch (e) { return { error: e.message }; }
      case 'openHtml': {
        const res = await dialog.showOpenDialog(popout && !popout.isDestroyed() ? popout : win, {
          title: 'Open HTML file',
          buttonLabel: 'Open',
          properties: ['openFile'],
          filters: [{ name: 'HTML', extensions: ['html', 'htm'] }, { name: 'All files', extensions: ['*'] }],
        });
        if (res.canceled || !res.filePaths[0]) return { canceled: true };
        try { return await pane.navigate(await htmlServer.urlFor(res.filePaths[0])); }
        catch (e) { return { error: e.message }; }
      }
      case 'stop': return pane.stop();
      case 'allowCertificate':
        try { return await pane.allowCertificate(arg); }
        catch (e) { return { error: e.message }; }
      case 'devtools': return pane.toggleDevTools(settings.get('browser').devtoolsDetached);
      case 'detach': return detachBrowser([...panes].find(([, r]) => r.pane === pane)?.[0]);
      case 'attach': return attachBrowser();
      case 'state': return pane.state();
      case 'console': return pane.consoleLog({ limit: 200 });
      case 'network': return pane.networkLog({ limit: 100 });
      case 'screenshot': return pane.screenshot(arg || {});
      case 'record': return pane.record(arg || {}, { library: true });
      case 'still': return pane.still();
      case 'setViewport': return arg ? pane.setViewport(arg.width, arg.height, arg) : pane.clearViewport();
      case 'openExternal': return shell.openExternal(pane.state().url);
      case 'pick': return pane.pick();
      case 'cancelPick': return pane.cancelPick();
      // Where the pane actually sits. capturePage() photographs the window's
      // own web contents and leaves the pane out of the picture entirely, so
      // this is the only way to tell a parked pane from a visible one.
      case 'bounds': return pane.discarded ? { x: 0, y: 0, width: 0, height: 0, discarded: true } : pane.view.getBounds();
      case 'normalize':
        try { return normalizeUrl(arg, { engine: settings.get('browser').searchEngine }); }
        catch (e) { return { error: e.message }; }
      default: return { error: 'unknown action ' + action };
    }
  });
}

app.whenReady().then(async () => {
  // A bare launch while a background Conn runs shows that one and stops here.
  if (await background.handoff({ lockFile: path.join(projects.DIR, ROUTINES_LOCK), isAlive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } } })) {
    app.exit(0);
    return;
  }
  refreshMenu();
  // Cheap: reads a cached JSON file, then runs `claude --version` in the
  // background if that file is stale. Nothing long-lived is started.
  // One `$SHELL -lic 'env'`, so the agent, its MCP servers and the model probe
  // see the directories and the credentials the user's own shell sees.
  // Finding claude reads this, so the model probe runs after it lands rather
  // than against the launcher's stunted PATH.
  registry = createRegistry({ cacheDir: app.getPath('userData'), settings, openrouterEnv: () => openrouter?.env() || {} });
  for (const row of registry.all()) chosenModels[row.id] = settings.get('agent')[row.modelKey] || null;
  if (chosenModels.claude === 'default') chosenModels.claude = null;
  shellEnv.ready().then(() => applyBinaries()).catch(() => {});
  // Containers a Conn that was killed left running, found by this Conn's own
  // owner label: nothing is in use yet, so every one of them is a leftover.
  // A moment after start, so it costs the window nothing.
  setTimeout(() => { computers.sweepOrphans().catch(() => {}); }, 5000).unref?.();
  for (const row of registry.all()) {
    row.catalog?.on?.('changed', (dir, listing) => {
      if (row.id === provider && dir === focusedCwd()) send('agent:catalog', listing);
    });
  }
  updates = new Updates();
  updates.on('changed', (snap) => send('updates:changed', snap));
  // Every idle CLI, so the picker has Cursor, Grok and OpenCode the first time it opens.
  // A missing binary is cheap: no spawn, just a write.
  for (const row of registry.all()) {
    if (row.id === provider) continue;
    row.driver.refresh()
      .then(() => { if (row.id === 'opencode') noteOpencodeSeen(); })
      .then(() => send('agent:driver', {
        ...activeDriver().current({ refresh: false }),
        provider, providers: providerStates(), models: allModels(), current: settleModel(),
      }))
      .catch(() => {});
  }
  driverReady = activeDriver().refresh()
    .then((d) => {
      if (provider === 'opencode') noteOpencodeSeen();
      send('agent:driver', { ...d, provider, providers: providerStates(), models: allModels(), current: settleModel() });
      return d;
    })
    .catch(() => null);
  if (open.get(focused)?.chosen) projects.remember(focused);
  projects.setOpenProjects(openDirs());
  const bridgeDev = !app.isPackaged;
  bridge = new Bridge({
    run: (tool, args, from, chat, opts) => runBridgeTool(tool, args, from, chat, opts),
    debug: bridgeDev,
    cwds: openDirs(),
    // `conn quit`: the whole way, background mode or not.
    quit: () => background.quit(),
    focusWindow: (cwd) => {
      if (cwd && open.has(path.resolve(cwd))) focusProject(cwd);
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
    board: {
      cards: () => board.cards(),
      // Another window's Board picked one of this window's chats. The window
      // comes forward and the renderer opens the chat, the same as a click on
      // its row in the rail.
      open: (card) => {
        if (!win || win.isDestroyed()) return { error: 'no window' };
        // Only a chat this window holds, or a saved one in a folder it has
        // open. A card can be a few seconds old, and a chat deleted since must
        // not come back as an empty one under a folder nobody opened.
        const key = typeof card?.key === 'string' ? card.key : null;
        const dir = typeof card?.project === 'string' && card.project ? path.resolve(card.project) : null;
        const held = !!key && chatProjects.has(key);
        const saved = typeof card?.session === 'string' && !!card.session && !!dir && known(dir);
        if (!held && !saved) return { error: 'That chat is not open in that window any more.' };
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        const text = (v, max = 500) => (typeof v === 'string' && v ? v.slice(0, max) : null);
        // A chat that changed agent comes with its sessions, so it opens whole
        // here even before this window's rail has listed it.
        const segments = cleanSegments(card?.segments);
        send('board:open', {
          key: text(card?.key, 200),
          session: text(card?.session, 200),
          project: text(card?.project),
          title: text(card?.title),
          ...(segments && { segments: segments.map(({ provider: p, session }) => ({ provider: p, session })) }),
        });
        return { ok: true };
      },
    },
    ...(bridgeDev ? {
      // The scheduler's clock, moved for a test (routines.js). Unpackaged
      // builds only, behind the debug token like every /debug route.
      clock: (q) => routines.clock(q),
      recall: async ({ wait, idle, chat }) => {
        if (idle && chat) return sessionSize.debugIdle(chat, Number(idle));
        if (wait) return recall.drain();
        return recall.status();
      },
      command: (name, open) => { send('app:command', { name, open }); return { ok: true, name, open }; },
      // Development aid: answer the oldest pending permission prompt. Scoped to
      // the caller's project when it named one, so answering in project B does
      // not accidentally approve something project A is waiting on.
      decide: (decision, cwd) => {
        const mine = cwd && open.has(path.resolve(cwd)) ? path.resolve(cwd) : null;
        const agent = liveSessions().find((a) =>
          a.pending.size && (!mine || a.cwd === mine));
        const id = agent && [...agent.pending.keys()][0];
        if (!id) return { error: 'nothing pending' };
        agent.decide(id, decision);
        send('agent:decided', { id, decision });
        return { ok: true, id, decision };
      },
      // `conn ask` typed in a shell. The terminal exports the project it was
      // opened in, so a question asked in project B lands in a B chat rather than
      // in whatever happens to be on screen.
      ask: async (text, cwd) => {
        const target = cwd && open.has(path.resolve(cwd)) ? path.resolve(cwd) : null;
        let { chat, session } = activeChat;
        if (target && cwdOfChat(chat) !== target) {
          chat = [...chatProjects].reverse().find(([, dir]) => dir === target)?.[0]
            || `ask:${path.basename(target)}`;
          session = sessions.get(chat)?.sessionId || null;
        }
        const a = await ensureAgent({ chat, resume: session, project: target || undefined });
        const forkAt = a.send(text);
        send('agent:echo', { text, chat, project: cwdOfChat(chat), ...(forkAt && { forkAt }) });
        return { ok: true, sessionId: a.sessionId, chat };
      },
      captureWindow: async () => {
        if (!win) return { error: 'no window' };
        const img = await win.webContents.capturePage();
        const dir = ensurePrivateDir('conn-shots');
        const file = path.join(dir, `window-${Date.now()}.png`);
        fs.writeFileSync(file, img.toPNG(), { mode: 0o600 });
        return { path: file, ...img.getSize() };
      },
    } : {}),
  });
  await bridge.start();
  mobileGate = await startMobileGate({
    onLink: () => send('phone:card', mobileGate.card()),
    focused: () => focused,
    knownProject: known,
    deliverTurn: phoneTurn,
    deliverDecision: (d) => deliverDecision({ ...d, from: 'phone' }),
    listChats: listChatsForPhone,
    listProjects: listProjectsForPhone,
    readTranscript: transcriptForPhone,
    teamSnapshot: () => phoneTeam.snapshot(),
    answerCard: answerForPhone,
    runRoutine: (id) => {
      const res = routines.runNow(id);
      return res.error ? res : { run: res.run };
    },
    dismissNeed: (id) => phoneTeam.dismiss(id),
    listConversations: conversationsForPhone,
    listModels: () => ({
      models: allModels().map((m) => ({ value: m.value, name: m.displayName || m.value, provider: m.provider })),
      modes: ['plan', 'ask', 'auto'],
    }),
    projectFacts: factsForPhone,
  });
  phoneTeam.onPush(() => mobileGate.pushTeam());
  registerIpc();
  await createWindow();
  console.log(`[conn] bridge listening on ${bridge.url}`);
  // The scheduler, once there is a window to hand runs to. A sleep is
  // recorded so runs it swallowed are said to be missed for that reason, and
  // waking up looks at once.
  routines.begin();
  // Recall (phase 5b): a phase 5 memories.json is migrated once, then the
  // lock is tried, and its holder reads older chats into the mirror and
  // indexes.
  memory.migrateNow();
  // Conn skills (phase 6): phase 5's teammate skills move into the library,
  // and the uses recorded in the mirror are counted, once.
  try { library.snapshot(); } catch (e) { console.log(`[conn] skills: the library could not be read (${e.message})`); }
  recall.start();
  background.syncLogin();
  powerMonitor.on('suspend', () => routines.suspend());
  powerMonitor.on('resume', () => routines.resume());
  powerMonitor.on('unlock-screen', () => routines.tick());
  if (bridge.debugToken) {
    console.log(`[conn] debug token for /debug/*: ${bridge.debugToken}`);
  }

  // A window can stay open for days, and a release that lands meanwhile should
  // reach it without a relaunch. check() already tells the window.
  const checkIfWanted = () => {
    if (settings.get('startup').checkUpdates) updates.check().catch(() => {});
  };
  checkIfWanted();
  setInterval(checkIfWanted, UPDATE_CHECK_EVERY_MS);

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

  // The repro scripts in scripts/ drive main over the inspector and swap IPC
  // handlers. They wait for this, or they race the app registering them.
  globalThis.__connReady = true;
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
/* Quitting stops every computer this run started, and any build or start
   still under way. Nothing is waited out: stopAll ends the build and every
   docker call in flight, and removes the containers with rm --force, inside
   a cap of a few seconds, so a desktop is not left running with nobody to
   look at it and a password nobody knows. What a SIGKILL leaves behind is
   swept at the next start (sweepOrphans). */
let computersStopped = false;
app.on('before-quit', (e) => {
  if (!computersStopped && computers.busy()) {
    e.preventDefault();
    computersStopped = true;
    const cap = new Promise((r) => setTimeout(r, 8000));
    Promise.race([computers.stopAll(), cap]).catch(() => {}).finally(() => app.quit());
    return;
  }
  computersStopped = true;
  // Quitting for real: a close from here on closes, and another window can
  // take the scheduler. A run going now is marked failed by whichever
  // process reads the ledger next (its pid is gone).
  background.markQuitting();
  routines.stop();
  recall.stop();
  routines.release();
  abortAllRecordings();
  ledger?.flush();
  stopAllChats();
  mcpRegistry.stopSignIns();
  bridge?.stop();
  mobileGate.stop();
  AppServer.closeAll();
  AcpRpc.closeAll();
  for (const row of registry?.all() || []) row.history?.close?.();
});
