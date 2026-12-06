/* What one of a teammate's messages did, read-only (teammates phase 6c,
   spec section 1.1): the turn's rows as the developer view draws them, in
   the sheet a subagent's log uses. It never puts rows back into the stream. */
import { useEffect, useRef } from 'react';
import { ArrowLeftIcon, XIcon } from 'lucide-react';

import { Conversation, ConversationContent } from '@/components/ai-elements/conversation';
import { Button } from '@/components/ui/button';

export function StepsSheet({ title, items, agent, Items, onClose }) {
  const ref = useRef(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    <div
      ref={ref}
      role="dialog"
      tabIndex={-1}
      aria-label={title}
      data-slot="steps-sheet"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      className="conn-rise absolute inset-x-2 top-10 bottom-2 z-20 mx-auto flex max-w-3xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
      <div className="flex shrink-0 items-center gap-1.5 border-b px-2 py-1.5">
        <Button variant="ghost" size="icon-xs" aria-label="Back to the chat" title="Back to the chat" onClick={onClose}>
          <ArrowLeftIcon />
        </Button>
        <span className="min-w-0 flex-1 truncate text-[13px]">{title}</span>
        <Button variant="ghost" size="icon-xs" aria-label="Close" title="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="gap-3 p-3">
          {items?.length ? <Items items={items} agent={agent} /> : <div className="text-[13px] text-fg-3">Nothing but the reply.</div>}
        </ConversationContent>
      </Conversation>
    </div>
  );
}
