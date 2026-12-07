'use strict';
/* The team: saved agents a person talks to by name, in one JSON file next to
   settings.json.

   Kept the way settings.js keeps its file. Reads never throw: a missing file is
   an empty team and a corrupt one is too, rather than a window that will not
   open. Writes go to a temporary file first and are renamed over the real one,
   so a crash halfway through a save leaves the last good list and never half
   of one. The checks on what a teammate may hold are shared with the window
   (shared/teammate.js), so the editor's inline errors and main's refusals say
   the same thing.

   Which chats belong to which teammate is not kept here. That is a fact about
   a session and lives beside the session's other facts, in chat-teammates.js. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const { DIR } = require('./projects');
const { COLORS, normalize, problems } = require('../shared/teammate');

const FILE = path.join(DIR, 'teammates.json');

class Refusal extends Error {
  constructor(fields) {
    super(Object.values(fields)[0]);
    this.fields = fields;
  }
}

/* The list on disk, and whether the file held anything this could not read:
   bytes that are not JSON, a shape that is not a list, or an entry dropped.
   Such a file is kept aside before the first save, so a hand edit gone wrong
   is not lost to the next click. */
function readList(file) {
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch {}
  if (text === null) return { list: [], corrupt: false };
  let raw;
  try { raw = JSON.parse(text); } catch { return { list: [], corrupt: true }; }
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.teammates) ? raw.teammates : null;
  if (!list) return { list: [], corrupt: true };
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const t = normalize(entry);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return { list: out, corrupt: out.length !== list.length };
}

const clone = (v) => JSON.parse(JSON.stringify(v));

class Teammates extends EventEmitter {
  constructor(file = FILE) {
    super();
    this.file = file;
    const { list, corrupt } = readList(file);
    this.data = list;
    this.corrupt = corrupt;
  }

  list() { return clone(this.data); }

  // Access checks also have to see removals made in another window.
  hasSaved(id) { return readList(this.file).list.some((teammate) => teammate.id === id); }

  get(id) {
    const t = this.data.find((x) => x.id === id);
    return t ? clone(t) : null;
  }

  // Whatever the editor sent, as a teammate. Fields it did not send keep what
  // `base` had, so an edit that only renames keeps the folder.
  #shape(input, base) {
    const pick = (k) => (input && input[k] !== undefined ? input[k] : base[k]);
    return normalize({
      id: base.id,
      name: pick('name'),
      role: pick('role'),
      color: pick('color'),
      mark: pick('mark'),
      pinned: pick('pinned'),
      provider: pick('provider'),
      model: pick('model'),
      mode: pick('mode'),
      effort: pick('effort'),
      dir: pick('dir'),
      instructions: pick('instructions'),
      computer: pick('computer'),
      lead: pick('lead'),
      hires: pick('hires'),
      memory: pick('memory'),
      review: pick('review'),
      history: pick('history'),
      fullSetup: pick('fullSetup'),
      projects: pick('projects'),
      createdAt: base.createdAt,
    });
  }

  create(input) {
    const wrong = problems(input, this.data);
    if (wrong) throw new Refusal(wrong);
    const base = {
      id: `tm_${crypto.randomBytes(6).toString('hex')}`,
      // A new teammate takes the next hue nobody has, so the first eight never
      // share one unless someone picks it.
      color: COLORS.find((c) => !this.data.some((t) => t.color === c.id))?.id || COLORS[this.data.length % COLORS.length].id,
      createdAt: Date.now(),
    };
    const t = this.#shape(input, base);
    if (!t) throw new Refusal({ name: 'That is not a teammate Conn can save.' });
    this.#save([...this.#unlead(t), t]);
    return clone(t);
  }

  // The others as they are, but none of them the lead when `t` now is: one
  // save moves the lead, so the file never holds two.
  #unlead(t, list = this.data) {
    return t.lead ? list.map((x) => (x.id !== t.id && x.lead ? { ...x, lead: false } : x)) : list;
  }

  update(id, input) {
    const at = this.data.findIndex((x) => x.id === id);
    if (at < 0) throw new Refusal({ name: 'That teammate is no longer on your team.' });
    const base = this.data[at];
    const merged = { ...base, ...(input || {}) };
    const wrong = problems(merged, this.data.filter((x) => x.id !== id));
    if (wrong) throw new Refusal(wrong);
    const t = this.#shape(input, base);
    if (!t) throw new Refusal({ name: 'That is not a teammate Conn can save.' });
    this.#save(this.#unlead(t).map((x, i) => (i === at ? t : x)));
    return clone(t);
  }

  remove(id) {
    const next = this.data.filter((x) => x.id !== id);
    if (next.length === this.data.length) return false;
    this.#save(next);
    return true;
  }

  /* Temp file and rename: the rename is atomic on one filesystem, so a reader
     sees the old list or the new one and never a file cut off mid-write. The
     list in memory only becomes `next` once the rename has landed, and a save
     that fails throws, so the editor can say so rather than show a teammate
     that a restart would lose. */
  #save(next) {
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      if (this.corrupt) {
        try {
          fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        this.corrupt = false;
      }
      fs.writeFileSync(tmp, JSON.stringify({ teammates: next }, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch {}
      throw new Error(`Could not save your team: ${e.message}`);
    }
    this.data = next;
    this.emit('changed', this.list());
  }
}

module.exports = { Teammates, Refusal, FILE };
