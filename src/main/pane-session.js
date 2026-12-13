'use strict';
// What a pane's session lets its pages do. Electron's defaults grant every
// permission, ask nothing about downloads and let any page reach the
// machine's own ports, which suits an app's own pages and not the open web.
// A session is shared by every tab and sign-in popup of one project, so this
// runs once per session and asks paneOf(webContents) whose page it was.
const fs = require('fs');
const path = require('path');
const net = require('net');
const { app } = require('electron');

// Granted without asking: what ordinary sites need and cannot misuse.
const ALLOWED = new Set(['clipboard-sanitized-write', 'fullscreen']);

const owners = new WeakMap(); // webContents -> BrowserPane
const configured = new WeakSet();

function own(wc, pane) { owners.set(wc, pane); }
function paneOf(wc) { return (wc && owners.get(wc)) || null; }

// Reading the clipboard only for the page you are looking at, and only its
// own top frame: a background tab or an ad iframe has no business with it.
function permitted(pane, permission, isMainFrame) {
  if (ALLOWED.has(permission)) return true;
  if (permission === 'clipboard-read') return !!(pane && pane.visible && isMainFrame);
  return false;
}

const WHAT = {
  media: 'camera/microphone', geolocation: 'location', notifications: 'notifications',
  midi: 'MIDI', midiSysex: 'MIDI', 'clipboard-read': 'clipboard read',
};

function originOf(url) {
  try { return new URL(url).origin; } catch { return String(url || 'a page'); }
}

/* Private network: loopback, RFC 1918, link-local (cloud metadata lives at
   169.254.169.254), CGNAT, IPv6 loopback, ULA and link-local, and the names
   that only mean this machine or this network. */
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 127 || a === 10 || a === 0
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254)
      || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(h)) {
    if (h === '::1' || h === '::') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped) return isPrivateHost(mapped[1]);
    const first = parseInt(h.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return false;
}

// A page served from the machine or the local network, by address or by a
// name only a hosts file or local DNS can answer. Such a page talking to
// localhost is a dev setup, not an attack.
const LOCAL_SUFFIX = /\.(local|test|internal|lan|home\.arpa|localdomain)$/;
function isLocalOrigin(url) {
  let u;
  try { u = new URL(url); } catch { return true; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  const h = u.hostname.toLowerCase();
  return isPrivateHost(h) || !h.includes('.') || LOCAL_SUFFIX.test(h);
}

const isLoopback = (host) => {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\./.test(h);
};

// The page asking. For a subframe the request is the frame's own load, so
// whoever embedded it is the one asking; failing a frame, the referrer, and
// failing that the tab's page.
function initiatorOf(d) {
  try {
    const f = d.resourceType === 'subFrame' ? d.frame?.parent : d.frame;
    if (f && f.url) return f.url;
  } catch { /* frame gone */ }
  if (d.referrer) return d.referrer;
  try { return d.webContents?.getURL() || ''; } catch { return ''; }
}

function blocksPrivate(d) {
  // What the person or the agent typed, a link they followed, a redirect at
  // the top: all navigations of the tab itself, and all allowed.
  if (d.resourceType === 'mainFrame') return false;
  let target;
  try { target = new URL(d.url); } catch { return false; }
  if (!isPrivateHost(target.hostname)) return false;
  const from = initiatorOf(d);
  return !!from && !isLocalOrigin(from);
}

// "report.pdf", then "report (1).pdf", skipping names a download still in
// flight has already taken.
const reserved = new Set();
function uniquePath(dir, name) {
  const safe = path.basename(String(name || 'download')).replace(/[\\/:*?"<>|\0]/g, '_') || 'download';
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length) || 'download';
  for (let i = 0; ; i++) {
    const p = path.join(dir, i ? `${stem} (${i})${ext}` : safe);
    if (!reserved.has(p) && !fs.existsSync(p)) { reserved.add(p); return p; }
  }
}

function guardSession(ses) {
  if (configured.has(ses)) return;
  configured.add(ses);
  // host:port the person let through a bad certificate on, this run only.
  ses.connCertAllowed = new Set();

  ses.setPermissionRequestHandler((wc, permission, callback, details = {}) => {
    const pane = paneOf(wc);
    const ok = permitted(pane, permission, details.isMainFrame !== false);
    if (!ok && pane) {
      const what = WHAT[permission] || permission;
      pane.note('warning', `Conn blocked ${what} for ${originOf(details.requestingUrl || wc?.getURL?.())}`);
    }
    callback(ok);
  });
  ses.setPermissionCheckHandler((wc, permission, _origin, details = {}) => (
    permitted(paneOf(wc), permission, details.isMainFrame !== false)
  ));

  ses.on('will-download', (_e, item, wc) => {
    const pane = paneOf(wc);
    let dir;
    try { dir = app.getPath('downloads'); } catch { dir = app.getPath('home'); }
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* setSavePath reports it */ }
    const file = uniquePath(dir, item.getFilename());
    item.setSavePath(file);
    pane?.downloadStarted({ url: item.getURL(), file });
    item.once('done', (_ev, state) => {
      reserved.delete(file);
      if (!pane) return;
      pane.downloadEnded();
      if (state === 'completed') pane.note('info', `Downloaded ${path.basename(file)} to ${file}`);
      else pane.note('error', `Download of ${path.basename(file)} ${state === 'cancelled' ? 'was cancelled' : 'failed'} (${item.getURL()})`);
    });
  });

  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    if (!blocksPrivate(d)) return cb({});
    paneOf(d.webContents)?.note('error', `Conn blocked ${originOf(initiatorOf(d))} from reaching private address ${d.url}`);
    cb({ cancel: true });
  });
}

/* A bad certificate is refused, which leaves Chromium's error and so the
   pane's error card. The one way through is a loopback host the person has
   said yes to, for a self-signed dev server. */
function certificateAllowed(ses, url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && isLoopback(u.hostname) && !!ses.connCertAllowed?.has(u.host);
  } catch { return false; }
}

function allowCertificate(ses, url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !isLoopback(u.hostname)) throw new Error('only https on localhost can be let through');
  if (!ses.connCertAllowed) ses.connCertAllowed = new Set();
  ses.connCertAllowed.add(u.host);
}

module.exports = { guardSession, own, paneOf, isPrivateHost, isLocalOrigin, isLoopback, blocksPrivate, certificateAllowed, allowCertificate };
