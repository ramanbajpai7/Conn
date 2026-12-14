import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { layout, onRelayout, registerActions, setLayout } from './ui/shell/layout-store.js';
import { toast } from './ui/shell/toast.jsx';
import { setSessionFloat } from './ui/shell/session-float.js';
import { bridge, copyMcpCommand, loadBridge } from './ui/shell/bridge.js';
import { pickElement, toggleDrawer, guestWanted, previewOf, parseViewport, frameBox } from './ui/shell/browser-store.js';
import { isPaneCovered } from './ui/shell/pane-cover.js';
import {
  activateTab, activeKind, activeTab, chatOfTab, dropChat, dropProject as dropTabs, everyTab,
  openTab, projectDirs, revealTab, setTabTitle, showPanel, subscribeTabs, tabsOf,
} from './ui/shell/tabs-store.js';
import { activeKey, activeProject, liveKeys, subscribeRail } from './ui/shell/rail-store.js';
import { teammateById, teammatesState } from './ui/shell/teammates-store.js';
import { DEFAULT_ACCENT, accentOf, hslTriple } from '../shared/accents.js';
import { ZOOM_BASE, ZOOM_STEPS, nearestStep } from '../shared/zoom.js';
import { chordSteals, findBinding, inTerminal, setOverrides } from './ui/lib/keys.js';
import { openLink, wantsExternal } from './ui/lib/links.js';

export const $ = (sel) => document.querySelector(sel);

/* React renders the shell, and several of its components import from this file,
   which means this module is evaluated before there is any shell to query.
   Anything that reaches for a node registers here and runs from boot(), once
   React has committed. */
const wiring = [];
const wire = (fn) => wiring.push(fn);

const state = {
  // The folder the window is looking at. With the chat on screen, it says whose
  // tabs are the ones in the column.
  focused: '',
  // Every folder the window has open, which is how a chat's own folder is told
  // apart from the folder of chats that have none.
  open: new Set(),
};

// Up here rather than with the rest of the terminal code: the theme is applied
// while this module is still loading, and it repaints every shell there is.
const shells = new Map(); // terminal tab id -> { tabId, dir, id, term, fit, host }

// Which panels are up is React's to render, so it lives in the layout store and
// these are a read-only view of it. Anything in here that wants a panel open
// calls setLayout; assigning to one of these throws, which is the point.
for (const key of ['railOpen', 'rightOpen', 'previewFull']) {
  Object.defineProperty(state, key, { get: () => layout[key], enumerable: true });
}

// A drag or a panel appearing changes how many CSS pixels the terminal and the
// preview have to work with. Neither notices on its own.
onRelayout(() => { resizeActive(); syncPreview(); });

// What the stores cannot do for themselves without importing this file back.
registerActions({
  openPreview: () => openPreview(),
  toast,
  syncGuestVisibility,
  syncPreviewBounds: () => syncBounds(),
});

function syncGuestVisibility() {
  if (isPaneCovered()) return;
  window.conn.browser.setVisible(guestWanted());
}

// ------------------------------------------------------------- preferences

// The settings file, read synchronously through the preload bridge so the first
// paint is already the right theme at the right size. Main owns the file; this
// is a copy that is replaced whenever it changes, from here or from the
// settings page.
let prefs = {
  appearance: { theme: 'dark', accent: DEFAULT_ACCENT, zoom: 1, fitWindow: false },
  terminal: { fontSize: 13, fontFamily: '"JetBrainsMono Nerd Font Mono", ui-monospace, monospace' },
  chat: { fontSize: 15, fontFamily: '' },
};
try { prefs = window.conn.settings.snapshot() || prefs; } catch {}
setOverrides(prefs.keybindings);

const save = (partial) => { try { window.conn.settings.set(partial); } catch {} };

// Theme and zoom used to live in localStorage. Carry whatever is there into the
// settings file once, then drop the old keys so this never runs again. Without
// it, upgrading silently resets someone's dark mode.
(function adoptOldPrefs() {
  try {
    const theme = localStorage.getItem('conn.theme');
    const zoom = Number(localStorage.getItem('conn.zoom'));
    if (!theme && !zoom) return;
    const appearance = {};
    if (theme === 'light' || theme === 'dark') appearance.theme = theme;
    if (zoom > 0) appearance.zoom = zoom;
    localStorage.removeItem('conn.theme');
    localStorage.removeItem('conn.zoom');
    if (!Object.keys(appearance).length) return;
    prefs = { ...prefs, appearance: { ...prefs.appearance, ...appearance } };
    save({ appearance });
  } catch {}
}());

// ------------------------------------------------------------------ theme

// xterm allocates the cell buffer per line as output arrives, so scrollback is
// a real ceiling on memory, not a reservation: 20000 lines at 120 columns is
// tens of megabytes for one tab that has printed a lot. This is enough to scroll
// back through a build log and cheap enough to open several tabs.
const SCROLLBACK = 5000;

const systemDark = () => { try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; } };

// 'system' is a preference, not a colour. What the page and the terminal get is
// always one of the two real answers.
const resolvedTheme = () => {
  const pref = prefs.appearance.theme;
  return pref === 'system' ? (systemDark() ? 'dark' : 'light') : pref;
};

// data-theme picks light or dark; the accent, unless it is the default
// orange, replaces the brand in both. Everything else in the app reads the
// custom properties these select, so this function is the whole of theming.
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme();
  const accent = accentOf(prefs.appearance.accent);
  if (accent.id === DEFAULT_ACCENT) root.style.removeProperty('--accent-color');
  else root.style.setProperty('--accent-color', hslTriple(accent.hex));
  // xterm paints on a canvas and reads no stylesheet, so it has to be told.
  for (const t of shells.values()) t.term.options.theme = termTheme();
}

// The terminal's colours come from the same stylesheet as everything else, off
// the --term-* properties the theme sets. Reading them back rather than
// keeping a copy here is what stops the panel's own chrome, which is styled
// from those properties, from drifting away from the canvas underneath it.
//
// The light theme's values are hsl() over the page's own variables. A probe
// element turns each into rgb(), which xterm parses without a canvas. A bright
// colour the theme leaves unset keeps xterm's default.
export function termTheme() {
  const style = getComputedStyle(document.documentElement);
  const probe = document.createElement('i');
  document.body.append(probe);
  const rgb = (value) => {
    probe.style.color = value;
    return getComputedStyle(probe).color || value;
  };
  const at = (name, fallback) => {
    const value = style.getPropertyValue(`--term-${name}`).trim();
    return value ? rgb(value) : fallback;
  };
  const brights = Object.fromEntries(
    ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
      .map((c) => [`bright${c[0].toUpperCase()}${c.slice(1)}`, at(`bright-${c}`)])
      .filter(([, v]) => v),
  );
  const theme = {
    background: at('bg', '#0b0d12'),
    foreground: at('fg', '#d7dce6'),
    cursor: at('cursor', '#6ea8fe'),
    selectionBackground: at('selection', '#2a3550'),
    black: at('black', '#171b26'),
    red: at('red', '#ef6a6a'),
    green: at('green', '#58d18a'),
    yellow: at('yellow', '#e5b567'),
    blue: at('blue', '#6ea8fe'),
    magenta: at('magenta', '#b58cf6'),
    cyan: at('cyan', '#5fd0d0'),
    white: at('white', '#d7dce6'),
    ...brights,
  };
  /* xterm 6 draws its own scrollbar, so the thumb is themed here rather than
     in CSS. A thumb the colour of the grid lines disappears against the
     ground, so it is mixed out of the terminal's own two colours. */
  const mix = (share) => {
    const [f, b] = [theme.foreground, theme.background].map((c) => (rgb(c).match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number));
    if (f.length < 3 || b.length < 3) return undefined;
    return `rgb(${f.map((v, i) => Math.round(v * share + b[i] * (1 - share))).join(', ')})`;
  };
  theme.scrollbarSliderBackground = mix(0.22);
  theme.scrollbarSliderHoverBackground = mix(0.32);
  theme.scrollbarSliderActiveBackground = mix(0.42);
  probe.remove();
  return theme;
}

// The chat pane's own type. The size is a scale rather than a font-size: see
// the #agent-root rule in styles.css for why. Replies are drawn at 15px, so the
// number in settings is measured from that.
const CHAT_BASE = 15;
export const CHAT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20];

function applyChat() {
  const root = document.documentElement;
  const size = prefs.chat?.fontSize || CHAT_BASE;
  root.style.setProperty('--chat-scale', String(size / CHAT_BASE));
  root.style.setProperty('--chat-font', prefs.chat?.fontFamily || 'inherit');
}

applyTheme();
applyChat();

// Following the system means following it while the window is open, not only at
// launch. Desktops that switch at sunset do it without telling the app twice.
try {
  matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => { if (prefs.appearance.theme === 'system') applyTheme(); });
} catch {}

// The toolbar button is two-state, so it pins whichever one is not showing.
// Getting back to following the system is the settings page's job.
export const toggleTheme = () => save({ appearance: { theme: resolvedTheme() === 'dark' ? 'light' : 'dark' } });

// 'system' is a preference; `resolved` is the colour it currently means.
export const themeState = () => ({ pref: prefs.appearance.theme, resolved: resolvedTheme() });

// ------------------------------------------------------------------- zoom

// One zoom for the whole app shell. The preview pane is its own web contents
// and keeps whatever zoom the page has; what changes here is the chrome around
// it, which is the part people squint at.
export { ZOOM_STEPS };
// The person's step, from the menu, the keys or Settings.
let zoom = 1;
// Fit to window (appearance.fitWindow): the shell is laid out for a window
// about 1300 by 820, and a bigger one grows it, up to 1.25 times, on top of
// the person's step, so a large screen is not a small island of 13px text.
// A smaller window keeps 1.
let fit = 1;
// What is drawn: the step times the fit times ZOOM_BASE. Every measurement that turns CSS
// pixels into window pixels uses this one (zoomLevel).
let shown = 1;
const FIT_BASE = { width: 1300, height: 820 };
const FIT_MAX = 1.25;

function windowFit() {
  if (prefs.appearance?.fitWindow !== true) return 1;
  // innerWidth is in CSS pixels at the zoom now drawn; times that zoom is
  // the window's own size, which does not move when the zoom does.
  const now = window.conn.win.zoomFactor?.() || shown;
  const w = window.innerWidth * now;
  const h = window.innerHeight * now;
  const f = Math.min(FIT_MAX, Math.max(1, Math.min(w / FIT_BASE.width, h / FIT_BASE.height)));
  return Math.round(f * 20) / 20;
}

// Draws the zoom without writing it down. applyZoom is the one that remembers,
// which keeps a settings change echoing back here from being saved twice.
function drawZoom(next) {
  zoom = nearestStep(next);
  fit = windowFit();
  shown = Math.round(zoom * fit * ZOOM_BASE * 1000) / 1000;
  window.conn.win.zoom(shown);
  // Every measurement the layout makes is in CSS pixels, which just changed
  // size, so the terminal and the pane both need telling.
  requestAnimationFrame(() => { resizeActive(); syncBounds(); });
}

function applyZoom(next) {
  drawZoom(next);
  save({ appearance: { zoom } });
}

export const zoomLevel = () => shown;
// The person's own step, for the menu's percentage.
export const userZoom = () => zoom;

// A resize can cross a fit step; redraw once it settles. Rounded to 5% steps
// above, so dragging an edge redraws a handful of times, not every frame.
let fitTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => { if (windowFit() !== fit) drawZoom(zoom); }, 150);
});

export function stepZoom(dir) {
  const at = ZOOM_STEPS.indexOf(zoom);
  const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, at + dir))];
  if (next !== zoom) applyZoom(next);
}


// One place the settings page and the app menu both land, whichever made the
// change: main writes the file, then says so, and the shell redraws from that.
window.conn.settings.onChanged((next) => {
  if (!next) return;
  const before = prefs;
  prefs = next;
  setOverrides(next.keybindings);
  if (next.appearance.theme !== before.appearance.theme
    || next.appearance.accent !== before.appearance.accent) applyTheme();
  if (next.appearance.zoom !== zoom || next.appearance.fitWindow !== before.appearance.fitWindow) drawZoom(next.appearance.zoom || 1);
  if (next.terminal.fontSize !== before.terminal.fontSize
    || next.terminal.fontFamily !== before.terminal.fontFamily) applyTerminalFont();
  if (next.chat?.fontSize !== before.chat?.fontSize
    || next.chat?.fontFamily !== before.chat?.fontFamily) applyChat();
});

// Font changes reflow every line xterm has buffered, so the tab has to be
// measured again afterwards or the shell keeps writing to the old grid.
function applyTerminalFont() {
  for (const t of shells.values()) {
    t.term.options.fontFamily = prefs.terminal.fontFamily;
    t.term.options.fontSize = prefs.terminal.fontSize;
    t.term.options.lineHeight = 1;
  }
  requestAnimationFrame(resizeActive);
}

// --------------------------------------------------------------- terminals

/* A shell is a tab in the right column, filed under its folder the way a
   preview is. tabs-store says which terminal tabs there are and which one is on
   screen; this holds an xterm and a pty for each and keeps the two in step: a
   terminal tab with no shell gets one, and a shell whose tab has gone is
   killed. Switching folders tears nothing down, so a build started in one
   project is still going, and still scrolled where you left it, when you come
   back. */

// What to type into a shell once it is up. Sent as keystrokes rather than run
// for you: the line is visible, and an interactive flow like `claude mcp login`
// needs a real terminal anyway.
const typeOnStart = new Map();
// Terminal tabs that are a shell on a teammate's computer, by tab id ->
// { id, name } of the teammate. Main builds the docker command from the id;
// see term:create.
const onComputer = new Map();
// Terminal tabs that run a dev server from launch.json, by tab id ->
// { token, name }. Main spawns the server itself once term:create names the
// token; see launch:start.
const onLaunch = new Map();

function spawnShell(dir, tabId) {
  const box = $('#terms');
  if (!box) return;
  const host = document.createElement('div');
  host.className = 'term-host';
  box.appendChild(host);

  const term = new Terminal({
    fontFamily: prefs.terminal.fontFamily,
    fontSize: prefs.terminal.fontSize,
    // A taller line leaves a gap above and below each powerline block, so the
    // prompt reads as a row of disconnected bars. One line, and xterm draws
    // the powerline joins itself when the font has no glyph for them.
    lineHeight: 1,
    letterSpacing: 0,
    // The Nerd Font already has the powerline triangles. xterm's own drawing
    // leaves a gap in the cell, and that gap is the next segment's darker
    // colour, so the join reads as a thick dark bar.
    customGlyphs: false,
    cursorBlink: true,
    allowProposedApi: true,
    scrollback: SCROLLBACK,
    theme: termTheme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((e, uri) => openLink(uri, wantsExternal(e))));
  term.attachCustomKeyEventHandler((e) => !chordSteals(e));
  term.open(host);

  const shell = { tabId, dir, id: null, term, fit, host };
  shells.set(tabId, shell);

  /* The pty starts at the size the shell will be drawn at. xterm opens at its
     default 80 columns, and a shell started at 80 and then narrowed has
     already written zsh's end-of-line mark, a % and a row of spaces, which the
     narrower grid rewraps into a stray % above the prompt. A frame is enough
     for the tab to be on screen and measurable. */
  requestAnimationFrame(() => {
    if (shells.get(tabId) !== shell) return;
    if (shell === shownShell()) try { fit.fit(); } catch {}
    start(shell);
  });
}

function start(shell) {
  const { tabId, dir, term } = shell;
  const computer = onComputer.get(tabId) || null;
  const launch = onLaunch.get(tabId) || null;
  window.conn.term.create({ cols: term.cols, rows: term.rows, project: dir, computer: computer?.id, launch: launch?.token }).then(({ id, shell: name, error }) => {
    if (error) {
      term.write(`\x1b[90m${error}\x1b[0m\r\n`);
      setTabTitle(dir, tabId, 'exited');
      return undefined;
    }
    // The tab can be closed, or its folder, while main is still spawning. The
    // pty is real by then, so it has to be killed rather than forgotten.
    if (shells.get(tabId) !== shell) return window.conn.term.kill(id);
    shell.id = id;
    if (name) setTabTitle(dir, tabId, launch ? launch.name : computer ? `${computer.name}'s computer` : name);
    term.onData((d) => window.conn.term.input(id, d));
    term.onResize(({ cols, rows }) => window.conn.term.resize(id, cols, rows));
    // A fit while main was spawning resized the grid with no pty to tell.
    window.conn.term.resize(id, term.cols, term.rows);
    const command = typeOnStart.get(tabId);
    typeOnStart.delete(tabId);
    if (command) window.conn.term.input(id, command + '\n');
    setTimeout(resizeActive, 30);
  });
}

function disposeShell(shell) {
  shells.delete(shell.tabId);
  typeOnStart.delete(shell.tabId);
  onComputer.delete(shell.tabId);
  onLaunch.delete(shell.tabId);
  if (shell.id) window.conn.term.kill(shell.id);
  shell.term.dispose();
  shell.host.remove();
}

// Every terminal tab in every chat's panel, against every shell held. Run on
// each change to the tabs, which is also how a folder or a chat going away
// takes its shells. A host that has fallen out of the document (the column
// remounted under it) is re-homed into the live #terms rather than killed, so a
// build that was printing while the column was shut is still the same pty.
function reconcileShells() {
  const box = $('#terms');
  const wanted = new Set();
  for (const { dir, tab } of everyTab()) {
    if (tab.kind !== 'terminal') continue;
    wanted.add(tab.id);
    const held = shells.get(tab.id);
    if (held && box && !box.contains(held.host)) box.appendChild(held.host);
    if (!shells.has(tab.id)) spawnShell(dir, tab.id);
  }
  for (const shell of [...shells.values()]) if (!wanted.has(shell.tabId)) disposeShell(shell);
}

// The shell on screen: the focused folder's active tab, when that tab is a
// terminal and the column is up. The rest keep their host with nothing drawn,
// because a hidden xterm goes on reading its shell.
const shownShell = () => (state.rightOpen ? shells.get(activeTab(state.focused)?.id) : null) || null;

// Answers whether a shell has just come on screen, which is a shell you are
// about to type into. What was painted last is the only record of that: the
// store has moved on by the time anyone asks.
let painted = null;

function paintShells() {
  const shown = shownShell();
  for (const shell of shells.values()) shell.host.classList.toggle('active', shell === shown);
  const arrived = !!shown && shown !== painted;
  painted = shown;
  return arrived;
}

function newTerminalTab(command, { computer } = {}) {
  const dir = state.focused;
  // Opening the tab is what spawns the shell: the store says a terminal is
  // wanted and reconcileShells answers it. The command is read once the pty is
  // up, which is always after this returns, and so is the computer: the pty
  // is asked for a frame later (spawnShell), by which time it is set.
  const tab = openTab(dir, 'terminal');
  if (command) typeOnStart.set(tab.id, command);
  if (computer) onComputer.set(tab.id, computer);
  syncRight();
  requestAnimationFrame(() => { syncBounds(); resizeActive(); });
}

// Main starting a dev server: a terminal tab in that project whose process is
// the server, so its output is on screen and closing the tab stops it.
window.conn.launch.onOpen(({ project, token, name }) => {
  const dir = state.open.has(project) ? project : state.focused;
  const tab = openTab(dir, 'terminal', null, { reveal: dir === state.focused });
  if (!tab) return;
  onLaunch.set(tab.id, { token, name });
  syncRight();
  requestAnimationFrame(() => { syncBounds(); resizeActive(); });
});

export const focusShell = () => shownShell()?.term.focus();

function resizeActive() {
  const shell = shownShell();
  if (!shell) return;
  try { shell.fit.fit(); } catch {}
}

const shellByPty = (id) => [...shells.values()].find((s) => s.id === id);

window.conn.term.onData(({ id, data }) => {
  shellByPty(id)?.term.write(data);
});

window.conn.term.onExit(({ id }) => {
  const shell = shellByPty(id);
  if (!shell) return;
  setTabTitle(shell.dir, shell.tabId, 'exited');
  shell.term.write('\r\n\x1b[90m[process exited]\x1b[0m\r\n');
});

// --------------------------------------------------------- project focus

/* One window, several folders, one column, and a panel for each chat in each
   folder. Focus and the chat on screen decide which panel the column draws;
   they decide nothing else, and in particular they stop nothing. Moving either
   is two class toggles and a redraw.

   project:changed also fires when a folder is opened, closed or reordered, so
   the focused dir is compared against the last one seen and the panel is left
   alone when it has not moved. Folders that have gone away are dropped first,
   because main has killed their shells and their tabs would otherwise sit in
   the map for the life of the window. */

/* The panel in front is the chat on screen in the focused folder. A chat that
   belongs to another open folder is on screen for a moment before focus
   follows it, and that moment is not what this folder should go back to, so
   only a chat of this folder's own, or of no folder, is remembered here. */
function showChat() {
  const home = activeProject();
  const remember = !home || home === state.focused || !state.open.has(home);
  showPanel(state.focused, activeKey() || '', { remember });
}

function focusProject(dir) {
  if (dir === state.focused) return;
  state.focused = dir;
  showChat();
  syncRight();
  requestAnimationFrame(() => {
    resizeActive();
    // This shell may have been hidden for a while and printing the whole time,
    // and fit() only repaints when the grid changed size, so the repaint is
    // asked for outright. Read again rather than closed over: focus can move
    // twice inside one frame.
    const shell = shownShell();
    if (shell) shell.term.refresh(0, shell.term.rows - 1);
  });
}

window.conn.project.onChanged((info) => {
  if (!info) return;
  const open = new Set((info.projects || []).map((p) => p.dir));
  state.open = open;
  const known = new Set(projectDirs());
  for (const dir of known) {
    // The empty dir is not a folder that can close, it is the startup gap, and
    // the first real focus adopts whatever is filed under it.
    if (!dir || open.has(dir)) continue;
    // The tabs go with the folder, and its shells with them. Letting go of the native views behind them is
    // the reconciler's, which sees these leave the same way it sees a tab closed
    // by hand.
    dropTabs(dir);
    for (const kind of HELD) lastSeen.delete(`${kind}:${dir}`);
  }
  focusProject(info.focused || '');
});

/* Switching chats swaps the panel. A chat that was in the rail and is not any
   more was deleted, and its panels go with it, shells and previews and all. */
let seenChats = new Set();

subscribeRail(() => {
  const live = new Set(liveKeys());
  for (const key of seenChats) if (!live.has(key)) dropChat(key);
  seenChats = live;
  showChat();
});

(async () => {
  try {
    const info = await window.conn.project.info();
    state.open = new Set((info?.projects || []).map((p) => p.dir));
    focusProject(info?.focused || '');
  } catch {}
})();

// -------------------------------------------------------------------- rail

const toggleRail = () => setLayout({ railOpen: !state.railOpen });

// ------------------------------------------------------------ preview pane

// A dialog in the agent panel is HTML; the preview is a native view painted
// above it. Anything centred on the window would come out sliced in half, so a
// modal parks the pane the same way a closed preview is parked: offscreen, still
// laying out, back in place the moment the dialog closes.
//
// More than one thing can want it parked at once (a dialog opened while the
// computer viewer is up), so each says who it is, and the pane comes back only
// when none of them still wants it away.
const parkedBy = new Set();
let previewParked = false;

export function parkPreview(on, who = 'modal') {
  if (on) parkedBy.add(who);
  else parkedBy.delete(who);
  if (previewParked === parkedBy.size > 0) return;
  previewParked = parkedBy.size > 0;
  syncBounds();
}

// The pane is placed in the window's own pixels, while everything measured in
// here is a CSS pixel. At any zoom other than 100% those are different sizes,
// so every box handed over gets scaled on the way out.
const inWindowPixels = (b) => ({
  x: Math.round(b.x * shown), y: Math.round(b.y * shown),
  width: Math.round(b.width * shown), height: Math.round(b.height * shown),
});

/* The preview that belongs in the box: the focused folder's active tab, when
   that tab is a preview and the column is on screen. Null the rest of the time,
   since the tree and the diff draw HTML in that same slot, and the previews the
   other folders are holding stay where they are. */
function previewInBox() {
  if (!state.rightOpen) return null;
  const tab = activeTab(state.focused);
  return tab?.kind === 'browser' ? tab.id : null;
}

/* Main paints one preview into the box and has to be told which, since a folder
   can have several. Said again only when the answer changes: naming the same
   tab twice pulls the view out of the window and puts it back for nothing. */
let named = null;

function syncPreview() {
  const id = previewInBox();
  if (id !== named) {
    named = id;
    window.conn.browser.show(id, null, id && chatOfTab(id));
  }
  syncBounds();
  syncGuestVisibility();
}

// The toaster's 320px and a 12px margin either side.
const TOAST_ROOM = 344;

function syncBounds() {
  // The tree and the diff sit where the pane would be, so a tab that is not a
  // preview parks the pane the same way a modal does.
  if (previewParked || !previewInBox()) {
    // Park it just outside the window instead of hiding it. A hidden view stops
    // laying out, and the agent would get a 0x0 page while the pane is closed.
    document.documentElement.style.removeProperty('--toast-right');
    window.conn.browser.setBounds(inWindowPixels({
      x: window.innerWidth + 40, y: 40,
      width: window.innerWidth * 0.5,
      height: Math.max(240, window.innerHeight - 96),
    }));
    return;
  }
  const slot = $('#paneslot');
  if (!slot) return;
  const r = slot.getBoundingClientRect();
  let box = { x: r.x, y: r.y, width: r.width, height: r.height };

  // A fixed viewport is the page's layout size. Stretching that page to fill
  // the slot is what made phone mode look unresponsive: the CSS thought it was
  // 390px wide while the pixels were 900. The guest goes in the device frame
  // instead, and main scales the page to whatever size the frame came out.
  const tab = previewInBox();
  const page = previewOf(tab);
  const dims = page.live && !page.error ? parseViewport(page.viewport) : null;
  if (dims && r.width > 0 && r.height > 0) {
    const f = frameBox(r, dims, page.hold);
    box = { x: r.x + f.x, y: r.y + f.y, width: f.width, height: f.height };
  }

  // A toast over the view is hidden under it, so toasts stop short of it when
  // one fits beside it. At full width none does, and the pane cover freezes
  // the page under the toast instead.
  if (box.x >= TOAST_ROOM) document.documentElement.style.setProperty('--toast-right', `${window.innerWidth - box.x + 12}px`);
  else document.documentElement.style.removeProperty('--toast-right');
  window.conn.browser.setBounds(inWindowPixels(box));
}

// --------------------------------------------------------- right column

/* The column holds a strip of tabs, each one a preview, the file tree or the
   diff, and the tabs belong to a folder the way the shells do. rightOpen says
   whether the strip is on screen and nothing more. The tabs go on existing
   while it is shut, which is what lets a button put the column away and bring
   the same page back. */

/* The preview or the shell a folder comes back to. It can have several of
   each, and neither the toolbar button nor an agent says which one it means,
   so it is the last one that was on screen. The store knows what is active now
   rather than what was active last, so that is remembered here. */
const HELD = ['browser', 'terminal'];
const lastSeen = new Map(); // `${kind}:${dir}` -> tab id

function heldTab(dir, kind) {
  const open = tabsOf(dir).filter((t) => t.kind === kind).map((t) => t.id);
  if (!open.length) return null;
  const last = lastSeen.get(`${kind}:${dir}`);
  return open.includes(last) ? last : open[open.length - 1];
}

/* Everything the column has to be told after a tab changes, focus moves or the
   column opens and shuts: which view is reading, which preview is in the box,
   and where the box is.

   The kind on screen is kept so the tree is told when it arrives and not on
   every bump the store makes. The diff is not told anything from here at all:
   ChangesView turns its own store on and off from whether it is the active tab,
   and a second caller would have it read the whole tree twice on every switch. */
let showing = null;

function syncRight() {
  const dir = state.focused;
  reconcileShells();
  const tab = state.rightOpen ? activeTab(dir) : null;
  if (HELD.includes(tab?.kind)) lastSeen.set(`${tab.kind}:${dir}`, tab.id);
  const kind = tab?.kind || null;
  if (kind !== showing) {
    showing = kind;
    if (kind === 'files') window.connFiles?.activate();
  }
  if (paintShells()) requestAnimationFrame(() => { resizeActive(); focusShell(); });
  syncPreview();
}

// A tab can be activated or closed from the strip, and main opens one of its
// own when an agent puts a page up, so the store is the thing to listen to
// rather than each of the callers.
subscribeTabs(syncRight);

/* Open the column on a tab of this kind and go to it. A folder has one tree and
   one diff, so those land back on the tab it already had. The preview is the
   odd one out: the button does not name one, so it returns to the last preview
   read in this folder and mints a new one only when there is none. */
function showRight(kind) {
  const dir = state.focused;
  const held = HELD.includes(kind) ? heldTab(dir, kind) : null;
  if (held) {
    setLayout({ rightOpen: true });
    activateTab(dir, held);
  } else if (!openTab(dir, kind)) return;
  syncRight();
  // The column has to lay out before #paneslot has a box worth handing over.
  requestAnimationFrame(() => { syncBounds(); resizeActive(); });
}

/* A preview the person asked for outright, from the plus on the strip. The
   toolbar button means "show me the preview" and goes back to the one you were
   reading; this means "another one", which is the whole reason a folder can
   hold several. Nothing else in the column can be opened twice, so nothing else
   needs this. */
function newPreview() {
  const dir = state.focused;
  if (!openTab(dir, 'browser')) return;
  syncRight();
  requestAnimationFrame(() => { syncBounds(); resizeActive(); });
}

/* Put the column away and leave the strip alone. A tab is a page you were
   reading or a tree you expanded four folders deep, and none of that should go
   because you wanted the chat wider for a minute. Closing a tab is the tab's
   own business, and the last one going leaves the column on its launcher,
   so the two never have to be done together. */
function hideRight() {
  if (!state.rightOpen) return;
  // Both panes hidden at once is a blank window, so putting the column away
  // gives the chat its half back first.
  setPreviewFull(false);
  setLayout({ rightOpen: false });
  syncRight();
  requestAnimationFrame(resizeActive);
}

/* Home and the Board take the chat's place and the right column's room, and
   leave the rail, which is how you get back to one folder. The column comes
   back as it was when they close. Showing or hiding the rail meanwhile is
   yours, and naming railOpen ends its yield to the column (layout-store). */
let beforeFullPage = null;

export function enterFullPage() {
  if (!beforeFullPage) {
    beforeFullPage = { rightOpen: state.rightOpen };
    setPreviewFull(false);
  }
  setLayout({ railOpen: state.railOpen, rightOpen: false });
  syncRight();
}

export function leaveFullPage() {
  const was = beforeFullPage;
  if (!was) return;
  beforeFullPage = null;
  setLayout({ railOpen: state.railOpen, rightOpen: was.rightOpen || state.rightOpen });
  syncRight();
  requestAnimationFrame(() => { syncBounds(); resizeActive(); });
}

function openPreview(focusUrl = false) {
  showRight('browser');
  if (!focusUrl) return;
  // The address bar only mounts after React commits a visible browser toolbar.
  const focus = () => {
    const box = $('#url');
    if (!box) return false;
    box.focus();
    box.select();
    return true;
  };
  if (focus()) return;
  requestAnimationFrame(() => {
    if (focus()) return;
    setTimeout(focus, 50);
  });
}

// Asked to hide the preview while the tree or the diff is showing, there is no
// preview on screen to hide, so the column stays where it is.
function hidePreview() {
  if (activeKind(state.focused) === 'browser') hideRight();
}

/* Pressing a button whose tab is already the one showing puts the column away
   and leaves that tab in the strip, so the same page or the same diff is there
   on the next press. Pressed on any other tab it goes to that kind, which is
   the commoner thing to want and costs one press to undo. */
const toggleRight = (kind) => (state.rightOpen && activeKind(state.focused) === kind ? hideRight() : showRight(kind));
const togglePreview = () => (state.rightOpen && activeKind(state.focused) === 'browser' ? hideRight() : openPreview(true));
const toggleFiles = () => toggleRight('files');
const toggleChanges = () => toggleRight('changes');
const toggleAgents = () => toggleRight('agents');
const toggleCanvas = () => toggleRight('canvas');
const toggleWorktrees = () => toggleRight('worktrees');
const toggleScreen = () => toggleRight('computer');
const toggleTeammate = () => toggleRight('teammate');

// The right column at full width: the chat collapses to nothing and whichever
// tab is showing takes the whole content column. The rail is deliberately left
// alone, so a sidebar that was open stays open, and closing it hands the last of
// the window over to the page.
function setPreviewFull(on) {
  const next = on === undefined ? !state.previewFull : !!on;
  if (next === state.previewFull) return;
  setLayout({ previewFull: next });
  // Full width with nothing in the strip is a blank half window, so a folder
  // that has never opened the column gets a preview to fill it.
  if (next) showRight(activeKind(state.focused) || 'browser');
  requestAnimationFrame(() => { resizeActive(); syncBounds(); });
}

// The changes view is its own module and needs three things from the shell:
// the column, the tab strip it puts a count in, and the way to hand a file to
// the tree next door.
window.connStrip = () => setLayout({ changesCount: window.connChanges?.count() || 0 });
window.connOpenFile = (rel, line) => runCommand('openFile', line ? { path: rel, line } : rel);

// ---------------------------------------------------------------- toasts

export { toast } from './ui/shell/toast.jsx';

// ------------------------------------------------------------- agent feed

// The agent loading a page is a request to be looked at. What it did is drawn
// on the page itself, by the overlay main lays over it.
/* An agent navigating puts its page up in the panel of the chat it works for,
   on the tab main drove. When that chat is on screen the column opens on the
   page; when it is not, the page is waiting there for you. Main says whether
   this call is one to show (`reveal`): a subagent's page loads stay where they
   are. The guard is for a tab this window never filed, in a folder that has
   since been closed or a navigate that raced a switch: a column yanked open on
   another folder's tab is the wrong page under the right heading. */
window.conn.agent.onActivity(({ reveal, project, tab, actor }) => {
  if (!reveal) return;
  if (tab && revealTab(tab)) return;
  if (project && project !== state.focused) return;
  if (actor?.chat && actor.chat !== activeKey()) return;
  openPreview();
});

/* An agent asking for a preview in a folder that has none is answered by main,
   which mints the id and has a page loading on it before it says anything. The
   tab is opened under that same id, so the strip and the native view are the one
   thing. That is browser-store's job: it hears the same event, and it is the
   half that also files the tab under its folder. Answering it here too put two
   rows in the strip wearing one id, and closing either took the other's page. */

// ------------------------------------------------------------- commands

// One place the app menu, the native menu and the keyboard all go through.
export function runCommand(name, arg) {
  switch (name) {
    case 'preview':
      if (arg === true) return openPreview();
      if (arg === false) return hidePreview();
      return togglePreview();
    case 'newPreview': return newPreview();
    // The palette lives in the React half and registers itself on the window,
    // the way the settings dialog does.
    case 'palette': return window.connPalette?.toggle();
    case 'usage': return window.connChat?.usage?.();
    case 'runPipeline': return window.connPipelines?.open();
    case 'pipelines': return window.connChat?.pipelines?.(arg);
    // Routines (teammates phase 4): the Schedule page, a new routine, and
    // Pause routines, which toggles.
    case 'schedule': return window.connChat?.schedule?.(arg);
    // Home: the team at a glance, the spaces rail's first item.
    case 'home': return window.connChat?.teamHome?.(arg);
    // First-run setup, again (specs/08-onboarding.md).
    case 'setup': return window.connOnboarding?.open();
    // The guided tours' picker (ui/tours), from the palette and Help.
    case 'tours': return window.connTours?.picker();
    case 'newRoutine': return window.connChat?.newRoutine?.();
    case 'pauseRoutines': return window.connChat?.pauseRoutines?.();
    // Memory (teammates phase 5): review the chat on screen now, and open a
    // teammate's Profile at its Memory (`arg` its id).
    case 'reviewMemory': return window.connChat?.reviewMemory?.();
    case 'openMemory': return arg ? window.connChat?.profile?.(arg, 'memory') : undefined;
    // Conn skills (phase 6): the library in Customize, a new skill, and the
    // oldest suggestion a teammate is waiting on.
    case 'connSkills': return window.connChat?.skills?.();
    case 'newSkill': return window.connChat?.skills?.({ create: true });
    case 'reviewSkillSuggestions': return window.connChat?.skills?.({ review: true });
    case 'board':
      if (arg === true) return window.connChat?.board?.(true);
      if (arg === false) return window.connChat?.board?.(false);
      return window.connChat?.board?.();
    case 'previewFull':
      if (arg === true || arg === false) return setPreviewFull(arg);
      return setPreviewFull();
    case 'files':
      if (arg === true) return showRight('files');
      if (arg === false) return hideRight();
      return toggleFiles();
    case 'changes':
      if (arg === true) return showRight('changes');
      if (arg === false) return hideRight();
      return toggleChanges();
    case 'agents':
      if (arg === true) return showRight('agents');
      if (arg === false) return hideRight();
      return toggleAgents();
    case 'canvas':
      if (arg === true) return showRight('canvas');
      if (arg === false) return hideRight();
      return toggleCanvas();
    case 'worktrees':
      if (arg === true) return showRight('worktrees');
      if (arg === false) return hideRight();
      return toggleWorktrees();
    case 'session':
      // Session details sit beside the chat rather than taking a tab.
      return setSessionFloat(typeof arg === 'boolean' ? arg : undefined);
    case 'screen':
      if (arg === true) return showRight('computer');
      if (arg === false) return hideRight();
      return toggleScreen();
    // The teammate panel: who the chat is with, its computer and its Library.
    case 'teammate':
      if (arg === true) return showRight('teammate');
      if (arg === false) return hideRight();
      return toggleTeammate();
    // A shell on the teammate's computer, from the Screen tab's menu. `arg`
    // is the teammate.
    case 'computerTerminal': return arg?.id ? newTerminalTab(null, { computer: { id: String(arg.id), name: String(arg.name || 'Teammate') } }) : undefined;
    case 'openFile':
      if (!arg) return undefined;
      showRight('files');
      return typeof arg === 'object' ? window.connFiles?.open(String(arg.path), arg.line) : window.connFiles?.open(String(arg));
    case 'restart': return window.conn.win.action('restart');
    case 'zoomIn': return stepZoom(1);
    case 'zoomOut': return stepZoom(-1);
    case 'zoomReset': return applyZoom(1);
    case 'terminal':
      if (arg === true) return showRight('terminal');
      if (arg === false) return hideRight();
      return toggleRight('terminal');
    case 'newTerminal': return newTerminalTab();
    case 'runInTerminal': return newTerminalTab(arg);
    case 'rail': return toggleRail();
    case 'drawer': return toggleDrawer();
    case 'theme': return toggleTheme();
    // Both live in the React half, which registers them on window.connChat.
    case 'settings': return window.connChat?.settings?.(arg);
    case 'updates': return window.connChat?.settings?.('updates');
    case 'appearance': return window.connChat?.settings?.('appearance');
    case 'focusComposer': return window.connChat?.focusComposer?.();
    case 'dictate': return window.connChat?.dictate?.();
    case 'jumpPermission': return window.connChat?.jumpPermission?.();
    case 'focusAddress': return openPreview(true);
    case 'pickElement': return pickElement();
    case 'terminalTab': {
      if (!shownShell()) return undefined;
      const tab = tabsOf(state.focused).filter((t) => t.kind === 'terminal')[Number(arg) - 1];
      if (tab) activateTab(state.focused, tab.id);
      return undefined;
    }
    case 'newChat': return window.connRail?.newChat?.();
    case 'hideRight': return hideRight();
    // The chat header's panel toggle: put the column away, or bring it back on
    // the tab it had. A chat that has never had one opens on the teammate's
    // Profile when it is a teammate's (whose column it is), else on the
    // column's launcher, which lists what it can open.
    case 'sidePanel':
      if (state.rightOpen) return hideRight();
      if (activeKind(state.focused)) return showRight(activeKind(state.focused));
      if (teammateById(teammatesState().active)) return showRight('teammate');
      setLayout({ rightOpen: true });
      return syncRight();
    case 'newChatNoFolder': return window.conn.project.info().then((i) => window.connChat?.newChat(i.chats));
    case 'exportChat': return window.connChat?.exportChat?.();
    case 'copyLastReply': return window.connChat?.copyLastReply?.();
    // Messaging off and every teammate message still waiting taken out.
    case 'stopTeamMessages': return window.connChat?.stopTeamMessages?.();
    case 'copyMcp': return copyMcpCommand();
    case 'about': return toast(
      'Conn',
      bridge.url ? `bridge ${bridge.url}` : '',
      [{ label: 'ok', primary: true }],
    );
    default: return undefined;
  }
}

// A preview an agent asked for is that agent's chat's, and the activity feed
// puts it up there. Opening the column here as well would open it on whichever
// chat happens to be in front.
window.conn.onCommand(({ name, open, project, chat, tab }) => {
  // browser_show names the tab its caller drives, so the column opens on that
  // one rather than on whichever its strip had in front. That is also how a
  // subagent's quiet tab gets shown on purpose.
  if (tab && open !== false) revealTab(tab);
  if (project && project !== state.focused) return undefined;
  if (chat && chat !== activeKey()) return undefined;
  return runCommand(name, open);
});

window.addEventListener('resize', () => { resizeActive(); syncBounds(); });
wire(() => new ResizeObserver(() => syncBounds()).observe($('#paneslot')));

// ---------------------------------------------------------------- keys

// The settings page is the list. A chord it names is the one that runs, and a
// terminal only gives up a key the list says it should.
window.addEventListener('keydown', (e) => {
  const hit = findBinding(e);
  if (!hit) return;
  // Ctrl+K belongs to the shell when the cursor is in one. The other way into
  // the palette is a different chord and is allowed through.
  if (hit.scope === 'shell' && inTerminal(e.target)) return;
  if (hit.command === 'terminalTab' && !shownShell()) return;
  e.preventDefault();
  runCommand(hit.command, hit.arg);
});

// ---------------------------------------------------------------- boot

export async function boot() {
  for (const fn of wiring) fn();
  drawZoom(prefs.appearance.zoom || 1);

  await loadBridge();
  applyZoom(zoom);
  syncRight();
}
