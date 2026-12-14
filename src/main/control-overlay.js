'use strict';
// A see-through view laid over a preview while an agent drives it. The page is
// a native view, so nothing the app shell draws can sit on top of it; this is a
// second native view stacked above it. Mouse and wheel input over the page lands
// here, so the person cannot scroll or click the page out from under the agent,
// while the agent's own input goes to the page's webContents directly and never
// passes through this. Screenshots and recordings read the page alone.
const path = require('path');
const { WebContentsView, webContents } = require('electron');

const DIR = path.join(__dirname, '..', 'overlay');

class ControlOverlay {
  constructor() {
    this.view = null;
    this.host = null;
    this.tab = null;
    this.caption = '';
    this.mode = 'agent';
    this.look = { theme: 'dark', brand: '' };
    this.step = null;
  }

  #make() {
    this.view = new WebContentsView({
      webPreferences: { preload: path.join(DIR, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    this.view.setBackgroundColor('#00000000');
    const wc = this.view.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    // A document committing its first load takes the keyboard. This one has
    // no use for it, so whatever the person was typing in gets it back.
    let prior = webContents.getFocusedWebContents();
    wc.on('focus', () => {
      const to = prior;
      if (to) setTimeout(() => { if (!to.isDestroyed() && !wc.isDestroyed() && wc.isFocused()) to.focus(); }, 0);
    });
    wc.on('did-finish-load', () => {
      setTimeout(() => { prior = null; }, 200);
      this.#tell();
      // The step that put this overlay up was sent before its document loaded.
      if (this.step && Date.now() - this.step.at < 2000) wc.send('overlay:act', { text: this.step.text });
    });
    wc.loadFile(path.join(DIR, 'overlay.html'));
  }

  #tell() {
    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.webContents.send('overlay:state', { caption: this.caption, mode: this.mode, ...this.look });
    }
  }

  // The app's resolved theme and brand colour, so the pill matches the window.
  setLook(look) {
    if (look.theme === this.look.theme && look.brand === this.look.brand) return;
    this.look = look;
    this.#tell();
  }

  // Over `tab`, filling `bounds` of `host`. Re-stacked on top each time, because
  // a page moved between windows is added again and lands above everything.
  // `mode` is 'agent' while an agent drives, a shield over the whole page, or
  // 'human' once the person has it, when the view is only the Hand back pill.
  show(host, bounds, { tab, caption, mode = 'agent' }) {
    if (!this.view) this.#make();
    if (this.host !== host) {
      try { this.host?.contentView.removeChildView(this.view); } catch { /* window already gone */ }
      this.host = host;
    }
    if (host.contentView.children.at(-1) !== this.view) host.contentView.addChildView(this.view);
    this.view.setBounds(bounds);
    this.view.setVisible(true);
    this.tab = tab;
    if (caption !== this.caption || mode !== this.mode) {
      this.caption = caption;
      this.mode = mode;
      this.#tell();
    }
  }

  // The agent's step on this page, shown on the page for a moment.
  act(text) {
    if (this.mode !== 'agent' || !this.view || this.view.webContents.isDestroyed()) return;
    this.step = { text, at: Date.now() };
    this.view.webContents.send('overlay:act', { text });
  }

  hide() {
    this.tab = null;
    this.view?.setVisible(false);
  }

  owns(wc) {
    return !!this.view && this.view.webContents === wc;
  }

  focus() {
    this.view?.webContents.focus();
  }

  dispose() {
    if (!this.view) return;
    try { this.host?.contentView.removeChildView(this.view); } catch { /* window already gone */ }
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
    this.view = null;
    this.host = null;
    this.tab = null;
  }
}

module.exports = { ControlOverlay };
