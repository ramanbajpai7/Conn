'use strict';
/* Conn's skill library (teammates phase 6): skills of Conn's own, kept in
   its data dir and used by teammates whatever CLI they run on.

     ~/.conn/skills/<name>/            the skills, in the open SKILL.md format
     ~/.conn/skills.json               what Conn knows about them (store.js)
     ~/.conn/skill-versions/<name>/    each version's SKILL.md, and a deleted
                                       skill's folder for a day
     ~/.conn/skill-usage.json          who used which (usage.js)

   The folder is what exists. A folder with no entry (copied in by hand) is
   listed as the person's, given to nobody; an entry with no folder is
   dropped; a folder whose hash moved was edited by hand and counts as a new
   version by the person. Every read reconciles, so the folder stays the
   truth whoever wrote it.

   Teammates reach it through three tools (tool() below): list_skills,
   read_skill and save_skill. A teammate saves and changes its own skills
   directly in every mode but Plan; a change to a skill it does not own is a
   proposal the person decides on (the owner's decisions, spec section 14). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The pure rules and the SKILL.md reader as one.
const S = { ...require('../../shared/conn-skill'), ...require('../../shared/skill-file') };
const ST = require('../../shared/skill-tool');
const { jsonStore, SKIP } = require('./store');
const { walk, signature, hashOf, isText, fileIn, copyFolder, move } = require('./folder');
const { createUsage } = require('./usage');
const { migrateTeammateSkills } = require('./migrate');

const { LIMITS } = S;
const TM = /^tm_[a-z0-9]{6,32}$/;
const newProposalId = () => `prop_${crypto.randomBytes(3).toString('hex')}`;
const blank = () => ({ v: 1, skills: {}, proposals: [], deleted: {}, dismissed: [], undone: {}, notices: [] });

function createLibrary({
  root,
  teammates,
  settings = () => ({}),
  emit = () => {},
  now = Date.now,
  log = (line) => console.log(line),
} = {}) {
  const dir = path.join(root, 'skills');
  const versionsRoot = path.join(root, 'skill-versions');
  const teammatesRoot = path.join(root, 'teammates');
  const lockFile = path.join(root, 'skills.lock');
  const store = jsonStore({
    file: path.join(root, 'skills.json'),
    lockFile,
    blank,
    normalize: (d) => S.mergeLibrary(d, {}, now()),
    merge: (fresh, mine) => S.mergeLibrary(fresh, mine, now()),
  });
  const usage = createUsage({ file: path.join(root, 'skill-usage.json'), lockFile, now });

  const settingsOf = () => ({ on: true, teammatesSave: true, ...(settings() || {}) });
  const mateOf = (id) => (TM.test(id || '') ? teammates.get(id) : null);
  const folderOf = (name) => path.join(dir, name);
  const versionsOf = (name) => path.join(versionsRoot, name);
  const changed = (names = [], extra = {}) => emit('changed', { names, ...extra });

  // ------------------------------------------------------------ the folders

  /* What a skill folder holds, read off disk and remembered by its files'
     signature, so a list of 300 skills hashes only the ones that moved. */
  const cache = new Map();
  function inspect(name) {
    const root = folderOf(name);
    const w = walk(root);
    const sig = signature(w.files);
    const had = cache.get(name);
    if (had && had.sig === sig && !w.problem) return had.info;
    let text = '';
    try { text = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8'); } catch { return null; }
    const p = S.parse(text);
    const textFiles = [];
    for (const f of w.files) {
      if (f.rel === 'SKILL.md' || f.size > LIMITS.fileRead) continue;
      try { const buf = fs.readFileSync(f.abs); if (isText(buf)) textFiles.push({ path: f.rel, text: buf.toString('utf8') }); } catch {}
    }
    let problem = w.problem ? `Not given until fixed: ${w.problem}.` : '';
    if (!problem && p.error) problem = `Not given until fixed: ${p.error}.`;
    if (!problem && p.name && p.name !== name) problem = `Not given until fixed: SKILL.md names it "${p.name}", not "${name}" like its folder.`;
    if (!problem) {
      const wrong = S.problems({ name, description: p.description, body: p.body, files: textFiles }, { by: 'person', allowReserved: true })
        .filter((x) => x.code !== 'secret');
      if (wrong.length) problem = `Not given until fixed: ${wrong[0].why}`;
    }
    const secret = S.problems({ name, description: p.description, body: p.body, files: textFiles }, { by: 'person', allowReserved: true }).find((x) => x.code === 'secret') || null;
    const info = {
      name,
      description: p.description,
      body: p.body,
      meta: p.meta,
      apps: p.apps,
      removed: p.removed,
      text,
      files: w.files.filter((f) => f.rel !== 'SKILL.md').map((f) => ({ path: f.rel, size: f.size })),
      bytes: w.bytes,
      hash: hashOf(w.files),
      problem,
      secret: secret ? { line: secret.line, field: secret.field, file: secret.file || null } : null,
      mtimeMs: Math.max(0, ...w.files.map((f) => f.mtimeMs)),
    };
    cache.set(name, { sig, info });
    return info;
  }

  const folders = () => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && S.validName(e.name) && fs.existsSync(path.join(dir, e.name, 'SKILL.md')))
        .map((e) => e.name);
    } catch { return []; }
  };

  // ------------------------------------------------------------ versions

  // Each version's SKILL.md, the current one included, so a hand edit or an
  // Undo can always reach the one before.
  function keepVersion(name, v, text) {
    try {
      const d = versionsOf(name);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, `${v}.md`), text, { mode: 0o600 });
      const kept = fs.readdirSync(d).map((f) => /^(\d+)\.md$/.exec(f)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);
      for (const old of kept.slice(0, Math.max(0, kept.length - (LIMITS.versions + 1)))) fs.rmSync(path.join(d, `${old}.md`), { force: true });
    } catch {}
  }
  const versionText = (name, v) => { try { return fs.readFileSync(path.join(versionsOf(name), `${v}.md`), 'utf8'); } catch { return null; } };

  function logPush(e, entry) {
    e.log = [...(e.log || []), entry].slice(-(LIMITS.versions + 1));
  }

  // ------------------------------------------------------------ reconcile

  let migrated = false;
  let backfilled = false;
  let swept = 0;

  /* Phase 5's teammate skills move in whenever a teammate still has a
     skills/ folder (a readdir, so it is cheap and runs again harmlessly). */
  function migrateIfNeeded() {
    let pending = false;
    try {
      pending = fs.readdirSync(teammatesRoot).some((d) => TM.test(d) && fs.existsSync(path.join(teammatesRoot, d, 'skills')));
    } catch {}
    if (!pending) return;
    store.save((state) => {
      const res = migrateTeammateSkills({ teammatesRoot, skillsDir: dir, teammates, state, now: now(), keepVersion, hashOfFolder: (n) => hashOf(walk(folderOf(n)).files) });
      if (res.skills) {
        log(`[conn] skills: migrated ${res.skills} skills from ${res.teammates} teammates`);
        migrated = true;
      }
      return null;
    });
  }

  // A deleted skill's folder is kept a day for Undo, then goes for good.
  function sweepDeleted(state) {
    if (now() - swept < 10 * 60 * 1000) return;
    swept = now();
    let names = [];
    try { names = fs.readdirSync(versionsRoot); } catch { return; }
    for (const n of names) {
      const d = path.join(versionsRoot, n, 'deleted');
      if (fs.existsSync(d) && !state.deleted[n]) {
        try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
        if (!state.skills[n]) try { fs.rmSync(path.join(versionsRoot, n), { recursive: true, force: true }); } catch {}
      }
    }
  }

  /* The library as it is now: skills.json reconciled with the folders. */
  function snapshot() {
    migrateIfNeeded();
    const names = folders();
    const infos = new Map();
    for (const n of names) {
      const info = inspect(n);
      if (info) infos.set(n, info);
    }
    let state = store.load();
    const stale = [...infos.keys()].some((n) => !state.skills[n] || state.skills[n].hash !== infos.get(n).hash)
      || Object.keys(state.skills).some((n) => !infos.has(n));
    if (stale) {
      const touched = [];
      store.save((st) => {
        for (const [n, info] of infos) {
          const e = st.skills[n];
          if (!e) {
            st.skills[n] = S.normalizeEntry({
              source: 'person', createdBy: 'person', updatedBy: 'person', createdAt: Math.round(info.mtimeMs) || now(), updatedAt: now(),
              version: 1, hash: info.hash, enabled: true, assign: { all: false, only: [] }, found: true,
              log: [{ v: 1, by: 'person', at: now() }],
            });
            delete st.deleted[n];
            keepVersion(n, 1, info.text);
            touched.push(n);
          } else if (!e.hash) {
            e.hash = info.hash;
          } else if (e.hash !== info.hash) {
            // Edited by hand: a new version by the person, its front
            // matter cleaned of the keys Conn does not keep.
            if (info.removed.length && !info.problem) {
              try {
                fs.writeFileSync(path.join(folderOf(n), 'SKILL.md'), S.write({ name: n, description: info.description, body: info.body, meta: info.meta }));
                cache.delete(n);
                const again = inspect(n);
                if (again) { infos.set(n, again); Object.assign(info, again); }
              } catch {}
            }
            e.version += 1;
            e.hash = info.hash;
            e.updatedAt = now();
            e.updatedBy = 'person';
            logPush(e, { v: e.version, by: 'person', at: now(), why: 'Edited in the folder' });
            keepVersion(n, e.version, info.text);
            touched.push(n);
          }
        }
        for (const n of Object.keys(st.skills)) {
          if (!infos.has(n)) { delete st.skills[n]; touched.push(n); }
        }
        return null;
      });
      state = store.load();
      if (touched.length) changed(touched);
    }
    sweepDeleted(state);
    if (!backfilled) {
      backfilled = true;
      try {
        usage.backfill({
          teammatesRoot,
          aliasOf: (name, tm) => S.resolve(state.skills, name, tm),
          known: (name) => !!state.skills[name],
        });
      } catch {}
    }
    return { state, infos };
  }

  // ------------------------------------------------------------ reads

  const aliasNames = (e) => (e.aliases || []).map((a) => (typeof a === 'string' ? a : a.name));
  const mateBrief = (id) => {
    const m = mateOf(id);
    return m ? { id: m.id, name: m.name } : null;
  };

  // What the window lists for one skill.
  function summary(name, e, info, uses = null) {
    const u = usage.brief(uses ? uses[name] : usage.of(name));
    const given = (teammates.list() || []).filter((t) => S.given({ ...e, problem: info.problem }, t.id)).map((t) => t.id);
    return {
      name,
      title: S.titleOf(name),
      description: info.description,
      argumentHint: info.meta?.['argument-hint'] || '',
      source: e.source,
      owner: e.owner,
      createdBy: e.createdBy,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      updatedBy: e.updatedBy,
      version: e.version,
      enabled: e.enabled,
      assign: e.assign,
      given,
      aliases: aliasNames(e),
      imported: e.imported || null,
      found: !!e.found,
      apps: info.apps.map((id) => ({ id, label: S.appLabel(id), known: S.APPS.some((a) => a.id === id), connected: false })),
      problem: info.problem,
      secret: info.secret,
      files: info.files,
      bytes: info.bytes,
      path: folderOf(name),
      usage: { count: u.count, at: u.at, teammates: u.teammates },
    };
  }

  function list() {
    const { state, infos } = snapshot();
    // Uses read once for the whole list, not once per skill.
    const uses = usage.all();
    return [...infos.entries()].filter(([n]) => state.skills[n]).map(([n, info]) => summary(n, state.skills[n], info, uses))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function get(name) {
    if (!S.validName(name)) return null;
    const { state, infos } = snapshot();
    const e = state.skills[name];
    const info = infos.get(name);
    if (!e || !info) return null;
    return { ...summary(name, e, info), body: info.body, meta: info.meta, text: info.text, removed: info.removed, log: e.log || [] };
  }

  // A text file of a skill, for the editor and read_skill.
  function readFile(name, rel) {
    if (!S.validName(name)) return { error: 'outside' };
    const f = fileIn(folderOf(name), rel);
    if (f.error) return f;
    if (f.size > LIMITS.fileRead) return { error: 'big', size: f.size };
    let buf;
    try { buf = fs.readFileSync(f.abs); } catch { return { error: 'missing' }; }
    if (!isText(buf)) return { error: 'binary', size: f.size };
    return { text: buf.toString('utf8'), size: f.size };
  }

  // The skills a teammate is given: names, with what its index needs.
  function givenTo(teammate, snap = null, connectedApps = []) {
    if (!settingsOf().on || !mateOf(teammate)) return [];
    const { state, infos } = snap || snapshot();
    const used = usage.recentBy(teammate);
    const out = [];
    for (const [n, info] of infos) {
      const e = state.skills[n];
      if (!e || !S.given({ ...e, problem: info.problem }, teammate)) continue;
      out.push({
        name: n, description: info.description, yours: e.source === 'teammate' && e.owner === teammate,
        apps: info.apps.map((id) => ({ id, connected: connectedApps.includes(id) })), used: used[n] || 0, createdAt: e.createdAt,
        source: e.source, owner: e.owner, version: e.version,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // Whether a skill is given to a teammate by its assignment alone (on or
  // off), which is what the picker ticks.
  const assignedTo = (e, teammate) => S.given({ ...e, enabled: true, problem: '' }, teammate);

  // Words matched against name, description and body, here in main, so the
  // window is never sent every body to search.
  function search(query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const { state, infos } = snapshot();
    return [...infos.entries()].filter(([n, info]) => state.skills[n] && words.every((w) => `${n} ${info.description} ${info.body}`.toLowerCase().includes(w))).map(([n]) => n);
  }

  // ------------------------------------------------------------ writes

  // How many skills a teammate owns, for its cap and the delete confirm.
  const ownedCount = (state, teammate) => Object.values(state.skills).filter((e) => e.source === 'teammate' && e.owner === teammate).length;
  function owned(teammate) {
    const { state } = snapshot();
    return Object.entries(state.skills).filter(([, e]) => e.source === 'teammate' && e.owner === teammate).map(([n]) => n);
  }

  /* SKILL.md (and the file changes the editor sends) written to a folder.
     Writes go to a temp folder for a new skill and are renamed in, so a
     half-written skill is never listed. */
  function writeFolder(name, text, fileOps = null, { fresh = false } = {}) {
    const target = folderOf(name);
    const work = fresh ? path.join(dir, `.${name}.${process.pid}.tmp`) : target;
    fs.mkdirSync(work, { recursive: true });
    if (fileOps) applyFileOps(work, fileOps);
    const tmp = path.join(work, `.SKILL.md.${process.pid}.tmp`);
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, path.join(work, 'SKILL.md'));
    if (fresh) {
      if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(work, target);
    }
    cache.delete(name);
  }

  /* The editor's file changes: { write: [{ path, text }], copy: [{ from,
     path }], rename: [{ from, to }], remove: [path] }. Every path stays
     inside the folder. */
  function applyFileOps(root, ops = {}) {
    const safe = (rel) => {
      const r = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!r || r === 'SKILL.md' || r.split('/').some((p) => p === '..' || p === '' || p === '.') || r.split('/').length > LIMITS.depth + 1) throw new Error(`"${rel}" is not a file name inside the skill.`);
      return path.join(root, ...r.split('/'));
    };
    for (const rel of ops.remove || []) fs.rmSync(safe(rel), { force: true });
    for (const { from, to } of ops.rename || []) {
      const a = safe(from);
      const b = safe(to);
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.renameSync(a, b);
    }
    for (const { from, path: rel } of ops.copy || []) {
      const b = safe(rel);
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.copyFileSync(from, b);
    }
    for (const { path: rel, text } of ops.write || []) {
      const b = safe(rel);
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.writeFileSync(b, String(text ?? ''));
    }
    // Folders left empty by a rename or a remove go too.
    const prune = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const sub = path.join(d, e.name);
        prune(sub);
        if (!fs.readdirSync(sub).length) fs.rmdirSync(sub);
      }
    };
    try { prune(root); } catch {}
  }

  /* The person's save, from the editor or a Restore. `input` is { name,
     description, body, apps?, meta?, enabled?, assign?, files? }; `from` is
     the name it had (a rename keeps the old one as an alias); `force` saves
     past a secret-looking line, the person's call. Answers { ok, name,
     version } or { error, problems }. */
  function save(input = {}, { from = null, create = false, force = false, by = 'person', why = '', proposal = null } = {}) {
    const name = String(input.name || '').trim();
    const old = from && S.validName(from) ? from : null;
    const snap = snapshot();
    const existing = old ? snap.state.skills[old] : snap.state.skills[name];
    const info = old ? snap.infos.get(old) : snap.infos.get(name);
    const isNew = create || !existing;
    const textFiles = (input.files?.write || []).map((f) => ({ path: f.path, text: f.text }));
    const wrong = S.problems({ name, description: input.description, body: input.body, files: textFiles }, { by: 'person', allowReserved: !!existing && existing.source === 'builtin' && name === old });
    const hard = wrong.filter((w) => w.code !== 'secret');
    if (hard.length) return { error: hard[0].why, problems: wrong };
    if (!force && wrong.length) return { error: wrong[0].why, problems: wrong, secret: true };
    if (isNew && snap.state.skills[name]) return { error: `A skill called ${name} is already in the library.`, problems: [{ field: 'name', code: 'taken', why: `a skill called ${name} is already in the library.` }] };
    if (old && name !== old && snap.state.skills[name]) return { error: `A skill called ${name} is already in the library.`, problems: [{ field: 'name', code: 'taken', why: `a skill called ${name} is already in the library.` }] };
    if (isNew && Object.keys(snap.state.skills).length >= LIMITS.library) return { error: ST.REFUSE.library().replace(/^./, (c) => c.toUpperCase()) };
    if (old && !existing) return { error: 'That skill is gone.' };

    const meta = { ...(info?.meta || {}), ...(input.meta || {}) };
    const text = S.write({ name, description: input.description, body: input.body, meta, apps: input.apps ?? info?.apps ?? [] });
    const fileOps = input.files || null;
    const t = now();
    try {
      if (old && name !== old) renameFolder(old, name);
      if (!isNew && info && text === info.text && !fileOps?.write?.length && !fileOps?.copy?.length && !fileOps?.remove?.length && !fileOps?.rename?.length) {
        // Nothing in the folder changed: only who is given it, or the switch.
        store.save((st) => {
          const e = st.skills[name] || (old && st.skills[old]);
          if (!e) return SKIP;
          if (old && name !== old) moveEntry(st, old, name);
          const cur = st.skills[name];
          if (input.assign) cur.assign = S.normalizeAssign(input.assign);
          if (typeof input.enabled === 'boolean') cur.enabled = input.enabled;
          cur.updatedAt = t;
          return null;
        });
        changed([name, ...(old && old !== name ? [old] : [])]);
        return { ok: true, name, version: existing.version, unchanged: true };
      }
      writeFolder(name, text, fileOps, { fresh: isNew });
    } catch (e) {
      return { error: ST.REFUSE.write(e.code || e.message) };
    }
    const fresh = inspect(name);
    let version = 1;
    store.save((st) => {
      if (old && name !== old) moveEntry(st, old, name);
      const e = st.skills[name];
      if (!e || isNew) {
        delete st.deleted[name];
        st.skills[name] = S.normalizeEntry({
          source: input.source || 'person', owner: input.owner || null, createdBy: by, updatedBy: by, createdAt: t, updatedAt: t, version: 1,
          hash: fresh?.hash || '', enabled: input.enabled !== false, assign: input.assign || { all: true, except: [] },
          ...(input.imported && { imported: input.imported }),
          log: [{ v: 1, by, at: t, ...(why && { why }), ...(proposal?.teammate && { from: proposal.teammate }) }],
        });
        version = 1;
      } else {
        e.version += 1;
        e.updatedAt = t;
        e.updatedBy = by;
        e.hash = fresh?.hash || e.hash;
        if (input.assign) e.assign = S.normalizeAssign(input.assign);
        if (typeof input.enabled === 'boolean') e.enabled = input.enabled;
        if (input.source) e.source = input.source;
        if (input.source && input.source !== 'teammate') e.owner = null;
        if (input.imported) e.imported = input.imported;
        delete e.found;
        logPush(e, { v: e.version, by, at: t, ...(why && { why }), ...(proposal?.teammate && { from: proposal.teammate }) });
        version = e.version;
      }
      return null;
    });
    if (isNew) clearVersions(name);
    keepVersion(name, version, text);
    changed([name, ...(old && old !== name ? [old] : [])]);
    return { ok: true, name, version };
  }

  // A new skill's version history starts empty, whatever a deleted one of
  // the same name left.
  function clearVersions(name) {
    try { for (const f of fs.readdirSync(versionsOf(name))) if (/^\d+\.md$/.test(f)) fs.rmSync(path.join(versionsOf(name), f), { force: true }); } catch {}
  }

  function renameFolder(from, to) {
    move(folderOf(from), folderOf(to));
    cache.delete(from);
    cache.delete(to);
    try { if (fs.existsSync(versionsOf(from))) { fs.rmSync(versionsOf(to), { recursive: true, force: true }); move(versionsOf(from), versionsOf(to)); } } catch {}
    usage.rename(from, to);
  }

  // The entry follows a rename, keeping the old name as an alias.
  function moveEntry(st, from, to) {
    const e = st.skills[from];
    if (!e) return;
    delete st.skills[from];
    e.aliases = [...(e.aliases || []).filter((a) => (typeof a === 'string' ? a : a.name) !== to), from].slice(-20);
    st.skills[to] = e;
    for (const p of st.proposals) if (p.name === from) p.name = to;
  }

  function rename(from, to) {
    const g = get(from);
    if (!g) return { error: 'That skill is gone.' };
    return save({ name: to, description: g.description, body: g.body, meta: g.meta, apps: g.apps.map((a) => a.id) }, { from });
  }

  /* A skill deleted: its entry and SKILL.md go to `deleted` for a day and
     its folder to skill-versions/<name>/deleted/, so Undo can bring it all
     back. Answers who was given it, for the toast. */
  function remove(name) {
    const { state } = snapshot();
    const e = state.skills[name];
    if (!e) return { error: 'That skill is gone.' };
    const was = (teammates.list() || []).filter((t) => S.given(e, t.id)).map((t) => t.id);
    let text = '';
    try { text = fs.readFileSync(path.join(folderOf(name), 'SKILL.md'), 'utf8'); } catch {}
    try {
      const keep = path.join(versionsOf(name), 'deleted');
      fs.rmSync(keep, { recursive: true, force: true });
      fs.mkdirSync(versionsOf(name), { recursive: true });
      move(folderOf(name), keep);
    } catch (err) {
      return { error: ST.REFUSE.write(err.code || err.message) };
    }
    cache.delete(name);
    store.save((st) => {
      delete st.skills[name];
      st.deleted[name] = { at: now(), was: { entry: e, text } };
      if (e.source === 'builtin') {
        const aliases = (e.aliases || []).map((alias) => typeof alias === 'string' ? alias : alias.name);
        st.dismissed = [...new Set([...st.dismissed, name, ...aliases])];
      }
      for (const p of st.proposals) if (p.name === name && p.state === 'open') Object.assign(p, { state: 'discarded', decidedAt: now(), gone: true });
      return null;
    });
    changed([name], { removed: true });
    return { ok: true, name, given: was };
  }

  function undoRemove(name) {
    const st0 = store.load();
    const d = st0.deleted[name];
    const keep = path.join(versionsOf(name), 'deleted');
    if (!d || !fs.existsSync(keep)) return { error: 'It can no longer be brought back.' };
    if (fs.existsSync(folderOf(name))) return { error: `A skill called ${name} is in the library again.` };
    try { move(keep, folderOf(name)); } catch (err) { return { error: err.message }; }
    const info = inspect(name);
    store.save((st) => {
      st.skills[name] = S.normalizeEntry({ ...d.was.entry, updatedAt: now(), hash: info?.hash || '' });
      delete st.deleted[name];
      return null;
    });
    changed([name]);
    return { ok: true, name };
  }

  function setEnabled(name, on) {
    const done = store.save((st) => {
      const e = st.skills[name];
      if (!e) return SKIP;
      e.enabled = on !== false;
      e.updatedAt = now();
      return true;
    });
    if (done) changed([name]);
    return done ? { ok: true } : { error: 'That skill is gone.' };
  }

  function assign(name, a) {
    const done = store.save((st) => {
      const e = st.skills[name];
      if (!e) return SKIP;
      e.assign = S.normalizeAssign(a);
      e.updatedAt = now();
      return true;
    });
    if (done) changed([name]);
    return done ? { ok: true } : { error: 'That skill is gone.' };
  }

  /* The picker from a teammate's side: exactly `names` are given to it
     (by assignment; a skill that is off stays off). */
  function assignTeammate(teammate, names = []) {
    if (!mateOf(teammate)) return { error: 'No such teammate.' };
    const want = new Set(names.filter(S.validName));
    const touched = [];
    store.save((st) => {
      for (const [n, e] of Object.entries(st.skills)) {
        const has = assignedTo(e, teammate);
        if (has === want.has(n)) continue;
        e.assign = S.withTeammate(e.assign, teammate, want.has(n));
        e.updatedAt = now();
        touched.push(n);
      }
      return touched.length ? null : SKIP;
    });
    if (touched.length) changed(touched);
    return { ok: true, changed: touched };
  }

  // Any skill turned into the person's: teammates may only suggest changes.
  function makeMine(name) {
    const done = store.save((st) => {
      const e = st.skills[name];
      if (!e) return SKIP;
      Object.assign(e, { source: 'person', owner: null, updatedAt: now() });
      delete e.found;
      return true;
    });
    if (done) changed([name]);
    return done ? { ok: true } : { error: 'That skill is gone.' };
  }

  function versions(name) {
    const { state } = snapshot();
    const e = state.skills[name];
    if (!e) return [];
    const byV = new Map((e.log || []).map((l) => [l.v, l]));
    let kept = [];
    try { kept = fs.readdirSync(versionsOf(name)).map((f) => /^(\d+)\.md$/.exec(f)).filter(Boolean).map((m) => Number(m[1])); } catch {}
    return kept.sort((a, b) => b - a).map((v) => ({ version: v, by: byV.get(v)?.by || null, at: byV.get(v)?.at || 0, why: byV.get(v)?.why || '', from: byV.get(v)?.from || null, current: v === e.version }));
  }
  const version = (name, v) => (S.validName(name) && Number.isInteger(v) ? versionText(name, v) : null);

  // An earlier version's SKILL.md back, as a new version by the person.
  function restore(name, v, { by = 'person', why = '' } = {}) {
    const text = version(name, v);
    if (text == null) return { error: 'That version is no longer kept.' };
    const p = S.parse(text);
    const cur = get(name);
    if (!cur) return { error: 'That skill is gone.' };
    return save({ name, description: p.description, body: p.body, meta: p.meta, apps: p.apps }, { force: true, by, why: why || `Restored v${v}` });
  }

  /* The Undo on a teammate's "Skill saved" line: the version before back
     (as a new version by the person), or a new skill deleted. Only while
     the line's version is still the current one. */
  function undoSave(name, v) {
    const { state } = snapshot();
    const e = state.skills[name];
    if (!e || e.version !== v) return { error: 'It has changed since; open it to see its versions.' };
    let res;
    if (v === 1 || !version(name, v - 1)) res = remove(name);
    else res = restore(name, v - 1, { why: `Undid v${v}` });
    if (res.ok) store.save((st) => { st.undone[`${name}@${v}`] = now(); return null; });
    if (res.ok) changed([name]);
    return res;
  }

  function duplicate(name) {
    const { state, infos } = snapshot();
    const e = state.skills[name];
    const info = infos.get(name);
    if (!e || !info) return { error: 'That skill is gone.' };
    if (Object.keys(state.skills).length >= LIMITS.library) return { error: ST.REFUSE.library() };
    let copy = `${name}-copy`.slice(0, LIMITS.nameMax).replace(/-+$/, '');
    for (let i = 2; state.skills[copy] || fs.existsSync(folderOf(copy)); i++) copy = `${name}-copy-${i}`.slice(0, LIMITS.nameMax);
    try {
      copyFolder(folderOf(name), path.join(dir, `.${copy}.tmp`));
      fs.writeFileSync(path.join(dir, `.${copy}.tmp`, 'SKILL.md'), S.write({ name: copy, description: info.description, body: info.body, meta: info.meta }));
      move(path.join(dir, `.${copy}.tmp`), folderOf(copy));
    } catch (err) {
      return { error: ST.REFUSE.write(err.code || err.message) };
    }
    const fresh = inspect(copy);
    const t = now();
    clearVersions(copy);
    keepVersion(copy, 1, fresh?.text || '');
    // Off until the person turns it on, so two near-identical skills never
    // both reach a teammate unnoticed.
    store.save((st) => {
      st.skills[copy] = S.normalizeEntry({
        source: 'person', createdBy: 'person', updatedBy: 'person', createdAt: t, updatedAt: t, version: 1, hash: fresh?.hash || '',
        enabled: false, assign: e.assign, log: [{ v: 1, by: 'person', at: t, why: `Copied from ${name}` }],
      });
      delete st.deleted[copy];
      return null;
    });
    changed([copy]);
    return { ok: true, name: copy };
  }

  /* <parent>/<name>/, the folder as it is, with metadata.version and
     metadata.author added to SKILL.md so whoever reads it elsewhere knows
     which one it is. */
  function exportTo(name, parent) {
    const g = get(name);
    if (!g) return { error: 'That skill is gone.' };
    const dest = path.join(parent, name);
    if (fs.existsSync(dest)) return { error: `${dest} already exists.` };
    try {
      copyFolder(folderOf(name), dest);
      const author = g.source === 'teammate' ? (mateOf(g.owner)?.name || 'a teammate') : g.source === 'builtin' ? 'Conn' : 'you';
      const meta = { ...g.meta, metadata: { ...(g.meta.metadata || {}), version: String(g.version), author: author === 'you' ? 'Conn library' : author } };
      fs.writeFileSync(path.join(dest, 'SKILL.md'), S.write({ name, description: g.description, body: g.body, meta }));
    } catch (err) {
      return { error: err.message };
    }
    return { ok: true, path: dest };
  }

  // ------------------------------------------------------------ proposals

  const proposalsOf = (state, { teammate = null, chat = null, open = false } = {}) => state.proposals
    .filter((p) => (!teammate || p.teammate === teammate) && (!chat || p.chat === chat) && (!open || p.state === 'open'));

  // What the window draws for one proposal: the draft and the skill as it is.
  function proposalView(p, state, infos) {
    const e = state.skills[p.name];
    const info = infos.get(p.name);
    return {
      ...p,
      title: S.titleOf(p.name),
      teammateName: mateOf(p.teammate)?.name || 'A teammate',
      current: info ? { version: e?.version || 0, description: info.description, body: info.body } : null,
      base: p.base,
      baseText: p.base && p.base !== e?.version ? (() => { const t = version(p.name, p.base); return t == null ? null : S.parse(t); })() : null,
    };
  }

  function proposals(filter = {}) {
    const { state, infos } = snapshot();
    return proposalsOf(state, filter).map((p) => proposalView(p, state, infos));
  }

  function notice(st, chat, text) {
    if (!chat) return;
    st.notices.push({ id: crypto.randomBytes(4).toString('hex'), chat, text, at: now() });
  }

  /* The person's answer to a proposal: 'save' (with `edits`, the editor's
     fields, when they changed it) or 'discard'. The teammate hears it the
     next time its chat is sent a message, never mid-turn. */
  function decide(id, action, edits = null) {
    const st0 = store.load();
    const p = st0.proposals.find((x) => x.id === id);
    if (!p) return { error: 'That suggestion is gone.' };
    if (p.state !== 'open') return { error: 'That suggestion was already decided.' };
    if (action === 'discard') {
      store.save((st) => {
        const q = st.proposals.find((x) => x.id === id);
        if (!q) return SKIP;
        Object.assign(q, { state: 'discarded', decidedAt: now() });
        notice(st, q.chat, `- skill ${q.name}: your suggested change was discarded by the person`);
        return null;
      });
      emit('proposal', { id, name: p.name, chat: p.chat, state: 'discarded' });
      return { ok: true, state: 'discarded' };
    }
    const draft = { description: edits?.description ?? p.draft.description, body: edits?.body ?? p.draft.body };
    const edited = !!edits && (draft.description !== p.draft.description || draft.body !== p.draft.body);
    const cur = get(edits?.name && edits.name !== p.name ? p.name : p.name);
    let res;
    if (p.kind === 'change' && cur) {
      res = save({ ...(edits || {}), name: edits?.name || p.name, description: draft.description, body: draft.body, meta: cur.meta, apps: edits?.apps ?? cur.apps.map((a) => a.id) },
        { from: p.name, force: true, by: 'person', why: p.why || '', proposal: p });
    } else {
      res = save({ ...(edits || {}), name: edits?.name || p.name, description: draft.description, body: draft.body, source: 'teammate', owner: p.teammate, assign: edits?.assign || { all: false, only: [p.teammate] } },
        { create: true, force: true, by: 'person', why: p.why || '', proposal: p });
    }
    if (!res.ok) return res;
    store.save((st) => {
      const q = st.proposals.find((x) => x.id === id);
      if (!q) return SKIP;
      Object.assign(q, { state: 'saved', decidedAt: now(), version: res.version, edited, name: res.name });
      notice(st, q.chat, `- skill ${res.name}: saved by the person${edited ? ' (with edits)' : ''}, v${res.version}`);
      return null;
    });
    emit('proposal', { id, name: res.name, chat: p.chat, state: 'saved' });
    return { ok: true, state: 'saved', name: res.name, version: res.version };
  }

  /* The lines owed to a chat's next message, taken (marked sent) as they
     are read, so each is said once. */
  function noticesFor(chat) {
    if (!chat) return [];
    const st0 = store.load();
    if (!st0.notices.some((n) => n.chat === chat && !n.sent)) return [];
    const lines = [];
    store.save((st) => {
      for (const n of st.notices) if (n.chat === chat && !n.sent) { lines.push(n.text); n.sent = true; }
      return null;
    });
    return lines;
  }

  // ------------------------------------------------------------ the tools

  const listLine = (s) => `- ${s.name}: ${s.description}${s.yours ? ' (yours)' : ''}${s.apps.filter((a) => !a.connected).map((a) => ` (needs ${a.id}: not connected)`).join('')}`;

  /* One skill tool call, as the calling chat's teammate: nothing in the
     arguments can reach a skill it is not given. `ctx` is { mate, chat,
     session, item, origin, from, mode, provider }. Answers { text, isError? }. */
  function tool({ name, args = {}, ctx = {} } = {}) {
    const which = ST.skillTool(name);
    const fail = (why) => ({ text: ST.notSaved(why), isError: true });
    const mate = ctx.mate;
    if (!mate) return fail(ST.REFUSE.notTeammate());
    if (!settingsOf().on) return fail(ST.REFUSE.off());
    const snap = snapshot();
    const mine = givenTo(mate.id, snap, ctx.connectedApps);
    const mineBy = new Map(mine.map((s) => [s.name, s]));

    if (which === ST.LIST) {
      const words = String(args.query || '').toLowerCase().split(/\s+/).filter(Boolean);
      const hits = words.length ? mine.filter((s) => words.every((w) => `${s.name} ${s.description}`.toLowerCase().includes(w))) : mine;
      if (!hits.length) return { text: words.length ? `No skills of yours match "${String(args.query).trim()}".` : 'You have no skills from Conn\'s library yet.' };
      const shown = S.indexOrder(hits).slice(0, 50).map(listLine);
      if (hits.length > 50) shown.push(`${hits.length - 50} more not shown; narrow the query to see them.`);
      return { text: shown.join('\n') };
    }

    if (which === ST.READ) {
      const asked = typeof args.name === 'string' ? args.name.trim() : '';
      const real = S.resolve(snap.state.skills, asked, mate.id);
      const s = real ? mineBy.get(real) : null;
      if (!s) return fail(ST.REFUSE.unknown(asked));
      const note = real !== asked ? `${ST.RESULT.renamed(asked, real)}\n` : '';
      if (args.file) {
        const f = readFile(real, args.file);
        if (f.error === 'outside') return fail(ST.REFUSE.outside());
        if (f.error === 'missing') return fail(ST.REFUSE.file(args.file));
        if (f.error === 'binary') return fail(ST.REFUSE.binary(args.file));
        if (f.error === 'big') return fail(ST.REFUSE.big(args.file, f.size));
        return { text: `${note}${f.text}` };
      }
      const info = snap.infos.get(real);
      const warn = s.apps.filter((app) => !app.connected).map(({ id }) =>
        `This skill expects the ${id} app, which is not connected. Do what you can without it and say what you could not.\n`).join('');
      const files = info.files.map((f) => f.path);
      // Claude and codex can read outside the project, so they are told
      // where the folder is; an ACP agent's reads stay inside the project.
      const tail = [
        files.length ? `Files: ${files.join(', ')}` : '',
        ctx.provider === 'claude' || ctx.provider === 'codex' ? `Folder: ${folderOf(real)}` : '',
      ].filter(Boolean).join('\n');
      usage.record({ name: real, teammate: mate.id, chat: ctx.chat || null, item: ctx.item || null, kind: 'read', origin: ctx.origin || 'person' });
      changed([real], { usage: true });
      return { text: `${note}${warn}${info.text.trimEnd()}${tail ? `\n\n${tail}` : ''}` };
    }

    if (which === ST.SAVE) {
      if (!settingsOf().teammatesSave) return fail(ST.REFUSE.saveOff());
      if (ctx.mode === 'plan') return fail(ST.REFUSE.plan());
      const asked = typeof args.name === 'string' ? args.name.trim() : '';
      const wrong = S.problems({ name: asked, description: args.description, body: args.body }, { by: 'tool' });
      // A change to a skill it is given resolves its alias first.
      const real = S.resolve(snap.state.skills, asked, mate.id) || asked;
      const e = snap.state.skills[real];
      const nameWrong = wrong.find((w) => w.field === 'name');
      if (nameWrong && !(e && nameWrong.code === 'reserved')) return fail(nameWrong.why);
      const other = wrong.find((w) => w.field !== 'name');
      if (other) return fail(other.why);
      const why = typeof args.why === 'string' ? args.why.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
      const description = args.description.replace(/\s+/g, ' ').trim();
      const body = String(args.body).trim();

      if (!e) {
        if (Object.keys(snap.state.skills).length >= LIMITS.library) return fail(ST.REFUSE.library());
        if (ownedCount(snap.state, mate.id) >= LIMITS.owned) return fail(ST.REFUSE.full());
        const res = save({ name: real, description, body, source: 'teammate', owner: mate.id, assign: { all: false, only: [mate.id] } }, { create: true, force: true, by: mate.id, why });
        if (!res.ok) return fail(res.error);
        emit('saved', { name: res.name, version: res.version, teammate: mate.id, chat: ctx.chat || null });
        return { text: ST.RESULT.savedNew(res.name, res.version) };
      }
      const yours = e.source === 'teammate' && e.owner === mate.id;
      if (yours) {
        if (args.replace !== true) return fail(ST.REFUSE.yours(real));
        const info = snap.infos.get(real);
        const text = S.write({ name: real, description, body, meta: info?.meta || {} });
        if (info && text === info.text) return fail(ST.REFUSE.same(real));
        const res = save({ name: real, description, body }, { force: true, by: mate.id, why });
        if (!res.ok) return fail(res.error);
        emit('saved', { name: res.name, version: res.version, teammate: mate.id, chat: ctx.chat || null });
        return { text: `${real !== asked ? `${ST.RESULT.renamed(asked, real)} ` : ''}${ST.RESULT.savedChange(res.name, res.version)}` };
      }
      // Not its own: a skill it is not given is not its business, and one
      // it is given (the person's, an import, another teammate's) can only
      // be changed by the person, so the change goes to them.
      if (!mineBy.has(real)) return fail(ST.REFUSE.taken(asked));
      if (proposalsOf(snap.state, { teammate: mate.id, open: true }).length >= LIMITS.proposals) return fail(ST.REFUSE.proposals());
      const id = newProposalId();
      const p = {
        id, name: real, teammate: mate.id, chat: ctx.chat || null, item: ctx.item || null, kind: 'change', base: e.version,
        draft: { description, body }, why, at: now(), state: 'open', origin: ctx.origin || 'person', from: ctx.from || null,
      };
      store.save((st) => { st.proposals.push(p); return null; });
      emit('proposal', { id, name: real, chat: p.chat, state: 'open', teammate: mate.id });
      return { text: ST.RESULT.proposed(real, id) };
    }

    return fail(`there is no skill tool called ${name}.`);
  }

  // A Claude Skill call that loaded conn-skills:<name>, seen in the stream.
  function loaded({ skill, teammate, chat, item = null, origin = 'person' }) {
    const m = /^conn-skills:([a-z0-9-]+)$/.exec(String(skill || ''));
    if (!m || !mateOf(teammate)) return;
    const { state } = snapshot();
    const real = S.resolve(state.skills, m[1], teammate);
    if (!real) return;
    usage.record({ name: real, teammate, chat, item, kind: 'loaded', origin });
    changed([real], { usage: true });
  }

  /* A message that starts /<name> for a skill the teammate is given: what
     the agent is sent instead (Claude runs its plugin skill; the others are
     told to read it first), and a use of kind `asked`. Null when it is not
     such a message. */
  function slash({ text, teammate, chat, provider, origin = 'person' }) {
    const m = /^\/([a-z][a-z0-9-]*)(?=\s|$)([\s\S]*)$/.exec(String(text || ''));
    if (!m || !settingsOf().on) return null;
    const given = givenTo(teammate);
    const real = S.resolve(store.load().skills, m[1], teammate);
    if (!real || !given.some((s) => s.name === real)) return null;
    usage.record({ name: real, teammate, chat, kind: 'asked', origin });
    changed([real], { usage: true });
    const rest = m[2].trim();
    if (provider === 'claude') return `/conn-skills:${real}${rest ? ` ${rest}` : ''}`;
    return `Use your skill "${real}" (read it with read_skill first).${rest ? ` ${rest}` : ''}`;
  }

  // ------------------------------------------------------------ the note

  /* What a teammate is told about its skills at a session start (spec 2.2):
     the index, or on Claude with the plugin view loaded, one sentence. */
  function note(teammate, { prefix = '', native = false, connectedApps = [] } = {}) {
    const s = settingsOf();
    if (!s.on || !mateOf(teammate)) return '';
    return S.skillsIndex({ skills: givenTo(teammate, null, connectedApps), prefix, native, save: s.teammatesSave !== false });
  }

  // ------------------------------------------------------------ teammates

  /* A teammate deleted: the skills it made go with it (the owner's
     decision 3; the confirm said how many), and it is taken out of every
     other skill's assignment. Its open proposals are discarded. */
  function removeTeammate(teammate) {
    const mineNames = owned(teammate);
    for (const n of mineNames) remove(n);
    store.save((st) => {
      for (const e of Object.values(st.skills)) e.assign = S.withoutTeammate(e.assign, teammate);
      for (const p of st.proposals) if (p.teammate === teammate && p.state === 'open') Object.assign(p, { state: 'discarded', decidedAt: now(), gone: true });
      return null;
    });
    try { fs.rmSync(path.join(teammatesRoot, teammate, 'conn-skills'), { recursive: true, force: true }); } catch {}
    changed(mineNames);
    return mineNames.length;
  }

  // Each teammate's count of skills given and owned, for the rail and the
  // editor's Skills row.
  function counts() {
    const snap = snapshot();
    const out = {};
    for (const t of teammates.list() || []) {
      out[t.id] = { given: givenTo(t.id, snap).length, owned: ownedCount(snap.state, t.id) };
    }
    return out;
  }

  return {
    list, get, readFile, givenTo, search, save, rename, remove, undoRemove, setEnabled, assign, assignTeammate, makeMine,
    versions, version, restore, undoSave, duplicate, exportTo, proposals, decide, noticesFor, tool, loaded, slash, note,
    removeTeammate, owned, counts, snapshot, inspect,
    usage: { of: (name) => usage.of(name), brief: (name) => usage.brief(usage.of(name)) },
    undone: () => store.load().undone,
    settings: settingsOf,
    dir, root,
    migrated: () => migrated,
    create: (input, opts = {}) => save(input, { ...opts, create: true }),
    reload: () => { cache.clear(); return snapshot(); },
    // For import.js: the store and the cache, so an import is written the
    // same way as any other skill.
    _store: store,
    _forget: (name) => cache.delete(name),
    _keepVersion: keepVersion,
    _clearVersions: clearVersions,
  };
}

module.exports = { createLibrary };
