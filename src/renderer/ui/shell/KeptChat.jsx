/* A chat only Conn still has (phase 5b, section 1.5): its CLI deleted it
   (Claude's 30-day sweep, a codex archive, an ACP store cleared), so the rail
   cannot open it, but the copy Conn kept of it is here. Drawn read only from
   that copy, with the composer's place taken by a bar: Continue in a new
   chat starts a chat with the teammate seeded with the rollover packet built
   from the kept copy.

   A dialog over the chat rather than a chat of its own: nothing here can be
   sent to, and a row in the chat list would invite exactly that. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ArchiveIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { MessageResponse } from '@/components/ai-elements/message';
import { toolName, toolSummary, toolLabel } from '@/lib/tools';
import { cn } from '@/lib/utils';
import { usePaneCover } from './Shell';
import { toast } from './toast.jsx';
import { closeKept, getRecallVersion, keptChat, keptOpen, packetOf, shortDay, subscribeRecall } from './recall-store.js';
import { providerLabel, teammateById } from './teammates-store.js';

function Row({ it }) {
  if (it.kind === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-secondary px-3.5 py-2 text-[14px] leading-[1.5]">{it.text}</div>
      </div>
    );
  }
  if (it.kind === 'assistant') return <MessageResponse className="text-[14px]">{it.text}</MessageResponse>;
  if (it.kind === 'tool') {
    const label = toolLabel(it.name);
    const summary = toolSummary(label, it.input);
    return (
      <div className={cn('truncate font-mono text-[12px] text-fg-3', it.state === 'output-error' && 'text-failed')} title={summary}>
        {toolName(label)}{summary ? ` · ${summary}` : ''}{it.state === 'output-error' ? ' · failed' : ''}
      </div>
    );
  }
  if (it.kind === 'note') return <p className="text-center text-[12px] text-fg-3">{it.text}</p>;
  return null;
}

export default function KeptChat() {
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  const open = keptOpen();
  const [chat, setChat] = useState(null);
  const [going, setGoing] = useState(false);
  usePaneCover(!!open);
  useEffect(() => {
    setChat(null);
    if (!open) return;
    let live = true;
    keptChat(open.teammate, open.head).then((c) => { if (live) setChat(c); });
    return () => { live = false; };
  }, [open?.teammate, open?.head]);
  // Opened from a search hit: that turn, in view.
  useEffect(() => {
    if (!chat?.items || !open?.turn) return;
    requestAnimationFrame(() => document.querySelector(`[data-kept-item="k${open.turn}.0"]`)?.scrollIntoView({ block: 'start' }));
  }, [chat, open?.turn]);
  const mate = open ? teammateById(open.teammate) : null;
  const agent = providerLabel(chat?.provider || mate?.provider || 'claude');

  const carryOn = async () => {
    if (!mate || going) return;
    setGoing(true);
    try {
      const packet = await packetOf(mate.id, open.head);
      if (packet?.error || !packet?.text) { toast('Could not carry the chat over', packet?.error || 'There was nothing to carry.'); return; }
      const key = await window.connChat?.startTeammate(mate);
      if (!key) return;
      if (window.connChat?.owePacket) window.connChat.owePacket(key, { ...packet, why: 'kept' });
      else toast('The new chat starts without the kept turns', 'This build cannot carry them yet.');
      closeKept();
    } finally {
      setGoing(false);
    }
  };

  return (
    <Dialog open={!!open} onOpenChange={(v) => { if (!v) closeKept(); }}>
      <DialogContent data-kept-chat={open?.head || ''} className="flex max-h-[85vh] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArchiveIcon className="size-4 text-fg-3" />
            <span className="truncate">{chat?.title || open?.title || 'Kept chat'}</span>
          </DialogTitle>
          <DialogDescription>
            Kept by Conn{chat?.items?.[0]?.sentAt ? ` · ${shortDay(chat.items[0].sentAt)}` : ''} · {agent}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6">
          {!chat && <div className="flex h-24 items-center justify-center"><Spinner className="size-4 text-fg-3" /></div>}
          {chat?.error && <p className="text-[13px] text-failed">{chat.error}</p>}
          {chat?.items && (
            <div className="flex flex-col gap-3 pb-2">
              {chat.items.map((it) => <div key={it.id} id={`kept-${it.id}`} data-kept-item={it.id}><Row it={it} /></div>)}
            </div>
          )}
        </div>
        <div data-slot="kept-bar" className="flex items-center gap-3 rounded-[10px] border border-line bg-raised px-3 py-2">
          <p className="min-w-0 flex-1 text-[13px] text-fg-2">
            {agent} no longer has this chat; this is the copy Conn kept.
          </p>
          <Button size="sm" disabled={!mate || going} onClick={carryOn}>
            {going && <Spinner className="size-3.5" />}
            Continue in a new chat
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
