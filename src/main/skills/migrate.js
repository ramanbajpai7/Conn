'use strict';
/* Phase 5's teammate skills into the library (spec section 11.3). Phase 5
   kept each teammate's own skills in teammates/<id>/skills/<name>/SKILL.md,
   with a .claude-plugin/plugin.json beside skills/ so Claude loaded them.

   Each one moves to skills/<name>/, owned by and given only to the teammate
   that made it. A name already in the library (two teammates each made
   weekly-report) becomes <name>-<teammate slug>, with the old name kept as
   an alias for that teammate alone, so its habit of read_skill
   weekly-report still works. The old folder is renamed skills.phase5/ as a
   backup (a later release removes it, never this one) and the plugin
   manifest goes.

   Runs under the library's lock, on the state it is handed, so two windows
   starting together cannot both move the same folder. */
const fs = require('fs');
const path = require('path');

// The pure rules and the SKILL.md reader as one.
const S = { ...require('../../shared/conn-skill'), ...require('../../shared/skill-file') };
const { move } = require('./folder');

const TM = /^tm_[a-z0-9]{6,32}$/;

function migrateTeammateSkills({ teammatesRoot, skillsDir, teammates, state, now = Date.now(), keepVersion = () => {}, hashOfFolder = () => '' }) {
  let mates = [];
  try { mates = fs.readdirSync(teammatesRoot).filter((d) => TM.test(d)); } catch { return { skills: 0, teammates: 0 }; }
  let moved = 0;
  const from = new Set();
  fs.mkdirSync(skillsDir, { recursive: true });
  for (const tm of mates) {
    const old = path.join(teammatesRoot, tm, 'skills');
    if (!fs.existsSync(old)) continue;
    const mate = teammates.get(tm);
    const slug = S.slugify(mate?.name || '', 20) || tm.slice(3, 9);
    let names = [];
    try { names = fs.readdirSync(old, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch {}
    for (const was of names) {
      const src = path.join(old, was);
      let text;
      let st;
      try { text = fs.readFileSync(path.join(src, 'SKILL.md'), 'utf8'); st = fs.statSync(path.join(src, 'SKILL.md')); } catch { continue; }
      // Phase 5 allowed a double or trailing hyphen; the open format does not.
      let base = S.validName(was) ? was : S.slugify(was);
      if (!S.validName(base)) continue;
      let name = base;
      if (state.skills[name] || fs.existsSync(path.join(skillsDir, name))) {
        name = `${base}-${slug}`.slice(0, S.LIMITS.nameMax).replace(/-+$/, '');
        for (let i = 2; state.skills[name] || fs.existsSync(path.join(skillsDir, name)); i++) name = `${base}-${slug}-${i}`.slice(0, S.LIMITS.nameMax);
      }
      try {
        fs.cpSync(src, path.join(skillsDir, name), { recursive: true, dereference: true });
      } catch {
        continue;
      }
      const p = S.parse(text);
      const clean = S.write({ name, description: p.description, body: p.body || S.bodyOf(text), meta: p.meta });
      try { fs.writeFileSync(path.join(skillsDir, name, 'SKILL.md'), clean); } catch {}
      const at = Math.round(st.mtimeMs) || now;
      state.skills[name] = S.normalizeEntry({
        source: mate ? 'teammate' : 'person', owner: mate ? tm : null, createdBy: mate ? tm : 'person', updatedBy: mate ? tm : 'person',
        createdAt: at, updatedAt: now, version: 1, hash: hashOfFolder(name), enabled: true,
        assign: mate ? { all: false, only: [tm] } : { all: false, only: [] },
        aliases: name !== was && S.validName(was) ? [{ name: was, teammate: tm }] : [],
        log: [{ v: 1, by: mate ? tm : 'person', at, why: 'Moved from the teammate\'s own skills' }],
      });
      delete state.deleted[name];
      keepVersion(name, 1, clean);
      moved += 1;
      from.add(tm);
    }
    // The backup, then the phase 5 plugin manifest, which nothing loads now.
    try {
      // An older Conn run in between may have made skills/ again; its backup
      // gets a name of its own rather than replacing the first.
      let backup = path.join(teammatesRoot, tm, 'skills.phase5');
      for (let i = 2; fs.existsSync(backup); i++) backup = path.join(teammatesRoot, tm, `skills.phase5-${i}`);
      move(old, backup);
    } catch {}
    try { fs.rmSync(path.join(teammatesRoot, tm, '.claude-plugin'), { recursive: true, force: true }); } catch {}
  }
  return { skills: moved, teammates: from.size };
}

module.exports = { migrateTeammateSkills };
