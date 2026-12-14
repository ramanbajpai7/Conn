/* The window's layout. The ground carries the spaces rail on the left and
   one rounded sheet beside it. Inside the sheet, two nested resizable groups:
   the conversation list (#rail) beside the content, and the chat beside the
   right column, which holds the previews, the terminals, the file tree and the
   diff as tabs. Hairlines separate them; the window buttons sit at the
   sheet's top right, and the sheet's top edge is the drag region.

   The splitters used to be 1px divs with a mousemove handler that wrote inline
   widths. react-resizable-panels owns them now.

   Every panel stays mounted whether or not it is on screen. Closing one
   collapses it to zero rather than unmounting it, which is what the preview
   needs anyway: a native view that stops laying out hands the agent a 0x0
   page. The splitters between panels stay mounted for the same reason: taking
   one out of the tree remounts its neighbours, and the terminals hang real
   xterm hosts under #terms that do not survive a remount.

   In this version of the library a bare number means pixels and a bare string
   means percent, so "18" is 18% of the window. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { BotIcon, CheckIcon, CircleUserRoundIcon, CopyIcon, FolderTreeIcon, GitCompareIcon, GitForkIcon, GlobeIcon, Maximize2Icon, Minimize2Icon, MinusIcon, MonitorIcon, PaletteIcon, PanelRightCloseIcon, PlusIcon, SquareIcon, SquareTerminalIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatChord, keyOf } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { useSettings } from '../useSettings';
import { SidebarProvider } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import App from '../App';
import { TeammateEditor } from '@/components/teammate-editor';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { getTeammatesVersion, subscribeTeammates, teammateById, teammatesState } from './teammates-store.js';
import { focusShell, runCommand } from '../../app.js';
import { onProject, project } from '../../project.js';
import SpacesRail from './SpacesRail';
import AgentsView from './AgentsView';
import WorktreesView from './WorktreesView';
import BrowserView from './BrowserView';
import CanvasView from './CanvasView';
import ChangesView from './ChangesView';
import ComputerView from './ComputerView';
import ComputerViewer from './ComputerViewer';
import TeammatePanel from './TeammatePanel';
import FilesView from './FilesView';
import Palette from './Palette';
import Rail, { RemoveTeammate } from './Rail';
import Welcome from './Welcome';
import Onboarding from '@/components/onboarding/onboarding';
import TourLayer from '../tours/TourLayer';
import { previewOf, subscribeBrowser, getBrowserVersion } from './browser-store';
import { getVersion, layout, relayoutNow, setLayout, subscribe } from './layout-store';
import { syncPaneCover, watchPaneOverlays } from './pane-cover';
import { ComposerFloat, useComposerFloat } from './composer-float';
import {
  activateTab,
  activeKind,
  activeTab,
  closeTab,
  getTabsVersion,
  KINDS,
  revealTab,
  subscribeTabs,
  tabsOf,
} from './tabs-store';

export const useLayout = () => {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return layout;
};

// The folder with focus. There is one right column, so one folder at a time
// gets to draw its tabs.
export function useFocusedDir() {
  const [, bump] = useState(0);
  useEffect(() => onProject(() => bump((n) => n + 1)), []);
  return project.focused || project.dir;
}

/* A dropdown opening over the right column opens behind the preview, which is a
   native view the window paints on top of this document. Freezing the pane
   while the menu is up is the fix, and both menus in the window want it. */
export function usePaneCover(open) {
  useEffect(() => {
    // Radix portals and positions the content after this fires. The overlay
    // watch sees every layer; this is the open and close edge for menus that
    // already knew to ask.
    const id = requestAnimationFrame(() => syncPaneCover());
    return () => cancelAnimationFrame(id);
  }, [open]);
}

const RAIL_FLOOR = 160;
const RAIL_DEFAULT = 280;
const RAIL_MAX = 420;
const PANE_FLOOR = 300;
const HANDLE = 1;
// What the window spends outside the sheet: the spaces rail, the inset on the
// right and the sheet's two border pixels.
const SHEET_CHROME = 52 + 8 + 2;
const WIDE_ENOUGH_FOR_RAIL_BESIDE_COLUMN = RAIL_MAX + HANDLE + PANE_FLOOR + HANDLE + PANE_FLOOR;

// Zoomed in, a narrow window can have fewer CSS pixels than two full floors,
// and the library keeps a column it cannot fit collapsed at 1 px.
const paneFloorFor = (width) => Math.min(PANE_FLOOR, Math.floor((width - 2 * HANDLE) / 2));
const sheetWidth = () => innerWidth - SHEET_CHROME;

// ----------------------------------------------------------------- the tabs

/* What the column can show, in one place. The tab and the "+" menu item that
   opens it should be the same picture and the same word, so both read this.
   `command` is app.js's name for the opening, which is unchanged: the commands
   still do the work and this only says which one. `bind` is the shortcut the
   menu names, which is the one the keyboard page can change. */
export const VIEW_KINDS = {
  // Whose chat this is: the teammate, its computer at a glance, and what it
  // made. Only offered in a teammate's chat; see useKinds.
  teammate: { icon: CircleUserRoundIcon, label: 'Profile', command: 'teammate', title: "Teammate's profile" },
  // A teammate's own desktop. Only offered where the chat on screen is with a
  // teammate whose Computer is on; see useKinds.
  computer: { icon: MonitorIcon, label: 'Computer', command: 'screen', title: "Teammate's computer" },
  // `adds` is what the strip's plus runs when the kind can be opened more than
  // once. Only a preview can.
  browser: { icon: GlobeIcon, label: 'Browser', command: 'preview', adds: 'newPreview', bind: 'preview', title: 'Preview browser' },
  files: { icon: FolderTreeIcon, label: 'Files', command: 'files', bind: 'files', title: 'Project files' },
  changes: { icon: GitCompareIcon, label: 'Changes', command: 'changes', bind: 'changes', title: 'Uncommitted changes' },
  terminal: { icon: SquareTerminalIcon, label: 'Terminal', command: 'terminal', adds: 'newTerminal', bind: 'terminal', title: 'Terminal' },
  agents: { icon: BotIcon, label: 'Agents', command: 'agents', title: "This chat's subagents" },
  canvas: { icon: PaletteIcon, label: 'Canvas', command: 'canvas', bind: 'canvas', title: 'Design canvas' },
  worktrees: { icon: GitForkIcon, label: 'Worktrees', command: 'worktrees', title: "This repository's worktrees" },
};

/* The kinds a chat can open: every one, less the teammate panel in a plain
   chat and the Computer where the chat on screen is not with a teammate that
   has a computer. The strip's plus and the toolbar both read this, so neither
   offers a view with nothing behind it. */
export function useKinds() {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const mate = teammateById(teammatesState().active);
  return KINDS.filter((k) => (k === 'teammate' ? !!mate : k === 'computer' ? !!mate?.computer : true));
}

// A preview whose page has not said what it is yet, or has not loaded anything
// at all. Every browser calls that tab the same thing, so this one does too.
const labelOf = (tab, teammate) => {
  if (tab.kind === 'teammate') return teammate?.name || VIEW_KINDS.teammate.label;
  if (tab.kind === 'browser') return tab.title || 'New tab';
  if (tab.kind === 'terminal') return tab.title || 'Terminal';
  return VIEW_KINDS[tab.kind].label;
};

const MENU_ORDER = ['browser', 'terminal', 'files', 'changes', 'worktrees', 'agents', 'canvas'];

/* The side panel's "+": every view the column can show. Files, Changes,
   Agents and Canvas may already be open in this folder, in which case the
   store hands back the one that is there, so every kind is offered every time
   rather than the menu guessing which are spent; a tick says which are open.
   In a teammate's chat its Profile and Computer lead, under its name, since
   the column is the teammate's first; the views follow. */
function AddTab({ dir, teammate }) {
  const [open, setOpen] = useState(false);
  usePaneCover(open);
  const kinds = useKinds();
  const { settings } = useSettings();
  // How many files git has not been told about, once Changes has read them.
  const { changesCount } = useLayout();
  const opened = new Set(tabsOf(dir).map((t) => t.kind));
  const views = MENU_ORDER.filter((k) => kinds.includes(k));
  const theirs = kinds.filter((k) => k === 'teammate' || k === 'computer');

  // The commands behind these toggle, so picking a view that is already open
  // would put the whole column away. From this menu it means "show me it".
  const pick = (kind, command) => {
    const there = !VIEW_KINDS[kind].adds && tabsOf(dir).find((t) => t.kind === kind);
    if (there) revealTab(there.id);
    else runCommand(command);
  };

  const item = (kind) => {
    const { icon: Icon, label, command, adds, bind, title } = VIEW_KINDS[kind];
    // A kind the plus opens anew has no chord: the chord goes back to the one open.
    const chord = bind && !adds ? formatChord(keyOf(settings?.keybindings, bind), { compact: true }) : '';
    // The plus asks for another tab. For the tree and the diff there is
    // only ever the one, so it lands you on it; for a preview or a shell
    // it means another, which is what the toolbar button cannot ask for.
    return (
      <DropdownMenuItem key={kind} title={title} onSelect={() => pick(kind, adds || command)}>
        <Icon />
        {label}
        {kind === 'changes' && changesCount > 0 && (
          <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground leading-4 tabular-nums">{changesCount}</span>
        )}
        {chord && <DropdownMenuShortcut>{chord}</DropdownMenuShortcut>}
        <CheckIcon aria-label={opened.has(kind) ? 'Open' : undefined} className={cn('ml-auto text-fg-3', chord && 'ml-0', !opened.has(kind) && 'invisible')} />
      </DropdownMenuItem>
    );
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
            variant="ghost"
            size="icon-sm"
            className="flex-none text-fg-3 hover:bg-hover hover:text-fg"
            title="Open another tab">
          <PlusIcon />
        </Button>
      </DropdownMenuTrigger>
      {/* Focus goes to whatever the menu opened rather than back to the plus.
          The shell that just came up cannot take it for itself: the menu holds
          focus until it has finished closing, and this is that moment. */}
      <DropdownMenuContent align="start" className="min-w-52" onCloseAutoFocus={(e) => { e.preventDefault(); focusShell(); }}>
        {theirs.length > 0 && (
          <>
            <DropdownMenuLabel className="py-1 text-[11px] font-normal text-fg-3">{teammate?.name}</DropdownMenuLabel>
            {theirs.map(item)}
            <DropdownMenuSeparator />
          </>
        )}
        {views.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* An empty column lists what it can open, each with its chord, so the first
   tab is one click rather than a hunt for the plus. Same kinds and order as
   the plus; the kind's own command runs, as the toolbar's would. */
function Launcher() {
  useSyncExternalStore(subscribeTabs, getTabsVersion, getTabsVersion);
  const dir = useFocusedDir();
  const kinds = useKinds();
  const { settings } = useSettings();
  if (tabsOf(dir).length) return null;
  const order = [...kinds.filter((k) => k === 'teammate' || k === 'computer'), ...MENU_ORDER.filter((k) => kinds.includes(k))];
  return (
    <div data-launcher className="grid min-h-0 flex-1 place-items-center p-6">
      <div className="flex w-full max-w-64 flex-col gap-0.5">
        {order.map((kind) => {
          const { icon: Icon, label, command, bind, title } = VIEW_KINDS[kind];
          const chord = bind ? formatChord(keyOf(settings?.keybindings, bind), { compact: true }) : '';
          return (
            <button
              key={kind}
              type="button"
              data-launch={kind}
              title={title}
              onClick={() => runCommand(command)}
              className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-fg-2 outline-none hover:bg-hover hover:text-fg focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:text-fg-3">
              <Icon />
              <span className="flex-1">{label}</span>
              {chord && <kbd className="font-sans text-xs text-fg-3">{chord}</kbd>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const STRIP_BUTTON = 'flex-none text-fg-3 hover:bg-hover hover:text-fg';

/* The strip along the top of the right column: a tab per preview, plus the file
   tree and the diff. It draws the row of the chat on screen in the focused
   folder, and switching chats or folders swaps it for that one's own.

   Clicking only moves the store. The pages behind the preview tabs are native
   views main holds, and app.js reconciles those against the store, so nothing
   here talks to main about them.

   The plus is the tallest thing in the row, so the strip stands the same height
   empty as full. That matters more than it looks: the preview's bounds are read
   off the DOM below this, and a row that grew when the first tab arrived would
   leave the page laid out for the wrong box. */
function TabStrip() {
  useSyncExternalStore(subscribeTabs, getTabsVersion, getTabsVersion);
  useSyncExternalStore(subscribeBrowser, getBrowserVersion, getBrowserVersion);
  const dir = useFocusedDir();
  const tabs = tabsOf(dir);
  const active = activeTab(dir);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const teammate = teammateById(teammatesState().active);
  const { rightOpen, previewFull } = useLayout();
  const full = previewFull && rightOpen;
  // The tab you are in stays on screen when the strip has more than fits.
  const scroller = useRef(null);
  useEffect(() => {
    scroller.current?.querySelector('[data-state=active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active?.id, tabs.length]);

  return (
    <Tabs
      value={active?.id || ''}
      onValueChange={(id) => activateTab(dir, id)}
      className="shrink-0 gap-0 border-b border-line">
      <TabsList
        variant="card"
        data-drag
        data-head-right
        data-tour="side-panel-tabs"
        className="h-auto w-full justify-start! gap-1 overflow-hidden rounded-none p-1.5">
        {/* Whose this column is, when the chat on screen is a teammate's: the
            tabs are what it is looking at and working in. No taller than a
            tab, so the strip keeps its height and the preview's box, measured
            off the DOM below it, stays where it was. The teammate's own tab
            says the same with its face and name, so this steps aside while
            that tab is in the strip. */}
        {teammate && !tabs.some((t) => t.kind === 'teammate') && (
          <span data-slot="teammate-computer" className="flex h-7 flex-none items-center gap-1.5 pr-1.5 pl-1 text-xs font-medium text-foreground/80">
            <TeammateAvatar teammate={teammate} size={18} />
            <span className="max-w-[18ch] truncate">{teammate.name}'s computer</span>
          </span>
        )}
        {/* Tabs shrink, then scroll, inside their own box, so the strip's
            buttons and the window controls beside it always keep their room. */}
        <div ref={scroller} className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((tab) => {
          const { icon: Icon } = VIEW_KINDS[tab.kind];
          const label = labelOf(tab, teammate);
          const favicon = tab.kind === 'browser' ? previewOf(tab.id).favicon : '';
          const faviconOk = favicon && !favicon.startsWith('data:,');
          const recording = tab.kind === 'browser' && previewOf(tab.id).recording;
          return (
            <TabsTrigger key={tab.id} value={tab.id} title={label} className="group h-7 min-w-[7.5rem] flex-[0_1_auto] gap-1.5 overflow-hidden rounded-lg px-2.5 text-[12.5px] text-fg-3 hover:text-fg-2 data-[state=active]:pr-1.5">
              {tab.kind === 'teammate' && teammate ? (
                <TeammateAvatar teammate={teammate} size={16} />
              ) : faviconOk ? (
                <img src={favicon} alt="" className="size-3.5 shrink-0 rounded-sm object-contain" />
              ) : (
                <Icon className="size-3.5 shrink-0" />
              )}
              <span className="min-w-0 max-w-[22ch] truncate">{label}</span>
              {recording && (
                <span role="img" aria-label="Recording" title="Recording this tab" className="size-2 shrink-0 animate-pulse rounded-full bg-failed" />
              )}
              {/* The same aim as the terminal strip: the cross is only on the
                  tab under the pointer or the one you are in, so a page you have
                  scrolled somewhere is not one stray click from gone. */}
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Close ${label}`}
                className="-mr-0.5 grid size-[18px] shrink-0 place-items-center rounded-[4px] text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 group-data-[state=active]:opacity-100 hover:bg-raised hover:text-fg"
                onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); closeTab(dir, tab.id); }}>
                <XIcon className="size-3" />
              </span>
            </TabsTrigger>
          );
        })}
        </div>

        <AddTab dir={dir} teammate={teammate} />

        <span className="ml-auto" />
        {/* The column across the whole sheet and back, as the browser's own
            menu does. Not called what that menu item is called: scripts find
            the item by its words. */}
        <Button
          variant="ghost"
          size="icon-sm"
          className={STRIP_BUTTON}
          title={full ? 'Back beside the chat' : 'Full width'}
          aria-label={full ? 'Back beside the chat' : 'Full width'}
          onClick={() => runCommand('previewFull')}>
          {full ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
        {/* Puts the column away, as the chat header's toggle does. */}
        <Button
          variant="ghost"
          size="icon-sm"
          className={STRIP_BUTTON}
          title="Close this column"
          aria-label="Close this column"
          onClick={() => runCommand('hideRight')}>
          <PanelRightCloseIcon />
        </Button>
      </TabsList>
    </Tabs>
  );
}

/* Where the shells draw. React leaves #terms empty: xterm renders into a host
   element per shell and owns every node under it, and app.js hangs those hosts
   in here and says which one is showing. */
function Terminals() {
  useSyncExternalStore(subscribeTabs, getTabsVersion, getTabsVersion);
  const { rightOpen } = useLayout();
  const dir = useFocusedDir();
  return <div id="terms" hidden={!(rightOpen && activeKind(dir) === 'terminal') || undefined} />;
}

// -------------------------------------------------------------------- window

/* Minimise, maximise and close. The BrowserWindow is frameless,
   so they are ours to draw: at the sheet's top right, over whichever header
   is there. That header leaves them room (see [data-head-right] in
   styles.css). Native `title`s: the corner can sit over the preview. */
function useMaximized() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const apply = (s) => setMaximized(!!s?.maximized);
    window.conn.win.onState(apply);
    window.conn.win.state().then(apply).catch(() => {});
  }, []);
  return maximized;
}

const WINDOW_BUTTON = 'size-[28px] rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground [&_svg]:size-[15px]';
const win = (action) => () => window.conn.win.action(action);


function WindowControls() {
  const maximized = useMaximized();
  return (
    <div id="window-controls" data-drag className="absolute top-0 right-0 z-20 flex h-[38px] items-center gap-0.5 pr-2 pl-1">
      <Button variant="ghost" size="icon-xs" className={WINDOW_BUTTON} title="Minimize" onClick={win('minimize')}>
        <MinusIcon />
      </Button>
      <Button variant="ghost" size="icon-xs" className={WINDOW_BUTTON} title={maximized ? 'Restore' : 'Maximize'} onClick={win('maximize')}>
        {maximized ? <CopyIcon /> : <SquareIcon />}
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        className={`${WINDOW_BUTTON} hover:bg-destructive hover:text-white`}
        title="Close"
        onClick={win('close')}>
        <XIcon />
      </Button>
    </div>
  );
}

/* Frameless windows do not get the double-click-to-maximise the desktop gives
   every other window, so the drag regions offer it. */
const INTERACTIVE = 'button, a, input, textarea, select, [role="button"], [role="tab"], [role="menuitem"], [contenteditable="true"]';
function onDragDoubleClick(e) {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('[data-drag]') || t.closest(INTERACTIVE)) return;
  window.conn.win.action('maximize');
}

// A teammate's chat takes its colour for the brand: send button, focus rings.
function AgentRoot({ children }) {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  return <div id="agent-root" style={tintStyle(teammateById(teammatesState().active))}>{children}</div>;
}

export default function Shell() {
  const { railOpen, rightOpen } = useLayout();
  // There is nothing to go full width into until the right column is open.
  const full = layout.previewFull && rightOpen;

  const rail = usePanelRef();
  const agent = usePanelRef();
  const right = usePanelRef();
  // The chat collapses at full width, and its box floats over the column.
  const float = useComposerFloat(full);

  const holdPanelsToStore = () => {
    const panes = [
      [rail, layout.railOpen],
      [right, layout.rightOpen],
      [agent, !(layout.previewFull && layout.rightOpen)],
    ];
    for (const [{ current: panel }, open] of panes) {
      if (open && panel.isCollapsed()) panel.expand();
      else if (!open && !panel.isCollapsed()) panel.collapse();
    }
  };
  // isCollapsed throws "Group not found" while a panel group is still registering.
  const groupsRegistered = useRef(false);
  useLayoutEffect(() => {
    groupsRegistered.current = true;
    holdPanelsToStore();
  }, [railOpen, rightOpen, full]);
  // A floor change re-registers the groups, and they report layout changes
  // while half registered, so the hold waits for the next frame.
  const holdFrame = useRef(0);
  const settleFrame = useRef(0);
  const onLayoutChange = () => {
    if (groupsRegistered.current) {
      cancelAnimationFrame(holdFrame.current);
      holdFrame.current = requestAnimationFrame(holdPanelsToStore);
    }
    relayoutNow();
    // The hold above can put a panel back a frame later: the list dragged
    // past its floor collapses, and the store, which still says open, expands
    // it again. The measure just taken saw it collapsed, and the one the
    // expand asks for runs before its sizes reach the DOM, so the browser's
    // page stayed where the collapsed list left it, lying over the list.
    // Measure once more after that frame has painted.
    cancelAnimationFrame(settleFrame.current);
    settleFrame.current = requestAnimationFrame(() => {
      settleFrame.current = requestAnimationFrame(relayoutNow);
    });
  };

  const [paneFloor, setPaneFloor] = useState(() => paneFloorFor(sheetWidth()));
  useEffect(() => {
    const measure = () => {
      setLayout({ tooNarrowForRail: sheetWidth() < WIDE_ENOUGH_FOR_RAIL_BESIDE_COLUMN });
      setPaneFloor(paneFloorFor(sheetWidth()));
    };
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, []);

  // A panel that has just opened or closed has moved every other panel with it,
  // and the preview's bounds are read off the DOM. Measure after the paint the
  // change caused, not during it.
  useEffect(() => {
    const id = requestAnimationFrame(relayoutNow);
    return () => cancelAnimationFrame(id);
  }, [railOpen, rightOpen, full]);

  useEffect(() => watchPaneOverlays(), []);

  useEffect(() => {
    document.addEventListener('dblclick', onDragDoubleClick);
    return () => document.removeEventListener('dblclick', onDragDoubleClick);
  }, []);

  return (
    <>
      <div id="shell" className="flex min-h-0 flex-1">
      <SpacesRail />

      <div id="sheet" data-right={rightOpen || undefined}>
      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1" onLayoutChange={onLayoutChange}>
        <ResizablePanel id="rail" panelRef={rail} collapsible defaultSize={RAIL_DEFAULT} minSize={RAIL_FLOOR} maxSize={RAIL_MAX}>
            {/* The provider is here for the rail's context. The shortcut lives
                with the other chords, on the keyboard page. */}
            <SidebarProvider
              className="h-full min-h-0"
              open={railOpen}
              onOpenChange={(open) => setLayout({ railOpen: open })}>
              <Rail />
            </SidebarProvider>
        </ResizablePanel>
        {/* Same rule as the handle beside the right column: keep it in the
            tree so collapsing the rail does not remount the content group. */}
        <ResizableHandle className={railOpen ? undefined : 'pointer-events-none opacity-0'} />

        <ResizablePanel id="content" minSize={paneFloor + HANDLE + paneFloor}>
          <ResizablePanelGroup orientation="horizontal" onLayoutChange={onLayoutChange}>
            <ResizablePanel id="agent" panelRef={agent} collapsible minSize={paneFloor}>
              <section id="agent">
                <AgentRoot>
                  <ComposerFloat.Provider value={float}><App /></ComposerFloat.Provider>
                </AgentRoot>
                <Welcome />
              </section>
            </ResizablePanel>
            {/* Always mounted. Conditionally rendering the handle used to shift
                the right panel in this group's children and remount it, which
                threw away #terms and every xterm host hanging under it while
                app.js still thought those shells were alive. Collapse is what
                hides a pane; the handle just sits between two real panels. */}
            <ResizableHandle className={(full || !rightOpen) ? 'pointer-events-none opacity-0' : undefined} />
            <ResizablePanel id="right" panelRef={right} collapsible defaultSize="42" minSize={paneFloor}>
              <section id="right" data-full={full || undefined}>
                <TabStrip />
                <Launcher />
                <TeammatePanel />
                <BrowserView />
                <FilesView />
                <ComputerView />
                <ChangesView />
                <AgentsView />
                <CanvasView />
                <WorktreesView />
                <Terminals />
              </section>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
      </ResizablePanelGroup>
      <Onboarding />
      <WindowControls />
      </div>
      </div>

      {/* A teammate's computer, large, over the whole window. Mounted once,
          opened from the Profile's Computer card or the Computer tab. */}
      <ComputerViewer />

      {/* Nothing until it is asked for, and asked for from anywhere: it listens
          for its own chord rather than hanging off a button, so where it sits
          in the tree only decides that it is mounted once. */}
      <Palette />

      {/* Making and editing a teammate. Once, here, because the rail, the
          chat header and the peek's second rail all open it. */}
      <TeammateEditor />
      <RemoveTeammate />

      {/* Guided tours: the spotlight and the guide's bubble, portalled above
          every dialog, and the tour picker. */}
      <TourLayer />

      {/* Top right, under the window buttons. The component owns the corner,
          so a toast cannot be asked for somewhere else. */}
      <Toaster />
    </>
  );
}
