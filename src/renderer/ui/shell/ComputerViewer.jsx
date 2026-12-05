/* The large viewer: a teammate's computer over the chat and the right column,
   opened from the teammate panel's picture. The rail and the title bar stay
   where they are, so the window still says where you are and the rail still
   switches chats (which closes this).

   The preview is a native view painted above this document, and this sits
   where it would be, so it is parked while the viewer is open and comes back
   in its box when it shuts (app.js parkPreview, under its own name so a dialog
   opening and closing meanwhile does not bring it back early).

   Opening it is asking to see the computer, so one that is asleep wakes, and
   while it is open it counts as watching, so main never puts it to sleep
   under you. Along the bottom, a pill says whether you are watching or have
   control, with the other one a click away. Esc or the collapse button shuts
   it. */
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { HandIcon, Minimize2Icon, MonitorOffIcon, MoonIcon, PowerIcon, RotateCcwIcon, TriangleAlertIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { parkPreview } from '../../app.js';
import { DOT, FixText, Screen, buildLine } from './computer-screen.jsx';
import {
  getTeammatesVersion, subscribeTeammates, teammateById, teammatesState,
} from './teammates-store.js';
import {
  checkDocker, closeViewer, computerOf, getComputersVersion, loadComputer, openViewer, setControl, subscribeComputers, viewerOn, wake,
} from './computers-store.js';

const WORD = {
  running: 'Awake',
  sleeping: 'Asleep',
  starting: 'Starting',
  building: 'Building',
  unavailable: 'Unavailable',
  error: 'Stopped',
  absent: 'Off',
};

/* Where the chat and the column are, as one box. Read off the DOM rather than
   fixed to the window so the rail and the title bar stay in view, and kept up
   to date while the window or the splitters move. */
function useContentBox(on) {
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    if (!on) return undefined;
    const parts = () => ['section#agent', 'section#right'].map((s) => document.querySelector(s)).filter(Boolean);
    const measure = () => {
      const rects = parts().map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      if (!rects.length) return setBox(null);
      const left = Math.min(...rects.map((r) => r.left));
      const top = Math.min(...rects.map((r) => r.top));
      const right = Math.max(...rects.map((r) => r.right));
      const bottom = Math.max(...rects.map((r) => r.bottom));
      setBox((b) => (b && b.left === left && b.top === top && b.width === right - left && b.height === bottom - top
        ? b : { left, top, width: right - left, height: bottom - top }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of parts()) ro.observe(el);
    addEventListener('resize', measure);
    return () => { ro.disconnect(); removeEventListener('resize', measure); };
  }, [on]);
  return box;
}

function Pill({ mate, control, disabled }) {
  return (
    <div
      data-slot="viewer-pill"
      data-control={control || undefined}
      className="pointer-events-auto flex items-center gap-1 rounded-full border bg-popover/95 p-1 text-popover-foreground shadow-lg backdrop-blur-md">
      <span className={cn('flex items-center gap-1.5 px-3 text-xs', control ? 'font-medium text-foreground' : 'text-muted-foreground')}>
        <span className={cn('size-1.5 rounded-full', control ? 'bg-primary' : 'bg-[hsl(var(--success))]')} />
        {control ? 'You have control' : 'Watching'}
      </span>
      {control ? (
        <Button size="sm" className="h-7 rounded-full px-3 text-xs" onClick={() => setControl(mate.id, false)}>Hand back</Button>
      ) : (
        <Button size="sm" variant="secondary" className="h-7 rounded-full px-3 text-xs" disabled={disabled} title={`Use ${mate.name}'s computer yourself`} onClick={() => setControl(mate.id, true)}>
          <HandIcon />
          Take control
        </Button>
      )}
    </div>
  );
}

function Waiting({ mate, st }) {
  const { line, step, total, pct } = buildLine(st.progress);
  let body;
  switch (st.state) {
    case 'building':
      body = (
        <>
          <p className="font-medium text-sm">Setting up {mate.name}'s computer</p>
          <Progress value={total ? pct : 4} className="h-1 w-72" />
          <p className="w-72 truncate text-center font-mono text-[11px] text-muted-foreground" title={line}>
            {total ? `Step ${step} of ${total} · ` : ''}{line || 'Starting the build'}
          </p>
        </>
      );
      break;
    case 'unavailable':
      body = (
        <>
          <MonitorOffIcon className="size-6 text-muted-foreground" />
          <p className="font-medium text-sm">{st.reason || 'Docker is not available.'}</p>
          {st.fix && <p className="max-w-sm text-center text-muted-foreground text-xs"><FixText>{st.fix}</FixText></p>}
          <Button size="sm" variant="outline" onClick={() => checkDocker().then((a) => (a?.ok ? wake(mate.id) : loadComputer(mate.id)))}>Check again</Button>
        </>
      );
      break;
    case 'error':
      body = (
        <>
          <TriangleAlertIcon className="size-6 text-destructive" />
          <p className="font-medium text-sm">The computer did not start</p>
          {st.reason && <p className="max-w-sm text-center text-muted-foreground text-xs">{st.reason}</p>}
          <Button size="sm" variant="outline" onClick={() => wake(mate.id)}><RotateCcwIcon />Try again</Button>
        </>
      );
      break;
    case 'sleeping':
    case 'absent':
      body = (
        <>
          <MoonIcon className="size-6 text-muted-foreground" />
          <p className="font-medium text-sm">{mate.name}'s computer is asleep</p>
          <Button size="sm" onClick={() => wake(mate.id)}><PowerIcon />Wake</Button>
        </>
      );
      break;
    default:
      body = (
        <>
          <Spinner className="size-5 text-muted-foreground" />
          <p className="text-muted-foreground text-sm">Starting {mate.name}'s computer…</p>
        </>
      );
  }
  return <div className="flex flex-1 flex-col items-center justify-center gap-3">{body}</div>;
}

export default function ComputerViewer() {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const id = viewerOn();
  const mate = teammateById(id);
  const open = !!mate?.computer;
  const st = (open && computerOf(id)) || { state: 'absent' };
  const running = st.state === 'running';
  const control = running && !!st.control;
  const box = useContentBox(open);

  // A viewer for a teammate who is gone, or whose chat is no longer the one
  // on screen, has nothing left to sit over.
  const active = teammatesState().active;
  useEffect(() => { if (id && (!mate?.computer || active !== id)) closeViewer(); }, [id, mate?.computer, active]);

  // The preview steps out of the way for as long as this is up.
  useEffect(() => {
    if (!open) return undefined;
    parkPreview(true, 'viewer');
    return () => parkPreview(false, 'viewer');
  }, [open]);

  // Opening it wakes a computer that is asleep, once per opening.
  useEffect(() => {
    if (!open) return;
    loadComputer(id).then((s) => { if (s && ['absent', 'sleeping'].includes(s.state)) wake(id); });
  }, [open, id]);

  // Watching counts as use, so it is not put to sleep under you.
  useEffect(() => {
    if (!open || !running) return undefined;
    window.conn.computers.viewer(id, true);
    return () => { window.conn.computers.viewer(id, false); };
  }, [open, running, id]);

  // Esc shuts it, unless a dialog or menu above it is the one being shut. With
  // control, Esc belongs to the desktop (a menu in there, a dialog in
  // Chromium), so it is left alone and the collapse button is the way out.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || control) return;
      if (document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return;
      e.preventDefault();
      closeViewer();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open, control]);

  if (!open || !box) return null;
  const busy = running && st.busy && st.busy !== id ? teammateById(st.busy) : null;

  return (
    <div
      data-slot="computer-viewer"
      data-state={st.state}
      role="region"
      aria-label={`${mate.name}'s computer`}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      className="fixed z-40 flex flex-col bg-background/97 backdrop-blur-sm">
      <header className="flex h-11 shrink-0 items-center gap-2.5 border-b px-3">
        <TeammateAvatar teammate={mate} size={22} />
        <span className="truncate font-medium text-[13px]">{mate.name}'s computer</span>
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span className={cn('size-1.5 rounded-full bg-muted-foreground/40', DOT[st.state])} />
          {WORD[st.state] || st.state}
          {busy && <span data-slot="viewer-busy"> · In use by {busy.name}</span>}
        </span>
        <span className="flex-1" />
        <span className="hidden text-muted-foreground text-xs sm:inline">{control ? '' : 'Esc to close'}</span>
        <Button
          size="icon-sm"
          variant="ghost"
          data-slot="viewer-close"
          className="text-muted-foreground"
          title="Back to the chat"
          aria-label="Back to the chat"
          onClick={closeViewer}>
          <Minimize2Icon />
        </Button>
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col p-4 pb-16">
        {running ? (
          <Screen id={id} port={st.port} control={control} slot="computer-viewer-screen" className="rounded-lg border bg-black/80" />
        ) : (
          <Waiting mate={mate} st={st} />
        )}
        {running && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <Pill mate={mate} control={control} />
          </div>
        )}
      </div>
    </div>
  );
}

/* Reachable from outside React the way the chat's own actions are
   (window.connChat): the native menu or a script can bring a teammate's
   computer up large without going through the panel. */
if (typeof window !== 'undefined') window.connViewer = { open: openViewer, close: closeViewer };
