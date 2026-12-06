'use strict';
/* The Claude plugin view of a teammate's skills (spec section 2.3):

     teammates/<id>/conn-skills/
       .claude-plugin/plugin.json      name conn-skills
       skills/<name> -> skills/<name>  one link per skill it is given

   Rebuilt when a session starts (a few readdirs and links), so it always
   matches the assignment, and safe to delete. The session loads it with the
   SDK's `plugins: [{ type: 'local', path }]`, and Claude runs a skill as
   conn-skills:<name>. The name is the same for every teammate: each session
   loads only its own view, so it never shows outside one session.

   Links are symlinks on Linux and macOS and directory junctions on Windows,
   which need no admin rights. Where linking fails the folder is copied, and
   that is logged once. Links point only into the library. */
const fs = require('fs');
const path = require('path');

const S = require('../../shared/conn-skill');
const { inside } = require('./folder');

const PLUGIN = 'conn-skills';
let copiedOnce = false;

function buildPluginView({ teammatesRoot, skillsDir, teammate, names = [], log = (line) => console.log(line) }) {
  if (!/^tm_[a-z0-9]{6,32}$/.test(teammate || '')) return null;
  const root = path.join(teammatesRoot, teammate, PLUGIN);
  if (!names.length) {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
    return null;
  }
  try {
    fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
    const manifest = path.join(root, '.claude-plugin', 'plugin.json');
    const body = `${JSON.stringify({ name: PLUGIN, description: 'Skills from Conn\'s library given to this teammate.', version: '1.0.0' }, null, 2)}\n`;
    let had = '';
    try { had = fs.readFileSync(manifest, 'utf8'); } catch {}
    if (had !== body) fs.writeFileSync(manifest, body);
    const view = path.join(root, 'skills');
    fs.mkdirSync(view, { recursive: true });
    const want = new Set(names.filter(S.validName));
    for (const e of fs.readdirSync(view, { withFileTypes: true })) {
      const at = path.join(view, e.name);
      let ok = want.has(e.name);
      if (ok && e.isSymbolicLink()) {
        try { ok = path.resolve(view, fs.readlinkSync(at)) === path.join(skillsDir, e.name); } catch { ok = false; }
      } else if (ok) {
        // A copy from an earlier fallback is refreshed every time.
        ok = false;
      }
      if (!ok) fs.rmSync(at, { recursive: true, force: true });
    }
    for (const n of want) {
      const at = path.join(view, n);
      const target = path.join(skillsDir, n);
      if (!inside(skillsDir, target) || fs.existsSync(at)) continue;
      try {
        fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
      } catch (e) {
        if (!copiedOnce) {
          copiedOnce = true;
          log(`[conn] skills: could not link ${n} into the plugin view (${e.code || e.message}); copying instead`);
        }
        try { fs.cpSync(target, at, { recursive: true, dereference: true }); } catch {}
      }
    }
  } catch (e) {
    log(`[conn] skills: the plugin view for ${teammate} could not be built (${e.code || e.message})`);
    return null;
  }
  return { type: 'local', path: root, skipMcpDiscovery: true };
}

module.exports = { buildPluginView, PLUGIN };
