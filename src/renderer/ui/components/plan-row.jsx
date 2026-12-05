import { useEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronRightIcon, CircleDotIcon, CircleIcon, ListChecksIcon } from 'lucide-react';

import { MessageResponse } from '@/components/ai-elements/message';
import { Fold } from '@/components/fold';
import { Button } from '@/components/ui/button';
import { planComplete, planDone } from '@/lib/plan';
import { cn } from '@/lib/utils';

const MARK = {
  completed: CheckIcon,
  in_progress: CircleDotIcon,
  pending: CircleIcon,
};

function Entry({ entry }) {
  const { status } = entry;
  const Icon = MARK[status];
  const done = status === 'completed';
  const doing = status === 'in_progress';
  return (
    <li data-plan-status={status} className="flex min-w-0 items-start gap-1.5 py-0.5">
      <Icon className={cn('mt-[3px] size-3.5 shrink-0', doing ? 'text-foreground' : 'text-muted-foreground')} />
      <span
        className={cn(
          'min-w-0 break-words text-[13px]',
          doing ? 'text-foreground' : 'text-muted-foreground',
          done && 'line-through',
        )}>
        {doing && entry.activeForm ? entry.activeForm : entry.content}
      </span>
    </li>
  );
}

export function PlanRow({ item }) {
  const { entries, explanation } = item;
  const complete = planComplete(entries);
  const [open, setOpen] = useState(!complete);
  // A finished plan folds to its header. Follow that until the reader toggles.
  const touched = useRef(false);
  useEffect(() => { if (!touched.current) setOpen(!complete); }, [complete]);

  return (
    <div data-plan-row className="rounded-md">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => { touched.current = true; setOpen((v) => !v); }}
        className="h-7 w-full justify-start gap-1.5 px-1.5 font-normal">
        <ChevronRightIcon
          className={cn('size-3 shrink-0 text-fg-3 transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
        <ListChecksIcon className="size-3.5 shrink-0 text-fg-3" />
        <span className="shrink-0 text-[13px] text-fg-2">Plan</span>
        <span className="truncate text-[13px] text-fg-3">
          {planDone(entries)} of {entries.length} done
        </span>
      </Button>
      <Fold open={open} className="mt-0.5 mb-1.5 ml-[26px] rounded-[10px] bg-raised px-3 py-2.5">
        {explanation && (
          <MessageResponse className="mb-1 text-[13px] text-muted-foreground">{explanation}</MessageResponse>
        )}
        <ul className="flex min-w-0 flex-col">
          {entries.map((entry, i) => <Entry key={i} entry={entry} />)}
        </ul>
      </Fold>
    </div>
  );
}
