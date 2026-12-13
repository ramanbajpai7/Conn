// The Session tab reads a chat's usage. A chat with none yet, or a usage
// object missing its banked or live halves, has to total to zero rather than
// throw: a throw there once unmounted the whole window.
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { blankUsage, byModel, totals } = await import('../src/renderer/ui/lib/usage.js');

for (const usage of [undefined, null, {}, { banked: {} }, { live: {} }, blankUsage()]) {
  const t = totals(usage);
  assert.equal(t.input + t.output + t.cacheRead + t.cacheWrite, 0);
  assert.deepEqual(byModel(usage), {});
}

const t = totals({ ...blankUsage(), live: { m: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 30 } } });
assert.equal(t.input + t.output + t.cacheRead, 45);

console.log('session-usage-check: all assertions passed');
