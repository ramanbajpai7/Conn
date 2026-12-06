'use strict';

// A permission card or question, or teammates paused on a request until the
// person says whether they carry on.
function hasUndecidedPerm(items) {
  return (items || []).some((it) => (it.kind === 'perm' || it.kind === 'teampause') && !it.decided);
}

/* A teammate's suggestion for a skill it does not own (phase 6), still open:
   the chat needs the person the same way a card does, so it shows under
   Needs you and on the Board. `proposals` is the skills store's list. */
function hasOpenProposal(chat, proposals) {
  return !!chat && (proposals || []).some((p) => p.chat === chat && p.state === 'open');
}

function railBadge({ busy, agents, shells, waiting }) {
  if (waiting) return { label: 'Review', tone: 'wait' };
  // A subagent or a background command keeps running after the turn that
  // started it has finished, and that chat is still in progress. `busy` alone
  // would show it as idle.
  if (agents) return { label: `${agents} ${agents === 1 ? 'agent' : 'agents'}`, tone: 'busy' };
  if (shells) return { label: `${shells} running`, tone: 'busy' };
  if (busy) return { label: 'working', tone: 'busy' };
  return null;
}

function keepRailOpen({ busy, waiting, agents, shells }) {
  return !!(busy || waiting || agents || shells);
}

module.exports = { hasUndecidedPerm, hasOpenProposal, railBadge, keepRailOpen };
