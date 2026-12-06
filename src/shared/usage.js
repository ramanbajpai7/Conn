'use strict';
/* The parts of token accounting main and the window both need (phase 5b):
   how big a request was, and what a model's tokens cost at list price. Main
   now acts on how full a chat is (context-watch.js) and keeps cost per
   teammate (usage-ledger.js), so both count the same way the meter does
   (src/renderer/ui/lib/usage.js imports these). */

// List prices per million tokens, USD, matched loosest last. Only used when
// the SDK reports no cost of its own. Codex models match none and stay
// unpriced: their tokens count, their money does not.
const PRICES = [
  [/fable|mythos/, 10, 50],
  [/opus/, 5, 25],
  [/sonnet/, 3, 15],
  [/haiku/, 1, 5],
];

// A cache read costs a tenth of fresh input, a cache write a quarter more.
const READ_RATE = 0.1;
const WRITE_RATE = 1.25;

const priceOf = (model = '') => PRICES.find(([re]) => re.test(String(model || '')))?.slice(1) || null;

// The tokens a request carried, the number the window fills with.
const requestSize = (u) => (u?.input_tokens || 0)
  + (u?.cache_read_input_tokens || 0)
  + (u?.cache_creation_input_tokens || 0);

// One model's counts, as modelUsage gives them, in dollars: the reported
// cost when there is one, else list price, else null for an unpriced model.
function costOf(model, m = {}) {
  if (Number(m.costUSD) > 0) return Number(m.costUSD);
  const rate = priceOf(model);
  if (!rate) return null;
  const [inRate, outRate] = rate;
  return ((m.inputTokens || 0) * inRate
    + (m.cacheReadInputTokens || 0) * inRate * READ_RATE
    + (m.cacheCreationInputTokens || 0) * inRate * WRITE_RATE
    + (m.outputTokens || 0) * outRate) / 1e6;
}

const tokensOf = (m = {}) => (m.inputTokens || 0) + (m.outputTokens || 0) + (m.cacheReadInputTokens || 0) + (m.cacheCreationInputTokens || 0);

// Every model's counts summed: { cost (null when none could be priced), tokens }.
function spend(models = {}) {
  let cost = 0;
  let priced = false;
  let tokens = 0;
  for (const [model, m] of Object.entries(models || {})) {
    const c = costOf(model, m);
    if (c != null) { cost += c; priced = true; }
    tokens += tokensOf(m);
  }
  return { cost: priced ? cost : null, tokens };
}

module.exports = { PRICES, READ_RATE, WRITE_RATE, priceOf, requestSize, costOf, tokensOf, spend };
