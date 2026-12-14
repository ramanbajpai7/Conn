/* The quiet lines of a teammate's message are buttons: each opens the other
   chat at the row it stands for. Where that is comes from the ledger
   (team-store.js), so a line still jumps after a restart, when the chat is
   only on disk.

   `side` is the chat to open as the ledger names it ({ chat, session, dir,
   teammate, label }); `find` picks, from that chat's items once they are in,
   the item to show, and `selector` says which element on screen is it. The
   transcript draws back to the item and scrolls it into view (SHOW_ROW). */
import { toast } from './toast.jsx';
import { answerCard } from './actions-store.js';
import { refreshRail, teammateChats } from './rail-store.js';
import { teammateById } from './teammates-store.js';
import { idOf, splitTeamMessage, teamTool } from '../../../shared/team-message.js';
import { splitRoutine } from '../../../shared/routine.js';
import { splitInstructions } from '../../../shared/teammate.js';
import { toolText } from '@/lib/tools';
import { idsOf as memoryIdsOf } from '../../../shared/memory-tool.js';
import { idOf as workIdOf, splitTask, workTool, START } from '../../../shared/work-tool.js';
import { idOf as actionIdOf } from '../../../shared/action-tool.js';

// Heard by the transcript: draw back to `id` if it is above the rows on
// screen, scroll `selector` into view, and say through `done` whether it was
// there.
export const SHOW_ROW = 'conn:show-row';

const frames = (n) => new Promise((r) => {
  const step = (k) => (k <= 0 ? r() : requestAnimationFrame(() => step(k - 1)));
  step(n);
});

async function openSide(side) {
  const chat = window.connChat;
  if (!chat || !side) return null;
  if (side.chat && chat.chatOf?.(side.chat)) return chat.open({ key: side.chat });
  if (!side.session) return null;
  // A chat on disk, in a folder this window may not have open: opened the way
  // its list row opens it, so it comes back on the agent it ran on.
  if (side.dir) {
    const info = await window.conn.project.info().catch(() => null);
    if (info && !(info.projects || []).some((p) => p.dir === side.dir)) {
      const res = await window.conn.project.open({ dir: side.dir }).catch((e) => ({ error: e.message }));
      if (res?.error || res?.canceled) return null;
      await refreshRail();
    }
  }
  const row = side.teammate ? teammateChats(side.teammate).find((r) => r.id === side.session) : null;
  return chat.open(row || {
    id: side.session,
    project: side.dir || undefined,
    title: teammateById(side.teammate)?.name || side.label || 'Chat',
    ...(teammateById(side.teammate) && { teammate: side.teammate, provider: teammateById(side.teammate).provider }),
  });
}

async function jump(side, find, selector, missed = () => toast('That message is further back', 'Load earlier messages at the top of the chat to see it.')) {
  const key = await openSide(side);
  if (!key) {
    toast('That chat is gone', 'It was deleted, or its folder is no longer there.');
    return;
  }
  // The chat's items arrive a beat after it opens.
  for (let tries = 0; tries < 60; tries++) {
    const items = window.connChat?.chatOf?.(key)?.items || [];
    const id = find(items);
    if (id) {
      await frames(2);
      const found = await new Promise((done) => {
        window.dispatchEvent(new CustomEvent(SHOW_ROW, { detail: { id, selector: selector(id), done } }));
        setTimeout(() => done(false), 1500);
      });
      if (!found) missed();
      return;
    }
    await frames(3);
  }
  missed();
}

const teamIdOf = (it) => it?.team?.id
  || (it?.kind === 'user' && it.text ? splitTeamMessage(splitInstructions(it.text).text).team?.id : null)
  || null;

/* A chat at the row a teammate's message or reply arrived as, by that
   message's id: "Messaged Ada" opens Ada's chat at the request
   (openRow(entry.to, entry.id)), "Reply from Ada" opens Ada's chat at the
   turn that answered (openRow(reply.from, reply.turn)). */
export function openRow(side, id) {
  if (!id) return openSide(side).then((key) => { if (!key) toast('That chat is gone', 'It was deleted, or its folder is no longer there.'); });
  return jump(side, (items) => items.find((it) => it.kind === 'user' && teamIdOf(it) === id)?.id || null,
    () => `[data-team-message="${CSS.escape(id)}"]`);
}

// The sender's chat, at the call that sent it.
export function openSent(entry) {
  return jump(entry?.from, (items) => items.find((it) => it.kind === 'tool' && teamTool(it.name) && idOf(toolText(it.output)) === entry.id)?.id || null,
    (rowId) => `#row-${CSS.escape(rowId)}`);
}

const runIdOf = (it) => it?.routine?.id
  || (it?.kind === 'user' && it.text ? splitRoutine(splitInstructions(it.text).text).routine?.id : null)
  || null;

/* A routine run's chat, at the run's line, from the Schedule page's History
   or a calendar block: the run's record names its chat and session. */
export function openRun(run) {
  if (!run) return undefined;
  const side = { chat: run.chat, session: run.session, teammate: run.teammate, dir: teammateById(run.teammate)?.dir, label: run.name };
  return jump(side, (items) => items.find((it) => it.kind === 'user' && runIdOf(it) === run.id)?.id || null,
    () => `[data-routine-run="${CSS.escape(run.id)}"]`);
}

/* A note's chat, at the Memory line that stands for it, from the Profile's
   "From this chat" link. The line carries the ids of the notes it counts,
   which is how it is found whichever agent saved the note. */
export function openMemory(m) {
  const src = m?.deleted ? m.was?.source : m?.source;
  if (!src || (!src.chat && !src.session)) {
    toast('That chat is gone', 'It was deleted, or its folder is no longer there.');
    return undefined;
  }
  const mate = teammateById(m.teammate);
  const side = { chat: src.chat, session: src.session, teammate: m.teammate, dir: mate?.dir, label: mate?.name };
  const selector = () => `[data-memory-ids~="${CSS.escape(m.id)}"]`;
  return jump(side, (items) => {
    if (src.kind === 'review' && src.item && items.some((it) => it.id === src.item)) return src.item;
    // The call itself draws no row, so the message that opened its turn is
    // what the transcript draws back to; the selector finds the line.
    const at = items.findIndex((it) => it.kind === 'tool' && memoryIdsOf(toolText(it.output)).includes(m.id));
    if (at >= 0) return items.slice(0, at).findLast((it) => it.kind === 'user' && !it.parent)?.id || items[at].id;
    return src.item && items.some((it) => it.id === src.item) ? src.item : null;
  }, selector);
}

/* A history search hit (phase 5b), at its turn: the replay id the mirror
   kept when it has one, else the turn-th message the person sent, which is
   how the mirror counts turns. */
export function openHistoryHit(hit, teammate) {
  const mate = teammateById(teammate);
  const side = { session: hit.head, teammate, dir: hit.dir || mate?.dir, label: hit.title || mate?.name };
  return jump(side, (items) => {
    if (hit.item && items.some((it) => it.id === hit.item)) return hit.item;
    const sent = items.filter((it) => it.kind === 'user' && !it.parent && !it.carried);
    return sent[(hit.turn || 1) - 1]?.id || sent.at(-1)?.id || null;
  }, (id) => `[data-turn="${CSS.escape(id)}"], #row-${CSS.escape(id)}`);
}

/* Project work (teammates phase 6c). The work line in a teammate's chat opens
   the project chat at the task's turn; Back to Ada in that project chat opens
   the teammate's chat at the work line. */
export const workTaskOf = (it) => it?.work?.id
  || (it?.kind === 'user' && it.text ? splitTask(it.text).task?.id : null)
  || null;

export function openWork(entry) {
  if (!entry) return undefined;
  if (entry.chatGone || entry.state === 'removed') {
    toast('That chat was deleted', 'Ask the teammate to start new work.');
    return undefined;
  }
  const side = { chat: entry.chat, session: entry.session, dir: entry.project?.dir, label: entry.title };
  return jump(side, (items) => items.find((it) => it.kind === 'user' && workTaskOf(it) === entry.id)?.id || null,
    () => `[data-work-task="${CSS.escape(entry.id)}"]`);
}

export function openWorkLine(entry) {
  if (!entry) return undefined;
  const mate = teammateById(entry.teammate);
  const side = { chat: entry.from?.chat, session: entry.from?.session, teammate: entry.teammate, dir: mate?.dir, label: mate?.name };
  return jump(side, (items) => items.find((it) => it.kind === 'tool' && workTool(it.name) === START && workIdOf(toolText(it.output)) === entry.id)?.id || null,
    () => `[data-work-line="${CSS.escape(entry.id)}"]`);
}

/* An ask_person card (phase 6c), from Home or a notification: the teammate's
   chat at the card. */
export function openCard(card) {
  if (!card) return undefined;
  const mate = teammateById(card.teammate);
  const side = { chat: card.chat, session: card.session, teammate: card.teammate, dir: mate?.dir, label: mate?.name };
  return jump(side, (items) => items.find((it) => it.kind === 'tool' && (it.id === card.toolUseId || actionIdOf(toolText(it.output)) === card.id))?.id || null,
    () => `[data-action-card="${CSS.escape(card.id)}"]`,
    // Not in the chat as it is now (the session moved on, or it is far back):
    // the question can still be cleared from here.
    () => toast(`${mate?.name || 'Your teammate'}'s question is not in this chat any more`, card.title, [
      { label: 'Clear it', run: () => answerCard(card.id, { dismissed: true }, 'home') },
    ], { duration: 15000 }));
}
