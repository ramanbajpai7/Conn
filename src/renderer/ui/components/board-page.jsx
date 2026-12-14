/* The Board: every agent at once, sorted by what it wants from you, and the
   place to act on them.

   It takes the chat's place, with the rail left where it is, because the rail
   is how you get back to one folder and the Board is how you see all of them.
   Four lanes, decided in lib/board: Needs you, Working, Done and Recent. A card
   here opens its chat in a sheet beside the lanes, the real chat, so you can
   read and reply without leaving. A card in another window asks that window to
   open it. A Claude Code session running outside Conn opens a read-only sheet
   with what the CLI says about it. A card can be put away, stopped or hidden
   from the lane it is in. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CheckIcon, CircleAlertIcon, CopyIcon, EyeOffIcon, FolderIcon, GitForkIcon, LayoutDashboardIcon, LoaderCircleIcon, Maximize2Icon, PlusIcon,
  RefreshCwIcon, RepeatIcon, SquareIcon, SquareTerminalIcon, Trash2Icon, WorkflowIcon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { PAGE_COLUMN, PageHead, PageTop } from '@/components/page';
import { ProviderTile, TeammateAvatar } from '@/components/teammate-avatar';
import { stripAnsi } from '@/lib/ansi';
import { canRemove, canStop, findSelected, LANES, lineOf, placeOf, RECENT_SHOWN } from '@/lib/board';
import { cn } from '@/lib/utils';
import { runCommand, zoomLevel } from '../../app.js';
import { getRailVersion, relative, subscribeRail } from '../shell/rail-store';
import {
  boardState, canPutAway, clearSelection, getBoardVersion, hideCard, lanesNow, logsOf, openAsChat, putAway, refreshBoard, selectCard,
  setPage, removeOutside, stopOutside, subscribeBoard,
} from '../shell/board-store';
import { toast } from '../shell/toast';
import { getTeammatesVersion, providerLabel, subscribeTeammates, teammateById } from '../shell/teammates-store';

const closeBoard = () => setPage(null);

/* What a page in the chat's place shares: toasts land below its header
   rather than on its buttons, unless it places them itself (null), and Escape
   is the page's unless focus is in a field, a dialog or a menu, which have
   their own. */
export function usePageEscape(onEscape, toastTop = '84px') {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!toastTop) return undefined;
    const root = document.documentElement.style;
    root.setProperty('--toast-top', toastTop);
    return () => root.removeProperty('--toast-top');
  }, [toastTop]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/* Toasts on the Board go to the bottom right of the lanes, left of the sheet
   when one is open. At the top right they sat on the right lane's first card
   or the sheet's header, and an update toast stays until it is answered. */
function useToastsInCorner(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    const root = document.documentElement;
    const place = () => {
      const r = el.getBoundingClientRect();
      root.style.setProperty('--toast-page-right', `${window.innerWidth - r.right + 12}px`);
      root.style.setProperty('--toast-bottom', `${window.innerHeight - r.bottom + 12}px`);
    };
    place();
    root.dataset.toastCorner = 'bottom-right';
    // The sheet opening, closing or being dragged resizes the lanes.
    const resized = new ResizeObserver(place);
    resized.observe(el);
    window.addEventListener('resize', place);
    return () => {
      resized.disconnect();
      window.removeEventListener('resize', place);
      delete root.dataset.toastCorner;
      root.style.removeProperty('--toast-page-right');
      root.style.removeProperty('--toast-bottom');
    };
  }, [ref]);
}

const attachOf = (card) => (card?.kind === 'background' && card.short ? `claude attach ${card.short}` : null);

function copyAttach(card) {
  const attach = attachOf(card);
  navigator.clipboard?.writeText(attach);
  toast('Copied', `${attach} opens it in a terminal.`);
}

// What a card's own buttons do, each with a toast that can take it back
// where it can be taken back.
async function putCardAway(card) {
  const res = await putAway(card);
  if (res.error) return toast('Could not put that chat away', res.error);
  return toast(`Put away ${card.title}`, 'It is in its folder\'s completed list in the rail.', [{ label: 'Undo', run: res.undo }]);
}

async function stopCard(card) {
  const res = await stopOutside(card);
  if (res?.error) return toast('Could not stop that session', res.error);
  return toast(`Stopped ${card.title}`, `Its conversation is kept. ${attachOf(card)} picks it up again.`);
}

async function removeCard(card) {
  const res = await removeOutside(card);
  if (res?.error) return toast('Could not remove that session', res.error);
  return toast(`Removed ${card.title}`, 'Its conversation is kept: claude --resume lists it.');
}

function hideOutside(card) {
  const res = hideCard(card);
  toast(`Hid ${card.title}`, 'It comes back if its state changes.', [{ label: 'Undo', run: res.undo }]);
}
const DOT = {
  needs: 'bg-needs',
  working: 'bg-working',
  done: 'bg-fg-3',
  recent: 'bg-line-2',
};

function Chip({ className, children, ...rest }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-0 max-w-full items-center gap-1 rounded-full border border-line bg-raised px-[7px] text-[11.5px] text-fg-2 [&_svg]:size-3 [&_svg]:shrink-0',
        className,
      )}
      {...rest}>
      {children}
    </span>
  );
}

function Where({ card }) {
  if (card.where === 'peer') return <Chip>other window</Chip>;
  if (card.where !== 'outside') return null;
  return (
    <Chip>
      <SquareTerminalIcon />
      {card.kind === 'background' ? 'background' : 'terminal'}
    </Chip>
  );
}

// Whose card it is: the teammate's face, or the agent's logo on its tile.
function Who({ card }) {
  const teammate = card.teammate ? teammateById(card.teammate) : null;
  if (teammate) {
    return (
      <>
        <TeammateAvatar teammate={teammate} size={20} />
        <span className="min-w-0 truncate">{teammate.name}</span>
      </>
    );
  }
  return (
    <>
      <ProviderTile provider={card.provider} size={20} />
      <span className="min-w-0 truncate">{card.where === 'outside' ? 'Claude Code' : providerLabel(card.provider)}</span>
    </>
  );
}

// The room a card's time keeps on its first line for its buttons, one
// icon-xs button each, so on hover they take the time's place and no more.
const SLOT = ['', 'min-w-6', 'min-w-12', 'min-w-18'];

function Card({ card, lane, selected }) {
  const place = placeOf(card.project);
  const line = lineOf(card) || (card.failed ? 'Failed' : '');
  const outside = card.where === 'outside';
  const attach = outside ? attachOf(card) : null;
  const actions = [
    canPutAway(card) && { label: 'Put away', icon: CheckIcon, run: () => putCardAway(card), title: 'Mark it completed: it moves to its folder\'s completed list in the rail' },
    canStop(card) && { label: 'Stop session', icon: SquareIcon, run: () => stopCard(card), title: 'claude stop: the session ends, its conversation is kept' },
    canRemove(card) && { label: 'Remove from Claude Code', icon: Trash2Icon, run: () => removeCard(card), title: 'claude rm: off the list for good, for a session that has stopped answering. Its conversation is kept' },
    outside && { label: 'Hide', icon: EyeOffIcon, run: () => hideOutside(card), title: 'Hide it until its state changes' },
  ].filter(Boolean);

  const open = async () => {
    const res = await selectCard(card);
    if (res?.error) toast('Could not open that chat', res.error);
  };

  // The card's buttons sit beside it rather than inside it, so a click on one
  // is never also a click on the card, and Tab reaches them after it. They
  // are drawn over the time's slot, which hides while they show: on hover, or
  // with the keyboard on the card. A card clicked keeps focus, and that alone
  // does not take its time away.
  return (
    <div className="group/card relative min-w-0">
      <button
        type="button"
        data-slot="board-card"
        data-lane={lane}
        data-where={card.where}
        data-provider={card.provider || undefined}
        data-selected={selected || undefined}
        aria-label={card.title}
        aria-current={selected || undefined}
        title={card.where === 'peer' ? `Open ${card.title} in its window` : outside ? 'Show what Claude Code says about it' : `Open ${card.title} beside the board`}
        onClick={open}
        className={cn(
          'flex w-full min-w-0 flex-col gap-2 overflow-hidden rounded-[10px] border border-line bg-sheet p-3 text-left transition-colors',
          'hover:border-line-2 hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          lane === 'needs' && 'border-needs/40',
          selected && 'border-fg-3 bg-hover',
        )}>
        <span className="flex w-full min-w-0 items-center gap-2 text-[12.5px] text-fg-2">
          <Who card={card} />
          <span className="flex-1" />
          {(card.at > 0 || actions.length > 0) && (
            <span
              data-slot="board-card-time"
              className={cn(
                'shrink-0 text-right text-[11.5px] text-fg-3 tabular-nums',
                SLOT[actions.length],
                actions.length > 0 && 'group-hover/card:invisible group-has-[:focus-visible]/card:invisible',
              )}>
              {card.at > 0 && relative(card.at)}
            </span>
          )}
        </span>
        <span data-slot="board-card-title" className="line-clamp-2 break-words font-medium text-[13.5px] leading-[1.4] text-foreground">{card.title}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Chip title={card.project}>
            <FolderIcon />
            <span className="truncate">{place.name}</span>
          </Chip>
          {place.worktree && (
            <Chip title={`Worktree ${place.worktree}`}>
              <GitForkIcon />
              <span className="truncate">{place.worktree}</span>
            </Chip>
          )}
          <Where card={card} />
          {card.routine && (
            <Chip data-slot="board-routine">
              <RepeatIcon />
              <span className="truncate">Routine</span>
            </Chip>
          )}
          {card.pipeline?.name && card.title !== `${card.pipeline.name} · ${card.pipeline.stage}` && (
            <Chip data-slot="board-pipeline">
              <WorkflowIcon />
              <span className="truncate">{card.pipeline.name} · {card.pipeline.stage}</span>
            </Chip>
          )}
          {line && (
            <Chip
              title={line}
              className={cn(
                card.failed ? 'border-failed/40 text-failed' : lane === 'needs' ? 'border-needs/40 text-needs' : lane === 'working' && 'border-working/40 text-working',
              )}>
              {lane === 'working' ? <LoaderCircleIcon className="animate-spin" /> : (lane === 'needs' || card.failed) && <CircleAlertIcon />}
              <span className="truncate">{line}</span>
            </Chip>
          )}
        </span>
        {attach && <span className="truncate font-mono text-[11px] text-fg-3">{attach}</span>}
      </button>
      {actions.length > 0 && (
        <span
          data-slot="board-card-actions"
          className="absolute top-2.5 right-2.5 flex opacity-0 transition-opacity group-hover/card:opacity-100 group-has-[:focus-visible]/card:opacity-100">
          {actions.map((a) => (
            <Button
              key={a.label}
              variant="ghost"
              size="icon-xs"
              data-action={a.label}
              aria-label={`${a.label}: ${card.title}`}
              title={a.title}
              className="text-foreground/80 hover:text-foreground"
              onClick={a.run}>
              <a.icon className="size-3.5" />
            </Button>
          ))}
        </span>
      )}
    </div>
  );
}

// The sheet's own width, dragged from its left edge and kept for next time.
const SHEET_KEY = 'conn.board.sheet.width';
const SHEET_MIN = 360;
// What the lanes keep beside the sheet, however far it is dragged.
const LANES_KEEP = 280;

function Sheet({ label, children }) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(SHEET_KEY)) || 520);
  const box = useRef(null);

  // The same drag as the agent peek: captured on the handle, read in screen
  // coordinates, which ignore the shell's zoom, so it is divided back in, and
  // stored without the panel's own zoom.
  const drag = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const el = box.current;
    const zoom = parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).zoom) || 1;
    const from = el.getBoundingClientRect().width;
    const most = el.parentElement.getBoundingClientRect().width - LANES_KEEP * zoom;
    const x = e.screenX;
    let next = width;
    const move = (ev) => {
      next = Math.round(Math.max(SHEET_MIN * zoom, Math.min(most, from + (x - ev.screenX) / zoomLevel())) / zoom);
      setWidth(next);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      localStorage.setItem(SHEET_KEY, String(next));
    };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  return (
    <aside
      ref={box}
      data-slot="board-sheet"
      aria-label={label}
      style={{ width }}
      className="relative flex min-h-0 max-w-[calc(100%-280px)] min-w-[360px] flex-none flex-col border-line border-t border-l bg-sheet">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize"
        title="Drag to resize"
        onPointerDown={drag}
        className="absolute inset-y-0 -left-1 z-20 w-2 cursor-ew-resize touch-none hover:bg-border/60" />
      {children}
    </aside>
  );
}

function SheetHead({ title, place, children }) {
  return (
    <div data-slot="board-sheet-head" className="flex h-[38px] flex-none items-center gap-2 border-b border-border/60 px-3 text-sm">
      <span className="min-w-0 truncate font-medium" title={title}>{title}</span>
      {place && <span className="min-w-0 shrink truncate text-[12px] text-muted-foreground">{place}</span>}
      <span className="ml-auto" />
      {children}
      <Button variant="ghost" size="icon-xs" aria-label="Close the sheet" title="Close (Esc)" onClick={clearSelection}>
        <XIcon />
      </Button>
    </div>
  );
}

const placeLabel = (dir) => {
  const p = placeOf(dir);
  return p.worktree ? `${p.name} · ${p.worktree}` : p.name;
};

// The sheet's header over a chat here. The chat under it is App's own.
export function ChatSheetHead({ title, project, children }) {
  return (
    <SheetHead title={title} place={project ? placeLabel(project) : null}>
      {children}
      <Button variant="ghost" size="xs" title="Close the Board and keep this chat on screen" onClick={openAsChat}>
        <Maximize2Icon />
        Open as chat
      </Button>
    </SheetHead>
  );
}

// A Claude Code session outside Conn: what the CLI says, read only, and the
// few things that can be done about it from here.
function OutsideSheet({ card, selected }) {
  const shown = card || { session: selected.session, short: selected.short, title: 'Claude Code session', kind: selected.short ? 'background' : 'interactive' };
  const background = shown.kind === 'background' && !!shown.short;
  const [logs, setLogs] = useState(null);
  const short = shown.short;
  const load = useCallback(async () => {
    if (!background) return;
    setLogs({ loading: true });
    setLogs(await logsOf({ short }));
  }, [background, short]);
  useEffect(() => { load(); }, [load]);

  const started = shown.at > 0 ? new Date(shown.at) : null;
  const rows = [
    ['Kind', shown.kind === 'background' ? 'Background session' : 'Terminal session'],
    ['Session', <span className="font-mono">{shown.session}</span>],
    shown.short && ['Id', <span className="font-mono">{shown.short}</span>],
    shown.project && ['Folder', <span className="break-all">{shown.project}</span>],
    ['Started', started ? `${started.toLocaleString()} (${relative(shown.at)})` : 'It does not say'],
    ['State', card ? shown.state || 'It does not say' : 'Not listed by claude any more'],
  ].filter(Boolean);

  return (
    <>
      <SheetHead title={shown.title} place={shown.project ? placeLabel(shown.project) : null} />
      <div data-slot="outside-sheet" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-[12px]">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd data-field={k}>{v}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-1.5">
          {background && (
            <Button variant="outline" size="xs" data-action="copy" onClick={() => copyAttach(shown)}>
              <CopyIcon />
              Copy {attachOf(shown)}
            </Button>
          )}
          {card && canStop(card) && (
            <Button variant="outline" size="xs" data-action="stop" onClick={() => stopCard(card)}>
              <SquareIcon />
              Stop session
            </Button>
          )}
          {card && canRemove(card) && (
            <Button variant="outline" size="xs" data-action="remove" title="claude rm: off Claude Code's list for good. Its conversation is kept" onClick={() => removeCard(card)}>
              <Trash2Icon />
              Remove
            </Button>
          )}
          {card && (
            <Button variant="ghost" size="xs" data-action="hide" onClick={() => hideOutside(card)}>
              <EyeOffIcon />
              Hide
            </Button>
          )}
        </div>
        {background ? (
          <section aria-label="Recent output" className="flex min-h-0 flex-1 flex-col gap-1.5">
            <header className="flex items-center gap-2">
              <span className="font-medium">Recent output</span>
              <span className="text-muted-foreground">claude logs {shown.short}</span>
              <Button className="ml-auto" variant="ghost" size="icon-xs" aria-label="Refresh the output" title="Read it again" disabled={logs?.loading} onClick={load}>
                <RefreshCwIcon className={cn(logs?.loading && 'animate-spin')} />
              </Button>
            </header>
            {logs?.error ? (
              <p className="text-destructive">{logs.error}</p>
            ) : (
              <pre data-slot="outside-logs" className="min-h-24 flex-1 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
                {logs?.loading || !logs ? 'Reading…' : stripAnsi(logs.text || '').trim() || 'Nothing printed yet.'}
              </pre>
            )}
          </section>
        ) : (
          <p className="text-muted-foreground">It runs in a terminal of its own, so what it prints is there.</p>
        )}
      </div>
    </>
  );
}

function Lane({ lane, cards, selected }) {
  // Recent can be a whole day of chats. The others are what needs doing, and
  // hiding any of those would be hiding work.
  const capped = lane.id === 'recent' && cards.length > RECENT_SHOWN;
  const shown = capped ? cards.slice(0, RECENT_SHOWN) : cards;
  return (
    <section data-slot="board-lane" data-lane={lane.id} aria-label={lane.label} className="flex min-h-0 min-w-0 flex-col rounded-[12px] bg-list p-2">
      <header className="flex items-center gap-2 px-1.5 pt-1 pb-2.5">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[lane.id])} />
        <span className="font-medium text-[13px]">{lane.label}</span>
        <span data-slot="board-count" className="text-[13px] text-fg-3 tabular-nums">{cards.length}</span>
      </header>
      {/* While a toast is up in the lanes' bottom right corner, the list has
          room past its last card, so a long lane scrolls that card clear. */}
      <div data-slot="board-lane-list" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto [html:has([data-sonner-toast])_&]:pb-30">
        {shown.map((c) => <Card key={`${c.where}:${c.pid || ''}:${c.key || c.id}`} card={c} lane={lane.id} selected={c === selected} />)}
        {!cards.length && (
          <p className="rounded-[10px] border border-line-2 border-dashed px-3 py-4 text-center text-[12.5px] text-fg-3">{lane.empty}</p>
        )}
        {capped && <p className="px-1.5 py-1 text-[11.5px] text-fg-3">{cards.length - RECENT_SHOWN} more, older</p>}
      </div>
    </section>
  );
}

// `chat` is the chat column, header and all, when a card here is open in the
// sheet. App draws it, since the chat's transcript and composer are App's.
export function BoardPage({ chat = null }) {
  // The board store moves with the other windows, the CLI and the pipeline
  // runs; the rail moves with this window's chats. Either is a new picture.
  const boardVersion = useSyncExternalStore(subscribeBoard, getBoardVersion, getBoardVersion);
  const railVersion = useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const st = boardState();
  const lanes = useMemo(() => lanesNow(), [railVersion, boardVersion]);
  const picked = st.selected;
  const card = findSelected(lanes, picked);

  // The sheet goes first, then the Board.
  usePageEscape(() => (boardState().selected ? clearSelection() : closeBoard()), null);
  const lanesBox = useRef(null);
  useToastsInCorner(lanesBox);

  const windows = st.peers.length;
  const outsideNote = st.outside && !st.outside.ok && !st.outside.unsupported ? st.outside.error : null;

  const nothing = LANES.every((lane) => !lanes[lane.id].length);
  const reach = windows ? `Every chat in this window and ${windows} other${windows === 1 ? '' : 's'}` : 'Every chat in this window';

  return (
    <div data-slot="board-page" className="flex h-full min-h-0 flex-col bg-sheet text-foreground">
      <div data-drag className="flex-none">
        <PageTop />
        <PageHead
          className={cn(PAGE_COLUMN, 'pt-2')}
          title="Board"
          description={`${reach}${st.outside?.ok ? ', plus Claude Code outside Conn' : ''}, by what it needs from you.`}>
          {/* Esc and the rail's Chats close it. */}
          <Button variant="ghost" size="icon-sm" aria-label="Refresh the board" title="Ask the other windows and Claude Code again" onClick={() => refreshBoard()}>
            <RefreshCwIcon />
          </Button>
          <Button size="sm" className="rounded-full" title="A new chat in this folder" onClick={() => runCommand('newChat')}>
            <PlusIcon />
            New chat
          </Button>
        </PageHead>
      </div>
      <div className="flex min-h-0 flex-1">
        {/* Columns follow the lanes' own width, which the window's does not
            say: the sheet and the right column both take from it.
            minmax(0, 1fr) lets a lane be narrower than its longest title,
            which then truncates. */}
        <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={lanesBox}
            data-slot="board-lanes"
            className="mx-auto grid min-h-0 w-full max-w-[1440px] flex-1 grid-cols-[repeat(4,minmax(0,1fr))] gap-3 px-8 pb-6 @max-4xl:auto-rows-[minmax(16rem,1fr)] @max-4xl:grid-cols-[repeat(2,minmax(0,1fr))] @max-4xl:overflow-y-auto @max-xl:grid-cols-[minmax(0,1fr)]">
            {nothing ? (
              <Empty className="col-span-full row-span-full">
                <EmptyHeader>
                  <EmptyMedia variant="icon"><LayoutDashboardIcon /></EmptyMedia>
                  <EmptyTitle>Nothing on the board yet</EmptyTitle>
                  <EmptyDescription>Chats land here as they run, sorted by what each needs from you: waiting on you, working, done or recent.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button size="sm" className="rounded-full" onClick={() => runCommand('newChat')}>
                    <PlusIcon />
                    New chat
                  </Button>
                </EmptyContent>
              </Empty>
            ) : LANES.map((lane) => <Lane key={lane.id} lane={lane} cards={lanes[lane.id]} selected={card} />)}
          </div>
          {outsideNote && (
            <p className="flex-none border-line border-t px-8 py-1.5 text-[11.5px] text-fg-3">Claude Code sessions outside Conn: {outsideNote}</p>
          )}
        </div>
        {picked?.where === 'here' && chat && (
          <Sheet label="Chat">
            <div className="relative flex min-h-0 flex-1 flex-col">{chat}</div>
          </Sheet>
        )}
        {picked?.where === 'outside' && (
          <Sheet label="Claude Code session">
            <OutsideSheet key={picked.session} card={card} selected={picked} />
          </Sheet>
        )}
      </div>
    </div>
  );
}
