/* The spaces rail: the thin strip on the window's ground, left of the sheet.

   The Conn mark opens the app menu, which carries everything the menu bar
   used to (File, Edit, View, Help). Below it the spaces: Home, Chats, the
   Board, Pipelines and the Schedule. At the bottom whether routines run in
   the background (once there are routines), Customize, Settings, the update
   button while there is one to act on, and Usage.

   The rail's empty space is part of the window's drag region; its buttons are
   not. Every button says what it does with a native `title`: a Tooltip could
   land under the preview at full width. */
import { Fragment, useEffect, useState, useSyncExternalStore } from 'react';
import {
  StoreIcon,
  CalendarClockIcon,
  CheckIcon,
  DownloadIcon,
  FolderOpenIcon,
  GaugeIcon,
  HouseIcon,
  LayoutDashboardIcon,
  LoaderCircleIcon,
  FolderIcon,
  UsersRoundIcon,
  MoonStarIcon,
  RotateCcwIcon,
  SettingsIcon,
  WorkflowIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConnMark } from '@/components/conn-mark';
import { cn } from '@/lib/utils';
import { formatChord, keyOf } from '@/lib/keys';
import { runCommand, userZoom } from '../../app.js';
import { onProject, openFolder, openRecent, project, shortPath } from '../../project.js';
import { useSettings, useUpdates } from '../useSettings';
import { boardState, getBoardVersion, needsHere, subscribeBoard } from './board-store';
import { chosenEditor, editors, getEditorsVersion, loadEditors, openEditor, subscribeEditors } from './editors-store';
import { getVersion, layout, subscribe } from './layout-store';
import { syncPaneCover } from './pane-cover';
import { PlanMeters, usePlans } from './plan-meters';
import { useUsageOpen } from '@/components/usage-page';
import { settingsModal } from '@/components/settings-page';
import { pipelinesModal } from '@/components/pipelines-page';
import { scheduleModal } from '@/components/schedule-page';
import { getRailVersion, grouped, railFilter, setRailFilter, subscribeRail } from './rail-store';
import { getRunsVersion, isGoing, runsState, subscribeRuns } from './pipeline-store';
import { getRoutinesVersion, loadRoutines, routineById, routinesState, scheduleCounts, subscribeRoutines } from './routines-store';
import { countdown } from '@/lib/home';
import { tourArea } from '../tours/tour-store.js';
import { soon, zoneOf } from '../../../shared/routine.js';

function useProject() {
  const [, bump] = useState(0);
  useEffect(() => onProject(() => bump((n) => n + 1)), []);
  return project;
}

// Zoom is written to the settings file, so listening to it covers the menu,
// the keyboard and the native menu's chords.
function useZoom() {
  const [zoom, setZoom] = useState(userZoom);
  useEffect(() => window.conn.settings.onChanged(() => setZoom(userZoom())), []);
  return zoom;
}

// ----------------------------------------------------------------- app menu

/* A path is clipped from the left, which is the end you can throw away. */
const Note = ({ children }) => (
  <span
    dir="rtl"
    className="ml-auto max-w-[22ch] truncate font-mono text-[10.5px] text-muted-foreground [unicode-bidi:plaintext]">
    {children}
  </span>
);

function Chord({ id, settings }) {
  const text = formatChord(keyOf(settings?.keybindings, id), { compact: true });
  if (!text) return null;
  return <DropdownMenuShortcut>{text}</DropdownMenuShortcut>;
}

// Edit is routed through the main process because focus may be inside the
// preview pane, which is a different web contents entirely.
const win = (action) => () => window.conn.win.action(action);
const command = (name) => () => runCommand(name);

// [label, run, keybinding id, fixed shortcut]; null is a separator.
const EDIT = [
  ['Undo', win('undo'), null, '^Z'],
  ['Redo', win('redo'), null, '^⇧Z'],
  null,
  ['Cut', win('cut'), null, '^X'],
  ['Copy', win('copy'), null, '^C'],
  ['Paste', win('paste'), null, '^V'],
  ['Select all', win('selectAll'), null, '^A'],
];

const VIEW = [
  ['Sessions', command('rail'), 'rail'],
  ['Full screen', win('fullScreen'), null, 'F11'],
  null,
  ['Terminal', command('terminal'), 'terminal'],
  ['Preview browser', command('preview'), 'preview'],
  ['Project files', command('files'), 'files'],
  ['Uncommitted changes', command('changes'), 'changes'],
  ['Right pane at full width', command('previewFull'), 'previewFull'],
  ['Console and network', command('drawer'), 'drawer'],
];

function Items({ items, settings }) {
  const groups = [[]];
  for (const item of items) {
    if (item) groups[groups.length - 1].push(item);
    else groups.push([]);
  }
  return groups.map((group, i) => (
    <Fragment key={group[0][0]}>
      {i > 0 && <DropdownMenuSeparator />}
      <DropdownMenuGroup>
        {group.map(([label, run, bind, fixed]) => (
          <DropdownMenuItem key={label} onSelect={run}>
            {label}
            {fixed ? <DropdownMenuShortcut>{fixed}</DropdownMenuShortcut> : <Chord id={bind} settings={settings} />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </Fragment>
  ));
}

function AppMenu() {
  const [open, setOpen] = useState(false);
  const folder = useProject();
  const { settings } = useSettings();
  const zoom = useZoom();
  useSyncExternalStore(subscribeEditors, getEditorsVersion, getEditorsVersion);
  useEffect(() => { loadEditors(); }, []);
  const chosen = chosenEditor();
  const recents = folder.recents.slice(0, 6);

  // The menu and its submenus can open over the preview, which is a native
  // view painted on top of this document. The overlay watch freezes the page
  // under them; this is the open and close edge.
  useEffect(() => {
    const id = requestAnimationFrame(() => syncPaneCover());
    return () => cancelAnimationFrame(id);
  }, [open]);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          data-slot="app-menu"
          data-tour="app-menu"
          className="size-[36px] rounded-[10px] p-0 text-foreground hover:bg-hover data-[state=open]:bg-hover"
          title="Conn menu"
          aria-label="Conn menu">
          <ConnMark className="size-[22px]" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" sideOffset={6} className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={command('newChat')}>
            New chat
            <Chord id="newChat" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={command('newTerminal')}>
            New terminal
            <Chord id="newTerminal" settings={settings} />
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => openFolder()}>
            Open folder…
            <Chord id="openFolder" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openFolder({ newWindow: true })}>
            Open folder in new window…
            <Chord id="openFolderWindow" settings={settings} />
          </DropdownMenuItem>
          {recents.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Recent</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-72">
                {recents.map((r) => (
                  <DropdownMenuItem key={r.path} onSelect={() => openRecent(r.path)}>
                    <span className="truncate">{r.name}</span>
                    <Note>{shortPath(r.path)}</Note>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {editors.list.length > 0 && folder.chosen && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Open this folder in</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60">
                {editors.list.map((e) => (
                  <DropdownMenuItem key={e.id} onSelect={() => openEditor(e.id)}>
                    {e.icon && <img src={e.icon} alt="" className="size-4 rounded-xs" />}
                    <span className="truncate">{e.name}</span>
                    {e.id === chosen?.id && <CheckIcon className="ml-auto" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Edit</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              <Items items={EDIT} settings={settings} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>View</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-60">
              <Items items={VIEW} settings={settings} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex items-center font-normal text-muted-foreground text-xs">
          Zoom
          <span className="ml-auto tabular-nums">{Math.round(zoom * 100)}%</span>
        </DropdownMenuLabel>
        <DropdownMenuGroup>
          {/* Kept open: zooming twice is the common case, and the label above
              says where it got to. */}
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); runCommand('zoomIn'); }}>
            Zoom in
            <Chord id="zoomIn" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); runCommand('zoomOut'); }}>
            Zoom out
            <Chord id="zoomOut" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); runCommand('zoomReset'); }}>
            Reset zoom
            <Chord id="zoomReset" settings={settings} />
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={command('theme')}>
            Light or dark
            <Chord id="theme" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={command('appearance')}>
            Theme…
            <Chord id="appearance" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={command('settings')}>
            Settings…
            <Chord id="settings" settings={settings} />
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {/* Turns teammates' messages off and empties every queue of them. */}
          <DropdownMenuItem onSelect={command('stopTeamMessages')}>
            Stop teammate messages
            <Chord id="stopTeamMessages" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={command('copyMcp')}>
            Copy MCP command
            <Chord id="copyMcp" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={command('updates')}>
            Check for updates…
            <Chord id="updates" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={command('tours')}>Take a tour…</DropdownMenuItem>
          <DropdownMenuItem onSelect={command('about')}>About</DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={command('restart')}>
            Restart Conn
            <Chord id="restart" settings={settings} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={win('quit')}>
            Quit Conn
            <DropdownMenuShortcut>^Q</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// -------------------------------------------------------------------- rail

function Count({ n, slot, title, tone = 'needs' }) {
  if (!n) return null;
  return (
    <span
      data-slot={slot}
      title={title}
      className={cn(
        'pointer-events-none absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-medium tabular-nums',
        tone === 'needs' ? 'bg-needs text-ground' : 'bg-muted-foreground text-background',
      )}>
      {n}
    </span>
  );
}

function Space({ label, title, active, onClick, children, className, ...rest }) {
  return (
    <Button
      variant="ghost"
      title={title || label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      data-active={active || undefined}
      onClick={onClick}
      className={cn(
        'relative size-[36px] rounded-[10px] p-0 text-fg-2 hover:bg-hover hover:text-foreground [&_svg:not([class*=size-])]:size-[18px] [&_svg]:stroke-[1.75]',
        'data-[active]:bg-hover data-[active]:text-foreground',
        className,
      )}
      {...rest}>
      {children}
    </Button>
  );
}

function UpdateButton() {
  const updates = useUpdates();
  const downloading = updates.progress !== null;
  const percent = updates.progress?.total
    ? Math.max(0, Math.min(100, Math.round(updates.progress.received / updates.progress.total * 100)))
    : 0;
  const updateReady = updates.app.behind && updates.app.asset && updates.kind !== 'dev';
  const needsRestart = updates.restart?.ready;

  // Only while there is something to act on. Checking lives in the app menu.
  const shown = updates.app.behind || downloading || updates.installing || needsRestart || updates.file;
  if (!shown) return null;

  const onClick = async () => {
    if (updates.checking || downloading || updates.installing) return;
    if (needsRestart) return updates.relaunch();
    if (updates.file) return updates.install();
    if (updateReady) return updates.download();
    if (updates.app.behind) return window.connChat?.settings('updates');
    return updates.check();
  };

  const label = updates.checking ? 'Checking…'
    : downloading ? `Downloading ${percent}%`
      : updates.installing ? 'Installing…'
        : needsRestart ? 'Restart to update'
          : updates.file ? (updates.kind === 'appimage' ? 'Show update' : 'Install update')
            : updateReady ? 'Download update'
              : updates.app.behind ? 'View update'
                : 'Check for updates';
  const title = updates.error ? `Update error: ${updates.error}` : label;

  return (
    <Space
      label={label}
      title={title}
      className="text-brand hover:text-brand"
      disabled={updates.checking || !!downloading || updates.installing}
      onClick={onClick}>
      {downloading ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2.5" />
          <circle
            cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5"
            strokeDasharray={2 * Math.PI * 9}
            strokeDashoffset={2 * Math.PI * 9 * (1 - percent / 100)}
            strokeLinecap="round" transform="rotate(-90 12 12)" />
        </svg>
      ) : updates.checking || updates.installing ? (
        <LoaderCircleIcon className="animate-spin" />
      ) : needsRestart ? (
        <RotateCcwIcon />
      ) : updates.file ? (
        updates.kind === 'appimage' ? <FolderOpenIcon /> : <CheckIcon />
      ) : (
        <DownloadIcon />
      )}
    </Space>
  );
}

/* Whether routines go on with the window closed, said where it is always in
   sight once there is a routine to run: the one fact a team of bots depends
   on. A moon while they only run with Conn open, the same moon lit green in
   background mode; the tooltip names the next run, and a click explains and
   offers Keep running, which is Settings › Startup › Routines' switch. */
function nextRoutineLabel(data) {
  const upcoming = data?.upcoming?.find((run) => !run.skipped);
  if (!upcoming) return '';
  const routine = routineById(upcoming.routine);
  const time = soon(upcoming.at, data.now, { zone: zoneOf(routine?.schedule?.timezone) });
  return `${routine?.name || 'A routine'} ${time} (${countdown(upcoming.at, data.now)})`;
}

function RoutinesBackground() {
  const { settings, set } = useSettings();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => syncPaneCover());
    return () => cancelAnimationFrame(id);
  }, [open]);
  const data = routinesState().data;
  if (!data?.routines?.length) return null;
  const on = !!(settings?.routines?.background ?? data.settings?.background);
  const paused = !!data.settings?.paused;
  const next = nextRoutineLabel(data);
  const state = on ? 'Running in background' : 'Runs while Conn is open';
  const title = [state, paused ? 'Routines are paused' : next && `Next: ${next}`].filter(Boolean).join(' · ');

  const keepRunning = async () => {
    await set({ routines: { background: true } });
    loadRoutines();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Space label={state} title={title} data-slot="rail-background" data-on={on || undefined} className={on ? 'text-working hover:text-working' : undefined}>
          <MoonStarIcon />
          {on && <span className="pointer-events-none absolute right-1.5 bottom-1.5 size-1.5 rounded-full bg-working" />}
        </Space>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={8} className="w-72 p-3.5 text-[13px]" data-slot="rail-background-card">
        <div className="flex items-center gap-2 font-medium">
          <span className={cn('size-2 rounded-full', on ? 'bg-working' : 'bg-fg-3')} />
          {state}
        </div>
        <p className="mt-1.5 text-[12.5px] text-fg-2 leading-relaxed">
          {on
            ? 'Closing the window leaves Conn in the tray, so routines go on. Quit from the tray to stop them.'
            : 'Routines run only while this window is open. Keep running leaves Conn in the tray when you close the window, so they go on.'}
        </p>
        <p className="mt-2 text-[12px] text-fg-3">{paused ? 'Routines are paused.' : next ? `Next: ${next}` : 'Nothing due.'}</p>
        <div className="mt-3 flex items-center gap-2">
          {!on && (
            <Button size="sm" className="rounded-full" data-slot="rail-keep-running" onClick={() => { keepRunning(); setOpen(false); }}>
              Keep running
            </Button>
          )}
          <Button size="sm" variant="ghost" className="rounded-full text-fg-2" onClick={() => { setOpen(false); window.connChat?.settings('startup'); }}>
            Startup settings
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default function SpacesRail() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  useSyncExternalStore(subscribeBoard, getBoardVersion, getBoardVersion);
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  useSyncExternalStore(subscribeRuns, getRunsVersion, getRunsVersion);
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  const { settings } = useSettings();

  const page = boardState().page;
  const customizing = layout.customizeAt !== null;
  const setting = settingsModal.use() !== null;
  const pipelinesOpen = pipelinesModal.use() !== null;
  const scheduleOpen = scheduleModal.use() !== null;
  const chats = !page && !customizing;

  // Chats waiting on you in this window: teammates' and projects', counted
  // on their own icons.
  const waitingRows = grouped().flatMap((f) => [...f.rows, ...f.done]).filter((r) => r.waiting);
  const waitingTeam = waitingRows.filter((r) => r.teammate).length;
  const waitingProjects = waitingRows.length - waitingTeam;
  const list = railFilter();
  const plans = usePlans();
  const usageOn = useUsageOpen();
  const showList = (which) => { setRailFilter(which); window.connChat?.home?.(); };
  // The Board's Needs-you lane for this window.
  const needs = needsHere();
  const going = runsState().runs.filter(isGoing).length;
  // Routine runs waiting on you (amber), going (quiet), and whether runs
  // were missed since the page was last opened (an info dot).
  const sched = scheduleCounts();
  const scheduleData = routinesState().data;
  const nextRun = !scheduleData?.settings?.paused && nextRoutineLabel(scheduleData);
  const scheduleTitle = [
    'Schedule',
    sched.waiting ? `${sched.waiting} ${sched.waiting === 1 ? 'run waits' : 'runs wait'} for you` : sched.missed && 'Runs were missed',
    sched.going ? `${sched.going} in progress` : '',
    scheduleData?.settings?.paused ? 'Routines are paused' : nextRun && `Next: ${nextRun}`,
  ].filter(Boolean).join(' · ');
  const chord = (id) => formatChord(keyOf(settings?.keybindings, id));
  const withChord = (text, id) => (chord(id) ? `${text} (${chord(id)})` : text);

  return (
    <nav
      id="spaces"
      aria-label="Spaces"
      data-slot="spaces-rail"
      className="flex w-[52px] shrink-0 flex-col items-center gap-1 pt-2 pb-2.5">
      <AppMenu />
      <div className="mt-2 flex flex-col items-center gap-1">
        <div data-tour="spaces-lists" className="flex flex-col items-center gap-1">
        {/* The whole team at a glance: what each teammate is doing, what
            waits on you, what runs next. */}
        <Space
          label="Home"
          title="Home: the whole team at a glance"
          data-slot="home-space"
          active={page === 'home'}
          onClick={() => window.connChat?.teamHome?.(true)}>
          <HouseIcon />
        </Space>
        {/* The two lists beside the chat, one at a time: the teammates you
            talk to, and the project folders and their chats. */}
        <Space
          label="Teammates"
          title={waitingTeam ? `Teammates: ${waitingTeam} ${waitingTeam === 1 ? 'needs' : 'need'} you` : 'Teammates'}
          data-slot="teammates-space"
          active={chats && list === 'teammates'}
          onClick={() => { showList('teammates'); tourArea('teammates'); }}>
          <UsersRoundIcon />
          <Count n={waitingTeam} slot="teammates-needs" title={`${waitingTeam} ${waitingTeam === 1 ? 'chat needs' : 'chats need'} you`} />
        </Space>
        <Space
          label="Projects"
          title={waitingProjects ? `Projects: ${waitingProjects} ${waitingProjects === 1 ? 'needs' : 'need'} you` : 'Projects'}
          data-slot="projects-space"
          active={chats && list === 'projects'}
          onClick={() => showList('projects')}>
          <FolderIcon />
          <Count n={waitingProjects} slot="projects-needs" title={`${waitingProjects} ${waitingProjects === 1 ? 'chat needs' : 'chats need'} you`} />
        </Space>
        </div>
        <div data-tour="spaces-work" className="flex flex-col items-center gap-1">
        {/* Every agent in every window on one page, sorted by what each
            wants from you. The count is this window's Needs-you lane. */}
        <Space
          label="Board: every agent at once (Ctrl+Shift+M)"
          active={page === 'board'}
          onClick={() => window.connChat?.board()}>
          <LayoutDashboardIcon />
          <Count n={needs} slot="board-needs" title={`${needs} ${needs === 1 ? 'chat needs' : 'chats need'} you`} />
        </Space>
        <Space
          label="Pipelines: runs, and starting one"
          active={pipelinesOpen}
          onClick={() => window.connChat?.pipelines()}>
          <WorkflowIcon />
          <Count n={going} slot="pipelines-going" tone="quiet" title={`${going} ${going === 1 ? 'run' : 'runs'} going`} />
        </Space>
        <Space
          label="Schedule: routines and their runs"
          title={scheduleTitle}
          active={scheduleOpen}
          onClick={() => window.connChat?.schedule()}>
          <CalendarClockIcon />
          <Count n={sched.waiting} slot="schedule-needs" title={`${sched.waiting} routine ${sched.waiting === 1 ? 'run waits' : 'runs wait'} for you`} />
          {!!sched.going && (
            <span data-slot="schedule-going" className="pointer-events-none absolute right-0.5 bottom-0.5 size-2 rounded-full bg-working" />
          )}
          {sched.missed && !sched.waiting && !sched.going && (
            <span data-slot="schedule-missed" className="pointer-events-none absolute top-0.5 right-0.5 size-2 rounded-full bg-info" />
          )}
        </Space>
        </div>
      </div>

      <div className="flex-1" />

      <div data-slot="rail-foot" className="flex flex-col items-center gap-1">
        <RoutinesBackground />
        <UpdateButton />
        {/* One meter per signed-in plan: weekly ring, and the five-hour ring
            inside it where the plan has one. */}
        <PlanMeters plans={plans} active={usageOn} />
        {/* Skills, agents and MCP servers for this folder, on a page in the
            chat's place. */}
        <Space
          label="Marketplace"
          data-tour="marketplace"
          title="Teammates, apps and skills"
          active={customizing}
          onClick={() => window.connChat?.customize()}>
          <StoreIcon />
        </Space>
        <Space
          label="Settings"
          title={withChord('Settings', 'settings')}
          active={setting}
          onClick={() => window.connChat?.settings('appearance')}>
          <SettingsIcon />
        </Space>
        {/* Usage stays reachable with no plan to meter (an API key, or a CLI
            that reports no limits). */}
        {!Object.keys(plans).length && (
          <Space
            label="Usage"
            title="Tokens, cost and plan limits for every chat and agent"
            active={!!usageOn}
            onClick={() => window.connChat?.usage()}>
            <GaugeIcon />
          </Space>
        )}
      </div>
    </nav>
  );
}
