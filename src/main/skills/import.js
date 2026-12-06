'use strict';
/* Bringing skills into the library (spec section 7.3): from a folder that
   holds a SKILL.md, a folder of such folders, one SKILL.md, or a skill the
   CLI offers in this folder (Copy to Conn).

   Every import goes through one review step in the window. scan() reads
   what would come in and says, per skill, what Conn will change (keys it
   removes), what it worries about (a secret-looking line, masked), and any
   name clash, with a free name to use instead. apply() writes the ones the
   person ticked. Imported skills reach nobody until the person gives them
   to someone: they are instructions teammates will follow. */
const fs = require('fs');
const path = require('path');

// The pure rules and the SKILL.md reader as one.
const S = { ...require('../../shared/conn-skill'), ...require('../../shared/skill-file') };
const { walk, isText } = require('./folder');

const MAX_SHELF = 100;

// A secret-looking line, shown with its middle masked.
const mask = (line) => String(line).replace(/[A-Za-z0-9+/_=-]{8,}/g, (run) => `${run.slice(0, 4)}${'•'.repeat(Math.min(12, run.length - 6))}${run.slice(-2)}`).slice(0, 200);

function one(source, { library, kind }) {
  const isFile = kind === 'file';
  const root = isFile ? path.dirname(source) : source;
  const skillFile = isFile ? source : path.join(source, 'SKILL.md');
  let text = '';
  try { text = fs.readFileSync(skillFile, 'utf8'); } catch { return { from: source, error: 'There is no readable SKILL.md there.' }; }
  const w = isFile ? { files: [], bytes: Buffer.byteLength(text), problem: '' } : walk(root);
  const p = S.parse(text);
  const folderName = path.basename(root);
  const name = S.validName(p.name) ? p.name : S.validName(S.slugify(p.name || folderName)) ? S.slugify(p.name || folderName) : '';
  const files = [];
  for (const f of w.files) {
    if (f.rel === 'SKILL.md') continue;
    let t = null;
    try { const buf = fs.readFileSync(f.abs); if (f.size <= S.LIMITS.fileRead && isText(buf)) t = buf.toString('utf8'); } catch {}
    files.push({ path: f.rel, size: f.size, text: t });
  }
  const problems = S.problems({ name, description: p.description, body: p.body, files: files.filter((f) => f.text != null) }, { by: 'person' });
  const secrets = problems.filter((x) => x.code === 'secret').map((x) => {
    const lines = String(x.file ? files.find((f) => f.path === x.file)?.text : x.field === 'description' ? p.description : p.body).split('\n');
    return { where: x.file || (x.field === 'description' ? 'description' : 'SKILL.md'), line: x.line, masked: mask(lines[(x.line || 1) - 1] || '') };
  });
  const hard = problems.filter((x) => x.code !== 'secret' && x.code !== 'reserved');
  const error = p.error ? `It cannot be read: ${p.error}.` : w.problem ? `It cannot come in: ${w.problem}.` : hard.length ? `It cannot come in: ${hard[0].why}` : '';
  const existing = name ? library.get(name) : null;
  let free = name;
  if (existing || S.reserved(name)) {
    const base = S.reserved(name) ? name.slice(S.RESERVED.length) || 'skill' : name;
    free = base;
    for (let i = 2; !S.validName(free) || library.get(free) || S.reserved(free) || free === name; i++) free = `${base}-${i}`.slice(0, S.LIMITS.nameMax);
  }
  return {
    from: source,
    name,
    description: p.description,
    size: Buffer.byteLength(text) + w.files.filter((f) => f.rel !== 'SKILL.md').reduce((n, f) => n + f.size, 0),
    files: files.map((f) => f.path),
    removed: p.removed.map((k) => ({ key: k, why: S.whyRemoved(k) })),
    secrets,
    error,
    clash: existing ? { name, source: existing.source, canReplace: existing.source !== 'builtin' } : null,
    reserved: S.reserved(name),
    suggest: free !== name ? free : null,
  };
}

/* What `source` holds: one skill (a folder with SKILL.md, or a SKILL.md),
   or a shelf of skill folders. Answers { skills: [...] } or { error }. */
function scan(source, { library }) {
  const src = path.resolve(String(source || ''));
  let st;
  try { st = fs.statSync(src); } catch { return { error: 'That path cannot be read.' }; }
  if (st.isFile()) {
    if (!/\.md$/i.test(src)) return { error: 'Pick a SKILL.md, or a folder holding one.' };
    return { skills: [one(src, { library, kind: 'file' })] };
  }
  if (fs.existsSync(path.join(src, 'SKILL.md'))) return { skills: [one(src, { library, kind: 'folder' })] };
  let subs = [];
  try { subs = fs.readdirSync(src, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(src, e.name, 'SKILL.md'))).map((e) => path.join(src, e.name)); } catch {}
  if (!subs.length) return { error: 'There is no SKILL.md in that folder or the folders in it.' };
  return { skills: subs.slice(0, MAX_SHELF).map((s) => one(s, { library, kind: 'folder' })) };
}

/* The ticked skills written in. `choices` is [{ from, name, replace }],
   `name` the one the person settled on. Each comes in cleaned (1.2),
   source imported, given to nobody. */
function apply(choices = [], { library, now = Date.now() }) {
  const done = [];
  const failed = [];
  for (const c of choices) {
    const src = path.resolve(String(c?.from || ''));
    const isFile = /\.md$/i.test(src) && fs.existsSync(src) && fs.statSync(src).isFile();
    const look = one(src, { library, kind: isFile ? 'file' : 'folder' });
    const name = String(c?.name || look.name || '').trim();
    if (look.error) { failed.push({ from: src, error: look.error }); continue; }
    if (!S.validName(name) || S.reserved(name)) { failed.push({ from: src, error: S.WHY.name() }); continue; }
    const had = library.get(name);
    if (had && (!c.replace || had.source === 'builtin')) { failed.push({ from: src, error: `A skill called ${name} is already in the library.` }); continue; }
    let text;
    try { text = fs.readFileSync(isFile ? src : path.join(src, 'SKILL.md'), 'utf8'); } catch { failed.push({ from: src, error: 'It could not be read.' }); continue; }
    const p = S.parse(text);
    const copy = [];
    if (!isFile) {
      for (const f of walk(src).files) if (f.rel !== 'SKILL.md') copy.push({ from: f.abs, path: f.rel });
    }
    const input = {
      name,
      description: p.description,
      body: p.body,
      meta: p.meta,
      apps: p.apps,
      source: 'imported',
      imported: { from: src, at: now },
      assign: had && c.replace ? had.assign : { all: false, only: [] },
      files: { copy, ...(had && c.replace && { remove: had.files.map((f) => f.path) }) },
    };
    const res = had && c.replace
      ? library.save(input, { force: true, by: 'person', why: `Replaced from ${src}` })
      : library.create(input, { force: true, by: 'person', why: `Imported from ${src}` });
    if (res.ok) done.push(res.name);
    else failed.push({ from: src, error: res.error });
  }
  return { ok: true, imported: done, failed };
}

module.exports = { scan, apply, mask };
