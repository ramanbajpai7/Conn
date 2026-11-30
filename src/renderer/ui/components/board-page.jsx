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
  CheckIcon, CopyIcon, EyeOffIcon, GitForkIcon, LayoutDashboardIcon, LoaderCircleIcon, Maximize2Icon, RefreshCwIcon, SquareIcon,
  SquareTerminalIcon, WorkflowIcon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ProviderLogo } from '@/components/provider-logo';
import { stripAnsi } from '@/lib/ansi';
import { canStop, findSelected, LANES, lineOf, placeOf, RECENT_SHOWN } from '@/lib/board';
import { cn } from '@/lib/utils';
import { zoomLevel } from '../../app.js';
import { getRailVersion, relative, subscribeRail } from '../shell/rail-store';
import {
  boardState, canPutAway, clearSelection, getBoardVersion, hideCard, lanesNow, logsOf, openAsChat, putAway, refreshBoard, selectCard,
  setPage, stopOutside, subscribeBoard,
} from '../shell/board-store';
import { toast } from '../shell/toast';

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

function hideOutside(card) {
  const res = hideCard(card);
  toast(`Hid ${card.title}`, 'It comes back if its state changes.', [{ label: 'Undo', run: res.undo }]);
}
const DOT = {
  needs: 'bg-amber-500',
  working: null,
  done: 'bg-[hsl(var(--token-conn))]',
  recent: 'bg-foreground/25',
};

function Where({ card }) {
  if (card.where === 'peer') return <span className="shrink-0 rounded border px-1 text-[10px] text-muted-foreground">other window</span>;
  if (card.where !== 'outside') return null;
  return (
    <span className="flex shrink-0 items-center gap-1 rounded border px-1 text-[10px] text-muted-foreground">
      <SquareTerminalIcon className="size-2.5" />
      {card.kind === 'background' ? 'background' : 'terminal'}
    </span>
  );
}

// The room a card's time keeps on its first line for its buttons, one
// icon-xs button each, so on hover they take the time's place and no more.
const SLOT = ['', 'min-w-6', 'min-w-12', 'min-w-18'];

function Card({ card, lane, selected }) {
  const place = placeOf(card.project);
  const line = lineOf(card);
  const outside = card.where === 'outside';
  const attach = outside ? attachOf(card) : null;
  const actions = [
    canPutAway(card) && { label: 'Put away', icon: CheckIcon, run: () => putCardAway(card), title: 'Mark it completed: it moves to its folder\'s completed list in the rail' },
    canStop(card) && { label: 'Stop session', icon: SquareIcon, run: () => stopCard(card), title: 'claude stop: the session ends, its conversation is kept' },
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
          'flex w-full min-w-0 flex-col gap-1 overflow-hidden rounded-lg border bg-card px-3 py-2 text-left shadow-xs transition-colors',
          'hover:border-foreground/20 hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          selected && 'border-foreground/40 bg-secondary/60 ring-1 ring-foreground/20',
        )}>
        <span className="flex w-full min-w-0 items-center gap-2">
          <span className="flex size-3.5 shrink-0 items-center justify-center">
            {lane === 'working' ? (
              <LoaderCircleIcon className="size-3.5 animate-spin text-[hsl(var(--success))]" />
            ) : (
              <span aria-hidden className={cn('size-2 rounded-full', DOT[lane], card.failed && 'bg-destructive')} />
            )}
          </span>
          <span data-slot="board-card-title" className="min-w-0 flex-1 truncate text-[13px] font-medium">{card.title}</span>
          {(card.at > 0 || actions.length > 0) && (
            <span
              data-slot="board-card-time"
              className={cn(
                'shrink-0 text-right text-[11px] text-muted-foreground tabular-nums',
                SLOT[actions.length],
                actions.length > 0 && 'group-hover/card:invisible group-has-[:focus-visible]/card:invisible',
              )}>
              {card.at > 0 && relative(card.at)}
            </span>
          )}
        </span>
        <span className="flex w-full min-w-0 items-center gap-1.5 pl-5.5 text-[11px] text-muted-foreground">
          {card.provider && <ProviderLogo id={card.provider} className="size-3 shrink-0" />}
          <span className="truncate" title={card.project}>{place.name}</span>
          {place.worktree && (
            <span className="flex min-w-0 shrink items-center gap-0.5 truncate" title={`Worktree ${place.worktree}`}>
              <GitForkIcon className="size-2.5 shrink-0" />
              <span className="truncate">{place.worktree}</span>
            </span>
          )}
          <span className="ml-auto" />
          <Where card={card} />
        </span>
        {card.pipeline?.name && card.title !== `${card.pipeline.name} · ${card.pipeline.stage}` && (
          <span data-slot="board-pipeline" className="flex items-center gap-1 truncate pl-5.5 text-[11px] text-muted-foreground">
            <WorkflowIcon className="size-3 shrink-0" />
            {card.pipeline.name} · {card.pipeline.stage}
          </span>
        )}
        {line && (
          <span className={cn('truncate pl-5.5 text-[12px]', card.failed ? 'text-destructive' : 'text-foreground/75')}>{line}</span>
        )}
        {attach && <span className="truncate pl-5.5 font-mono text-[11px] text-muted-foreground">{attach}</span>}
      </button>
      {actions.length > 0 && (
        <span
          data-slot="board-card-actions"
          className="absolute top-1.5 right-3.25 flex opacity-0 transition-opacity group-hover/card:opacity-100 group-has-[:focus-visible]/card:opacity-100">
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
      className="relative flex min-h-0 max-w-[calc(100%-280px)] min-w-[360px] flex-none flex-col border-l border-border/60 bg-background">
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
    <section data-slot="board-lane" data-lane={lane.id} aria-label={lane.label} className="flex min-h-0 min-w-0 flex-col rounded-xl bg-muted/40 p-2">
      <header className="flex items-center gap-2 px-1 pb-2">
        <span className="text-[12px] font-medium">{lane.label}</span>
        <span data-slot="board-count" className="rounded-full bg-background px-1.5 text-[11px] text-muted-foreground tabular-nums">{cards.length}</span>
      </header>
      {/* While a toast is up in the lanes' bottom right corner, the list has
          room past its last card, so a long lane scrolls that card clear. */}
      <div data-slot="board-lane-list" className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto [html:has([data-sonner-toast])_&]:pb-30">
        {shown.map((c) => <Card key={`${c.where}:${c.pid || ''}:${c.key || c.id}`} card={c} lane={lane.id} selected={c === selected} />)}
        {!cards.length && <p className="px-1 py-2 text-[12px] text-muted-foreground">{lane.empty}</p>}
        {capped && <p className="px-1 py-1 text-[11px] text-muted-foreground">{cards.length - RECENT_SHOWN} more, older</p>}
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

  return (
    <div data-slot="board-page" className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex h-[38px] flex-none items-center gap-2 border-b border-border/60 px-4 text-sm">
        <LayoutDashboardIcon className="size-4 text-muted-foreground" />
        <span className="font-medium">Board</span>
        {/* The actions sit by the title. Esc closes it too. */}
        <Button variant="ghost" size="icon-xs" aria-label="Refresh the board" title="Ask the other windows and Claude Code again" onClick={() => refreshBoard()}>
          <RefreshCwIcon />
        </Button>
        <span className="min-w-0 truncate text-[12px] text-muted-foreground">
          {windows ? `This window and ${windows} other${windows === 1 ? '' : 's'}` : 'This window'}
          {st.outside?.ok ? ', plus Claude Code outside Conn' : ''}
        </span>
        <Button className="ml-auto shrink-0" variant="ghost" size="icon-xs" aria-label="Close the board" title="Back to the chat (Esc)" onClick={closeBoard}>
          <XIcon />
        </Button>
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
            className="grid min-h-0 flex-1 grid-cols-[repeat(4,minmax(0,1fr))] gap-2 p-3 @max-4xl:auto-rows-[minmax(16rem,1fr)] @max-4xl:grid-cols-[repeat(2,minmax(0,1fr))] @max-4xl:overflow-y-auto @max-xl:grid-cols-[minmax(0,1fr)]">
            {LANES.map((lane) => <Lane key={lane.id} lane={lane} cards={lanes[lane.id]} selected={card} />)}
          </div>
          {outsideNote && (
            <p className="flex-none border-t px-4 py-1.5 text-[11px] text-muted-foreground">Claude Code sessions outside Conn: {outsideNote}</p>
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
