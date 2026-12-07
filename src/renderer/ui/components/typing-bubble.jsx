/* A teammate is busy and no message of its own is showing yet (teammates
   phase 6c): its bot at the foot of the chat, at its laptop typing away
   (the bot's working pose is the signal), with the presence word in a
   bubble beside it. Under reduced motion the bot stands still and the word
   does the work. */
import { cn } from '@/lib/utils';

export function TypingBubble({ avatar, word = 'working…', className }) {
  return (
    <div data-typing-bubble data-presence={word.replace('…', '')} className={cn('mt-2 flex items-center gap-2', className)} aria-live="polite">
      {avatar}
      <div className="rounded-[18px] bg-raised px-3.5 py-2">
        <span className="conn-typing-word text-[12.5px] text-fg-3">{word}</span>
      </div>
    </div>
  );
}
