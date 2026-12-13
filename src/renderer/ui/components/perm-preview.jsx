import { DiffView, FileDiffs } from '@/components/diff-view';
import { cn } from '@/lib/utils';

/* "Needs you": a permission and a question are one kind of card, a decision
   waiting in the stream, tinted amber (needs at 8% over the sheet, a 20%
   edge) so it reads as the one thing stopped on you. It never folds into a
   turn's line (lib/turn-fold). */
export const DECISION_CARD = 'rounded-[14px] border border-needs/20 bg-needs/8 px-4 pt-3 pb-3.5';

// The card's first line: the amber dot and who is waiting. `children` sits at
// the line's far end (a question's "1 of 3").
export function NeedsYou({ name, children }) {
  return (
    <div className="flex items-center gap-2 text-[12px] text-needs">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-needs" />
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{name ? `${name} needs you` : 'Needs you'}</span>
      {children && <span className="ml-auto shrink-0 text-fg-3">{children}</span>}
    </div>
  );
}

// The answer chips. The first choice is filled in the chat's colour, the rest
// outlined.
export const chipClass = (primary) => cn(
  'h-7 rounded-full px-3 font-normal',
  primary ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border-line bg-transparent hover:bg-hover',
);

export function PermPreview({ preview }) {
  if (preview.kind === 'command') {
    return (
      <div className="mt-2.5 flex flex-col gap-1.5">
        <div className="flex gap-2 rounded-[10px] border border-line bg-raised px-3 py-2.5 font-mono text-[12px] leading-relaxed">
          <span aria-hidden="true" className="select-none text-fg-3">$</span>
          <pre
            tabIndex={0}
            aria-label="Command"
            className="max-h-[15lh] min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-sm font-mono">
            {preview.command}
          </pre>
        </div>
        {preview.description && <div className="text-fg-2 text-xs">{preview.description}</div>}
      </div>
    );
  }
  return (
    <div tabIndex={0} aria-label="Changes" className="mt-2.5 max-h-64 overflow-y-auto rounded-[10px] border border-line">
      {preview.files ? <FileDiffs files={preview.files} /> : <DiffView hunks={preview.hunks} />}
    </div>
  );
}

export function KeyHint({ children }) {
  return (
    <kbd aria-hidden="true" className="ml-1 rounded border border-current/25 px-1 font-mono text-[10px] leading-4 opacity-60">
      {children}
    </kbd>
  );
}
