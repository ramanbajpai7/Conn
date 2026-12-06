
'use strict';
/* A SKILL.md read and written (teammates phase 6, spec section 1.2): the
   open format's front matter, the keys Conn keeps, the keys it removes, and
   the steps. Apart from conn-skill.js because it needs a YAML parser, which
   main and the checks load and the window does not. */

const yaml = require('js-yaml');

const { tidy } = require('./memory');
const { KEPT, APPS_KEY, splitApps } = require('./conn-skill');

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/* Enough of the front matter for a quick look (name and description), with
   no YAML parser: what catalog-like listings need. */
function head(text) {
  const m = FRONT.exec(String(text || ''));
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v.startsWith('"') && v.endsWith('"')) { try { v = JSON.parse(v); } catch { v = v.slice(1, -1); } }
    else if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
    out[kv[1]] = v;
  }
  return out;
}

const bodyOf = (text) => {
  const s = String(text || '');
  const m = FRONT.exec(s);
  return m ? s.slice(m[0].length).replace(/^(?:\r?\n)+/, '') : s;
};


/* A SKILL.md read: { name, description, body, meta, apps, removed, error }.
   `meta` holds the kept keys other than name and description. `removed` is
   the keys that will not be written back. A top-level `apps:` (some tools
   write it) moves under metadata. YAML is read in JSON_SCHEMA mode with no
   custom tags, so a file cannot build anything but plain data. */
function parse(text) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const m = FRONT.exec(s);
  const body = bodyOf(s).replace(/\s+$/, '');
  if (!m) return { name: '', description: '', body: s.trim(), meta: {}, apps: [], removed: [], error: s.trim().startsWith('---') ? 'the front matter is not closed with ---' : '' };
  let data;
  try {
    data = yaml.load(m[1], { schema: yaml.JSON_SCHEMA, json: true });
  } catch (e) {
    return { name: '', description: '', body, meta: {}, apps: [], removed: [], error: `the front matter is not valid YAML (${String(e.reason || e.message).split('\n')[0]})` };
  }
  if (data == null) data = {};
  if (typeof data !== 'object' || Array.isArray(data)) return { name: '', description: '', body, meta: {}, apps: [], removed: [], error: 'the front matter is not a map of keys' };
  const removed = [];
  const meta = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'name' || k === 'description') continue;
    if (k === 'apps') continue;
    if (!KEPT.includes(k)) { removed.push(k); continue; }
    if (k === 'metadata') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) { removed.push(k); continue; }
      const md = {};
      for (const [mk, mv] of Object.entries(v)) md[mk] = str(mv);
      meta.metadata = md;
      continue;
    }
    meta[k] = str(v);
  }
  if (data.apps !== undefined) {
    const list = Array.isArray(data.apps) ? data.apps.map(str) : str(data.apps).split(/[\s,]+/);
    const had = splitApps(meta.metadata?.[APPS_KEY]);
    meta.metadata = { ...(meta.metadata || {}), [APPS_KEY]: [...new Set([...had, ...list.map((a) => a.trim().toLowerCase()).filter(Boolean)])].join(' ') };
  }
  return {
    name: str(data.name).trim(),
    description: str(data.description).trim(),
    body,
    meta,
    apps: splitApps(meta.metadata?.[APPS_KEY]),
    removed,
    error: '',
  };
}


// YAML for one value: plain where nothing in it could be misread, otherwise
// a JSON string, which YAML reads as a double-quoted scalar.
const yamlValue = (s) => {
  const v = String(s ?? '');
  return /^[\w .,()'/-]+$/.test(v) && !/^[-?:,[\]{}#&*!|>'"%@`\s]/.test(v) && !/\s$/.test(v)
    && !/^(?:true|false|null|yes|no|on|off|~|[-+]?[\d.]+(?:e[-+]?\d+)?)$/i.test(v) ? v : JSON.stringify(v);
};
const yamlKey = (k) => (/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(k) ? k : JSON.stringify(k));

/* The SKILL.md as Conn writes it: name, description, then the kept keys in
   a fixed order, then the steps. `apps` (ids) is written under metadata. */
function write({ name, description, body, meta = {}, apps = null }) {
  const lines = ['---', `name: ${String(name).trim()}`, `description: ${yamlValue(tidy(description))}`];
  for (const k of ['license', 'compatibility', 'argument-hint']) {
    const v = tidy(meta?.[k] ?? '');
    if (v) lines.push(`${k}: ${yamlValue(v)}`);
  }
  const md = { ...(meta?.metadata || {}) };
  if (apps) {
    const list = splitApps(Array.isArray(apps) ? apps.join(' ') : apps);
    if (list.length) md[APPS_KEY] = list.join(' ');
    else delete md[APPS_KEY];
  }
  const keys = Object.keys(md).filter((k) => typeof md[k] === 'string');
  if (keys.length) {
    lines.push('metadata:');
    for (const k of keys) lines.push(`  ${yamlKey(k)}: ${yamlValue(md[k])}`);
  }
  lines.push('---', '', String(body ?? '').trim(), '');
  return lines.join('\n');
}


module.exports = { head, bodyOf, parse, write };
