'use strict';
/* First-run setup's one question for main (docs/plans/teammates/specs/
   08-onboarding.md, step 4): which folders under home look like work in
   progress, so they can be offered in one click. A git repository touched in
   the last month counts. The walk is shallow, skips hidden and dependency
   folders, and gives up at its time limit with what it has found, so a huge
   home directory costs a moment and never a hang. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SKIP = new Set(['node_modules', 'Library', 'Applications (Parallels)', 'snap', 'go', 'vendor', 'venv', 'target', 'build', 'dist']);
const DAY = 24 * 60 * 60 * 1000;

// When a repository last saw work: its index changes on every add and commit.
async function touched(dir) {
  for (const f of ['index', 'HEAD']) {
    try { return (await fs.promises.stat(path.join(dir, '.git', f))).mtimeMs; } catch {}
  }
  return 0;
}

async function recentRepos({ home = os.homedir(), limit = 5, depth = 3, budgetMs = 1500, days = 30, now = Date.now() } = {}) {
  const until = Date.now() + budgetMs;
  const found = [];
  let level = [home];
  for (let d = 0; d <= depth && level.length && Date.now() < until; d++) {
    const next = [];
    for (const dir of level) {
      if (Date.now() >= until) break;
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
      if (dir !== home && entries.some((e) => e.name === '.git')) {
        const at = await touched(dir);
        if (at && now - at <= days * DAY) found.push({ dir, name: path.basename(dir), at });
        // A repository's own folders are its business, not more projects.
        continue;
      }
      for (const e of entries) {
        if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) next.push(path.join(dir, e.name));
      }
    }
    level = next;
  }
  return found.sort((a, b) => b.at - a.at).slice(0, limit);
}

/* A folder of a teammate's own, for a first teammate with no project to work
   in: ~/Conn/<name>, made if it is not there. The name is cut to what is
   safe as one folder name on every system. */
const ownRoot = ({ home = os.homedir() } = {}) => path.join(home, 'Conn');

function ownFolder(name, { home = os.homedir() } = {}) {
  const safe = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 64) || 'Teammate';
  const dir = path.join(ownRoot({ home }), safe);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = { recentRepos, ownFolder, ownRoot };
