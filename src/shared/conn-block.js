'use strict';
/* One shape for the blocks Conn hands an agent as a message of its own
   (teammates phase 6c): an answer to a card (<conn-answer>), a task handed
   to a project session (<conn-work-task>) and the report that comes back
   (<conn-work>). Like phase 3's <conn-message> and phase 4's <conn-routine>:
   attributes on the opening tag, a lead line the agent reads, `---`, then
   the body. The transcript keeps the whole block as the user's message and
   the window splits it off again to draw its own row, so a chat reopened
   from disk draws as it did live.

   A closing tag inside the body is escaped the way a teammate's
   instructions are (teammate.js), so what was sent cannot end the block
   early. No lead line starts with a word the stand-in API reads as a step
   (say:, bash:, read, tool, wait, edit), so a test can put steps in a body. */
const { escapeClose, unescapeClose } = require('./teammate');

const ENT = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const attr = (v) => String(v ?? '').replace(/[&"<>]/g, (c) => ENT[c]);
const unattr = (v) => String(v ?? '').replace(/&(amp|quot|lt|gt);/g, (_, e) => ({ amp: '&', quot: '"', lt: '<', gt: '>' })[e]);

/* `attrs` in the order given; empty values are left out. */
function wrapBlock(tag, attrs, lead, body) {
  const pairs = Object.entries(attrs || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => ` ${k}="${attr(v)}"`).join('');
  return `<${tag}${pairs}>\n${lead}\n---\n${escapeClose(String(body ?? ''))}\n</${tag}>`;
}

/* { attrs, lead, text, rest } for a message that opens with the block, else
   null. `text` is the body as it was sent. */
function splitBlock(tag, message) {
  const s = typeof message === 'string' ? message.trimStart() : '';
  const head = new RegExp(`^<${tag}((?: [a-z]+="[^"]*")*)>\\n`).exec(s);
  if (!head) return null;
  const close = `</${tag}>`;
  const end = s.indexOf(close, head[0].length);
  if (end < 0) return null;
  const attrs = {};
  for (const [, k, v] of head[1].matchAll(/ ([a-z]+)="([^"]*)"/g)) attrs[k] = unattr(v);
  const inner = s.slice(head[0].length, end);
  const cut = inner.indexOf('\n---\n');
  return {
    attrs,
    lead: cut < 0 ? '' : inner.slice(0, cut),
    text: unescapeClose((cut < 0 ? inner : inner.slice(cut + 5)).replace(/\n$/, '')),
    rest: s.slice(end + close.length).replace(/^\s+/, ''),
  };
}

module.exports = { wrapBlock, splitBlock, attr, unattr };
