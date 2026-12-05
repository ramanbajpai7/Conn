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

function readList(file) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.teammates) ? raw.teammates : [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const t = normalize(entry);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

const clone = (v) => JSON.parse(JSON.stringify(v));

class Teammates extends EventEmitter {
  constructor(file = FILE) {
    super();
    this.file = file;
    this.data = readList(file);
  }

  list() { return clone(this.data); }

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
      color: pick('color'),
      provider: pick('provider'),
      model: pick('model'),
      mode: pick('mode'),
      effort: pick('effort'),
      dir: pick('dir'),
      instructions: pick('instructions'),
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
    this.data = [...this.data, t];
    this.#save();
    return clone(t);
  }

  update(id, input) {
    const at = this.data.findIndex((x) => x.id === id);
    if (at < 0) throw new Refusal({ name: 'That teammate is no longer on your team.' });
    const base = this.data[at];
    const merged = { ...base, ...(input || {}) };
    const wrong = problems(merged, this.data.filter((x) => x.id !== id));
    if (wrong) throw new Refusal(wrong);
    const t = this.#shape(input, base);
    this.data = this.data.map((x, i) => (i === at ? t : x));
    this.#save();
    return clone(t);
  }

  remove(id) {
    const had = this.data.length;
    this.data = this.data.filter((x) => x.id !== id);
    if (this.data.length === had) return false;
    this.#save();
    return true;
  }

  // Temp file and rename: the rename is atomic on one filesystem, so a reader
  // sees the old list or the new one and never a file cut off mid-write.
  #save() {
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ teammates: this.data }, null, 2));
      fs.renameSync(tmp, this.file);
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
    }
    this.emit('changed', this.list());
  }
}

module.exports = { Teammates, Refusal, FILE };
