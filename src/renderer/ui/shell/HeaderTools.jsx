/* The small tools that used to sit in the title bar's toolbar and now live
   where they are about: the list's peek button and the chat header's activity
   pill, open-in-editor and side panel toggle; the preview's driver chip goes in
   the browser's own strip.

   Every button here says what it does with `title` rather than a Tooltip. The
   preview is a native view the window paints on top of this document, so a
   tooltip opening over the right column opens behind the page; a native tooltip
   is drawn by the desktop and lands on top. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  CheckIcon,
  CodeXmlIcon,
  CopyIcon,
  EllipsisIcon,
  FileDownIcon,
  FolderOpenIcon,
  GaugeIcon,
  MousePointer2Icon,
  PanelLeftIcon,
  PanelRightIcon,
  PencilIcon,
  RotateCwIcon,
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { SidebarProvider } from '@/components/ui/sidebar';
import { runCommand } from '../../app.js';
import { onProject, project } from '../../project.js';
import {
  chosenEditor,
  editors,
  getEditorsVersion,
  loadEditors,
  openEditor,
  subscribeEditors,
} from './editors-store';
import { getVersion, layout, subscribe } from './layout-store';
import { warmPane, syncPaneCover } from './pane-cover';
import Rail from './Rail';
import { activeKind, getTabsVersion, subscribeTabs } from './tabs-store';
import { formatChord, keyOf } from '@/lib/keys';
import { useSettings } from '../useSettings';

/* Shell.jsx has these too, but Shell imports App, which imports this. */
const useLayout = () => {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return layout;
};
function usePaneCover(open) {
  useEffect(() => {
    const id = requestAnimationFrame(() => syncPaneCover());
    return () => cancelAnimationFrame(id);
  }, [open]);
}

const ICON_BUTTON = 'size-[28px] rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-[16px]';

// ----------------------------------------------------------------- activity

/* What the agent last did in the preview, for a couple of seconds. It is a
   statement of fact rather than something to click, so it fades rather than
   sitting there. */
export function Activity() {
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
      className="max-w-[38ch] -translate-y-0.5 truncate rounded-full font-mono text-[11px] font-normal opacity-0 transition-[opacity,transform] duration-(--dur-base) data-[live]:translate-y-0 data-[live]:opacity-100">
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
export function Driver({ tab }) {
  const [holder, setHolder] = useState(null);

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
      <span className="size-1.5 shrink-0 rounded-full bg-working motion-safe:animate-pulse" />
      <span className="truncate">{holder.label} is driving</span>
    </Button>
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
export function OpenIn({ folder = project }) {
  // project.js tells its listeners when the folder changes.
  const [, bump] = useState(0);
  useEffect(() => onProject(() => bump((n) => n + 1)), []);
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

/* The chat's own `…`, right after its title: what you do to this chat now and
   then (rename, export, copy the last reply) and the folder tools that used to
   be icons of their own (session details, open in an editor). The header keeps
   only the list's button and the side panel's. */
export function ChatMenu({ empty = false, busy = false, exporting = false, onExport, folder = project }) {
  const [, bump] = useState(0);
  useEffect(() => onProject(() => bump((n) => n + 1)), []);
  const list = useEditors().list;
  const [open, setOpen] = useState(false);
  usePaneCover(open);
  const pick = chosenEditor();
  const canRename = !empty && !!window.connRail?.renameActive;
  const editorsHere = list.length > 0 && !!folder.chosen;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          data-slot="chat-menu"
          title="More for this chat"
          aria-label="More for this chat"
          className="size-7 shrink-0 rounded-lg text-fg-3 hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg [&_svg]:size-4">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        {canRename && (
          <DropdownMenuItem onSelect={() => window.connRail.renameActive()}>
            <PencilIcon />
            Rename
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={empty || busy || exporting} title="Export this chat as Markdown" onSelect={onExport}>
          <FileDownIcon />
          Export chat
        </DropdownMenuItem>
        <DropdownMenuItem disabled={empty} onSelect={() => runCommand('copyLastReply')}>
          <CopyIcon />
          Copy last reply
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => runCommand('session')}>
          <GaugeIcon />
          Session details
        </DropdownMenuItem>
        {editorsHere && pick && (
          <DropdownMenuItem title={pick.bin} onSelect={() => openEditor(pick.id)}>
            {pick.icon ? <img src={pick.icon} alt="" className="size-4 rounded-xs" /> : <CodeXmlIcon />}
            Open in {pick.name}
          </DropdownMenuItem>
        )}
        {folder.chosen && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FolderOpenIcon />
              {editorsHere ? 'Open folder in' : 'Folder'}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-60">
              {editorsHere && (
                <>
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
                </>
              )}
              <DropdownMenuItem onSelect={() => window.conn.files.openExternal('')}>
                <FolderOpenIcon />
                Show in file manager
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigator.clipboard.writeText(folder.dir)}>
                <CopyIcon />
                Copy folder path
              </DropdownMenuItem>
              {editorsHere && (
                <DropdownMenuItem className="text-muted-foreground text-xs" onSelect={() => loadEditors({ fresh: true })}>
                  <RotateCwIcon />
                  Refresh editor list
                </DropdownMenuItem>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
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

// Where the docked list would be: the sheet's left edge, top to bottom.
const RAIL_SLOT = {
  current: {
    getBoundingClientRect() {
      const r = document.querySelector('#sheet')?.getBoundingClientRect();
      if (!r) return new DOMRect(0, 0, 0, innerHeight);
      // Below the header row, so the peek never covers the button that
      // docks it: a click there must always reach the button.
      const b = document.querySelector('[data-rail-button]')?.getBoundingClientRect();
      const top = b ? Math.max(r.top, b.bottom + 4) : r.top;
      return new DOMRect(r.left, top, 0, r.bottom - top);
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
        data-rail-button
        onClick={() => { cancel(); setPeek(false); runCommand('rail'); }}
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
        className="h-(--radix-popover-trigger-height) w-[280px] overflow-hidden rounded-none rounded-r-lg border-l-0 p-0 shadow-lg"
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

/* Opens and shuts the side panel. Shut, it comes back on the tab it had, or,
   when the chat has never opened one, the teammate's Profile in a teammate's
   chat and a preview elsewhere. */
export function PanelToggle() {
  const { rightOpen } = useLayout();
  const title = rightOpen ? 'Hide the side panel' : 'Show the side panel';
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={ICON_BUTTON}
      title={title}
      aria-label={title}
      aria-pressed={rightOpen}
      data-tour="side-panel-toggle"
      onClick={() => runCommand('sidePanel')}>
      <PanelRightIcon />
    </Button>
  );
}

/* Opens the Session tab beside the chat, or puts the column away when that
   tab is the one showing, as the other column buttons do. */
export function SessionToggle() {
  const { rightOpen } = useLayout();
  useSyncExternalStore(subscribeTabs, getTabsVersion, getTabsVersion);
  useSyncExternalStore(onProject, () => project.focused, () => project.focused);
  const on = rightOpen && activeKind(project.focused || project.dir) === 'session';
  const title = on ? 'Hide session details' : 'Session details';
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={ICON_BUTTON}
      title={title}
      aria-label={title}
      aria-pressed={on}
      data-slot="session-toggle"
      onClick={() => runCommand('session')}>
      <GaugeIcon />
    </Button>
  );
}
