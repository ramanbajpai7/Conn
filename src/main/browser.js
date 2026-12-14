'use strict';
const { WebContentsView, nativeImage, app, net, webContents } = require('electron');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { normalizeUrl, isAllowedUrl, engineOf } = require('./url');
const { screenshotFilePath } = require('./screenshot-path');
const { ensurePrivateDir } = require('./private-dir');
const paneSession = require('./pane-session');
const { Recorder } = require('./recorder');
const { modelFit, cut } = require('../shared/browser-tools');
const emulation = require('../shared/browser-emulation');

// Electron's default user agent names the app and Electron, and Google's
// sign-in refuses any browser that says so ("This browser or app may not be
// secure"). Strip those tokens and the pane reads as the Chromium it is.
function chromeUserAgent(ua) {
  return String(ua).replace(/\s(conn|Electron)\/\S+/gi, '');
}

// Set app-wide so sign-in popups, which the pane does not create, get it too.
app.userAgentFallback = chromeUserAgent(app.userAgentFallback);

// That alone no longer gets past Google: Electron's Chromium is a year behind
// and its client hints name no "Google Chrome", and Google turns away a Chrome
// that does not look like the real one. It does not check Firefox that way, so
// its sign-in host is told the pane is Firefox and is not sent the hints at all.
const GOOGLE_SIGN_IN = ['https://accounts.google.com/*'];

// A Firefox from a year ago would trip the same check, so the version follows
// the calendar: one release every four weeks since 128, kept one behind.
function firefoxUserAgent(platform = process.platform, now = Date.now()) {
  const v = 128 + Math.floor((now - Date.UTC(2024, 6, 9)) / (28 * 864e5)) - 1;
  const os = platform === 'win32' ? 'Windows NT 10.0; Win64; x64'
    : platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15'
    : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
}

function asFirefox(headers, ua) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!/^sec-ch-ua/i.test(k) && k.toLowerCase() !== 'user-agent') out[k] = v;
  }
  out['User-Agent'] = ua;
  return out;
}

const isGoogleSignIn = (url) => /^https:\/\/accounts\.google\.com\//.test(String(url));

// Headers, once per session: a session keeps one onBeforeSendHeaders listener,
// and the pane and its sign-in popups share theirs.
const disguised = new WeakSet();
function disguiseGoogleSignIn(ses) {
  if (disguised.has(ses)) return;
  disguised.add(ses);
  const ua = firefoxUserAgent();
  ses.webRequest.onBeforeSendHeaders({ urls: GOOGLE_SIGN_IN }, (d, cb) => {
    cb({ requestHeaders: asFirefox(d.requestHeaders, ua) });
  });
}

// And the page's own navigator.userAgent, per webContents: a sign-in page that
// hears Firefox and reads Chrome is turned away as surely as plain Chrome.
function disguiseGoogleSignInPage(wc, userAgent = () => '') {
  disguiseGoogleSignIn(wc.session);
  const firefox = firefoxUserAgent();
  wc.on('did-start-navigation', (_e, url, _inPlace, isMainFrame) => {
    if (!isMainFrame) return;
    const want = isGoogleSignIn(url) ? firefox : userAgent() || app.userAgentFallback;
    if (wc.getUserAgent() !== want) wc.setUserAgent(want);
  });
}

const PANE_PREFS = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };

// Where a pane keeps its cookies, by the Keep cookies setting: one store per
// folder on disk (the default), one on disk every folder shares, or one per
// folder that lives in memory and is gone when Conn quits.
const COOKIE_MODES = ['project', 'shared', 'none'];

function partitionFor(project, mode = 'project') {
  if (mode === 'shared') return 'persist:conn-shared';
  const key = crypto.createHash('sha256').update(String(project || '')).digest('hex').slice(0, 16);
  return mode === 'none' ? `conn-temp-${key}` : `persist:conn-${key}`;
}

const PAGE_SCRIPT = fs.readFileSync(path.join(__dirname, 'page-script.js'), 'utf8');
const RING = 300;
// In-flight requests only. A page that polls (an HMR socket, a dashboard) would
// otherwise leave one entry here per request for as long as the window is open.
const MAX_INFLIGHT = 500;
// Every screenshot the agent takes lands on disk and nothing ever collected
// them. Keep a working set; the agent only ever looks at the recent ones.
const MAX_SHOTS = 60;
// How long an action's result waits on the requests it started.
const SETTLE_MS = 1000;
// How long the page must go without a DOM change to count as settled after
// an action, inside the same SETTLE_MS the action's requests get.
const QUIET_MS = 150;
// How long an agent's hold keeps a hidden tab unthrottled after its last call.
const HOLD_GRACE_MS = 15000;
// How long a tab sits unseen and undriven before its page is let go (see
// #touch). CONN_DISCARD_MS shortens it for testing.
const DISCARD_AFTER_MS = Number(process.env.CONN_DISCARD_MS) > 0 ? Number(process.env.CONN_DISCARD_MS) : 10 * 60 * 1000;
// How long routine page events wait to share one state message.
const PUSH_MS = 32;
// A page's handlers have run by the time an action returns, but what they set
// off can start a frame later: a framework's effect runs after its render.
// Measured in the pane, a request a fill starts itself reaches main within
// 1 ms of the fill returning, and one started on the next frame within 19 ms.
// 80 ms, the beat press and hover already take after their input, is about
// four frames.
const BEAT_MS = 80;
// A stream stays open for as long as the page wants it, so an action's
// result does not wait for one to finish: an EventSource or WebSocket from
// the start, a fetch once its answer says text/event-stream.
const STREAM_TYPES = new Set(['EventSource', 'WebSocket']);
// Electron's own notices land in the page's console from its bundled scripts.
// They are about the app, never the page, so they are not the page's errors.
const ELECTRON_SOURCE = /^(?:electron\/|node:electron\/|sandbox_bundle|renderer_init)/;
const MAX_RECORDINGS = 20;

const ERR_ABORTED = -3;
const isMainFrameNavFail = (isMainFrame, code) => isMainFrame && code !== ERR_ABORTED;

const KEY_ALIASES = {
  enter: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace',
  delete: 'Delete', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End', space: 'Space',
};

class BrowserPane extends EventEmitter {
  constructor(win, homeUrl, { project, searchEngine, cookieMode } = {}) {
    super();
    this.win = win;
    this.searchEngine = searchEngine || (() => undefined);
    this.popups = new Set();
    this.project = project || '';
    this.partition = partitionFor(this.project, cookieMode);
    this.console = [];
    this.network = [];
    this.seq = 0;                   // numbers every console and network row
    this.reported = null;           // the last row an action's result told
    this.reportedAt = 0;            // and when
    this.pending = new Set();
    this.reqs = new Map();          // requestId -> the bits needed to log a failure
    this.lastActivity = Date.now();
    this.debuggerAttached = false;
    this.emulation = null;
    this.emulationResetPending = false;
    this.visible = false;           // born parked; the window says when it is in the box
    this.box = { x: 4000, y: 40, width: 900, height: 760 }; // where the window wants the view
    this.borrowed = false;          // #awake has the view; the window's moves wait for it
    this.holds = 0;                 // agent tool calls in flight on this tab
    this.heldUntil = 0;             // and a grace after the last, so a turn's next call finds timers running
    this.throttled = true;
    this.retuneTimer = null;
    this.favicon = '';
    this.refBase = 0;               // the highest ref any of this tab's documents handed out
    this.shotDir = ensurePrivateDir('conn-shots');
    this.#pruneShots();
    this.recorder = new Recorder({
      send: (method, params) => this.wc.debugger.sendCommand(method, params),
      attached: () => this.debuggerAttached,
      size: () => this.view.getBounds(),
      // A hidden view draws again when it is shown, even for the length of one
      // call, which is too short to reach the screen. One in the box already
      // draws, and hiding it to nudge it stops the frames.
      nudge: () => { if (!this.visible) { this.view.setVisible(true); this.view.setVisible(false); } },
      ended: (result) => this.emit('recorded', result),
      changed: () => { this.#touch(); if (!this.wc.isDestroyed()) { this.#retune(); this.emit('state', this.state()); } },
    });

    this.downloads = 0;             // counts downloads this tab started, so navigate can tell one apart
    this.downloading = 0;           // and those still running, which a discard would orphan
    this.discarded = null;          // what the tab showed when its page was let go, or null
    this.reviving = null;           // the load that brings it back, while it runs
    this.idleTimer = null;

    this.#makeView();
    if (homeUrl) this.navigate(homeUrl).catch(() => {});
    this.#touch();
  }

  /* The one place a page is made: at birth, and again when a discarded tab
     comes back. Everything a page needs from Conn is set up here, so the two
     cannot drift apart. */
  #makeView() {
    this.view = new WebContentsView({
      webPreferences: { ...PANE_PREFS, partition: this.partition },
    });
    this.view.setBorderRadius(10); // matches #paneslot's corners
    this.wc = this.view.webContents;
    paneSession.guardSession(this.wc.session);
    paneSession.own(this.wc, this);
    disguiseGoogleSignInPage(this.wc, () => this.emulation?.userAgent);
    if (this.emulation?.userAgent) this.wc.setUserAgent(this.emulation.userAgent);
    // Born parked and idle, so throttled like any hidden tab: #retune lifts it
    // while the tab is on screen, driven by an agent, or recording.
    this.throttled = true;
    this.wc.setBackgroundThrottling(true);
    this.win.contentView.addChildView(this.view);
    // Parked offscreen at a real size: the renderer refines this once it has
    // measured, but the page always has a viewport to lay out in.
    this.view.setBounds(this.box);
    this.view.setVisible(this.visible);

    this.#wireEvents();
    this.#attachDebugger();
    this.#retune();
  }

  #wireEvents() {
    const wc = this.wc;
    // The person typing or clicking in the page is using it.
    wc.on('before-input-event', () => this.#touch());
    // A load fires start, navigate, title, favicon, dom-ready and finish within
    // a few ms, and an SPA fires in-page navigations in bursts. Each was a full
    // state over IPC and a re-render of the bar, so they share one send a frame
    // or two later, read when it goes so it is the latest.
    const push = () => {
      if (this.pushTimer) return;
      this.pushTimer = setTimeout(() => {
        this.pushTimer = null;
        if (!wc.isDestroyed()) this.emit('state', this.state());
      }, PUSH_MS);
    };

    /* A page that commits a load takes the keyboard, wherever its view is:
       parked behind another chat's panel, or beside the chat box the person
       is typing in. Nothing gave it back, so their next keys went to a page
       they may not even see. A load the person started from the address bar
       (byPerson) keeps that focus, as in any browser; any other load hands
       the keyboard back to whatever had it. */
    wc.on('did-start-navigation', (_e, _url, inPlace, isMainFrame) => {
      if (!isMainFrame || inPlace) return;
      const person = this.byPerson;
      this.byPerson = false;
      this.focusGuard = person || wc.isFocused() ? null : { prior: webContents.getFocusedWebContents() };
    });
    // Not inside the event: a focus moved while Chromium is still moving it
    // is dropped. The page takes it twice per load, hence the timer check.
    const giveBack = () => {
      const guard = this.focusGuard;
      if (!guard || guard.timer) return;
      guard.timer = setTimeout(() => {
        guard.timer = null;
        if (!wc.isDestroyed() && wc.isFocused()) this.#giveBack(guard.prior);
      }, 0);
    };
    wc.on('focus', giveBack);
    const unguard = () => {
      const guard = this.focusGuard;
      this.focusGuard = null;
      if (guard && !guard.timer && !wc.isDestroyed() && wc.isFocused()) this.#giveBack(guard.prior);
    };
    wc.on('did-stop-loading', unguard);
    wc.on('did-fail-load', unguard);

    wc.on('did-start-loading', push);
    wc.on('did-stop-loading', push);
    wc.on('page-title-updated', push);
    wc.on('did-navigate', () => { this.favicon = ''; this.#touch(); push(); });
    wc.on('did-navigate-in-page', () => { this.#touch(); push(); });
    wc.on('did-finish-load', () => { this.#inject(); push(); });
    wc.on('dom-ready', () => this.#inject());
    wc.on('page-favicon-updated', (_e, favicons) => {
      this.favicon = (favicons && favicons[0]) || '';
      push();
    });
    // DevTools takes the debugger when it opens; take it back when it closes,
    // whoever closed it, or the pane is left without one.
    wc.on('devtools-closed', () => { if (!this.debuggerAttached) this.#attachDebugger(); this.#touch(); });
    wc.debugger.on('message', (_e, method, params) => this.#onCdp(method, params));
    wc.debugger.on('detach', () => {
      this.debuggerAttached = false;
      this.recorder.end('detached');
    });
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrameNavFail(isMainFrame, code)) {
        this.#log(this.network, { kind: 'navigation-failed', url, code, desc });
        // failedUrl matters: after a failed load getURL() can still report the
        // previous page, and the error card needs the address that broke.
        this.emit('state', { ...this.state(), error: `${desc} (${code})`, failedUrl: url });
      }
    });
    // Electron 35+ hands one event with a string level ('debug', 'info',
    // 'warning', 'error') in place of the old positional arguments.
    wc.on('console-message', ({ level, message, lineNumber, sourceId }) => {
      this.emit('console', this.#log(this.console, { level: String(level), message, source: `${sourceId}:${lineNumber}` }));
    });
    // Refused unless it is a loopback https the person let through.
    wc.on('certificate-error', (e, url, error, _cert, callback) => {
      if (paneSession.certificateAllowed(wc.session, url)) {
        e.preventDefault();
        return callback(true);
      }
      this.note('error', `Certificate error (${error}) for ${url}`);
      callback(false);
    });
    this.#guardOpens(wc);
    wc.on('will-navigate', (e, url) => {
      if (!isAllowedUrl(url)) e.preventDefault();
    });
  }

  /* How the pane and every window it opens handle window.open. A scripted
     popup (window.open with features) is a sign-in flow: Google, GitHub and
     the rest report back through window.opener, so it has to be a real window
     that keeps its opener. That holds for a popup's own popups too, so a 2FA
     helper opened from the sign-in window does not replace it. Plain
     target=_blank links open in the pane rather than in a detached window. */
  #guardOpens(wc) {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isAllowedUrl(url)) return { action: 'deny' };
      if (disposition === 'new-window') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            // Read now, not when the pane was made: a popped-out pane lives in
            // another window, and its popups belong in front of that one.
            parent: this.win,
            autoHideMenuBar: true,
            webPreferences: { ...PANE_PREFS, partition: this.partition },
          },
        };
      }
      this.navigate(url).catch(() => {});
      return { action: 'deny' };
    });
    wc.on('did-create-window', (child, { url }) => {
      // Its first page may be on its way already, before any listener below.
      if (isGoogleSignIn(url)) child.webContents.setUserAgent(firefoxUserAgent());
      // A sign-in window belongs to its pane and goes when the pane does.
      this.popups.add(child);
      paneSession.own(child.webContents, this);
      child.once('closed', () => { this.popups.delete(child); this.#touch(); });
      disguiseGoogleSignInPage(child.webContents);
      child.webContents.on('will-navigate', (e, url) => { if (!isAllowedUrl(url)) e.preventDefault(); });
      this.#guardOpens(child.webContents);
    });
  }

  async #attachDebugger() {
    try {
      this.wc.debugger.attach('1.3');
      this.debuggerAttached = true;
      await this.wc.debugger.sendCommand('Network.enable');
      if (this.viewport) await this.#emulate();
      else if (this.emulationResetPending) await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      if (this.emulation || this.emulationResetPending) await this.#applyEmulation();
    } catch (err) {
      this.debuggerAttached = false;
    }
  }

  #onCdp(method, p) {
    if (method === 'Page.screencastFrame') return this.recorder.onFrame(p);
    this.lastActivity = Date.now();
    if (method === 'Network.requestWillBeSent') {
      this.pending.add(p.requestId);
      // Chromium does not promise a terminal event for every request: a page
      // torn down mid-flight simply stops reporting. Drop the oldest rather
      // than trust that each entry gets claimed.
      if (this.reqs.size >= MAX_INFLIGHT) {
        const oldest = this.reqs.keys().next().value;
        this.reqs.delete(oldest);
        this.pending.delete(oldest);
      }
      this.reqs.set(p.requestId, { url: p.request.url, method: p.request.method, t: Date.now(), ...(STREAM_TYPES.has(p.type) ? { stream: true } : {}) });
    } else if (method === 'Network.responseReceived') {
      const r = this.reqs.get(p.requestId);
      if (r) {
        r.status = p.response.status;
        r.type = p.type;
        if (p.response.mimeType === 'text/event-stream') r.stream = true;
        if (p.response.status >= 400) {
          this.#log(this.network, { kind: 'http', ...r });
        }
      }
    } else if (method === 'Network.loadingFailed') {
      const r = this.reqs.get(p.requestId) || {};
      this.reqs.delete(p.requestId);
      this.pending.delete(p.requestId);
      if (!p.canceled) {
        this.#log(this.network, { kind: 'failed', url: r.url, method: r.method, error: p.errorText });
      }
    } else if (method === 'Network.loadingFinished') {
      this.reqs.delete(p.requestId);
      this.pending.delete(p.requestId);
    }
  }

  // `t` is when the row was logged, even for a request row, which is built
  // from the request's own entry and its start time.
  #log(list, row) {
    const entry = { ...row, t: Date.now(), n: ++this.seq };
    list.push(entry);
    if (list.length > RING) list.shift();
    return entry;
  }

  // A line from Conn itself in the page's console, so the drawer shows it and
  // browser_console tells the agent why something it tried did not happen.
  note(level, message) {
    if (this.wc.isDestroyed()) return;
    this.emit('console', this.#log(this.console, { level, message, source: 'conn' }));
  }

  downloadStarted({ url, file }) {
    this.downloads++;
    this.downloading++;
    this.lastDownload = { url, file };
    this.note('info', `Downloading ${url} to ${file}`);
  }

  downloadEnded() {
    this.downloading = Math.max(0, this.downloading - 1);
    this.#touch();
  }

  async allowCertificate(url) {
    paneSession.allowCertificate(this.wc.session, url);
    return this.navigate(url);
  }

  // A new document numbers its refs on from refBase; one that has the helper
  // already ignores the seed.
  async #inject() {
    try { await this.wc.executeJavaScript(`window.__connRefSeed = ${this.refBase};\n${PAGE_SCRIPT}`, true); } catch { /* page may be gone */ }
  }

  // executeJavaScript reports every throw as "Script failed to execute", which
  // tells the agent nothing. Catch inside the page and carry the message out.
  // Every call also brings back the page's ref count, so the next document
  // starts past every ref this one handed out.
  async #js(expr) {
    await this.#inject();
    const refs = 'window.__conn && window.__conn.refs && window.__conn.refs()';
    const wrapped = `(async () => { try { return { v: await (${expr}), c: ${refs} }; } catch (e) { return { e: String(e && e.message || e), c: ${refs} }; } })()`;
    const r = await this.wc.executeJavaScript(wrapped, true);
    if (r && r.c > this.refBase) this.refBase = r.c;
    if (r && r.e) throw new Error(r.e);
    return r ? r.v : r;
  }

  setBounds(b) {
    this.bounds = b;
    this.box = {
      x: Math.round(b.x), y: Math.round(b.y),
      width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)),
    };
    if (this.borrowed || this.discarded) return;
    this.view.setBounds(this.box);
    if (this.viewport) this.#emulate().catch(() => {});
  }

  // Any state that goes out is a whole snapshot, so it answers a push still
  // waiting: an error card must not be followed by an older-looking state.
  emit(event, ...args) {
    if (event === 'state' && this.pushTimer) { clearTimeout(this.pushTimer); this.pushTimer = null; }
    return super.emit(event, ...args);
  }

  // The keyboard goes back to `prior`, or to the window's own page when
  // nothing had it. Conn in the background is left there: the keyboard is put
  // right when the person comes back to the window.
  #giveBack(prior) {
    const to = prior && !prior.isDestroyed() ? prior : this.win.webContents;
    if (!to || to.isDestroyed() || to === this.wc) return;
    if (this.win.isFocused() || prior) { to.focus(); return; }
    this.win.once('focus', () => {
      if (!this.wc.isDestroyed() && this.wc.isFocused() && !to.isDestroyed()) to.focus();
    });
  }

  // A discarded tab put in the box is made again at once, so the box is never
  // empty; its page follows when the load lands.
  setVisible(v) {
    this.visible = v;
    if (v && this.discarded) this.revive().catch(() => {});
    if (!this.borrowed && !this.discarded) this.view.setVisible(v);
    this.#retune();
    this.#touch();
  }

  /* A hidden tab is throttled like a background tab in any browser: timers
     slow to once a second and rAF stops. That is only wrong while something
     needs the page live: the person looking at it, an agent driving it (its
     waits and timers must run at speed), or a screencast. An agent's calls
     come a model round trip apart, so a hold lingers HOLD_GRACE_MS after the
     last call ends rather than dropping between two steps of one task. */
  hold() {
    this.holds += 1;
    this.#retune();
    this.#touch();
  }

  release() {
    this.holds = Math.max(0, this.holds - 1);
    this.heldUntil = Date.now() + HOLD_GRACE_MS;
    this.#retune();
    this.#touch();
  }

  /* A tab nobody has looked at or driven for DISCARD_AFTER_MS gives its page
     back, the way a browser discards a background tab: the renderer process
     is what a parked tab costs, and a folder of old tabs adds up. The tab
     itself stays, with its id, its place in the strip and its agent, and comes
     back on the url it was on the next time anything needs the page. One
     timer per tab, pushed back by any use, and checked again when it fires. */
  #touch() {
    if (this.disposed) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.#idle(), DISCARD_AFTER_MS);
    this.idleTimer.unref?.();
  }

  #idle() {
    this.idleTimer = null;
    if (this.#discardable()) this.#discard();
    else this.#touch();
  }

  // Anything in doubt keeps the page: a page let go by mistake loses its
  // form and its live state, and one kept costs a process.
  #discardable() {
    if (this.disposed || this.discarded || this.reviving || this.wc.isDestroyed()) return false;
    if (this.visible || this.borrowed || this.holds > 0 || this.heldUntil > Date.now()) return false;
    if (this.recorder.recording || this.popups.size || this.downloading) return false;
    try {
      if (this.wc.isLoading() || this.wc.isDevToolsOpened() || this.wc.isCurrentlyAudible()) return false;
    } catch { return false; }
    return true;
  }

  #discard() {
    const was = this.state();
    // Back and forward come back with the page: the entries and where in them
    // it stood are handed to the new page on revive.
    let history = null;
    try {
      const nav = this.wc.navigationHistory;
      history = { entries: nav.getAllEntries(), index: nav.getActiveIndex() };
    } catch {}
    this.discarded = { ...was, loading: false, recording: false, discarded: true };
    this.discardedHistory = history;
    this.#dropView();
    this.emit('state', this.state());
  }

  /* The page again, on the url it was on. Its refs keep counting from where
     they were, so a ref from before the discard reads as stale rather than
     landing on whatever took its number. Console and network start empty:
     what they held was the old page's. Callers that need the page await this;
     two at once share the one load. */
  revive() {
    if (this.reviving) return this.reviving;
    if (!this.discarded || this.disposed) return Promise.resolve();
    const { url } = this.discarded;
    const history = this.discardedHistory;
    this.discarded = null;
    this.discardedHistory = null;
    this.console.length = 0;
    this.network.length = 0;
    this.reqs.clear();
    this.pending.clear();
    this.#makeView();
    this.reviving = this.#restore(history, url)
      .catch(() => {})
      .then(() => { this.reviving = null; this.#touch(); });
    return this.reviving;
  }

  /* The tab on another cookie store, after Keep cookies changed. A session is
     fixed when a page is made, so the page is let go and made again on the
     new one, at the url it was on, the way a discarded tab comes back. */
  rehome(mode) {
    const partition = partitionFor(this.project, mode);
    if (partition === this.partition || this.disposed) return Promise.resolve();
    if (this.discarded) { this.partition = partition; return Promise.resolve(); }
    const busy = this.reviving || Promise.resolve();
    return busy.then(() => {
      if (this.disposed) return;
      for (const w of this.popups) { try { if (!w.isDestroyed()) w.destroy(); } catch {} }
      this.popups.clear();
      this.recorder.end('closed');
      this.#discard();
      this.partition = partition;
      return this.revive();
    });
  }

  // Cookies copied in from another browser, onto this tab's own store.
  async importCookies(cookies) {
    let ok = 0;
    const failed = [];
    for (const c of cookies) {
      try { await this.wc.session.cookies.set(c); ok++; } catch { failed.push(c.name); }
    }
    return { ok: true, imported: ok, failed: failed.length };
  }

  // The old history if every entry is still one the pane may open, else just
  // the url it was on.
  #restore(history, url) {
    const ok = history?.entries?.length && history.entries.every((e) => isAllowedUrl(e.url))
      && history.index >= 0 && history.index < history.entries.length;
    if (ok) {
      const settled = settle(this.wc);
      return this.wc.navigationHistory.restore({ entries: history.entries, index: history.index })
        .then(() => settled)
        .catch(() => (url && isAllowedUrl(url) ? this.navigate(url) : undefined));
    }
    return url && isAllowedUrl(url) ? this.navigate(url) : Promise.resolve();
  }

  // The view and its page go; the tab object stays. Shared by discard and
  // dispose so a page is let go one way.
  #dropView() {
    clearTimeout(this.retuneTimer);
    clearTimeout(this.pushTimer);
    this.pushTimer = null;
    try { if (this.debuggerAttached) this.wc.debugger.detach(); } catch {}
    this.debuggerAttached = false;
    try { this.win.contentView.removeChildView(this.view); } catch {}
    try { this.wc.close(); } catch {}
  }

  #retune() {
    if (this.wc.isDestroyed()) return;
    clearTimeout(this.retuneTimer);
    this.retuneTimer = null;
    const grace = this.heldUntil - Date.now();
    const live = this.visible || this.holds > 0 || grace > 0 || this.recorder.recording;
    if (this.throttled === live) {
      this.throttled = !live;
      try { this.wc.setBackgroundThrottling(!live); } catch {}
    }
    if (!this.visible && !this.holds && grace > 0) this.retuneTimer = setTimeout(() => this.#retune(), grace + 50);
  }

  // The project this pane belonged to has closed. A WebContentsView left in the
  // window keeps a renderer process alive and holds the debugger open, and
  // neither of those has anything left to show, so both go.
  dispose() {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    this.recorder.end('closed');
    this.#dropView();
    for (const w of this.popups) { try { if (!w.isDestroyed()) w.destroy(); } catch {} }
    this.popups.clear();
    this.removeAllListeners();
  }

  // A still of the page, for the shell to paint in the pane's place while the
  // real view is hidden. Nothing lands on disk: this is thrown away seconds
  // later, and screenshot() is the one that keeps a file.
  async still() {
    if (this.discarded) return null;
    try {
      // Cropped to the view: under an emulated viewport the capture comes back
      // at the emulated size, with the scaled page in its corner.
      const { width, height } = this.view.getBounds();
      const img = await this.wc.capturePage({ x: 0, y: 0, width, height });
      return img.isEmpty() ? null : img.toDataURL();
    } catch {
      return null;
    }
  }

  // A read: a discarded tab answers from what it remembered, and stays let go.
  state() {
    if (this.discarded) {
      return { ...this.discarded, viewport: this.viewport ? `${this.viewport.width}x${this.viewport.height}` : '', emulation: emulation.summary(this.emulation) };
    }
    return {
      url: this.wc.getURL(),
      title: this.wc.getTitle(),
      loading: this.wc.isLoading(),
      canGoBack: this.wc.navigationHistory.canGoBack(),
      canGoForward: this.wc.navigationHistory.canGoForward(),
      favicon: this.favicon || '',
      // The agent can set this too, and the shell has to draw the frame for it.
      viewport: this.viewport ? `${this.viewport.width}x${this.viewport.height}` : '',
      emulation: emulation.summary(this.emulation),
      recording: this.recorder.recording,
    };
  }

  // --- agent-facing tools -------------------------------------------------

  async navigate(url, { timeout = 30000 } = {}) {
    let target;
    try {
      target = normalizeUrl(url, { engine: this.searchEngine() });
    } catch (e) {
      const err = e.message || String(e);
      this.emit('state', { ...this.state(), error: err, failedUrl: String(url) });
      return { ...this.state(), requested: String(url), error: err };
    }
    const done = new Promise((res) => {
      const finish = () => { clearTimeout(t); cleanup(); res(); };
      const fail = (_e, code, desc, _url, isMainFrame) => {
        if (!isMainFrameNavFail(isMainFrame, code)) return;
        clearTimeout(t);
        cleanup();
        res({ error: `${desc} (${code})` });
      };
      const cleanup = () => {
        this.wc.off('did-finish-load', finish);
        this.wc.off('did-fail-load', fail);
      };
      const t = setTimeout(() => { cleanup(); res({ warning: 'load timed out, returning current state' }); }, timeout);
      this.wc.once('did-finish-load', finish);
      this.wc.on('did-fail-load', fail);
    });
    this.console.length = 0;
    this.network.length = 0;
    // These describe the page being left. waitFor({networkIdle}) reads
    // pending.size, so a stale entry here hangs the next wait to its timeout.
    this.reqs.clear();
    this.pending.clear();
    let loadError = null;
    let superseded = false;
    const downloads = this.downloads;
    await this.wc.loadURL(target).catch((e) => {
      // Another navigation started before this one finished, so this load was
      // dropped for it. That is not a page failing to load, and reporting it as
      // one put the error card over the page that did load.
      if (e.errno === ERR_ABORTED || e.code === 'ERR_ABORTED') superseded = true;
      else loadError = e.message;
    });
    // A link to a file is dropped as a page load the moment it turns out to
    // be a download, which reads as aborted or failed, and the session's
    // will-download can land a moment after loadURL has already rejected.
    if (loadError || superseded) {
      for (let i = 0; i < 10 && this.downloads === downloads; i++) await sleep(100);
    }
    if (this.downloads !== downloads) {
      return { ...this.state(), requested: target, download: this.lastDownload, note: `downloaded to ${this.lastDownload.file}, the page did not change` };
    }
    if (superseded) return { ...this.state(), requested: target, warning: 'superseded by another navigation' };
    const r = await done;
    await this.#inject();
    const out = { ...this.state(), requested: target, ...(loadError ? { error: loadError } : {}), ...(r || {}) };
    if (out.error) {
      this.emit('state', { ...this.state(), error: out.error, failedUrl: target });
    }
    return out;
  }

  async back() {
    if (!this.wc.navigationHistory.canGoBack()) return { ...this.state(), note: 'no earlier entry in history' };
    this.wc.navigationHistory.goBack();
    await settle(this.wc);
    return this.state();
  }
  async forward() {
    if (!this.wc.navigationHistory.canGoForward()) return { ...this.state(), note: 'no later entry in history' };
    this.wc.navigationHistory.goForward();
    await settle(this.wc);
    return this.state();
  }
  async reload() { this.wc.reload(); await settle(this.wc); return this.state(); }
  async hardReload() { this.wc.reloadIgnoringCache(); await settle(this.wc); return this.state(); }
  async clearData(kind) {
    const ses = this.wc.session;
    if (kind === 'cache') await ses.clearCache();
    else if (kind === 'cookies') await ses.clearStorageData({ storages: ['cookies'] });
    else if (kind === 'history') {
      this.wc.navigationHistory.clear();
    }
    return { ok: true };
  }
  async stop() { this.wc.stop(); return this.state(); }

  async find(query, max = 20) {
    await this.#settled();
    return this.#js(`window.__conn.find(${JSON.stringify(String(query ?? ''))}, ${Math.max(1, Math.floor(Number(max) || 20))})`);
  }

  async snapshot(opts = {}) {
    await this.#settled();
    return this.#js(`window.__conn.snapshot(${JSON.stringify(opts)})`);
  }

  // The defaults are what the conn CLI prints. An agent's tools ask for less
  // (READ in shared/browser-tools.js), and a cut says how much there was.
  async text(max) {
    const cap = Number(max) || 20000;
    const t = await this.#js('window.__conn.text()');
    return t.length > cap ? `${cut(t, cap)}\n… truncated at ${cap} of ${t.length} characters; pass max for more` : t;
  }

  async html(max) {
    const cap = Number(max) || 200000;
    // Without Conn's own pointer, whose reset style alone runs to 5,000
    // characters and is not the page's. The copy is made in a document of its
    // own, which loads nothing: a copy made in the page fetches its images again.
    const h = await this.#js(`(() => { const d = document.implementation.createHTMLDocument('').importNode(document.documentElement, true);
      d.querySelectorAll('#__conn-cursor, [data-conn-ripple]').forEach((n) => n.remove());
      return d.outerHTML; })()`);
    return h.length > cap ? `${cut(h, cap)}\n<!-- truncated at ${cap} of ${h.length} characters; pass max for more -->` : h;
  }

  // Until the page has drawn a frame, Chromium has nothing to hit-test a press
  // against and drops it, though the move before it gets through. A page that
  // has just loaded often has not drawn yet. One the window is about to put in
  // the box draws once it is there, so that wait comes first: waking a tab
  // while the window moves it into the box shifts it under the press. A tab
  // that is still parked after it, such as a subagent's behind the person's,
  // only draws while #awake shows it.
  async click(target, opts = {}) {
    if (!target && !(Number.isFinite(opts.x) && Number.isFinite(opts.y))) throw new Error('click needs a target, or x and y');
    return this.#input('click', () => this.#press(target, opts));
  }

  // A real drag: press at `from`, move there in steps with the button held,
  // release at `to`. Each end is a ref, a selector or { x, y } in the viewport.
  async drag(from, to, { steps = 10 } = {}) {
    return this.#input('drag', async () => {
      const a = await this.#where(from, 'move');
      const b = await this.#where(to);
      const n = Math.max(1, Math.min(100, Math.floor(Number(steps) || 10)));
      // Through the debugger when it is ours: each event is delivered and
      // acknowledged in turn. sendInputEvent's moves wait for a frame, and a
      // hidden tab woken by #awake stops drawing after its first, so every
      // move after the first was lost there.
      const cdp = this.debuggerAttached;
      const send = (type, x, y, buttons) => (cdp
        ? this.wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
        : (this.wc.sendInputEvent({ type: { mouseMoved: 'mouseMove', mousePressed: 'mouseDown', mouseReleased: 'mouseUp' }[type], x, y, button: 'left', clickCount: 1, ...(buttons && type === 'mouseMoved' ? { modifiers: ['leftbuttondown'] } : {}) }), Promise.resolve()));
      // A hidden tab only takes input while it draws, and a woken view stops
      // drawing after one frame. A screencast, acknowledged frame by frame,
      // keeps it drawing for the length of the drag (as a recording does).
      const cast = cdp && !this.visible && !this.recorder.recording;
      const ack = (_e, method, params) => {
        if (method === 'Page.screencastFrame') this.wc.debugger.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
      };
      if (cast) {
        this.wc.debugger.on('message', ack);
        await this.wc.debugger.sendCommand('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 64, maxHeight: 64 }).catch(() => {});
      }
      try {
      await send('mouseMoved', a.x, a.y, 0);
      await send('mousePressed', a.x, a.y, 1);
      for (let i = 1; i <= n; i++) {
        const x = Math.round(a.x + ((b.x - a.x) * i) / n);
        const y = Math.round(a.y + ((b.y - a.y) * i) / n);
        await send('mouseMoved', x, y, 1);
        await sleep(16);
      }
      await this.#js(`window.__conn.cursor(${b.x}, ${b.y}, "click")`).catch(() => {});
      await send('mouseReleased', b.x, b.y, 0);
      } finally {
        if (cast) {
          await this.wc.debugger.sendCommand('Page.stopScreencast').catch(() => {});
          this.wc.debugger.off('message', ack);
        }
      }
      await sleep(120);
      return { ok: true, dragged: `${label(from)} to ${label(to)}`, from: a, to: b };
    });
  }

  // Mouse input needs a page that has drawn: one that has not drops the
  // event. A tab still parked after the window's own move only draws while
  // #awake shows it.
  async #input(what, fn) {
    if (await this.#drawn()) return fn();
    if (this.visible) throw new Error(`the page has not drawn a frame in 2 s, so the ${what} was not sent`);
    return this.#awake(async () => {
      if (!await this.#drawn()) throw new Error(`the page has not drawn a frame in 2 s, so the ${what} was not sent`);
      return fn();
    });
  }

  // A point in the viewport, from a ref, a selector or { x, y }, with the
  // pointer drawn there when `show` names a kind.
  async #where(at, show) {
    if (at && typeof at === 'object') {
      const x = Math.round(Number(at.x));
      const y = Math.round(Number(at.y));
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('a point needs numeric x and y');
      if (show) await this.#js(`window.__conn.cursor(${x}, ${y}, ${JSON.stringify(show)})`).catch(() => {});
      return { x, y };
    }
    const p = await this.#js(`window.__conn.point(${JSON.stringify(at)}${show ? `, ${JSON.stringify(show)}` : ''})`);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }

  /* After an action, a short wait for the page to stop changing: up to
     `budget` ms for its DOM to go 150 ms without a mutation. A page that did
     not change since the action returns at once. caused() calls this with
     what is left of its own wait, so the two never add up. */
  async quiet(budget) {
    if (budget <= 0 || this.wc.isDestroyed()) return;
    await this.#js(`window.__conn.settle(${QUIET_MS}, ${Math.round(budget)})`).catch(() => {});
  }

  /* The window brings a view into the box over several frames: shown off
     the window's edge, then at no size, then grown to the column, and the
     page inside still reports its old size until it lays out again. A view
     with no size or off the window has no surface to copy ("Current display
     surface not available for capture"), and a page laid out at no size has
     a 1x1 viewport in which every element looks hidden. Calls a model round
     trip apart never met that; a batch's next step does. So a read waits for
     the window to finish: the view parked, or in the box at a real size and
     drawn there once. A parked view draws nothing until #awake shows it. */
  async #settled() {
    const until = Date.now() + 2000;
    while (this.#moving() && Date.now() < until) await sleep(16);
    if (this.visible) await this.#drawn();
  }

  #moving() {
    const b = this.box;
    if (!b.width || !b.height) return true;
    if (!this.visible) return false;
    const [w, h] = this.win.getContentSize();
    return b.x >= w || b.y >= h || b.x + b.width <= 0 || b.y + b.height <= 0;
  }

  #drawn() {
    return this.#js(`Promise.race([
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
      new Promise((r) => setTimeout(() => r(false), 2000)),
    ])`);
  }

  /* A double or triple click is that many presses, each counting up, the
     way a real mouse sends them: Chromium fires click on each and dblclick on
     the second, and a lone press that says 2 is not a double click to every
     page. Modifiers ride on every event, so shift-click and ctrl-click reach
     the page's handlers with shiftKey and ctrlKey set. */
  async #press(target, { button = 'left', clickCount = 1, modifiers = [], x, y }) {
    const p = await this.#where(target || { x, y }, 'click');
    const base = { x: p.x, y: p.y, button, modifiers: [...modifiers] };
    const n = Math.max(1, Math.min(3, Math.floor(Number(clickCount) || 1)));
    this.wc.sendInputEvent({ type: 'mouseMove', ...base });
    for (let i = 1; i <= n; i++) {
      this.wc.sendInputEvent({ type: 'mouseDown', ...base, clickCount: i });
      this.wc.sendInputEvent({ type: 'mouseUp', ...base, clickCount: i });
    }
    await sleep(120);
    return { ok: true, clicked: target || `${p.x},${p.y}`, at: base };
  }

  async hover(target) {
    return this.#awake(async () => {
      const p = await this.#js(`window.__conn.point(${JSON.stringify(target)}, "move")`);
      this.wc.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x), y: Math.round(p.y) });
      await sleep(80);
      return { ok: true };
    });
  }

  async fill(target, value) { return this.#js(`window.__conn.fill(${JSON.stringify(target)}, ${JSON.stringify(value)})`); }
  async select(target, value) { return this.#js(`window.__conn.select(${JSON.stringify(target)}, ${JSON.stringify(value)})`); }

  async type(text, { target, delay = 12 } = {}) {
    return this.#awake(async () => {
      if (target) await this.#js(`window.__conn.focus(${JSON.stringify(target)})`);
      for (const ch of String(text)) {
        this.#sendKey(ch);
        if (delay) await sleep(delay);
      }
      return { ok: true, typed: text.length };
    });
  }

  async press(key, { modifiers = [] } = {}) {
    const parts = String(key).split('+');
    const raw = parts.pop();
    const mods = [...modifiers, ...parts.map((m) => m.toLowerCase().replace('cmd', 'meta').replace('ctrl', 'control'))];
    const keyCode = KEY_ALIASES[raw.toLowerCase()] || raw;
    return this.#awake(async () => {
      this.#sendKey(keyCode, mods);
      await sleep(80);
      return { ok: true, key: `${mods.join('+')}${mods.length ? '+' : ''}${keyCode}` };
    });
  }

  #sendKey(keyCode, modifiers = []) {
    this.wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    // Chromium only runs the default action (implicit form submit, text entry)
    // when a char event follows the keydown.
    if (keyCode.length === 1) this.wc.sendInputEvent({ type: 'char', keyCode, modifiers });
    else if (keyCode === 'Return') this.wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
    else if (keyCode === 'Tab') this.wc.sendInputEvent({ type: 'char', keyCode: '\t', modifiers });
    this.wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }

  async scroll(dy = 400, dx = 0) { return this.#js(`window.__conn.scroll(${Number(dy)}, ${Number(dx)})`); }
  async scrollTo(target) { return this.#js(`window.__conn.scrollTo(${JSON.stringify(target)})`); }
  async highlight(target) { return this.#js(`window.__conn.highlight(${JSON.stringify(target)})`); }

  async pick() {
    this.wc.focus(); // the human is about to move the mouse over the pane
    return this.#js('window.__conn.pick()');
  }

  async cancelPick() {
    return this.#js('window.__conn.cancelPick && window.__conn.cancelPick()');
  }

  async evaluate(code) {
    const value = await this.wc.executeJavaScript(wrapEvaluate(code), true);
    return value === undefined ? null : value;
  }

  async waitFor({ selector, ms, networkIdle, timeout = 10000 } = {}) {
    if (ms) { await sleep(ms); return { ok: true, waited: ms }; }
    if (selector) { await this.#js(`window.__conn.waitFor(${JSON.stringify(selector)}, ${timeout})`); return { ok: true, selector }; }
    if (networkIdle !== false) {
      const started = Date.now();
      let quietSince = Date.now();
      while (Date.now() - started < timeout) {
        if (this.pending.size === 0 && !this.wc.isLoading()) {
          if (Date.now() - quietSince > 500) return { ok: true, idle: true };
        } else quietSince = Date.now();
        await sleep(100);
      }
      return { ok: true, idle: false, note: 'timed out waiting for network idle' };
    }
    return { ok: true };
  }

  /* A parked view draws no frames, so there is nothing to copy a screenshot
     from and nothing to hit-test a mouse or key event against, and a tab
     parked behind another is exactly what an agent working off screen drives.
     For the length of one capture or input the view is shown one pixel large
     in the window's corner, laid out at its own size, so the renderer draws it
     and nobody sees it. Shown under the pane in the box
     instead, it drew one frame and then stopped as occluded; off the window it
     never drew at all.

     The window can move the tab into the box mid-capture. A size it gave the
     view while the override held was lost when the override went, and the
     page stayed laid out at one pixel. So while the view is borrowed the
     window's moves are only noted, and land once the override is gone. */
  async #awake(fn) {
    if (this.visible || !this.debuggerAttached) return fn(false);
    // A screencast keeps the view drawing at its own size. Shrinking it to one
    // pixel for the capture would put that size in the video.
    if (this.recorder.recording) return fn(true);
    const { width, height } = this.viewport || this.box;
    this.borrowed = true;
    this.view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
    this.view.setVisible(true);
    try {
      await this.wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height,
        deviceScaleFactor: this.emulation?.deviceScaleFactor || 0, mobile: !!this.emulation?.mobile });
      return await fn(true);
    } finally {
      if (this.viewport) await this.#emulate().catch(() => {});
      else await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
      this.borrowed = false;
      this.view.setBounds(this.box);
      this.view.setVisible(this.visible);
    }
  }

  // The visible page, or `clip` of it. A woken view is read through the
  // debugger, which asks the renderer for a frame rather than copying one the
  // compositor may not have yet.
  async #grab(clip, woken) {
    if (!woken) return this.wc.capturePage(clip);
    const res = await this.wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    });
    return nativeImage.createFromBuffer(Buffer.from(res.data, 'base64'));
  }

  // `clip` is a box in the viewport, { x, y, w, h }, for an area picked by hand.
  // The PNG is the whole capture, for people and the screenshot library;
  // `model` is the small JPEG beside it that the agent is actually sent.
  async screenshot({ fullPage = false, target, clip, name, detail } = {}) {
    // The pointer the last action left on the page is for the human watching
    // the pane, not for whoever reads this file.
    await this.#js('window.__conn.cursorHide()').catch(() => {});
    await this.#settled();
    const image = await this.#awake(async (woken) => {
      if (clip) {
        return this.#grab({
          x: Math.max(0, Math.round(clip.x)), y: Math.max(0, Math.round(clip.y)),
          width: Math.max(1, Math.round(clip.w)), height: Math.max(1, Math.round(clip.h)),
        }, woken);
      }
      if (target) {
        const p = await this.#js(`window.__conn.point(${JSON.stringify(target)})`);
        const r = p.rect;
        return this.#grab({
          x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)),
          width: Math.round(r.w), height: Math.round(r.h),
        }, woken);
      }
      if (fullPage && this.debuggerAttached) {
        const metrics = await this.wc.debugger.sendCommand('Page.getLayoutMetrics');
        const cs = metrics.cssContentSize || metrics.contentSize;
        const res = await this.wc.debugger.sendCommand('Page.captureScreenshot', {
          format: 'png', captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: cs.width, height: Math.min(cs.height, 20000), scale: 1 },
        });
        return nativeImage.createFromBuffer(Buffer.from(res.data, 'base64'));
      }
      return this.#grab(undefined, woken);
    });
    const file = screenshotFilePath(this.shotDir, name);
    const png = image.toPNG();
    fs.writeFileSync(file, png, { mode: 0o600 });
    const model = modelCopy(png, file, { high: detail === 'high', fullPage: fullPage && !clip && !target });
    this.#pruneShots();
    const size = image.getSize();
    return { path: file, width: size.width, height: size.height, model };
  }

  async record({ action, name, maxSeconds } = {}, { library = false } = {}) {
    if (action === 'start') {
      if (library && !name) name = `conn-recording-${new Date().toLocaleString('sv').replace(/[: ]/g, '-')}`;
      const where = library
        ? { dir: path.join(app.getPath('videos'), 'Conn'), keep: null }
        : { dir: ensurePrivateDir('conn-recordings'), keep: MAX_RECORDINGS, forModel: true };
      return this.recorder.start({ ...where, name, maxSeconds, announce: library });
    }
    if (action === 'stop') return this.recorder.stop();
    throw new Error('record needs action "start" or "stop"');
  }

  // Oldest first, by mtime. Cheap enough to run after each capture: the cap is
  // small and readdir on a flat temp folder is not worth scheduling around.
  // A shot's model copy goes with it.
  #pruneShots() {
    try {
      const files = fs.readdirSync(this.shotDir)
        .filter((f) => f.endsWith('.png'))
        .map((f) => {
          const full = path.join(this.shotDir, f);
          try { return { full, at: fs.statSync(full).mtimeMs }; } catch { return null; }
        })
        .filter(Boolean);
      if (files.length <= MAX_SHOTS) return;
      files.sort((a, b) => a.at - b.at);
      for (const { full } of files.slice(0, files.length - MAX_SHOTS)) {
        try { fs.unlinkSync(full); } catch {}
        try { fs.unlinkSync(modelPath(full)); } catch {}
      }
    } catch {}
  }

  /* The view is the device frame the shell drew, in window pixels: shrunk to
     fit the pane and grown by the shell's zoom. The page lays out at the size
     asked for either way, so it is scaled to the frame, or a desktop size
     comes out cropped and a phone size leaves a gutter. */
  async #emulate() {
    const { width, height } = this.viewport;
    const frame = this.bounds?.width;
    const scale = frame > 0 ? frame / width : 1;
    await this.wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: this.emulation?.deviceScaleFactor || 0, mobile: !!this.emulation?.mobile, scale,
    });
  }

  async #applyEmulation() {
    for (const [method, args] of emulation.overrides(this.emulation)) await this.wc.debugger.sendCommand(method, args);
    this.emulationResetPending = false;
  }

  async setViewport(width, height, options = {}) {
    if (!this.debuggerAttached) return { error: 'debugger not attached' };
    const previous = this.emulation;
    const previousViewport = this.viewport;
    const next = emulation.configure(previous, { ...options,
      ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}),
    }, this.box);
    this.emulation = next;
    this.viewport = { width: next.width, height: next.height };
    try {
      await this.#emulate();
      await this.#applyEmulation();
      this.wc.setUserAgent(next.userAgent || app.userAgentFallback);
    } catch (error) {
      this.emulation = previous;
      this.viewport = previousViewport;
      this.emulationResetPending = true;
      // A failed protocol call must not leave a partly applied environment.
      if (this.viewport) await this.#emulate().catch(() => {});
      else await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await this.#applyEmulation().catch(() => {});
      throw error;
    }
    this.emit('state', this.state());
    return { ok: true, width: next.width, height: next.height, emulation: emulation.summary(next) };
  }

  async clearViewport() {
    this.viewport = null;
    this.emulation = null;
    this.emulationResetPending = true;
    this.wc.setUserAgent(app.userAgentFallback);
    this.emit('state', this.state());
    if (!this.debuggerAttached) return { ok: true };
    await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    await this.#applyEmulation();
    return { ok: true };
  }

  consoleLog({ level, limit = 50 } = {}) {
    let list = this.console;
    if (level) list = list.filter((c) => c.level === level);
    return list.slice(-limit);
  }

  networkLog({ limit = 50 } = {}) { return this.network.slice(-limit); }

  /* An action's report: the console errors and warnings and the failed
     requests the page logged in its window, as rows, for the action's own
     result. The window opens where the last report closed, so each row is
     told once, and one that came between two actions is told by the second,
     its time saying it came before that action began (`since`). The first
     report on a pane starts at its action. After the beat, requests the
     action set off get up to SETTLE_MS to finish, so a click whose fetch
     fails says so; with none in flight it returns then. */
  async caused(since, { settle = false } = {}) {
    await sleep(BEAT_MS);
    const until = Date.now() + SETTLE_MS;
    const busy = () => [...this.reqs.values()].some((r) => r.t >= since && !r.stream);
    if (busy()) {
      while (busy() && Date.now() < until) await sleep(50);
      await sleep(50); // a page's own catch logs a beat after the failure
    }
    if (settle) await this.quiet(until - Date.now());
    const told = this.reported;
    const fresh = (r) => (told === null ? r.t >= since : r.n > told);
    const rows = [
      ...this.console.filter((c) => fresh(c) && (c.level === 'error' || c.level === 'warning') && !ELECTRON_SOURCE.test(String(c.source || '')))
        .map((c) => ({ kind: 'console', level: c.level, text: c.message, source: c.source, t: c.t, n: c.n })),
      ...this.network.filter(fresh).map((r) => (r.kind === 'navigation-failed'
        ? { kind: 'request', page: true, status: `${r.desc} (${r.code})`, text: r.url, t: r.t, n: r.n }
        : { kind: 'request', status: r.status || r.error, method: r.method, text: r.url, t: r.t, n: r.n })),
    ].sort((a, b) => a.n - b.n);
    const from = told === null ? since : this.reportedAt;
    this.reported = this.seq;
    this.reportedAt = Date.now();
    return { from, since, until: this.reportedAt, rows };
  }

  // Docked under the page, or in a window of its own.
  toggleDevTools(detached = false) {
    if (this.wc.isDevToolsOpened()) this.wc.closeDevTools();
    else this.#openDevTools(detached);
    return { open: this.wc.isDevToolsOpened() };
  }

  // DevTools cannot change dock while open, so it is closed and opened again.
  // Opening it from inside devtools-closed does nothing, so the reopen waits a
  // tick. The devtools-closed handler takes the debugger back first, and
  // opening gives it up again.
  redockDevTools(detached) {
    if (this.wc.isDestroyed() || !this.wc.isDevToolsOpened()) return;
    this.wc.once('devtools-closed', () => setTimeout(() => {
      if (!this.wc.isDestroyed()) this.#openDevTools(detached);
    }, 0));
    this.wc.closeDevTools();
  }

  #openDevTools(detached) {
    if (this.debuggerAttached) { try { this.wc.debugger.detach(); } catch {} this.debuggerAttached = false; }
    this.wc.openDevTools({ mode: detached ? 'detach' : 'bottom' });
  }

  // Which window the view is painted in. A page moved into a window of its own
  // keeps its tab, its history and its debugger; only the parent changes.
  moveTo(win) {
    if (win === this.win) return;
    if (!this.discarded) { try { this.win.contentView.removeChildView(this.view); } catch {} }
    this.win = win;
    // A discarded page is made in whichever window it is in when it comes back.
    if (!this.discarded) win.contentView.addChildView(this.view);
    // Open sign-in windows follow the pane, or they sit behind the window it
    // moved to.
    for (const w of this.popups) { try { if (!w.isDestroyed()) w.setParentWindow(win); } catch {} }
  }
}

// Whether code is a single expression can't be guessed from its shape (an
// arrow function has a `=>` but is still one expression; `const x = 1` has
// neither `return` nor `=>` but is a statement). Ask a real parser instead:
// `new Function` throws a SyntaxError for the expression form without running
// anything, so the wrong guess never reaches the page. Code that already uses
// `return` keeps working: wrapping it as an expression is itself a syntax
// error, which is exactly what sends it down the statement path.
//
// The closing wrapper always goes on its own line: code ending in a `//`
// comment (`document.title // x`) would otherwise swallow whatever came next
// on the same line, `) })()` included, into the comment.
function wrapEvaluate(code) {
  const asExpression = `(async () => { return (${code}\n) })()`;
  try {
    new Function(`return ${asExpression}`); // eslint-disable-line no-new-func
    return asExpression;
  } catch {
    return `(async () => { ${code}\n})()`;
  }
}

// The copy of a screenshot the agent is sent, encoded once here so the stdio
// MCP server, which has no nativeImage, only has to read a file. Decoded from
// the PNG rather than resized off the capture, so the sizes are the file's own
// pixels whatever the display's scale factor.
const SHOT_QUALITY = 78;
const modelPath = (png) => png.replace(/\.png$/, '.sent.jpg');

function modelCopy(png, file, opts) {
  const flat = nativeImage.createFromBuffer(png);
  const { width, height } = flat.getSize();
  const fit = modelFit(width, height, opts);
  let img = fit.cropped ? flat.crop({ x: 0, y: 0, width, height: fit.cropHeight }) : flat;
  if (fit.width !== width) img = img.resize({ width: fit.width, height: fit.height, quality: 'good' });
  const out = modelPath(file);
  fs.writeFileSync(out, img.toJPEG(SHOT_QUALITY), { mode: 0o600 });
  return { path: out, width: fit.width, height: fit.height, mime: 'image/jpeg', ...(fit.cropped ? { cropped: true } : {}) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One end of a drag, as the result names it.
const label = (at) => (at && typeof at === 'object' ? `${Math.round(at.x)},${Math.round(at.y)}` : String(at));
const settle = (wc) => new Promise((res) => {
  const t = setTimeout(res, 8000);
  wc.once('did-stop-loading', () => { clearTimeout(t); res(); });
});

// What the address bar shows under a half-typed phrase. Fetched here rather
// than in the window, whose content policy keeps it off the network, and on
// the default session so a search engine never sees the pane's cookies. Any
// failure is an empty list: suggestions are a nicety, never an error.
const SUGGEST_MAX = 6;
const SUGGEST_TIMEOUT_MS = 1500;

async function searchSuggestions(query, engine) {
  const q = String(query || '').trim();
  if (!q || q.length > 200) return [];
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SUGGEST_TIMEOUT_MS);
  try {
    const { suggest, parse } = engineOf(engine);
    const res = await net.fetch(suggest(q), { signal: ctrl.signal, credentials: 'omit' });
    if (!res.ok || res.status === 204) return [];
    const list = parse(JSON.parse(await res.text()));
    return list.filter((v) => typeof v === 'string' && v).slice(0, SUGGEST_MAX);
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

module.exports = { searchSuggestions, BrowserPane, normalizeUrl, isAllowedUrl, partitionFor, COOKIE_MODES, wrapEvaluate, chromeUserAgent, firefoxUserAgent, asFirefox, modelCopy };
