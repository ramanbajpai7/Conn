/* One teammate as a card: its face with a ring that says what it is doing,
   its name and role, one line of what it is doing now (or last did, or does
   next), and underneath the facts a bot owner checks at a glance: its next
   routine, how much is waiting on you, its computer and what it spent today.

   Home's Team grid draws one per teammate. The line is teammate-status.js's,
   the same words the list's teammate rows use, so the two never disagree.
   Clicking the card opens its chat; the "…" (or a right click) has the rest. */
import { useState, useSyncExternalStore } from 'react';
import {
  CircleAlertIcon, ClockIcon, EllipsisIcon, FolderIcon, MessageSquareIcon, MonitorIcon, PencilIcon, PlayIcon, Trash2Icon, UserRoundIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { countdown } from '@/lib/home';
import { cn } from '@/lib/utils';
import { runCommand } from '../../app.js';
import { openTeammate } from '../shell/Rail.jsx';
import { getComputersVersion, isRunning, subscribeComputers } from '../shell/computers-store.js';
import { relative } from '../shell/rail-store';
import { getRecallVersion, subscribeRecall, todayLine, todayOf } from '../shell/recall-store.js';
import { routinesState, runNow, teammateRoutines } from '../shell/routines-store.js';
import { askRemoveTeammate, openEditor, runsOn, teammatesState } from '../shell/teammates-store.js';
import { statusTone, teammateStatus } from '../shell/teammate-status.js';

/* The status line on its own, as the card draws it (the list's row draws the
   same status in its own row). A result carries when it was said, at the
   end, where the eye looks for it. */
export function TeammateStatusLine({ status, className, withTime = true }) {
  return (
    <span className={cn('flex min-w-0 items-baseline gap-1.5', className)}>
      <span
        data-slot="teammate-status"
        data-kind={status.kind}
        data-team-line={status.team}
        className={cn('min-w-0 flex-1 truncate', statusTone(status))}>
        {status.line}
      </span>
      {withTime && status.kind === 'result' && status.at > 0 && (
        <span className="shrink-0 text-[11.5px] text-fg-3 tabular-nums">{relative(status.at)}</span>
      )}
    </span>
  );
}

/* Its chat first, so the panel opens on the teammate it is about. The open
   does not wait for the chat to be on screen, nor the folder to follow it,
   so the panel is asked for once the window says this teammate is the one
   on screen (or after two seconds, whatever it says). */
async function openProfile(teammate) {
  await openTeammate(teammate);
  const until = Date.now() + 2000;
  const ask = () => {
    if (teammatesState().active === teammate.id || Date.now() > until) runCommand('teammate', true);
    else requestAnimationFrame(ask);
  };
  requestAnimationFrame(ask);
}

function CardMenu({ teammate, open, onOpenChange }) {
  const routines = teammateRoutines(teammate.id);
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-xs"
          variant="ghost"
          data-slot="teammate-card-menu"
          aria-label={`More for ${teammate.name}`}
          title="More"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="text-fg-3 opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-within/card:opacity-100 hover:text-fg data-[state=open]:opacity-100">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={() => openTeammate(teammate)}>
          <MessageSquareIcon />
          Message
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openProfile(teammate)}>
          <UserRoundIcon />
          Open profile
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!routines.length}>
            <PlayIcon />
            Run a routine
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-48">
            {routines.map((r) => (
              <DropdownMenuItem key={r.id} onSelect={() => runNow(r.id)}>
                <span className="truncate">{r.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openEditor(teammate)}>
          <PencilIcon />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => askRemoveTeammate(teammate)}>
          <Trash2Icon />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// One fact under the line: an icon and a few words.
function Fact({ icon: Icon, children, className, slot, title }) {
  return (
    <span data-slot={slot} title={title} className={cn('inline-flex min-w-0 items-center gap-1 text-[12px] text-fg-3 [&_svg]:size-3.5 [&_svg]:shrink-0', className)}>
      {Icon && <Icon />}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function TeammateCard({ teammate, className }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  const [menu, setMenu] = useState(false);
  const status = teammateStatus(teammate);
  const now = routinesState().data?.now || Date.now();
  const spent = todayLine(todayOf(teammate.id));
  const awake = teammate.computer && isRunning(teammate.id);

  return (
    <div
      role="button"
      tabIndex={0}
      data-slot="teammate-card"
      data-teammate-card={teammate.id}
      data-activity={status.state}
      aria-label={`${teammate.name}: ${status.line}`}
      title={`${teammate.name} · ${runsOn(teammate)}`}
      style={tintStyle(teammate)}
      onClick={() => openTeammate(teammate)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        openTeammate(teammate);
      }}
      onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}
      className={cn(
        'group/card relative flex min-w-0 cursor-pointer flex-col gap-3 rounded-[10px] border border-line bg-sheet p-4 text-left transition-colors',
        'hover:border-tm/45 hover:bg-hover/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        status.state === 'waiting' && 'border-needs/45',
        className,
      )}>
      <div className="flex min-w-0 items-start gap-3">
        <TeammateAvatar teammate={teammate} size={44} state={status.state} lead={!!teammate.lead} computer={awake} ring lively />
        <div className="flex min-w-0 flex-1 flex-col pt-0.5">
          <span data-slot="teammate-card-name" className="truncate font-medium text-[14.5px] tracking-[-0.005em]">
            {teammate.name}
            {teammate.lead && <span className="sr-only">, lead</span>}
          </span>
          <span data-slot="teammate-card-role" className="truncate text-[12.5px] text-fg-3">{teammate.role || 'Teammate'}</span>
        </div>
        <CardMenu teammate={teammate} open={menu} onOpenChange={setMenu} />
      </div>

      <TeammateStatusLine status={status} className="text-[13px]" />

      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-line border-t pt-2.5">
        {status.next ? (
          <Fact icon={ClockIcon} slot="teammate-card-next" title={`Next run of ${status.next.routine.name}`}>
            {status.next.routine.name} {countdown(status.next.at, now)}
          </Fact>
        ) : (
          <Fact icon={ClockIcon} slot="teammate-card-next">No routines</Fact>
        )}
        {status.needs > 0 && (
          <Fact icon={CircleAlertIcon} slot="teammate-card-needs" className="text-needs">
            {status.needs} {status.needs === 1 ? 'needs' : 'need'} you
          </Fact>
        )}
        {status.work && (
          <Fact icon={FolderIcon} slot="teammate-card-work" className="text-working" title="Project work out">
            {status.work.line}
          </Fact>
        )}
        <span className="flex-1" />
        {status.computer && (
          <Fact icon={MonitorIcon} slot="teammate-card-computer" className={awake ? 'text-working' : undefined} title="Its computer">
            {status.computer}
          </Fact>
        )}
        {spent && <Fact slot="teammate-card-spend" className="tabular-nums" title="Spent today, reviews included">{spent}</Fact>}
      </div>
    </div>
  );
}
