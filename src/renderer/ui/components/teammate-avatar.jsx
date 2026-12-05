/* A teammate's face: initials on its hue, in a circle. The hues are fixed and
   dark enough for white letters on either theme (see shared/teammate.js), so
   the avatar reads the same on the light rail and the dark one. `state` puts
   the rail's working, waiting and finished marks on its corner, which is
   where a messenger puts presence. */
import { MonitorIcon } from 'lucide-react';
import { hexOf, initials } from '../../../shared/teammate.js';
import { cn } from '@/lib/utils';

/* `computer` marks a teammate whose computer is running with a small screen on
   the top corner, opposite the presence marks, so the two never cover each
   other. */
export function TeammateAvatar({ teammate, size = 32, state = 'idle', computer = false, className }) {
  const letters = initials(teammate?.name);
  return (
    <span
      aria-hidden
      data-slot="teammate-avatar"
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full font-medium text-white select-none', className)}
      style={{
        width: size,
        height: size,
        backgroundColor: hexOf(teammate?.color),
        fontSize: Math.round(size * (letters.length > 1 ? 0.38 : 0.44)),
      }}>
      {letters}
      {state === 'working' && (
        // A ring turning round the face rather than a dot, so working reads as
        // motion at a glance and is not mistaken for unread.
        <span className="absolute -inset-[3px] animate-spin rounded-full border-2 border-transparent border-t-[hsl(var(--success))] motion-reduce:animate-none" />
      )}
      {state === 'waiting' && (
        <span data-slot="waiting-dot" className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-sidebar" />
      )}
      {computer && (
        <span
          data-slot="computer-on"
          title="Its computer is running"
          className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full bg-sidebar text-muted-foreground ring-1 ring-sidebar-border">
          <MonitorIcon className="size-2.5" />
        </span>
      )}
      {state === 'finished' && (
        <span data-slot="finished-dot" className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-[hsl(var(--token-conn))] ring-2 ring-sidebar" />
      )}
    </span>
  );
}
