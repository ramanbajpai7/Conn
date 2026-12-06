/* One card style for everything a teammate needs from the person in the
   messenger (teammates phase 6c, spec sections 1.2 and 7): an ask_person
   card (confirm, choice, multi, with Something else… and Dismiss), its own
   permission requests in plain words, a plan, and a project session's ask
   relayed into its chat.

   The heading line says who asks; the title is the question; one or two lines
   of context under it; an optional Details fold. A card with `options`
   answers through `onAnswer({ labels, other })`; one with `children` draws
   those as its buttons instead. Keys while the card has focus: 1 to 6 pick
   an option, Enter sends a multi, Escape leaves the card. */
import { useState } from 'react';
import { CheckIcon, ChevronRightIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DECISION_CARD, KeyHint } from '@/components/perm-preview';
import { cn } from '@/lib/utils';

// The first choice is filled in the teammate's colour inside its chat.
export const actionChip = (primary) => cn(
  'h-8 rounded-full px-3.5 font-normal',
  primary ? 'bg-tm text-on-tm hover:bg-tm/90' : 'border-line bg-transparent hover:bg-hover',
);

function Details({ children, open: start = false, label = 'Details' }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        data-action-details
        onClick={() => setOpen((v) => !v)}
        className="-ml-1 flex cursor-pointer items-center gap-1 rounded px-1 text-[12px] text-fg-3 hover:text-fg-2">
        <ChevronRightIcon className={cn('size-3 transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
        {label}
      </button>
      {open && <div className="mt-1">{children}</div>}
    </div>
  );
}

export function ActionCard({
  id, heading, title, text = '', kind = 'confirm', options = [], other = false, state = 'open', answer = null,
  onAnswer, onDismiss, details = null, detailsOpen = false, detailsLabel, children, compact = false, className, ...props
}) {
  const [picked, setPicked] = useState(() => new Set());
  const [wrote, setWrote] = useState('');
  const done = state !== 'open';

  if (done) {
    // Answered: the title, the choice ticked, nothing else.
    const labels = answer?.labels || [];
    const said = state === 'expired' ? 'Expired'
      : state === 'dismissed' ? 'Dismissed'
        : [labels.join(', '), answer?.other && `“${answer.other}”`].filter(Boolean).join(' · ');
    return (
      <div data-action-card={id} data-state={state} className={cn('rounded-[14px] border border-line bg-sheet px-4 py-2.5', className)} {...props}>
        <div className="truncate text-[13px] text-fg-2">{title}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-fg">
          {state === 'answered' && <CheckIcon className="size-3.5 shrink-0 text-tm" />}
          <span className={cn('truncate', state !== 'answered' && 'text-fg-3')}>{said}</span>
        </div>
      </div>
    );
  }

  const multi = kind === 'multi';
  const send = (labels, extra = '') => onAnswer?.({ labels, other: extra });
  const pick = (i) => {
    const o = options[i];
    if (!o) return;
    if (!multi) return send([o.label]);
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(o.label)) next.delete(o.label);
      else next.add(o.label);
      return next;
    });
    return undefined;
  };
  const sendMulti = () => {
    if (picked.size || wrote.trim()) send(options.map((o) => o.label).filter((l) => picked.has(l)), wrote.trim());
  };

  return (
    <div
      data-action-card={id}
      data-state="open"
      role="group"
      tabIndex={-1}
      aria-label={title}
      onKeyDown={(e) => {
        if (e.target.tagName === 'INPUT' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
        if (options.length && /^[1-6]$/.test(e.key)) { e.preventDefault(); pick(Number(e.key) - 1); }
        else if (multi && e.key === 'Enter') { e.preventDefault(); sendMulti(); }
        else if (e.key === 'Escape') e.currentTarget.blur();
      }}
      className={cn(DECISION_CARD, 'outline-none focus-visible:ring-2 focus-visible:ring-tm/35', compact && 'px-3 pt-2.5 pb-3', className)}
      {...props}>
      <div className="flex items-center gap-2 text-[12px] text-needs">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-needs" />
        <span className="min-w-0 truncate">{heading}</span>
      </div>
      <div className="mt-1.5 text-[14px] text-fg">{title}</div>
      {text && <div className="mt-0.5 whitespace-pre-wrap text-[13px] text-fg-2">{text}</div>}
      {details && <Details open={detailsOpen} label={detailsLabel}>{details}</Details>}
      {children ? <div className="mt-3 flex flex-wrap items-center gap-1.5">{children}</div> : (
        <>
          {kind === 'confirm' && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {options.map((o, i) => (
                <Button key={o.label} size="sm" variant={i ? 'outline' : 'default'} className={actionChip(i === 0)} data-action-option={o.label} onClick={() => pick(i)}>
                  {o.label}<KeyHint>{i + 1}</KeyHint>
                </Button>
              ))}
              {onDismiss && <Button size="sm" variant="ghost" className="ml-auto h-8 text-fg-3" data-action-dismiss onClick={onDismiss}>Dismiss</Button>}
            </div>
          )}
          {kind !== 'confirm' && (
            <div className="mt-2.5 flex flex-col gap-1">
              {options.map((o, i) => {
                const on = picked.has(o.label);
                return (
                  <button
                    key={o.label}
                    type="button"
                    role={multi ? 'checkbox' : 'radio'}
                    aria-checked={multi ? on : false}
                    data-action-option={o.label}
                    onClick={() => pick(i)}
                    className={cn('flex cursor-pointer items-start gap-2.5 rounded-[10px] border px-3 py-2 text-left transition-colors',
                      on ? 'border-tm/60 bg-tm/10' : 'border-line hover:bg-hover')}>
                    <span aria-hidden="true" className={cn('mt-0.5 grid size-4 shrink-0 place-items-center border', multi ? 'rounded-[4px]' : 'rounded-full', on ? 'border-tm bg-tm text-on-tm' : 'border-line-2')}>
                      {on && <CheckIcon className="size-3" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-fg">{o.label}</span>
                      {o.detail && <span className="block text-[12px] text-fg-3">{o.detail}</span>}
                    </span>
                    <KeyHint>{i + 1}</KeyHint>
                  </button>
                );
              })}
              {other && (
                <input
                  type="text"
                  data-action-other
                  value={wrote}
                  onChange={(e) => setWrote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || !wrote.trim()) return;
                    e.preventDefault();
                    if (multi) sendMulti();
                    else send([], wrote.trim());
                  }}
                  placeholder="Something else…"
                  className="mt-0.5 h-8 rounded-[10px] border border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-fg-3 focus:border-tm/60" />
              )}
              <div className="mt-1.5 flex items-center gap-1.5">
                {multi && (
                  <Button size="sm" className={actionChip(true)} disabled={!picked.size && !wrote.trim()} data-action-send onClick={sendMulti}>
                    Send<KeyHint>↵</KeyHint>
                  </Button>
                )}
                {onDismiss && <Button size="sm" variant="ghost" className="ml-auto h-8 text-fg-3" data-action-dismiss onClick={onDismiss}>Dismiss</Button>}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
