import { CheckIcon, CircleIcon, LoaderCircleIcon, TriangleAlertIcon, XIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

// What a run's state is called on this page.
export const STATE_WORD = {
  queued: 'Waiting for the chat to be free',
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  skipped: 'Skipped',
  missed: 'Missed',
};
export const STATE_TONE = {
  queued: 'text-fg-2',
  running: 'text-working',
  waiting: 'text-needs',
  done: 'text-working',
  failed: 'text-failed',
  stopped: 'text-fg-3',
  skipped: 'text-fg-3',
  missed: 'text-fg-3',
};

export function StateMark({ state, className }) {
  const c = cn('size-3 shrink-0', className);
  if (state === 'done') return <CheckIcon className={cn(c, 'text-working')} />;
  if (state === 'failed') return <XIcon className={cn(c, 'text-failed')} />;
  if (state === 'waiting') return <TriangleAlertIcon className={cn(c, 'text-needs')} />;
  if (state === 'running' || state === 'queued') return <LoaderCircleIcon className={cn(c, 'animate-spin text-working')} />;
  if (state === 'missed') return <CircleIcon className={cn(c, 'text-fg-3')} />;
  return null;
}

export function StateChip({ state }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-2 text-[11.5px] leading-[20px]', STATE_TONE[state])}>
      <StateMark state={state} />
      {STATE_WORD[state] || state}
    </span>
  );
}
