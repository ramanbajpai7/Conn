'use strict';
/* A teammate's own skills (teammates phase 5): procedures it saved with
   save_skill, kept in a folder of its own in Conn's data dir,

     teammates/<id>/skills/<name>/SKILL.md

   in the skill format every agent and Conn's catalog already read (front
   matter with name and description, then the steps). Not the project: the
   person's folder is never touched, so saving one needs no card, and a
   teammate's skills follow it into every folder it works in.

   The teammate's folder is also a Claude Code plugin (a
   .claude-plugin/plugin.json beside skills/), so a Claude session loads the
   skills natively through the SDK's `plugins` option. Every agent, Claude
   included, is told about them in its skills note and reads one with
   read_skill. */
const fs = require('fs');
const path = require('path');

const T = require('../shared/memory-tool');

// Enough of the front matter for a skill's head: name and description, as
// catalog.js reads them.
function head(text) {
  if (!text.startsWith('---')) return {};
  const end = text.indexOf('\n---', 3);
  if (end < 0) return {};
  const out = {};
  for (const line of text.slice(text.indexOf('\n') + 1, end).split('\n')) {
    const m = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.startsWith('"') && v.endsWith('"')) { try { v = JSON.parse(v); } catch { v = v.slice(1, -1); } }
    else if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const bodyOf = (text) => {
  if (!text.startsWith('---')) return text;
  const end = text.indexOf('\n---', 3);
  return end < 0 ? text : text.slice(text.indexOf('\n', end + 1) + 1).replace(/^\n+/, '');
};

function createTeammateSkills({ root, teammates }) {
  const ID = /^tm_[a-z0-9]{6,32}$/;
  const dirOf = (teammate) => (ID.test(String(teammate || '')) ? path.join(root, teammate) : null);
  const skillsDir = (teammate) => {
    const d = dirOf(teammate);
    return d ? path.join(d, 'skills') : null;
  };

  // The plugin's manifest, written once, so a Claude session can load the
  // folder as a local plugin. Its name is the teammate's id, which no
  // marketplace plugin can have.
  function manifest(teammate) {
    const d = dirOf(teammate);
    const file = path.join(d, '.claude-plugin', 'plugin.json');
    if (fs.existsSync(file)) return;
    const mate = teammates.get(teammate);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({
      name: pluginName(teammate),
      description: `Skills ${mate?.name || 'a teammate'} saved in Conn.`,
      version: '1.0.0',
    }, null, 2)}\n`);
  }

  /* The teammate's skills, newest first: { name, description, path,
     updatedAt, teammate }. Read off disk each time; Conn keeps no index. */
  function list(teammate) {
    const d = skillsDir(teammate);
    if (!d) return [];
    let names = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && T.SKILL_NAME.test(e.name)).map((e) => e.name); } catch { return []; }
    const out = [];
    for (const name of names) {
      const file = path.join(d, name, 'SKILL.md');
      let text;
      let st;
      try { text = fs.readFileSync(file, 'utf8'); st = fs.statSync(file); } catch { continue; }
      const meta = head(text);
      out.push({ teammate, name, description: meta.description || '', path: file, updatedAt: st.mtimeMs });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // Every teammate's, for Customize › Skills.
  const all = () => teammates.list().flatMap((t) => list(t.id));

  function read(teammate, name) {
    const n = typeof name === 'string' ? name.trim() : '';
    const d = skillsDir(teammate);
    if (!d || !T.SKILL_NAME.test(n)) return null;
    const file = path.join(d, n, 'SKILL.md');
    try {
      const text = fs.readFileSync(file, 'utf8');
      const meta = head(text);
      return { name: n, description: meta.description || '', body: bodyOf(text), text, path: file };
    } catch { return null; }
  }

  /* Writes one skill, the teammate's or the person's edit of it. Main
     writes the file, never the agent's own Write tool, so the format and the
     checks are Conn's whichever agent called. */
  function save(teammate, args = {}, { person = false } = {}) {
    const d = skillsDir(teammate);
    if (!d || !teammates.get(teammate)) return { error: 'only a teammate has skills.' };
    const have = list(teammate).map((s) => s.name);
    const wrong = T.skillProblems({ ...args, replace: person ? true : args.replace }, have);
    if (wrong) return { error: wrong };
    const name = args.name.trim();
    const file = path.join(d, name, 'SKILL.md');
    const replaced = have.includes(name);
    try {
      manifest(teammate);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, T.skillFile(args));
      fs.renameSync(tmp, file);
    } catch (e) {
      return { error: T.SKILL_REFUSE.write(e.code || e.message) };
    }
    return { ok: true, name, path: file, replaced };
  }

  function remove(teammate, name) {
    const d = skillsDir(teammate);
    const n = typeof name === 'string' ? name.trim() : '';
    if (!d || !T.SKILL_NAME.test(n)) return { error: 'no such skill' };
    try {
      fs.rmSync(path.join(d, n), { recursive: true, force: true });
      return { ok: true };
    } catch (e) {
      return { error: e.message };
    }
  }

  // Deleting a teammate deletes its skills: they were its own and nobody
  // else's, kept in Conn's folder, not the project.
  function removeTeammate(teammate) {
    const d = dirOf(teammate);
    if (!d) return 0;
    const n = list(teammate).length;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    return n;
  }

  // The plugin a Claude session loads, or null while it has no skills.
  const plugin = (teammate) => (list(teammate).length ? { type: 'local', path: dirOf(teammate), skipMcpDiscovery: true } : null);

  return { list, all, read, save, remove, removeTeammate, plugin, pathOf: (teammate, name) => path.join(skillsDir(teammate) || '', name, 'SKILL.md') };
}

// The plugin's name, which prefixes the skills a Claude session reports
// (conn-teammate-tm_…:weekly-report); the window leaves those out of the
// catalog, where the teammate's own source already lists them.
const pluginName = (teammate) => `conn-teammate-${String(teammate).replace(/_/g, '-')}`;
const PLUGIN_PREFIX = 'conn-teammate-';

module.exports = { createTeammateSkills, pluginName, PLUGIN_PREFIX, head, bodyOf };
