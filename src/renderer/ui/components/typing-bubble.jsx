/* A teammate is busy and no message of its own is showing yet (teammates
   phase 6c): its bot at the foot of the chat, at its laptop typing away
   (the bot's working pose is the signal), with what it is doing this moment
   (messenger.js activityOf) and the turn's clock in a bubble beside it. Under reduced motion the bot stands still and the word
   does the work. */
import { clock, useTick } from '@/lib/clock';
import { cn } from '@/lib/utils';

/* `since` is when the turn started: once it has run a few seconds the
   bubble says for how long, so a slow turn reads as going, not stuck. */
export function TypingBubble({ avatar, word = 'working…', since = 0, className }) {
  useTick(since > 0);
  const held = since > 0 ? Date.now() - since : 0;
  return (
    <div data-typing-bubble data-presence={word.replace('…', '')} className={cn('mt-2 flex items-center gap-2', className)} aria-live="polite">
      {avatar}
      <div className="rounded-[18px] bg-raised px-3.5 py-2">
        <span className="conn-typing-word text-[12.5px] text-fg-3">{word}</span>
        {held >= 5000 && <span className="ml-1.5 font-mono text-[11px] tabular-nums text-fg-3/70">{clock(held)}</span>}
      </div>
    </div>
  );
}
