/* A pending Edit permission whose call row is folded: does the card still
   carry the diff, or does it assume the folded row shows it? */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';
const { turnFolds } = await import('../src/renderer/ui/lib/turn-fold.js');
const { permPreview } = await import('../src/renderer/ui/lib/perm-preview.js');
const { attachPerms } = await import('../src/renderer/ui/lib/turns.js');
const input = { file_path: '/src/a.js', old_string: 'a', new_string: 'b' };
const items = [
  { id: 'u1', kind: 'user', text: 'edit' },
  { id: 't1', kind: 'tool', name: 'Edit', input, state: 'input-available' },
  { id: 'p1', kind: 'perm', tool: 'Edit', forId: 't1', input },
];
const { rest } = attachPerms(items);
const { turns } = turnFolds(rest, { busy: true });
const folded = turns.get('u1').ids.has('t1');
const calls = new Set(rest.filter((it) => it.kind === 'tool').map((it) => it.id));
const preview = permPreview('Edit', input, { rowShown: calls.has('t1') });
console.log({ folded, preview });
assert.ok(!(folded && preview === null), 'the Edit row is folded and the card drops its diff: nothing on screen shows what is being approved');
