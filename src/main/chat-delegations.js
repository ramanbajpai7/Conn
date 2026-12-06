'use strict';
/* Which project chats a teammate started (teammates phase 6c), by the chat's
   first session id: { teammate, work, dir, at }. Kept beside the chat's other
   facts about itself, the way chat-teammates.js keeps whose chat it is, so a
   project chat opened next week still wears its teammate's badge and its
   "Back to Ada" link. */
const { sessionStore } = require('./session-store');
const { ID, isAbsolute } = require('../shared/teammate');
const { ID: WORK_ID } = require('../shared/work-tool');

function value(v) {
  if (!v || typeof v !== 'object' || !ID.test(String(v.teammate || ''))) return null;
  return {
    teammate: v.teammate,
    ...(WORK_ID.test(String(v.work || '')) && { work: v.work }),
    ...(isAbsolute(v.dir) && { dir: v.dir }),
    ...(Number(v.at) > 0 && { at: Number(v.at) }),
  };
}

const store = sessionStore('chat-delegations.json', { value, refusal: 'not a delegated chat' });

// A teammate that goes leaves its project chats as plain project chats.
function forgetTeammate(id) {
  let n = 0;
  for (const [session, v] of Object.entries(store.all())) {
    if (v.teammate === id && store.forget(session)) n += 1;
  }
  return n;
}

module.exports = { ...store, forgetTeammate };
