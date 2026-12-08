'use strict';
/* Which teammate a chat belongs to, by the chat's first session id, and the
   last thing that teammate said in it.

   Kept with a chat's other facts about itself (its name, its board) in a
   session store rather than in chat-prefs.js, which only lives as long as the
   window, or pinned.js, which is a set of marks. A chat opened next week has
   to come back under the same teammate, and the rail has to be able to show
   the teammate's last reply without reading every transcript to find it. */
const { sessionStore } = require('./session-store');
const { ID, isAbsolute } = require('../shared/teammate');

const REPLY_MAX = 200;

function value(v) {
  if (!v || typeof v !== 'object' || !ID.test(String(v.teammate || ''))) return null;
  const reply = typeof v.reply === 'string' ? v.reply.replace(/\s+/g, ' ').trim().slice(0, REPLY_MAX) : '';
  // The folder it ran in, so the rail can reach a chat whose folder this
  // window does not have open.
  const dir = isAbsolute(v.dir) ? v.dir : null;
  const at = Number(v.at);
  const replyAt = Number(v.replyAt);
  return {
    teammate: v.teammate,
    ...(reply && { reply }),
    ...(dir && { dir }),
    ...(Number.isFinite(at) && at > 0 && { at }),
    ...(Number.isFinite(replyAt) && replyAt > 0 && { replyAt }),
  };
}

const store = sessionStore('chat-teammates.json', { value, refusal: 'not a teammate' });

// A history read is not a new reply. Keep its original time, and refuse a
// late replay of an older turn. Callers without transcript times can still
// record a changed reply, as they did before reply times were carried over IPC.
function record(session, input) {
  const next = value(input);
  if (!next) return store.set(session, input);
  // replyAt marks a transcript time; legacy at values were tag-write times.
  if (next.at) next.replyAt = next.at;
  const prev = store.get(session);
  if (prev?.teammate === next.teammate) {
    if ((next.replyAt && prev.replyAt > next.replyAt) || (!next.reply && prev.reply)) return prev;
    if (!next.at && prev.reply === next.reply) {
      next.at = prev.at;
      if (prev.replyAt) next.replyAt = prev.replyAt;
    }
  }
  if (!next.at) next.at = Date.now();
  return store.set(session, next);
}

// Every chat of one teammate, for when the teammate goes and its chats fall
// back to the folder they ran in.
function forgetTeammate(id) {
  let n = 0;
  for (const [session, v] of Object.entries(store.all())) {
    if (v.teammate === id && store.forget(session)) n += 1;
  }
  return n;
}

module.exports = { ...store, record, forgetTeammate, REPLY_MAX };
