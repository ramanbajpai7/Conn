'use strict';
/* Background mode (teammates phase 4, spec section 7): Conn kept running
   with its window closed, so routines still happen.

   A run needs the window's renderer, which owns the chats and their queues,
   so closing the window hides it rather than destroying it: the renderer,
   the chats and every phase 3 path keep working unchanged. Only the process
   that holds the scheduler does this, and only with the setting on; any
   other window closes and quits as before.

   Separately, the Hide to tray button hides the window whatever the setting
   says (the owner's decision), so Close keeps quitting for people who never
   turned background mode on, and hiding is always one click away.

   Here: hiding on close, the tray and its menu, starting at login (Windows'
   login item, a Linux autostart file), `--background` at start, and the
   handoff that lets a second launch show the hidden window instead of
   opening another. */
const fs = require('fs');
const os = require('os');
const path = require('path');


const startHidden = () => process.argv.includes('--background');

// The folder a launch names, if any: then it is not a bare relaunch.
function namesFolder(argv = process.argv, env = process.env, isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } }) {
  if (env.CONN_CWD) return true;
  const args = argv.slice(process.defaultApp ? 2 : 1);
  return args.some((a) => a && !a.startsWith('-') && isDir(a));
}

/* What the Linux autostart entry runs: the AppImage itself when there is
   one (its execPath is inside a mount that goes away), else this binary,
   with the app's folder for a checkout and --no-sandbox when this process
   needed it, as openInNewWindow starts a second window. */
function launchCommand({ appPath = '', execPath = process.execPath, appImage = process.env.APPIMAGE, argv = process.argv, defaultApp = process.defaultApp } = {}) {
  const quote = (s) => `"${String(s).replace(/(["\\`$])/g, '\\$1')}"`;
  const viaAppImage = appImage && fs.existsSync(appImage);
  const parts = [quote(viaAppImage ? appImage : execPath)];
  if (!viaAppImage && defaultApp && appPath) parts.push(quote(appPath));
  if (!viaAppImage && argv.includes('--no-sandbox')) parts.push('--no-sandbox');
  parts.push('--background');
  return parts.join(' ');
}

function autostartFile(env = process.env) {
  const base = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(os.homedir(), '.config');
  return path.join(base, 'autostart', 'conn.desktop');
}

function desktopEntry(exec) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Conn',
    'Comment=Keeps Conn running in the background for your routines',
    `Exec=${exec}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

function createBackground({
  app, Tray, Menu, settings, routines, iconImage, showWindow, openSchedule, notify, setPaused,
}) {
  let quitting = false;
  let tray = null;
  let menuTimer = null;

  const prefs = () => settings.get('routines') || {};
  // Close hides only in the process that holds the scheduler, with the
  // setting on. Another window closes and quits as before.
  const closeHides = () => !!prefs().background && routines.ownsLock();

  function trayMenu() {
    const next = routines.nextRun();
    const paused = !!prefs().paused;
    return Menu.buildFromTemplate([
      { label: 'Show Conn', click: () => showWindow() },
      { label: 'Schedule', click: () => openSchedule() },
      { type: 'separator' },
      { label: next ? `Next: ${next.name}, ${next.words}` : 'No routines coming up', enabled: false },
      { label: 'Pause routines', type: 'checkbox', checked: paused, click: (item) => setPaused(item.checked) },
      { type: 'separator' },
      { label: 'Quit Conn', click: () => quit() },
    ]);
  }

  function refreshTray() {
    if (!tray || tray.isDestroyed?.()) return;
    const next = routines.nextRun();
    tray.setToolTip(next ? `Conn · next routine ${next.words}` : 'Conn');
    tray.setContextMenu(trayMenu());
  }

  /* Every window has had a tray icon since before this phase (Show Conn,
     Quit); it now carries the schedule too. Without a StatusNotifier host
     (plain GNOME) nothing shows and Electron cannot tell, which is why the
     page, Settings and the first-close notice say how to get back. */
  function attachTray() {
    if (tray) return tray;
    const image = iconImage(22);
    if (!image) return null;
    try {
      tray = new Tray(image);
    } catch (e) {
      console.error(`conn: no tray icon (${e.message})`);
      return null;
    }
    refreshTray();
    tray.on('click', () => showWindow());
    // The next run's time moves on by itself; once a minute is plenty.
    menuTimer = setInterval(refreshTray, 60 * 1000);
    menuTimer.unref?.();
    return tray;
  }

  // The window hidden, with something said the first time it happens in
  // background mode, since a window that vanishes looks like a crash.
  function hide(win, { why = 'close' } = {}) {
    if (!win || win.isDestroyed()) return;
    attachTray();
    win.hide();
    if (why === 'close' && !prefs().toldHidden) {
      settings.patch({ routines: { toldHidden: true } });
      notify('Conn is still running for your routines', 'Quit it from the tray or from Conn\'s menu.', { force: true });
    }
  }

  function attachClose(win) {
    win.on('close', (e) => {
      if (quitting || !closeHides()) return;
      e.preventDefault();
      hide(win, { why: 'close' });
    });
  }

  function quit() {
    quitting = true;
    app.quit();
  }

  /* Start at login. Windows has a login item; Electron's does nothing on
     Linux, so an autostart file is written there, rewritten at every start
     while the switch is on so a moved AppImage keeps working. */
  function syncLogin() {
    const want = !!prefs().background && !!prefs().openAtLogin;
    try {
      if (process.platform === 'win32' || process.platform === 'darwin') {
        app.setLoginItemSettings({ openAtLogin: want, args: ['--background'] });
        return;
      }
      if (process.platform !== 'linux') return;
      const file = autostartFile();
      if (want) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, desktopEntry(launchCommand({ appPath: app.getAppPath() })));
      } else {
        try { fs.unlinkSync(file); } catch {}
      }
    } catch (e) {
      console.error(`conn: could not set start at login (${e.message})`);
    }
  }

  /* A bare launch while a background Conn holds the scheduler shows that
     one's window and exits, rather than opening a second Conn beside a
     hidden one. A launch that names a folder opens it as before. Answers
     true when this process should exit. */
  async function handoff({ lockFile, isAlive }) {
    if (namesFolder() || startHidden()) return false;
    let held = null;
    try { held = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { return false; }
    if (!held?.background || !held.url || !held.token || held.pid === process.pid || !isAlive(held.pid)) return false;
    try {
      const res = await fetch(`${held.url}/focus`, { method: 'POST', headers: { 'x-conn-token': held.token }, signal: AbortSignal.timeout(2000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  return {
    attachTray, refreshTray, attachClose, hide, quit, syncLogin, handoff,
    closeHides,
    get quitting() { return quitting; },
    markQuitting() { quitting = true; },
    startHidden,
    hasTray: () => !!tray,
  };
}

module.exports = { createBackground, launchCommand, autostartFile, desktopEntry, namesFolder, startHidden };
