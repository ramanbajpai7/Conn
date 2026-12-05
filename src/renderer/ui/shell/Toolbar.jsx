/* The app's own controls, hosted in the title bar: what the agent last did in
   the preview, who is driving it, the views the right column can show, and
   the theme switch.

   Every button here says what it does with `title` rather than a Tooltip. The
   preview is a native view the window paints on top of this document, so a
   tooltip opening over the right column opens behind the page; a native tooltip
   is drawn by the desktop and lands on top. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  CheckIcon,
  CodeXmlIcon,
  CopyIcon,
  FolderOpenIcon,
  MoonIcon,
  MousePointer2Icon,
  PanelLeftIcon,
  RotateCwIcon,
  SunIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { SidebarProvider } from '@/components/ui/sidebar';
import { useTheme } from '@/hooks/use-theme';
import { runCommand, toggleTheme } from '../../app.js';
import { onProject, project } from '../../project.js';
import {
  chosenEditor,
  editors,
  getEditorsVersion,
  loadEditors,
  openEditor,
  subscribeEditors,
} from './editors-store';
import { layout } from './layout-store';
import { warmPane } from './pane-cover';
import Rail from './Rail';
import { useFocusedDir, useKinds, useLayout, usePaneCover, VIEW_KINDS } from './Shell';
import { activeTab, getTabsVersion, subscribeTabs } from './tabs-store';
import { formatChord, keyOf } from '@/lib/keys';
import { useSettings } from '../useSettings';

const ICON_BUTTON = 'size-[28px] rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-[16px]';

// -------------------------------------------------------------------- theme

function ThemeButton() {
  const { pref, resolved } = useTheme();
  const title = pref === 'system'
    ? `Following the system (${resolved}). Click to pin the other one`
    : resolved === 'dark' ? 'Switch to light' : 'Switch to dark';

  return (
    <Button variant="ghost" size="icon-xs" className={ICON_BUTTON} title={title} onClick={toggleTheme}>
      {resolved === 'dark' ? <MoonIcon /> : <SunIcon />}
    </Button>
  );
}

// ----------------------------------------------------------------- activity

/* What the agent last did in the preview, for a couple of seconds. It is a
   statement of fact rather than something to click, so it fades rather than
   sitting there. */
function Activity() {
  const [text, setText] = useState('');

  useEffect(() => {
    let timer;
    const off = window.conn.agent.onActivity(({ tool, args }) => {
      const detail = args?.url || args?.target || args?.ref || args?.selector || args?.key || args?.text || '';
      setText(`${tool}${detail ? ` ${String(detail).slice(0, 40)}` : ''}`);
      clearTimeout(timer);
      timer = setTimeout(() => setText(''), 1800);
    });
    return () => { off?.(); clearTimeout(timer); };
  }, []);

  return (
    <Badge
      variant="secondary"
      data-live={text ? '' : undefined}
      title="What the agent last did in the preview"
      className="max-w-[38ch] -translate-y-0.5 truncate rounded-full font-mono text-[11px] font-normal opacity-0 transition-[opacity,transform] duration-200 data-[live]:translate-y-0 data-[live]:opacity-100">
      {text}
    </Badge>
  );
}

// ------------------------------------------------------------------- driver

/* One page, several agents that want it. The chip says who has it so a page
   changing under you is explained rather than mysterious, and clicking takes
   the page back: the next agent to ask waits for you instead.

   A lease guards one page and a folder can have several previews open, so this
   speaks for the tab in the box and for nothing else. Two agents driving two
   previews in the same folder is an ordinary thing now, and the one you cannot
   see is not your problem. With the tree or the diff in front there is no page
   to take back, so there is nothing to say.

   Once you have taken the page, from here or from the overlay over it, it is
   yours until you hand it back, and the chip is how you do that. */
function Driver() {
  const [holder, setHolder] = useState(null);
  useSyncExternalStore(subscribeTabs, getTabsVersion, getTabsVersion);
  const dir = useFocusedDir();
  const shown = activeTab(dir);
  const tab = shown?.kind === 'browser' ? shown.id : null;

  useEffect(() => {
    setHolder(null);
    if (!tab) return undefined;
    const apply = (msg) => {
      if (msg?.tab && msg.tab !== tab) return;
      const h = msg?.holder;
      const quiet = !h || String(h.id).startsWith('main:');
      setHolder(quiet ? null : h);
    };
    const off = window.conn.browser.onDriver?.(apply);
    window.conn.browser.driver?.(tab).then(apply).catch(() => {});
    return () => off?.();
  }, [tab]);

  if (!holder) return null;

  if (holder.id === 'human') {
    return (
      <Button
        variant="outline"
        size="sm"
        title="Agents are refused this page until you hand it back."
        className="h-auto rounded-full px-[9px] py-[3px] text-[11px] font-normal"
        onClick={() => { window.conn.browser.handBack?.(tab); setHolder(null); }}>
        <MousePointer2Icon className="size-3" />
        You have control · Hand back
      </Button>
    );
  }

  return (
    <Button
      variant="outline"
      size="sm"
      title="This agent is driving the preview. Click to take it back."
      className="h-auto max-w-[30ch] rounded-full border-ring/30 px-[9px] py-[3px] font-mono text-[11px] font-normal"
      onClick={() => { window.conn.browser.seize?.(tab); setHolder(null); }}>
      <span className="size-1.5 shrink-0 rounded-full bg-[hsl(var(--success))] motion-safe:animate-pulse" />
      <span className="truncate">{holder.label} is driving</span>
    </Button>
  );
}

// --------------------------------------------------------------- the views

/* The preview, the files, the changes and the terminal. These were a toggle
   group while the column held one view at a time: the pressed button was the
   answer to what am I looking at, and pressing it again put the column away.

   The column is a strip of tabs now and there is no single answer. A folder can
   have three previews, two shells and a diff, so a pressed Browser would be a
   fraction true, and nothing here can say which tab is in front as well as the
   strip itself says it. They are plain buttons that each open a tab, and the
   strip is left to do the reporting. Icons only: the title says the rest,
   shortcut included.

   They stay in the toolbar rather than moving into the strip's plus, because
   the strip is not on screen when the column is shut. */
function ViewStrip() {
  const { changesCount } = useLayout();
  const { settings } = useSettings();
  const kinds = useKinds();

  return (
    <div className="flex items-center gap-0.5">
      {kinds.map((kind) => {
        const { icon: Icon, command, bind, title: name } = VIEW_KINDS[kind];
        const shortcut = bind ? formatChord(keyOf(settings?.keybindings, bind)) : '';
        const title = shortcut ? `${name} (${shortcut})` : name;
        return (
          <Button
            key={kind}
            variant="ghost"
            size="icon-xs"
            className={`${ICON_BUTTON} relative`}
            title={title}
            aria-label={title}
            onClick={() => runCommand(command)}>
            <Icon />
            {/* A glance at the count says whether the agent has been writing. It
                is only there once the view has read the folder at least once, so
                a window that never opens this tab never runs git. */}
            {kind === 'changes' && changesCount > 0 && (
              <span className="-top-0.5 -right-0.5 absolute min-w-3.5 rounded-full bg-primary px-1 text-[9px] text-primary-foreground leading-3.5 tabular-nums">
                {changesCount}
              </span>
            )}
          </Button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ open in

function useEditors() {
  useSyncExternalStore(subscribeEditors, getEditorsVersion, getEditorsVersion);
  useEffect(() => { loadEditors(); }, []);
  return editors;
}

/* Nothing installed and no folder open are different reasons to be quiet, and
   both end with the button not being there. Once an editor is picked the button
   wears that editor's own icon, which says what it does better than any label
   would fit. */
function OpenIn({ folder }) {
  const list = useEditors().list;
  const [open, setOpen] = useState(false);
  const pick = chosenEditor();
  usePaneCover(open);

  if (!list.length || !folder.chosen) return null;

  const title = pick
    ? `Open this folder in ${pick.name} (right-click for the others)`
    : 'Open this folder in an editor';

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/* A left click on a button that has never been used has nothing to open,
          so it asks. After that it just opens, the way the tab it sits next to
          does. */}
      <DropdownMenuTrigger asChild>
        <Button
            variant="ghost"
            size="icon-xs"
            className={ICON_BUTTON}
            title={title}
            onClick={(e) => {
              if (!pick || e.altKey) return;
              e.preventDefault();
              openEditor(pick.id);
            }}
            onContextMenu={(e) => { e.preventDefault(); setOpen(true); }}>
          {pick?.icon ? <img src={pick.icon} alt="" className="size-4 rounded-xs" /> : <CodeXmlIcon />}
        </Button>
      </DropdownMenuTrigger>
      {/* The default comes first and says so: it is what a plain click on the
          button opens. The install path is for whoever needs to tell two copies
          apart, so it is a tooltip rather than text on every row. */}
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="truncate font-normal text-muted-foreground text-xs">
          Open <span className="font-medium text-foreground">{folder.name}</span> in
        </DropdownMenuLabel>
        <DropdownMenuGroup>
          {[...list].sort((a, b) => (b.id === pick?.id) - (a.id === pick?.id)).map((e) => (
            <DropdownMenuItem key={e.id} title={e.bin} onSelect={() => openEditor(e.id)}>
              {e.icon ? <img src={e.icon} alt="" className="size-4 rounded-xs" /> : <CodeXmlIcon />}
              <span className="truncate">{e.name}</span>
              {e.id === pick?.id && (
                <span className="ml-auto flex items-center gap-1 text-muted-foreground text-xs">
                  <CheckIcon className="size-3.5" /> Default
                </span>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => window.conn.files.openExternal('')}>
            <FolderOpenIcon />
            Show in file manager
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigator.clipboard.writeText(folder.dir)}>
            <CopyIcon />
            Copy folder path
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-muted-foreground text-xs" onSelect={() => loadEditors({ fresh: true })}>
          <RotateCwIcon />
          Refresh editor list
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// -------------------------------------------------------------------- strip

/* With the rail put away, resting on its button floats the rail over the
   layout, so a chat in another folder is a hover away and nothing moves to make
   room. The click still docks it.

   The rail's menus and dialogs portal out of the panel, so the pointer is
   checked against where it is rather than which element it is over: a menu
   that opens over the panel takes the panel's pointer events away, and React
   counts a dialog as inside the panel, so leaving through one fires no leave,
   while it is up or after it goes. */
const PEEK_OPEN_MS = 150;
const PEEK_CLOSE_MS = 250;
const NESTED = '[data-state="open"]:is([data-slot$="menu-content"], [data-slot="dialog-content"])';

const TABBABLE = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const within = (el, { x, y }) => {
  const r = el?.getBoundingClientRect();
  return !!r && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
};

// Where the docked rail would be: the left edge, from under the title bar down
// to the status bar.
const RAIL_SLOT = {
  current: {
    getBoundingClientRect() {
      const top = document.querySelector('#titlebar')?.getBoundingClientRect().bottom ?? 0;
      const bottom = document.querySelector('#status')?.getBoundingClientRect().top ?? innerHeight;
      return new DOMRect(0, top, 0, bottom - top);
    },
  },
};

export function SidebarButton() {
  const { settings } = useSettings();
  const { railOpen } = useLayout();
  const chord = formatChord(keyOf(settings?.keybindings, 'rail'));
  const [peek, setPeek] = useState(false);
  const button = useRef(null);
  const panel = useRef(null);
  const pointer = useRef({ x: -1, y: -1 });
  const timer = useRef(0);
  // Focus handed back to the button by a keyboard close, which must not read
  // as Tab arriving and open the peek again.
  const quiet = useRef(false);
  const backToButton = useRef(false);

  // Docking hides the peek on the spot, and undocking must not bring it back.
  useEffect(() => {
    setPeek(false);
  }, [railOpen]);

  const later = (fn, ms) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = 0;
      fn();
    }, ms);
  };
  const cancel = () => {
    clearTimeout(timer.current);
    timer.current = 0;
  };

  // Off both the button and the panel starts the grace, and back on ends it.
  useEffect(() => {
    if (railOpen) return;
    const track = (e) => {
      // Out of the window, or onto the native page view, is off both.
      pointer.current = e.type === 'pointerout' ? { x: -1, y: -1 } : { x: e.clientX, y: e.clientY };
      if (!peek) return;
      if (within(button.current, pointer.current) || within(panel.current, pointer.current)) cancel();
      else if (!timer.current) close();
    };
    const gone = (e) => !e.relatedTarget && track(e);
    document.addEventListener('pointermove', track, true);
    document.addEventListener('pointerout', gone, true);
    return () => {
      document.removeEventListener('pointermove', track, true);
      document.removeEventListener('pointerout', gone, true);
      cancel();
    };
  }, [railOpen, peek]);

  const open = (e) => {
    if (layout.railOpen) return;
    pointer.current = { x: e.clientX, y: e.clientY };
    // The page under a full-width preview has to be photographed before the
    // panel can cover it, and the open delay is time to do that in.
    if (document.querySelector('#paneslot')?.offsetWidth) warmPane();
    later(() => within(button.current, pointer.current) && setPeek(true), PEEK_OPEN_MS);
  };

  // A menu or dialog the rail opened, or focus a keyboard put in it, holds the
  // peek until it lets go, then the pointer decides.
  const close = () => later(function settle() {
    if (within(button.current, pointer.current) || within(panel.current, pointer.current)) return;
    const keyed = panel.current?.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
    if (keyed || document.querySelector(NESTED)) return later(settle, PEEK_CLOSE_MS);
    setPeek(false);
  }, PEEK_CLOSE_MS);

  return (
    <Popover open={peek && !railOpen} onOpenChange={setPeek}>
      <PopoverAnchor virtualRef={RAIL_SLOT} />
      <Button
        ref={button}
        variant="ghost"
        size="icon-xs"
        className={ICON_BUTTON}
        title={chord ? `Sessions (${chord})` : 'Sessions'}
        onClick={() => runCommand('rail')}
        onPointerEnter={open}
        // Off the timer, not in the focus event: a peek mounted inside it
        // hears that same focus as one outside it, and closes.
        onFocus={(e) => {
          if (quiet.current) { quiet.current = false; return; }
          if (!railOpen && e.currentTarget.matches(':focus-visible')) later(() => setPeek(true), PEEK_OPEN_MS);
        }}
        onBlur={close}
        onKeyDown={(e) => {
          if (e.key !== 'Tab' || e.shiftKey || !peek) return;
          e.preventDefault();
          panel.current?.querySelector('button, a, input')?.focus();
        }}>
        <PanelLeftIcon />
      </Button>
      <PopoverContent
        ref={panel}
        side="right"
        align="start"
        sideOffset={0}
        avoidCollisions={false}
        className="h-(--radix-popover-trigger-height) w-[262px] overflow-hidden rounded-none rounded-r-lg border-l-0 p-0 shadow-lg"
        // Hovering must not take the keyboard from the composer.
        onOpenAutoFocus={(e) => e.preventDefault()}
        // A keyboard that leaves gets the button back, so the next Tab moves on
        // past it. Anything else keeps focus where the app put it.
        // A peek opened by hover over a composer you are typing in leaves the
        // keyboard there.
        onEscapeKeyDown={() => {
          const at = document.activeElement;
          backToButton.current = !at || at === document.body || !!panel.current?.contains(at);
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (!backToButton.current) return;
          backToButton.current = false;
          quiet.current = document.activeElement !== button.current;
          button.current?.focus();
        }}
        // Tab off either end leaves the peek instead of wrapping inside it. The
        // button takes focus first and the Tab carries on from there, so it
        // lands on what follows the button, or Shift+Tab on what precedes it.
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const stops = [...panel.current.querySelectorAll(TABBABLE)].filter((el) => el.checkVisibility());
          const edge = e.shiftKey ? stops[0] : stops.at(-1);
          if (document.activeElement !== edge) return;
          quiet.current = document.activeElement !== button.current;
          button.current?.focus();
          setPeek(false);
        }}
        // Picking a chat is what the peek was for.
        onClick={(e) => e.target.closest?.('[data-activity]') && setPeek(false)}>
        <SidebarProvider className="h-full min-h-0">
          <Rail />
        </SidebarProvider>
      </PopoverContent>
    </Popover>
  );
}

export function ToolbarActions() {
  const [, bump] = useState(0);
  useEffect(() => onProject(() => bump((n) => n + 1)), []);

  return (
    <div className="flex shrink-0 items-center gap-1.5 pr-2">
      <Activity />
      <Driver />
      {/* The app's own controls, gathered on one pill like the cards below. */}
      <div className="flex items-center gap-0.5 rounded-full border bg-card p-0.5 shadow-xs">
        <ViewStrip />
        <Separator orientation="vertical" className="mx-0.5 !h-4" />
        <OpenIn folder={project} />
        <ThemeButton />
      </div>
    </div>
  );
}
