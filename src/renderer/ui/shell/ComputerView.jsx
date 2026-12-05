/* The Screen tab: the desktop of the teammate whose chat is on screen, live,
   through noVNC.

   It is HTML, a canvas noVNC draws into, so unlike the preview there is no
   native view to place: the preview is parked whenever this tab is in front
   (app.js syncBounds), and the strip above is untouched, so its height and the
   preview's box stay what they were.

   View only until you take control. While you have it the agent's input and
   commands are refused in main (computers.js), and the bar says so, with Hand
   back in the place Take control was. The computer wakes when this tab comes
   on screen, and while the tab is showing it counts as in use, so it is never
   put to sleep under someone watching it. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  EllipsisIcon, HandIcon, MonitorIcon, MonitorOffIcon, MoonIcon, PowerIcon, RotateCcwIcon, SquareTerminalIcon, TriangleAlertIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { runCommand } from '../../app.js';
import { onProject, project } from '../../project.js';
import { useLayout } from './Shell';
import { activeKind, openTab, subscribeTabs, tabsOf } from './tabs-store';
import { activeKey } from './rail-store';
import {
  getTeammatesVersion, openEditor, subscribeTeammates, teammateById, teammatesState,
} from './teammates-store.js';
import {
  checkDocker, computerOf, getComputersVersion, loadComputer, restart, setControl, sleep, subscribeComputers, wake,
} from './computers-store.js';

const subscribeTop = (fn) => {
  const offTabs = subscribeTabs(fn);
  const offFocus = onProject(fn);
  return () => { offTabs(); offFocus(); };
};
const onTop = () => activeKind(project.focused) === 'computer';

/* The Screen opens on its own the first time a teammate's chat with a computer
   comes on screen, first in the strip, and the column with it. Once per chat:
   a Screen you closed stays closed. Checked a beat after the teammate changes,
   because the chat on screen and its teammate settle in two steps. */
const offered = new Set();
let pending = 0;
subscribeTeammates(() => {
  clearTimeout(pending);
  pending = setTimeout(() => {
    const mate = teammateById(teammatesState().active);
    const chat = activeKey();
    const dir = project.focused;
    if (!mate?.computer || !chat || offered.has(chat)) return;
    offered.add(chat);
    if (tabsOf(dir).some((t) => t.kind === 'computer')) return;
    openTab(dir, 'computer', null, { chat });
  }, 0);
});

const STATUS = {
  starting: 'Starting…',
  running: 'Running',
  sleeping: 'Sleeping',
  absent: 'Not started',
  building: 'Setting up…',
  unavailable: 'Unavailable',
  error: 'Stopped',
};

const DOT = {
  running: 'bg-[hsl(var(--success))]',
  starting: 'bg-amber-500 animate-pulse motion-reduce:animate-none',
  building: 'bg-amber-500 animate-pulse motion-reduce:animate-none',
  error: 'bg-destructive',
};

/* The desktop itself. Connects with what main hands over for this one start
   (a localhost address and a password that dies with the container), scales
   the 1280x800 screen to the box, and reconnects if the link drops while the
   computer is still up. */
function Screen({ id, port, control }) {
  const host = useRef(null);
  const rfb = useRef(null);
  const controlRef = useRef(control);
  controlRef.current = control;
  const [link, setLink] = useState('connecting');

  useEffect(() => {
    let dead = false;
    let retry = 0;
    let client = null;
    const connect = async () => {
      const info = await window.conn.computers.connectInfo(id).catch(() => null);
      if (dead || !info || !host.current) return;
      const { default: RFB } = await import('@novnc/novnc');
      if (dead || !host.current) return;
      setLink('connecting');
      client = new RFB(host.current, info.url, { credentials: { password: info.password }, wsProtocols: ['binary'] });
      client.scaleViewport = true;
      client.resizeSession = false;
      client.viewOnly = !controlRef.current;
      client.focusOnClick = true;
      client.background = 'transparent';
      client.addEventListener('connect', () => { if (!dead) setLink('live'); });
      client.addEventListener('disconnect', () => {
        rfb.current = null;
        if (dead) return;
        setLink('lost');
        retry = setTimeout(connect, 1500);
      });
      rfb.current = client;
    };
    connect();
    return () => {
      dead = true;
      clearTimeout(retry);
      try { client?.disconnect(); } catch {}
      rfb.current = null;
    };
  }, [id, port]);

  useEffect(() => {
    const r = rfb.current;
    if (!r) return;
    r.viewOnly = !control;
    if (control) r.focus();
  }, [control, link]);

  return (
    <div className="relative min-h-0 flex-1 bg-muted/40">
      <div
        ref={host}
        data-slot="computer-screen"
        data-link={link}
        data-control={control || undefined}
        className={cn('absolute inset-0 overflow-hidden', control && 'ring-2 ring-primary ring-inset')} />
      {link !== 'live' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground text-xs">
          <Spinner className="size-3.5" />
          {link === 'lost' ? 'Reconnecting…' : 'Connecting…'}
        </div>
      )}
    </div>
  );
}

function Bar({ mate, st }) {
  const running = st.state === 'running';
  const control = running && st.control;
  const label = control ? 'You have control' : STATUS[st.state] || st.state;
  return (
    <div
      data-slot="computer-bar"
      className={cn('flex h-9 shrink-0 items-center gap-1.5 border-b px-2.5', control && 'bg-primary/5')}>
      <span className={cn('size-2 shrink-0 rounded-full bg-muted-foreground/40', DOT[st.state])} />
      <span data-slot="computer-status" className={cn('min-w-0 flex-1 truncate text-xs', control ? 'font-medium text-foreground' : 'text-muted-foreground')}>
        {label}
        {control && <span className="font-normal text-muted-foreground"> · {mate.name} waits until you hand it back</span>}
      </span>
      {running && (control ? (
        <Button size="xs" onClick={() => setControl(mate.id, false)}>Hand back</Button>
      ) : (
        <Button size="xs" variant="outline" onClick={() => setControl(mate.id, true)} title={`Use ${mate.name}'s computer yourself`}>
          <HandIcon />
          Take control
        </Button>
      ))}
      {running && (
        <Button size="xs" variant="ghost" className="text-muted-foreground" title="Put the computer to sleep. Its files are kept." onClick={() => sleep(mate.id)}>
          <MoonIcon />
          Sleep
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" className="text-muted-foreground" title="More" aria-label="More">
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!['running', 'sleeping', 'error'].includes(st.state)} onSelect={() => restart(mate.id)}>
            <RotateCcwIcon />
            Restart
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!running} onSelect={() => runCommand('computerTerminal', { id: mate.id, name: mate.name })}>
            <SquareTerminalIcon />
            Open terminal
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Notice({ icon: Icon, title, children, action }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Icon /></EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription className="whitespace-pre-line">{children}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

function Body({ mate, st }) {
  if (!mate.computer) {
    return (
      <Notice icon={MonitorOffIcon} title={`${mate.name} has no computer`} action={<Button size="sm" variant="outline" onClick={() => openEditor(mate)}>Turn it on</Button>}>
        A computer is a Linux desktop of its own, with a browser, a terminal and your folder. Turn it on in {mate.name}'s settings.
      </Notice>
    );
  }
  switch (st.state) {
    case 'running':
      return <Screen id={mate.id} port={st.port} control={!!st.control} />;
    case 'unavailable':
      return (
        // The tab is open because the person wants the computer, so once
        // Docker answers it goes straight on to starting it.
        <Notice icon={MonitorOffIcon} title={st.reason || 'Docker is not available.'} action={<Button size="sm" variant="outline" onClick={() => checkDocker().then((a) => (a?.ok ? wake(mate.id) : loadComputer(mate.id)))}>Check again</Button>}>
          {st.fix}
        </Notice>
      );
    case 'building': {
      const { line: raw = '', step = 0, total = 0 } = st.progress || {};
      // The step count is said once, ahead of the line, so the builder's own
      // "Step 3/14 :" or "#7 [3/14]" comes off the front of it.
      const line = raw.replace(/^(Step \d+\/\d+ :|#\d+ \[[^\]]*\])\s*/, '');
      return (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon"><MonitorIcon /></EmptyMedia>
            <EmptyTitle>Setting up {mate.name}'s computer</EmptyTitle>
            <EmptyDescription>Conn builds the computer once, from the image it ships with. It takes a few minutes the first time.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="w-full max-w-sm gap-2">
            <Progress value={total ? Math.round((step / total) * 100) : 4} className="h-1.5" />
            <p data-slot="computer-progress" className="w-full truncate text-left font-mono text-[11px] text-muted-foreground" title={line}>
              {total ? `Step ${step} of ${total} · ` : ''}{line || 'Starting the build'}
            </p>
          </EmptyContent>
        </Empty>
      );
    }
    case 'starting':
      return <Notice icon={Spinner} title={`Starting ${mate.name}'s computer…`}>The desktop comes up in a few seconds.</Notice>;
    case 'sleeping':
      return (
        <Notice icon={MoonIcon} title={`${mate.name}'s computer is asleep`} action={<Button size="sm" onClick={() => wake(mate.id)}><PowerIcon />Wake</Button>}>
          {st.why === 'idle' ? 'Nobody used it for a while. ' : ''}Its files and browser are kept. Wake it to pick up where it left off.
        </Notice>
      );
    case 'error':
      return (
        <Notice icon={TriangleAlertIcon} title="The computer did not start" action={<Button size="sm" variant="outline" onClick={() => wake(mate.id)}>Try again</Button>}>
          {st.reason}
        </Notice>
      );
    default:
      return (
        <Notice icon={MonitorIcon} title={`${mate.name}'s computer`} action={<Button size="sm" onClick={() => wake(mate.id)}><PowerIcon />Start</Button>}>
          A Linux desktop of its own, with a browser, a terminal and your folder at /workspace.
        </Notice>
      );
  }
}

export default function ComputerView() {
  const { rightOpen } = useLayout();
  const top = useSyncExternalStore(subscribeTop, onTop, onTop);
  const showing = rightOpen && top;
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const mate = teammateById(teammatesState().active);
  const st = (mate && computerOf(mate.id)) || { state: 'absent' };
  const running = st.state === 'running';

  useEffect(() => { if (mate?.id) loadComputer(mate.id); }, [mate?.id]);

  // Opening the tab is asking to see the computer, so one that is asleep or
  // was never started wakes. Once per time the tab comes on screen: pressing
  // Sleep while watching leaves it asleep until you say Wake.
  const woke = useRef(null);
  useEffect(() => {
    if (!showing || !mate?.computer) { woke.current = null; return; }
    if (woke.current === mate.id) return;
    woke.current = mate.id;
    loadComputer(mate.id).then((s) => { if (s && ['absent', 'sleeping'].includes(s.state)) wake(mate.id); });
  }, [showing, mate?.id, mate?.computer]);

  // A tab on screen is a computer in use: main does not put it to sleep.
  useEffect(() => {
    if (!showing || !mate?.id || !running) return undefined;
    const id = mate.id;
    window.conn.computers.viewer(id, true);
    return () => { window.conn.computers.viewer(id, false); };
  }, [showing, mate?.id, running]);

  return (
    <div id="computer-view" className="flex h-full min-h-0 flex-col" hidden={!showing || undefined}>
      {mate ? (
        <>
          {mate.computer && <Bar mate={mate} st={st} />}
          <Body mate={mate} st={st} />
        </>
      ) : (
        <Notice icon={MonitorOffIcon} title="No computer here">A teammate's chat shows that teammate's computer.</Notice>
      )}
    </div>
  );
}
