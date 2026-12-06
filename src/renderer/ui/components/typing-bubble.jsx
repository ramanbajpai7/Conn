/* A teammate is busy and no message of its own is showing yet (teammates
   phase 6c): its small face and three dots at the foot of the chat, with the
   presence word beside them. Under reduced motion the dots stand still and
   the word does the work. */
import { cn } from '@/lib/utils';

export function TypingBubble({ avatar, word = 'working…', className }) {
  return (
    <div data-typing-bubble data-presence={word.replace('…', '')} className={cn('mt-2 flex items-end gap-2', className)} aria-live="polite">
      {avatar}
      <div className="flex items-center gap-2 rounded-[18px] bg-raised px-3.5 py-2.5">
        <span aria-hidden="true" className="conn-typing flex items-center gap-1">
          <span /><span /><span />
        </span>
        <span className="text-[12px] text-fg-3">{word}</span>
      </div>
    </div>
  );
}
