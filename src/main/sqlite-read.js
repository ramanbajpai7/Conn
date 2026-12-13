'use strict';
/* Just enough of SQLite's file format to read every row of one table, for
   reading another browser's cookie database. Electron 33's Node has no
   node:sqlite and Conn ships no SQLite binding, and this is read-only, one
   table at a time, so walking the b-tree by hand is the smaller thing to carry.
   https://www.sqlite.org/fileformat2.html is the reference for every offset. */
const fs = require('fs');

function varint(buf, at) {
  let v = 0n;
  for (let i = 0; i < 8; i++) {
    const b = buf[at + i];
    v = (v << 7n) | BigInt(b & 0x7f);
    if (!(b & 0x80)) return [v, i + 1];
  }
  return [(v << 8n) | BigInt(buf[at + 8]), 9];
}

// The database's pages as they stand after every commit in its WAL, if it has
// one. Frames past the last commit belong to a transaction still open.
function pagesOf(file) {
  const db = fs.readFileSync(file);
  if (db.length < 100 || db.toString('latin1', 0, 15) !== 'SQLite format 3') throw new Error('not an SQLite database');
  let size = db.readUInt16BE(16);
  if (size === 1) size = 65536;
  const pages = new Map();
  const count = Math.floor(db.length / size);
  for (let i = 0; i < count; i++) pages.set(i + 1, db.subarray(i * size, (i + 1) * size));
  let wal = null;
  try { wal = fs.readFileSync(file + '-wal'); } catch { /* none */ }
  if (wal && wal.length > 32 && wal.readUInt32BE(8) === size) {
    const salt1 = wal.readUInt32BE(16);
    const salt2 = wal.readUInt32BE(20);
    const pending = [];
    for (let at = 32; at + 24 + size <= wal.length; at += 24 + size) {
      if (wal.readUInt32BE(at + 8) !== salt1 || wal.readUInt32BE(at + 12) !== salt2) break;
      pending.push([wal.readUInt32BE(at), wal.subarray(at + 24, at + 24 + size)]);
      if (wal.readUInt32BE(at + 4) !== 0) {
        for (const [n, p] of pending) pages.set(n, p);
        pending.length = 0;
      }
    }
  }
  return { pages, size, usable: size - db[20] };
}

function value(buf, at, type) {
  if (type === 0) return [null, 0];
  if (type === 8) return [0, 0];
  if (type === 9) return [1, 0];
  if (type >= 1 && type <= 6) {
    const len = [0, 1, 2, 3, 4, 6, 8][type];
    let v = BigInt.asIntN(len * 8, buf.subarray(at, at + len).reduce((a, b) => (a << 8n) | BigInt(b), 0n));
    return [Number(v), len];
  }
  if (type === 7) return [buf.readDoubleBE(at), 8];
  const len = Math.floor((type - 12) / 2);
  const bytes = buf.subarray(at, at + len);
  return [type % 2 ? bytes.toString('utf8') : Buffer.from(bytes), len];
}

function record(payload) {
  const [hlen, n0] = varint(payload, 0);
  const types = [];
  for (let at = n0; at < Number(hlen);) {
    const [t, n] = varint(payload, at);
    types.push(Number(t));
    at += n;
  }
  const out = [];
  let at = Number(hlen);
  for (const t of types) {
    const [v, n] = value(payload, at, t);
    out.push(v);
    at += n;
  }
  return out;
}

// Every row of the table b-tree rooted at `root`, as arrays of values.
function rows(db, root) {
  const out = [];
  const { pages, usable } = db;
  const walk = (no, depth) => {
    if (depth > 64) throw new Error('b-tree too deep');
    const page = pages.get(no);
    if (!page) throw new Error(`missing page ${no}`);
    const h = no === 1 ? 100 : 0;
    const kind = page[h];
    const cells = page.readUInt16BE(h + 3);
    const ptrs = h + (kind === 5 ? 12 : 8);
    if (kind === 5) {
      for (let i = 0; i < cells; i++) walk(page.readUInt32BE(page.readUInt16BE(ptrs + i * 2)), depth + 1);
      walk(page.readUInt32BE(h + 8), depth + 1);
      return;
    }
    if (kind !== 13) throw new Error(`not a table page (${kind})`);
    for (let i = 0; i < cells; i++) {
      let at = page.readUInt16BE(ptrs + i * 2);
      const [plen, n1] = varint(page, at); at += n1;
      const [, n2] = varint(page, at); at += n2;
      const total = Number(plen);
      const x = usable - 35;
      let local = total;
      if (total > x) {
        const m = Math.floor(((usable - 12) * 32) / 255) - 23;
        const k = m + ((total - m) % (usable - 4));
        local = k <= x ? k : m;
      }
      const parts = [page.subarray(at, at + local)];
      let got = local;
      let next = local < total ? page.readUInt32BE(at + local) : 0;
      while (next && got < total) {
        const ov = pages.get(next);
        if (!ov) throw new Error(`missing overflow page ${next}`);
        const take = Math.min(usable - 4, total - got);
        parts.push(ov.subarray(4, 4 + take));
        got += take;
        next = ov.readUInt32BE(0);
      }
      out.push(record(Buffer.concat(parts)));
    }
  };
  walk(root, 0);
  return out;
}

// Column names from the CREATE TABLE statement, in order.
function columnsOf(sql) {
  const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'));
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  parts.push(cur);
  return parts
    .map((p) => p.trim())
    .filter((p) => p && !/^(unique|primary|constraint|check|foreign)\b/i.test(p))
    .map((p) => p.match(/^("[^"]+"|`[^`]+`|\[[^\]]+\]|\S+)/)[1].replace(/^["`[]|["`\]]$/g, ''));
}

/* readTable(file, 'cookies') -> [{ host_key, name, ... }]. Throws on a file
   that is not SQLite or a table it does not have. */
function readTable(file, table) {
  const db = pagesOf(file);
  const master = rows(db, 1);
  const row = master.find((r) => r[0] === 'table' && String(r[1]).toLowerCase() === table.toLowerCase());
  if (!row) throw new Error(`no table ${table}`);
  const cols = columnsOf(row[4]);
  return rows(db, row[3]).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] === undefined ? null : r[i]])));
}

module.exports = { readTable, columnsOf };
