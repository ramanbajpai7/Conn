/* The teammate's Profile: the tab that leads the right column in a teammate's
   chat. Who the chat is with, what it is doing, its computer at a glance, and
   what it made.

   Activity holds three things. Suggested: rows that put a sentence in the
   composer to finish (a routine, a message to another teammate), hidden for
   good per teammate once you say so. Computer: a card with the state in a
   word and a small picture of the desktop, a JPEG main makes on request
   (computers.thumb), never a live connection, asked for only while somebody
   can see it: this tab in front, the column open, the window not hidden,
   Activity chosen and the large viewer shut. Asleep, it is not asked for at
   all, since main would not wake the computer for it anyway. Clicking the
   card opens the large viewer (ComputerViewer.jsx). Recent runs: the
   teammate's newest chats as the rail knows them.

   Library is what the teammate made on its computer: the screenshots it took
   and the files in its Downloads, by day, newest first.

   Like every tab that is not a preview this is HTML in the preview's slot, so
   app.js parks the native view while it is in front, and the strip above is
   untouched. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, CircleXIcon, DownloadIcon, EllipsisIcon, ExternalLinkIcon, FolderOpenIcon,
  ImagesIcon, ListTreeIcon, MonitorIcon, MonitorOffIcon, MoonIcon, PencilIcon, PlusIcon, RepeatIcon, RotateCcwIcon, SendIcon, Trash2Icon, TriangleAlertIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LeadChip, TeammateAvatar } from '@/components/teammate-avatar';
import { sizeLabel } from '@/lib/attachments';
import { cn } from '@/lib/utils';
import { runCommand, toast } from '../../app.js';
import { onProject, project } from '../../project.js';
import { useLayout, usePaneCover } from './Shell';
import { DOT, FixText, buildLine } from './computer-screen.jsx';
import {
  getRoutinesVersion, loadRoutines, openRoutineDialog, routinesState, setRoutineOn, startRoutines, subscribeRoutines, teammateRoutines,
} from './routines-store.js';
import { soon, zoneOf } from '../../../shared/routine.js';
import { activeKind, openTab, subscribeTabs, tabsOf } from './tabs-store';
import {
  activeKey, getRailVersion, subscribeRail, teammateChats, teammateState,
} from './rail-store';
import {
  getTeammatesVersion, openEditor, runsOn, subscribeTeammates, teammateById, teammatesState,
} from './teammates-store.js';
import {
  checkDocker, computerOf, getComputersVersion, libraryDelete, libraryFull, libraryOf, libraryOpen, libraryPicture,
  loadComputer, loadLibrary, loadThumb, openViewer, subscribeComputers, thumbOf, viewerOn, wake,
} from './computers-store.js';

const subscribeTop = (fn) => {
  const offTabs = subscribeTabs(fn);
  const offFocus = onProject(fn);
  return () => { offTabs(); offFocus(); };
};
const onTop = () => activeKind(project.focused) === 'teammate';

/* The panel opens on its own the first time a chat with a teammate that has a
   computer comes on screen, first in the strip, and the column with it. Once
   per chat: a panel you closed stays closed. A teammate with no computer gets
   no column it did not ask for; its panel is on the strip's plus. Checked a
   beat after the teammate changes, because the chat on screen and its
   teammate settle in two steps. */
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
    if (tabsOf(dir).some((t) => t.kind === 'teammate')) return;
    openTab(dir, 'teammate', null, { chat });
  }, 0);
});

// Whether the window itself is on screen. A minimised or hidden window polls
// for nobody.
const subscribeVisible = (fn) => {
  document.addEventListener('visibilitychange', fn);
  return () => document.removeEventListener('visibilitychange', fn);
};
const windowVisible = () => document.visibilityState !== 'hidden';

const THUMB_EVERY = 10000;

// The card's word for each state: what a person would say of a computer.
const WORD = {
  running: 'Awake',
  sleeping: 'Asleep',
  starting: 'Starting',
  building: 'Starting',
  unavailable: 'Unavailable',
  error: 'Stopped',
  absent: 'Asleep',
};

// ---------------------------------------------------------------- days

const DAY = 24 * 60 * 60 * 1000;

// "Today", "Yesterday", a weekday within the week, and a date before that.
function dayOf(ms, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  if (ms >= today) return 'Today';
  if (ms >= today - DAY) return 'Yesterday';
  if (ms >= today - 6 * DAY) return new Date(ms).toLocaleDateString(undefined, { weekday: 'long' });
  const sameYear = new Date(ms).getFullYear() === midnight.getFullYear();
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

const clock = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------- Activity

const SECTION_HEAD = 'mx-0.5 mt-[22px] mb-2 flex items-center justify-between text-[12px] font-medium text-fg-3';
const SECTION_LINK = 'cursor-pointer rounded-sm text-[12px] text-fg-3 outline-none hover:text-fg focus-visible:ring-[3px] focus-visible:ring-ring/50';
const GROUP = 'overflow-hidden rounded-[10px] border border-line bg-sheet';
const ROW = 'flex w-full items-center gap-2.5 px-3 text-left outline-none transition-colors [&+&]:border-t [&+&]:border-line';

/* Hidden per teammate, and for good: a person who said no to the
   suggestions once should not be asked again on the next start. */
const HIDDEN_KEY = 'conn:suggested-hidden';
const readHidden = () => {
  try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]')); } catch { return new Set(); }
};

/* Each one puts a sentence in the composer to finish, rather than opening a
   form: the teammate is the one that sets things up. */
function Suggested({ mate, onHide }) {
  const other = teammatesState().list.find((t) => t.id !== mate.id && t.pinned)
    || teammatesState().list.find((t) => t.id !== mate.id);
  const prefill = (words) => window.connChat?.prefill?.(words);
  const rows = [
    // The lead's own job first: plan a piece of work and hand it out.
    ...(mate.lead ? [[ListTreeIcon, 'Hand out work', 'Plan this and hand the parts to the team: ']] : []),
    [RepeatIcon, 'Create a routine', 'Set up a routine: every weekday at 9am, '],
    [SendIcon, 'Message another teammate', other ? `Message ${other.name}: ` : 'Message another teammate: '],
  ];
  return (
    <section data-slot="suggested">
      <div className={SECTION_HEAD}>
        <span>Suggested</span>
        <button type="button" className={SECTION_LINK} title={`Hide suggestions for ${mate.name}`} onClick={onHide}>Hide</button>
      </div>
      <div className={GROUP}>
        {rows.map(([Icon, label, words]) => (
          <button
            key={label}
            type="button"
            data-slot="suggestion"
            className={cn(ROW, 'h-[42px] cursor-pointer hover:bg-hover focus-visible:bg-hover')}
            onClick={() => prefill(words)}>
            <Icon className="size-4 shrink-0 text-fg-2" />
            <span className="flex-1 truncate font-medium text-[13px]">{label}</span>
            <ChevronRightIcon className="size-3.5 shrink-0 text-fg-3" />
          </button>
        ))}
      </div>
    </section>
  );
}

function StatusPill({ st }) {
  return (
    <span data-slot="computer-state" data-state={st.state} className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-fg-3">
      <span className={cn('size-[7px] shrink-0 rounded-full bg-fg-3', DOT[st.state])} />
      <span className="truncate">{WORD[st.state] || st.state}</span>
    </span>
  );
}

/* The picture, or what stands in for one: a neutral tile with the state
   word, while asleep or before the first picture has come. */
function Thumb({ mate, st, thumb }) {
  const running = st.state === 'running';
  return (
    <span
      data-slot="computer-thumb"
      data-at={thumb?.at || undefined}
      className="relative block h-16 w-[104px] shrink-0 overflow-hidden rounded-lg border border-line bg-raised">
      {running && thumb?.url ? (
        <img src={thumb.url} alt={`${mate.name}'s screen`} draggable={false} className="size-full object-cover" />
      ) : (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-fg-3">
          {running || st.state === 'starting' || st.state === 'building'
            ? <Spinner className="size-3.5" />
            : st.state === 'sleeping' || st.state === 'absent' ? <MoonIcon className="size-3.5" /> : <MonitorIcon className="size-3.5" />}
          <span className="text-[10.5px]">{WORD[st.state] || ''}</span>
        </span>
      )}
    </span>
  );
}

function ComputerCard({ mate, st, polling }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const running = st.state === 'running';
  const thumb = thumbOf(mate.id);

  // A picture now, and every ten seconds while somebody can see it. Main
  // keeps one for a few seconds however many ask, and never wakes the
  // computer for it.
  useEffect(() => {
    if (!polling || !running) return undefined;
    loadThumb(mate.id);
    const t = setInterval(() => loadThumb(mate.id), THUMB_EVERY);
    return () => clearInterval(t);
  }, [polling, running, mate.id]);

  const busy = running && st.busy && st.busy !== mate.id ? teammateById(st.busy) : null;
  const { line, step, total, pct } = buildLine(st.progress);
  const canOpen = ['running', 'sleeping', 'absent', 'starting'].includes(st.state);

  let detail = null;
  if (running) detail = st.control ? 'you have control' : busy ? `in use by ${busy.name}` : st.mode === 'shared' ? 'shared by the team' : null;
  else if (st.state === 'sleeping' || st.state === 'absent') detail = 'wakes when opened';
  else if (st.state === 'starting') detail = 'up in a few seconds';
  else if (st.state === 'building') detail = 'setting up';

  return (
    <section data-slot="computer-card" data-state={st.state} className="overflow-hidden rounded-[10px] border border-line">
      <button
        type="button"
        disabled={!canOpen}
        title={canOpen ? `Open ${mate.name}'s computer` : undefined}
        onClick={() => openViewer(mate.id)}
        className="flex w-full items-center gap-3.5 p-3 text-left outline-none transition-colors enabled:cursor-pointer enabled:hover:bg-hover focus-visible:bg-hover">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium text-[13px]">{mate.name}'s computer</span>
          <span className="flex min-w-0 items-center gap-1 text-[12.5px] text-fg-3">
            <StatusPill st={st} />
            {detail && <span data-slot="computer-detail" className="truncate">· {detail}</span>}
          </span>
        </span>
        {!['unavailable', 'error'].includes(st.state) && <Thumb mate={mate} st={st} thumb={thumb} />}
      </button>

      {st.state === 'building' && (
        <div className="flex flex-col gap-1.5 border-t border-line px-3 py-2.5">
          <Progress value={total ? pct : 4} className="h-1" />
          <p data-slot="computer-card-progress" className="truncate font-mono text-[11px] text-fg-3" title={line}>
            {total ? `Step ${step} of ${total} · ` : ''}{line || 'Starting the build'}
          </p>
        </div>
      )}
      {st.state === 'unavailable' && (
        <div className="flex gap-2.5 border-t border-line px-3 py-2.5">
          <MonitorOffIcon className="mt-0.5 size-4 shrink-0 text-fg-3" />
          <div className="flex min-w-0 flex-col items-start gap-2 text-[13px]">
            <div>
              <p className="font-medium">{st.reason || 'Docker is not available.'}</p>
              {st.fix && <p className="mt-0.5 text-fg-3"><FixText>{st.fix}</FixText></p>}
            </div>
            <Button size="sm" variant="outline" onClick={() => checkDocker().then(() => loadComputer(mate.id))}>Check again</Button>
          </div>
        </div>
      )}
      {st.state === 'error' && (
        <div className="flex gap-2.5 border-t border-line px-3 py-2.5">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-failed" />
          <div className="flex min-w-0 flex-col items-start gap-2 text-[13px]">
            <div>
              <p className="font-medium">The computer did not start</p>
              {st.reason && <p className="mt-0.5 break-words text-fg-3">{st.reason}</p>}
            </div>
            <Button size="sm" variant="outline" onClick={() => wake(mate.id)}>
              <RotateCcwIcon />
              Try again
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function NoComputer({ mate }) {
  return (
    <section data-slot="computer-card" data-state="off" className="flex items-start gap-3 rounded-[10px] border border-line border-dashed p-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-raised text-fg-3">
        <MonitorOffIcon className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className="font-medium text-[13px]">No computer</p>
        <p className="text-[12.5px] text-fg-3">
          A Linux desktop of its own, with a browser where sign-ins stick, a terminal and your folder. You can watch it work and take over.
        </p>
        <Button size="sm" variant="outline" className="mt-1.5" onClick={() => openEditor(mate)}>Turn it on</Button>
      </div>
    </section>
  );
}

/* A run, as far as the list knows one: the chat, and what its last turn
   came to. */
function runOf(chat) {
  const { state } = teammateState([chat]);
  if (state === 'waiting') return { icon: CircleAlertIcon, tone: 'text-needs', label: 'Needs you', note: 'waiting for you' };
  if (state === 'working') return { icon: null, tone: 'text-working', label: 'Working', note: 'working' };
  if (state === 'failed') return { icon: CircleXIcon, tone: 'text-failed', label: 'Failed', note: 'failed' };
  return { icon: CircleCheckIcon, tone: 'text-working', label: 'Done', note: '' };
}

const RUNS_SHOWN = 5;

function RecentRuns({ mate }) {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  const chats = teammateChats(mate.id).slice(0, RUNS_SHOWN);
  return (
    <section data-slot="recent-runs">
      <div className={SECTION_HEAD}>
        <span>Recent runs</span>
        <button type="button" className={SECTION_LINK} onClick={() => runCommand('board', true)}>See all</button>
      </div>
      <div className={GROUP}>
        {!chats.length && (
          <p className="flex h-[46px] items-center px-3 text-[13px] text-fg-3">No runs yet. The first message starts one.</p>
        )}
        {chats.map((c) => {
          const run = runOf(c);
          const Icon = run.icon;
          const when = c.at ? `${dayOf(c.at)} ${clock(c.at)}` : '';
          return (
            <button
              key={c.key || c.id}
              type="button"
              data-slot="run"
              data-state={run.label.toLowerCase()}
              title={c.title}
              className={cn(ROW, 'h-[46px] cursor-pointer hover:bg-hover focus-visible:bg-hover')}
              onClick={() => window.connChat?.open(c)}>
              {Icon ? <Icon aria-label={run.label} className={cn('size-4 shrink-0', run.tone)} /> : <Spinner aria-label={run.label} className={cn('size-4 shrink-0', run.tone)} />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-[13px]">{c.title || 'Untitled'}</span>
                <span className="truncate text-[12px] text-fg-3">{[when, run.note].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* The teammate's routines: name, schedule, next run and a switch each, and a
   New routine row that opens the routine dialog with this teammate filled
   in. A click on a routine opens it in the same dialog. */
function Routines({ mate }) {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useEffect(() => { startRoutines(); loadRoutines(); }, []);
  const mine = teammateRoutines(mate.id);
  const now = routinesState().data?.now || Date.now();
  return (
    <section data-slot="teammate-routines">
      <div className={SECTION_HEAD}><span>Routines</span></div>
      <div className={GROUP}>
        {mine.map((r) => {
          const next = r.on && r.next?.[0] ? `next ${soon(r.next[0], now, { zone: zoneOf(r.schedule?.timezone) })}` : 'Off';
          return (
            <div key={r.id} data-routine={r.id} className={cn(ROW, 'h-[50px]')}>
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left outline-none"
                title={`Edit ${r.name}`}
                onClick={() => openRoutineDialog({ routine: r })}>
                <span className={cn('max-w-full truncate font-medium text-[13px]', !r.on && 'text-fg-3')}>{r.name}</span>
                <span data-slot="routine-when" className="max-w-full truncate text-[12px] text-fg-3">{r.sentence} · {next}</span>
              </button>
              <Switch
                checked={r.on}
                aria-label={r.on ? `Turn ${r.name} off` : `Turn ${r.name} on`}
                onCheckedChange={(on) => setRoutineOn(r.id, on)} />
            </div>
          );
        })}
        <button
          type="button"
          data-slot="new-routine"
          className={cn(ROW, 'h-[42px] cursor-pointer hover:bg-hover focus-visible:bg-hover')}
          onClick={() => openRoutineDialog({ teammate: mate.id })}>
          <PlusIcon className="size-4 shrink-0 text-fg-2" />
          <span className="flex-1 truncate font-medium text-[13px]">New routine</span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-fg-3" />
        </button>
      </div>
    </section>
  );
}

function Activity({ mate, st, polling }) {
  const [hidden, setHidden] = useState(readHidden);
  const hide = () => {
    const next = new Set(hidden).add(mate.id);
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next])); } catch { /* private mode */ }
  };
  return (
    <>
      {!hidden.has(mate.id) && <Suggested mate={mate} onHide={hide} />}
      <Routines mate={mate} />
      <div className={SECTION_HEAD}><span>Computer</span></div>
      {mate.computer ? <ComputerCard mate={mate} st={st} polling={polling} /> : <NoComputer mate={mate} />}
      <RecentRuns mate={mate} />
    </>
  );
}

// ----------------------------------------------------------------- Library

// By day, newest first: Today, Yesterday, the weekdays before, then dates.
function groupsOf(items, now = Date.now()) {
  const groups = new Map();
  for (const it of [...items].sort((x, y) => y.at - x.at)) {
    const day = dayOf(it.at, now);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(it);
  }
  return [...groups];
}

function ItemMenu({ id, item, onDelete, className }) {
  const [open, setOpen] = useState(false);
  usePaneCover(open);
  const act = async (reveal) => {
    const res = await libraryOpen(id, item, { reveal });
    if (res?.error) toast(reveal ? 'Could not show it in its folder' : 'Could not open it', res.error);
  };
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`More for ${item.name}`}
          title="More"
          className={cn('shrink-0 text-fg-3', className)}
          onClick={(e) => e.stopPropagation()}>
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => act(false)}>
          <ExternalLinkIcon />
          Open
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => act(true)}>
          <FolderOpenIcon />
          Reveal in folder
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(item)}>
          <Trash2Icon />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// A screenshot's small picture, asked for once it scrolls near the view.
function Shot({ id, item, onOpen, onDelete }) {
  const [url, setUrl] = useState(null);
  const [el, setEl] = useState(null);
  useEffect(() => {
    if (!el) return undefined;
    let live = true;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      libraryPicture(id, item).then((u) => { if (live) setUrl(u); });
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => { live = false; io.disconnect(); };
  }, [el, id, item.name]);
  return (
    <div ref={setEl} data-slot="library-item" data-kind="screenshot" data-name={item.name} className="group/shot relative min-w-0">
      <button
        type="button"
        onClick={() => onOpen(item)}
        title={`${item.name} · ${new Date(item.at).toLocaleString()}`}
        className="relative block aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-lg border border-line bg-raised outline-none transition-[border-color,translate] hover:-translate-y-px hover:border-line-2 focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:hover:translate-y-0">
        {url && <img src={url} alt="" draggable={false} className="size-full object-cover" />}
        <span className="absolute inset-x-0 bottom-0 truncate bg-linear-to-b from-transparent to-black/60 px-1.5 pt-2 pb-[3px] text-left text-[10.5px] text-white">
          {item.name}
        </span>
      </button>
      <ItemMenu
        id={id}
        item={item}
        onDelete={onDelete}
        className="absolute top-1 right-1 bg-black/45 text-white opacity-0 hover:bg-black/65 hover:text-white focus-visible:opacity-100 group-hover/shot:opacity-100 data-[state=open]:opacity-100" />
    </div>
  );
}

function Download({ id, item, onDelete }) {
  return (
    <div data-slot="library-item" data-kind="download" data-name={item.name} className="flex h-[42px] items-center gap-2.5 pr-1.5 pl-3 [&+&]:border-t [&+&]:border-line">
      <DownloadIcon className="size-4 shrink-0 text-fg-2" />
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium text-[13px] outline-none hover:underline focus-visible:underline"
        title={`Open ${item.name}`}
        onClick={async () => {
          const res = await libraryOpen(id, item);
          if (res?.error) toast('Could not open it', res.error);
        }}>
        {item.name}
      </button>
      <span className="shrink-0 text-[12px] text-fg-3 tabular-nums">{sizeLabel(item.size || 0)}</span>
      <ItemMenu id={id} item={item} onDelete={onDelete} />
    </div>
  );
}

function Library({ mate, st, showing }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const items = libraryOf(mate.id);
  const [preview, setPreview] = useState(null); // { item, url }
  const [doomed, setDoomed] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Asked when the tab comes on screen; after that main says when it changed.
  useEffect(() => { if (showing) loadLibrary(mate.id); }, [showing, mate.id]);

  const open = async (item) => {
    setPreview({ item, url: null });
    const url = await libraryFull(mate.id, item);
    setPreview((p) => (p?.item === item ? { item, url } : p));
  };

  const groups = useMemo(() => groupsOf(items || []), [items]);
  const asleep = st.state !== 'running';
  const hasDownloads = (items || []).some((i) => i.kind === 'download');

  if (!items) {
    return <div className="flex flex-1 items-center justify-center py-10"><Spinner className="size-4 text-muted-foreground" /></div>;
  }

  return (
    <div data-slot="library" className="mt-[22px] flex flex-col gap-[22px]">
      {mate.computer && asleep && items.length > 0 && (
        <p data-slot="library-asleep" className="-mb-2 flex items-center gap-1.5 text-[12px] text-fg-3">
          <MoonIcon className="size-3" />
          The computer is asleep, so Downloads show what it last reported.
        </p>
      )}
      {!items.length ? (
        <Empty className="border-0 p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon"><ImagesIcon /></EmptyMedia>
            <EmptyTitle>Nothing here yet</EmptyTitle>
            <EmptyDescription>
              Screenshots {mate.name} takes and files it downloads on its computer show up here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : groups.map(([title, list]) => {
        const shots = list.filter((i) => i.kind === 'screenshot');
        const files = list.filter((i) => i.kind === 'download');
        return (
          <section key={title} data-slot="library-day" className="flex flex-col gap-2">
            <h4 className={cn(SECTION_HEAD, 'mt-0 mb-0')}>
              <span>{title}</span>
              <span className="font-normal">{list.length} {list.length === 1 ? 'item' : 'items'}</span>
            </h4>
            {shots.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {shots.map((it) => <Shot key={it.name} id={mate.id} item={it} onOpen={open} onDelete={setDoomed} />)}
              </div>
            )}
            {files.length > 0 && (
              <div className={GROUP}>
                {files.map((it) => <Download key={it.name} id={mate.id} item={it} onDelete={setDoomed} />)}
              </div>
            )}
          </section>
        );
      })}
      {!hasDownloads && items.length > 0 && (
        <p className="flex items-center gap-1.5 text-[12px] text-fg-3">
          <DownloadIcon className="size-3" />
          Files {mate.name} downloads land here too.
        </p>
      )}

      <Dialog open={!!preview} onOpenChange={(next) => { if (!next) setPreview(null); }}>
        <DialogContent data-slot="library-preview" className="gap-3 sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-base">Screenshot</DialogTitle>
            <DialogDescription>{preview && new Date(preview.item.at).toLocaleString()}</DialogDescription>
          </DialogHeader>
          <div className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
            {preview?.url ? <img src={preview.url} alt="" className="size-full object-contain" /> : <Spinner className="size-4 text-muted-foreground" />}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => preview && libraryOpen(mate.id, preview.item, { reveal: true })}>
              <FolderOpenIcon />
              Reveal in folder
            </Button>
            <Button variant="outline" onClick={() => preview && libraryOpen(mate.id, preview.item)}>
              <ExternalLinkIcon />
              Open
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!doomed} onOpenChange={(next) => { if (!next && !deleting) setDoomed(null); }}>
        <DialogContent role="alertdialog" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {doomed?.kind === 'download' ? doomed.name : 'this screenshot'}?</DialogTitle>
            <DialogDescription>
              {doomed?.kind === 'download'
                ? `It goes from ${mate.name}'s Downloads on its computer.`
                : `It goes from ${mate.name}'s Library. The chat keeps the copy it was sent.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={deleting} onClick={() => setDoomed(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                const res = await libraryDelete(mate.id, doomed);
                setDeleting(false);
                setDoomed(null);
                if (res?.error) toast('Could not delete it', res.error);
              }}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ------------------------------------------------------------------- panel

const STATE_WORD = {
  working: ['working', 'text-working'],
  waiting: ['needs you', 'text-needs'],
};

const SEG_LIST = 'mx-auto mt-[18px] mb-1 h-auto gap-0.5 rounded-full border border-line bg-raised p-0.5';
const SEG_TAB = cn(
  'h-[26px] flex-none rounded-full border-0 px-3 text-[12.5px] font-medium text-fg-3 hover:text-fg',
  'data-[state=active]:bg-sheet data-[state=active]:text-fg data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/.08),inset_0_0_0_1px_hsl(var(--line))]',
  'dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-sheet dark:data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/.25),inset_0_0_0_1px_hsl(var(--line))]',
);

function Profile({ mate, st, showing, polling, tab, setTab }) {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  const { state } = teammateState(teammateChats(mate.id));
  const [word, tone] = STATE_WORD[state] || ['idle', ''];
  return (
    <Tabs value={tab} onValueChange={setTab} className="block min-h-0 flex-1 overflow-y-auto px-5 pt-7 pb-8">
      <div className="relative flex flex-col items-center gap-1 text-center">
        <Button
          size="icon-sm"
          variant="ghost"
          className="absolute -top-2 right-0 text-fg-3 hover:bg-hover hover:text-fg"
          title={`Edit ${mate.name}`}
          aria-label={`Edit ${mate.name}`}
          onClick={() => openEditor(mate)}>
          <PencilIcon />
        </Button>
        <TeammateAvatar teammate={mate} size={72} state={state} computer={st.state === 'running' && !!mate.computer} className="mb-3" />
        <h3 data-slot="teammate-panel-name" className="max-w-full truncate font-semibold text-[18px] tracking-[-0.01em]">{mate.name}</h3>
        <p data-slot="teammate-panel-role" className="flex max-w-full items-center justify-center gap-1.5 truncate text-[13px] text-fg-3">
          {mate.lead && <LeadChip />}
          <span className="truncate">{mate.role || runsOn(mate)} · <span data-slot="teammate-panel-state" className={tone}>{word}</span></span>
        </p>
        <TabsList className={SEG_LIST}>
          <TabsTrigger value="activity" className={SEG_TAB}>Activity</TabsTrigger>
          <TabsTrigger value="library" className={SEG_TAB}>Library</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="activity">
        <Activity mate={mate} st={st} polling={polling} />
      </TabsContent>
      <TabsContent value="library">
        <Library mate={mate} st={st} showing={showing && tab === 'library'} />
      </TabsContent>
    </Tabs>
  );
}

export default function TeammatePanel() {
  const { rightOpen } = useLayout();
  const top = useSyncExternalStore(subscribeTop, onTop, onTop);
  const visible = useSyncExternalStore(subscribeVisible, windowVisible, windowVisible);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const [tab, setTab] = useState('activity');
  const showing = rightOpen && top;
  const mate = teammateById(teammatesState().active);
  const st = (mate && computerOf(mate.id)) || { state: 'absent' };

  useEffect(() => { if (mate?.computer) loadComputer(mate.id); }, [mate?.id, mate?.computer]);

  const polling = showing && visible && tab === 'activity' && !viewerOn();

  return (
    <div id="teammate-panel" data-slot="teammate-panel" className="flex h-full min-h-0 flex-col" hidden={!showing || undefined}>
      {/* Drawn only while it is the tab in front: a hidden panel's own
          Activity | Library tabs would otherwise sit in the column's DOM as
          if they were the strip's, in chats that never opened it. */}
      {!top ? null : mate ? (
        <Profile mate={mate} st={st} showing={showing} polling={polling} tab={tab} setTab={setTab} />
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon"><MonitorOffIcon /></EmptyMedia>
            <EmptyTitle>No teammate here</EmptyTitle>
            <EmptyDescription>A teammate's chat shows that teammate here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}
