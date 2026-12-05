/* The large viewer: a teammate's computer over the whole window, opened from
   the Profile's Computer card or the Computer tab. A dark frame in either
   theme (it carries the dark tokens itself), the screen inset in it, and the
   window's own buttons in its header, since it covers the ones on the sheet.

   The preview is a native view painted above this document, so it is parked
   while the viewer is open and comes back in its box when it shuts (app.js
   parkPreview, under its own name so a dialog opening and closing meanwhile
   does not bring it back early).

   Opening it is asking to see the computer, so one that is asleep wakes, and
   while it is open it counts as watching, so main never puts it to sleep
   under you. Along the bottom, a pill says whether you are watching or have
   control, with the other one a click away. Esc or the collapse button shuts
   it; control is main's and stays with you after it shuts, until you hand
   it back. */
import { useEffect, useSyncExternalStore } from 'react';
import {
  ArrowDownToDotIcon, EyeIcon, Minimize2Icon, MinusIcon, MonitorOffIcon, MoonIcon, MousePointer2Icon, PowerIcon, RotateCcwIcon, SquareIcon, TriangleAlertIcon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { HIDE_TITLE } from '@/lib/hide-to-tray';
import { parkPreview } from '../../app.js';
import { DOT, FixText, SCREEN_SIZE, Screen, buildLine } from './computer-screen.jsx';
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
  building: 'Starting',
  unavailable: 'Unavailable',
  error: 'Stopped',
  absent: 'Asleep',
};

// The window's own buttons, since the viewer covers the ones on the sheet.
const winAction = (action) => () => window.conn.win.action(action);
const HEAD_BUTTON = 'size-7 rounded-full text-fg-2 hover:bg-hover hover:text-fg [&_svg]:size-[15px]';

/* Watching | Take control. The side you are on is filled; the other is a
   click away. Watching, while you have control, is how you hand it back, so
   it answers to that name too. */
function Pill({ mate, control, disabled }) {
  const seg = 'flex h-8 cursor-pointer items-center gap-[7px] rounded-full px-3.5 text-[13px] font-medium text-fg-2 outline-none transition-colors hover:text-fg focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50 motion-reduce:transition-none [&_svg]:size-3.5';
  return (
    <div
      data-slot="viewer-pill"
      data-control={control || undefined}
      className="pointer-events-auto flex gap-0.5 rounded-full border border-line-2 bg-raised p-[3px] shadow-[0_10px_30px_rgb(0_0_0/.5)]">
      <button
        type="button"
        aria-pressed={!control}
        aria-label={control ? 'Hand back' : 'Watching'}
        title={control ? `Hand the computer back to ${mate.name}` : 'You are watching'}
        disabled={disabled}
        className={cn(seg, !control && 'bg-fg text-sheet hover:text-sheet')}
        onClick={() => { if (control) setControl(mate.id, false); }}>
        <EyeIcon />
        Watching
      </button>
      <button
        type="button"
        aria-pressed={control}
        title={control ? 'You have control' : `Use ${mate.name}'s computer yourself`}
        disabled={disabled}
        className={cn(seg, control && 'bg-primary text-primary-foreground hover:text-primary-foreground')}
        onClick={() => { if (!control) setControl(mate.id, true); }}>
        <MousePointer2Icon />
        Take control
      </button>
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

  if (!open) return null;
  const busy = running && st.busy && st.busy !== id ? teammateById(st.busy) : null;

  return (
    <div
      data-slot="computer-viewer"
      data-state={st.state}
      data-theme="dark"
      role="region"
      aria-label={`${mate.name}'s computer`}
      style={tintStyle(mate)}
      className="fixed inset-0 z-40 bg-ground text-fg animate-in fade-in-0 duration-150 motion-reduce:animate-none">
      <header data-drag className="flex h-[52px] items-center gap-2.5 pr-3 pl-5">
        <TeammateAvatar teammate={mate} size={24} />
        <span className="truncate font-medium text-[13px]">{mate.name}'s computer</span>
        <span data-slot="viewer-state" className="flex items-center gap-1.5 text-[12.5px] text-fg-3">
          <span className={cn('size-[7px] rounded-full bg-fg-3', DOT[st.state])} />
          {WORD[st.state] || st.state}
          {running && <span> · {SCREEN_SIZE}</span>}
          {busy && <span data-slot="viewer-busy"> · In use by {busy.name}</span>}
        </span>
        <span className="flex-1" />
        <span className="mr-2 hidden text-[12px] text-fg-3 sm:inline">{control ? '' : 'Esc to close'}</span>
        <Button
          size="icon-xs"
          variant="ghost"
          data-slot="viewer-close"
          className={HEAD_BUTTON}
          title="Back to the panel"
          aria-label="Back to the panel"
          onClick={closeViewer}>
          <Minimize2Icon />
        </Button>
        <span className="w-3" />
        <Button size="icon-xs" variant="ghost" className={HEAD_BUTTON} title={HIDE_TITLE} aria-label="Hide to tray" onClick={winAction('hide')}><ArrowDownToDotIcon /></Button>
        <Button size="icon-xs" variant="ghost" className={HEAD_BUTTON} title="Minimize" onClick={winAction('minimize')}><MinusIcon /></Button>
        <Button size="icon-xs" variant="ghost" className={HEAD_BUTTON} title="Maximize" onClick={winAction('maximize')}><SquareIcon /></Button>
        <Button size="icon-xs" variant="ghost" className={cn(HEAD_BUTTON, 'hover:bg-destructive hover:text-white')} title="Close" onClick={winAction('close')}><XIcon /></Button>
      </header>
      {/* The frame takes the desktop's 16:10 shape, as large as fits, so the
          screen fills it instead of sitting between black bars. */}
      <div className="absolute inset-x-[48px] top-[52px] bottom-[76px] flex items-center justify-center [container-type:size]">
      <div
        className={cn(
          'relative flex h-[min(100cqh,100cqw*0.625)] w-[min(100cqw,100cqh*1.6)] flex-col overflow-hidden rounded-[14px] shadow-[0_0_0_1px_hsl(var(--line))] transition-shadow motion-reduce:transition-none',
          control && 'shadow-[0_0_0_2px_hsl(var(--primary))]',
        )}>
        {running ? (
          <Screen id={id} port={st.port} control={control} slot="computer-viewer-screen" className="bg-black" />
        ) : (
          <Waiting mate={mate} st={st} />
        )}
        {control && (
          <span data-slot="viewer-banner" className="pointer-events-none absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/80 px-3 py-1.5 text-[12px] text-white backdrop-blur-sm">
            <MousePointer2Icon className="size-3" />
            You have control. {mate.name} is paused until you hand back.
          </span>
        )}
      </div>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-[22px] flex justify-center">
        <Pill mate={mate} control={control} disabled={!running} />
      </div>
    </div>
  );
}

/* Reachable from outside React the way the chat's own actions are
   (window.connChat): the native menu or a script can bring a teammate's
   computer up large without going through the panel. */
if (typeof window !== 'undefined') window.connViewer = { open: openViewer, close: closeViewer };
