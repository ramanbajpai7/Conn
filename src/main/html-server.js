'use strict';
/* "Open HTML file" in the pane. The pane loads only http and https, so a
   local file is served from loopback instead: the file's folder, read-only,
   under a random token, with no directory listing and nothing outside that
   folder. One server for the run, started on first use. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.wasm': 'application/wasm', '.map': 'application/json',
};

const roots = new Map(); // token -> real path of the folder it serves
let listening = null;

function within(root, p) {
  return p === root || p.startsWith(root + path.sep);
}

function handle(req, res) {
  const deny = (code) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(code === 405 ? 'read-only' : 'not found'); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405);
  let parts;
  try { parts = new URL(req.url, 'http://x').pathname.split('/').map(decodeURIComponent); } catch { return deny(404); }
  const root = roots.get(parts[1]);
  if (!root || parts.slice(2).some((s) => s.includes('\0'))) return deny(404);
  let file;
  try { file = fs.realpathSync(path.join(root, ...parts.slice(2))); } catch { return deny(404); }
  // realpath, so a symlink in the folder cannot lead out of it.
  if (!within(root, file)) return deny(404);
  let st;
  try { st = fs.statSync(file); } catch { return deny(404); }
  if (!st.isFile()) return deny(404);
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

function start() {
  if (listening) return listening;
  listening = new Promise((resolve, reject) => {
    const server = http.createServer(handle);
    server.on('error', (e) => { listening = null; reject(e); });
    server.listen(0, '127.0.0.1', () => { server.unref(); resolve(server.address().port); });
  });
  return listening;
}

/* The loopback url that shows `file`. Each folder gets its own token, made
   once and kept for the run, so reopening a file from it keeps its origin. */
async function urlFor(file) {
  const real = fs.realpathSync(file);
  if (!fs.statSync(real).isFile()) throw new Error('not a file');
  const dir = path.dirname(real);
  let token = [...roots].find(([, d]) => d === dir)?.[0];
  if (!token) {
    token = crypto.randomBytes(16).toString('hex');
    roots.set(token, dir);
  }
  const port = await start();
  return `http://127.0.0.1:${port}/${token}/${path.basename(real).split('/').map(encodeURIComponent).join('/')}`;
}

module.exports = { urlFor };
