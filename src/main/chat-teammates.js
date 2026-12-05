'use strict';
/* Which teammate a chat belongs to, by the chat's first session id, and the
   last thing that teammate said in it.

   Kept with a chat's other facts about itself (its name, its board) in a
   session store rather than in chat-prefs.js, which only lives as long as the
   window, or pinned.js, which is a set of marks. A chat opened next week has
   to come back under the same teammate, and the rail has to be able to show
   the teammate's last reply without reading every transcript to find it. */
const { sessionStore } = require('./session-store');
const { ID } = require('../shared/teammate');

const REPLY_MAX = 200;

function value(v) {
  if (!v || typeof v !== 'object' || !ID.test(String(v.teammate || ''))) return null;
  const reply = typeof v.reply === 'string' ? v.reply.replace(/\s+/g, ' ').trim().slice(0, REPLY_MAX) : '';
  return { teammate: v.teammate, ...(reply && { reply }), ...(Number(v.at) > 0 && { at: Number(v.at) }) };
}

const store = sessionStore('chat-teammates.json', { value, refusal: 'not a teammate' });

// Every chat of one teammate, for when the teammate goes and its chats fall
// back to the folder they ran in.
function forgetTeammate(id) {
  let n = 0;
  for (const [session, v] of Object.entries(store.all())) {
    if (v.teammate === id && store.forget(session)) n += 1;
  }
  return n;
}

module.exports = { ...store, forgetTeammate, REPLY_MAX };
