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

   Knows is what the teammate carries from chat to chat, one row each with
   its count (open work, project work, memory, skills, history); a row opens
   that section in the tab, with a way back. Library is what it made: the
   screenshots it took and the files in its Downloads, by day, newest first.

   Like every tab that is not a preview this is HTML in the preview's slot, so
   app.js parks the native view while it is in front, and the strip above is
   untouched. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BookmarkIcon, ChevronLeftIcon, ChevronRightIcon, FolderIcon, InfoIcon, CircleAlertIcon, CircleCheckIcon, CircleMinusIcon, CircleDotIcon, CircleXIcon, DownloadIcon, EllipsisIcon, ExternalLinkIcon, FolderOpenIcon,
  HistoryIcon, ImagesIcon, ListTodoIcon, ListTreeIcon, LockIcon, MonitorIcon, MonitorOffIcon, MoonIcon, PencilIcon, PinIcon, PinOffIcon, PlusIcon, RepeatIcon,
  RotateCcwIcon, SearchIcon, SendIcon, SparklesIcon, Trash2Icon, TriangleAlertIcon, ZapIcon,
} from 'lucide-react';

import { RoutinePanel } from '@/components/routine-panel';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { LeadChip, TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { sizeLabel } from '@/lib/attachments';
import { cn } from '@/lib/utils';
import { runCommand, toast } from '../../app.js';
import { onProject, project } from '../../project.js';
import { useLayout, usePaneCover } from './Shell';
import { DOT, DockerHelp, buildLine } from './computer-screen.jsx';
import {
  closeRoutineEditor, editRoutine, getRoutinesVersion, loadRoutines, openRoutineDialog, routineById, routinesState, setRoutineOn, startRoutines, subscribeRoutines, teammateRoutines,
} from './routines-store.js';
import { soon, zoneOf } from '../../../shared/routine.js';
import {
  LIMITS as MEMORY_LIMITS, essentialUsed, order as memoryOrder, problems as memoryProblems, shortDate, sourceLine,
} from '../../../shared/memory.js';
import {
  addMemory, editMemory, entriesOf, forgetEverything, getMemoryVersion, loadMemory, loadReviewState, loadWork,
  removeMemory, restoreMemory, reviewChats, reviewStateOf, setTier, setUntil, startMemory,
  subscribeMemory, takeFocus, workDo, workOf,
} from './memory-store.js';
import {
  bytesLabel, chatsOf, costLine, downloading, getRecallVersion, loadChats, loadStatus, loadUsage, openKept, rebuildIndex, recallState, reviewAll,
  reviewAllEstimate, search as recallSearch, shortDay, startRecall, statusOf, subscribeRecall, usageOf, wipeHistory,
} from './recall-store.js';
import {
  allSkills, assignSkill, getSkillsVersion, givenTo, openSkills, proposalsOf, removeSkill, startSkills, subscribeSkills,
} from './skills-store.js';
import { withTeammate } from '../../../shared/conn-skill.js';
import { SkillAssignDialog } from '@/components/skill-assign';
import { openHistoryHit, openMemory, openWork as openProjectWork } from './team-jump.js';
import {
  LIVE as LIVE_WORK, getWorkVersion as getProjectWorkVersion, loadWork as loadProjectWork, subscribeWork as subscribeProjectWork,
  workOf as projectWorkOf,
} from './work-store.js';
import { STATE_WORDS as WORK_WORDS } from '../../../shared/work-tool.js';
import { teammateStatus } from './teammate-status.js';
import { getActionsVersion, subscribeActions } from './actions-store.js';
import { useSettings } from '../useSettings';
import { activeKind, openTab, subscribeTabs, tabsOf } from './tabs-store';
import {
  activeKey, getRailVersion, keptChats, subscribeRail, teammateChats, teammateState,
} from './rail-store';
import {
  getTeammatesVersion, openEditor, providerLabel, runsOn, subscribeTeammates, teammateById, teammatesState,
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
    [ZapIcon, 'Teach a skill', 'Save what we just did as a skill called '],
    // The palette's own command: the memory review of the chat on screen.
    ...(mate.memory !== false ? [[BookmarkIcon, 'Review this chat for memories', '', () => runCommand('reviewMemory')]] : []),
  ];
  return (
    <section data-slot="suggested">
      <div className={SECTION_HEAD}>
        <span>Suggested</span>
        <button type="button" className={SECTION_LINK} title={`Hide suggestions for ${mate.name}`} onClick={onHide}>Hide</button>
      </div>
      <div className={GROUP}>
        {rows.map(([Icon, label, words, act]) => (
          <button
            key={label}
            type="button"
            data-slot="suggestion"
            className={cn(ROW, 'h-[42px] cursor-pointer hover:bg-hover focus-visible:bg-hover')}
            onClick={() => (act ? act() : prefill(words))}>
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
          <DockerHelp st={st} align="start" className="min-w-0" onCheck={() => checkDocker().then(() => loadComputer(mate.id))} />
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

/* No computer: the same card as one that has one, so the Profile reads the
   same either way, with the state word "Off" and a way to turn it on. Where
   Docker cannot run one, Turn on says so here, with a way to get Docker,
   instead of opening the editor on a switch that will not move. */
function NoComputer({ mate }) {
  const [docker, setDocker] = useState(null);
  const turnOn = () => checkDocker().then((a) => {
    if (a && !a.ok) return setDocker(a);
    setDocker(null);
    openEditor(mate);
  });
  return (
    <section data-slot="computer-card" data-state="off" className="overflow-hidden rounded-[10px] border border-line">
      <div className="flex w-full items-center gap-3.5 p-3">
        <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          <span className="truncate font-medium text-[13px]">{mate.name}'s computer</span>
          <span className="flex min-w-0 items-center gap-1 text-[12.5px] text-fg-3">
            <span data-slot="computer-state" data-state="off" className="flex items-center gap-1.5">
              <span className="size-[7px] shrink-0 rounded-full bg-fg-3/60" />
              Off
            </span>
            <span>·</span>
            <button
              type="button"
              data-slot="computer-turn-on"
              title="A Linux desktop of its own, with a browser, a terminal and your folder"
              className="cursor-pointer rounded-sm text-fg-2 underline-offset-2 outline-none hover:text-fg hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={turnOn}>
              Turn on
            </button>
          </span>
        </span>
        <span data-slot="computer-thumb" className="relative block h-16 w-[104px] shrink-0 overflow-hidden rounded-lg border border-line bg-raised">
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-fg-3">
            <MonitorOffIcon className="size-3.5" />
            <span className="text-[10.5px]">Off</span>
          </span>
        </span>
      </div>
      {docker && (
        <div className="flex gap-2.5 border-t border-line px-3 py-2.5">
          <MonitorOffIcon className="mt-0.5 size-4 shrink-0 text-fg-3" />
          <DockerHelp st={docker} align="start" className="min-w-0" onCheck={turnOn} />
        </div>
      )}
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

function RecentRuns({ mate, cost }) {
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
      {cost && <p data-slot="teammate-cost" className="mt-2 px-0.5 text-[12px] text-fg-3 tabular-nums">{cost}</p>}
    </section>
  );
}

/* The teammate’s routines and their next runs. */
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
                onClick={() => editRoutine(r.id, 'profile')}>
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

function Activity({ mate, st, polling, cost }) {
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
      <RecentRuns mate={mate} cost={cost} />
    </>
  );
}

/* A section's small print, one (i) beside its heading rather than a
   paragraph under it. */
function Policy({ label, children }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="section-policy"
          aria-label={label}
          className="grid size-4 cursor-pointer place-items-center rounded-full text-fg-3 outline-none hover:text-fg focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <InfoIcon className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 text-[12.5px] leading-relaxed text-fg-2">{children}</PopoverContent>
    </Popover>
  );
}

// ------------------------------------------------------------------ Memory

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/* One note: its text (two lines, then folded), where it came from as a link
   to that chat with its date and end date, and on hover Edit, Delete and a
   menu with Make essential or Make searchable. A note the person moved is
   locked there (the teammate and the review cannot move it back), which a
   small lock says. Edit turns the row into a field with the same checks the
   tool runs, and an optional Until date. An ended note offers Restore. */
function MemoryRow({ m, mine, here }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  const [until, setUntilText] = useState(m.until || '');
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  usePaneCover(menu);
  const save = async () => {
    const t = text.trim();
    if (t !== m.text) {
      const wrong = memoryProblems(t, mine, { except: m.id });
      if (wrong) { setError(cap(wrong.why)); return; }
      const res = await editMemory(m, t);
      if (res?.error) { setError(cap(res.error)); return; }
    }
    if ((until || '') !== (m.until || '')) {
      const res = await setUntil(m, until);
      if (res?.error) { setError(cap(res.error)); return; }
    }
    setEditing(false);
  };
  const cancel = () => { setEditing(false); setText(m.text); setUntilText(m.until || ''); setError(''); };
  if (editing) {
    return (
      <div data-memory={m.id} data-editing="" className="flex flex-col gap-1 px-3 py-2 [&+&]:border-line [&+&]:border-t">
        <Input
          autoFocus
          value={text}
          maxLength={MEMORY_LIMITS.max}
          aria-label="Edit the note"
          data-slot="memory-edit"
          className="h-8 text-[13px]"
          onChange={(e) => { setError(''); setText(e.target.value); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
          }} />
        <label className="flex items-center gap-2 text-[12px] text-fg-3">
          Until
          <Input
            type="date"
            value={until}
            data-slot="memory-until"
            aria-label="The last day the note holds"
            className="h-7 w-[150px] text-[12px]"
            onChange={(e) => { setError(''); setUntilText(e.target.value); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); save(); }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
            }} />
          {until && <button type="button" className="cursor-pointer hover:text-fg-2" onClick={() => setUntilText('')}>Clear</button>}
        </label>
        {error ? <p data-slot="memory-error" className="text-[12px] text-failed">{error}</p>
          : <p className="text-[11.5px] text-fg-3">Enter saves, Escape cancels. A note with an end date is archived the day after.</p>}
      </div>
    );
  }
  const essential = m.tier !== 'searchable';
  return (
    <div data-memory={m.id} data-tier={m.tier || undefined} data-locked={m.locked ? '' : undefined} data-archived={m.archived ? '' : undefined} className="group/mem relative flex items-start gap-2 px-3 py-2.5 [&+&]:border-line [&+&]:border-t">
      {m.locked && <LockIcon aria-label="You chose where this note goes" className="mt-[3px] size-3 shrink-0 text-fg-3" />}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn('block w-full cursor-pointer text-left text-[13px] leading-[1.45] outline-none', !open && 'line-clamp-2', m.archived && 'text-fg-2')}>
          {m.text}
        </button>
        {m.archived ? (
          <span data-slot="memory-source" className="mt-0.5 block text-[12px] text-fg-3">Archived {shortDate(m.archivedAt || m.updatedAt)}</span>
        ) : m.source?.kind === 'person' ? (
          <span data-slot="memory-source" className="mt-0.5 block text-[12px] text-fg-3">{sourceLine(m)}</span>
        ) : (
          <button
            type="button"
            data-slot="memory-source"
            title="Open the chat it came from"
            className="mt-0.5 block max-w-full cursor-pointer truncate text-left text-[12px] text-fg-3 underline-offset-2 outline-none hover:text-fg-2 hover:underline focus-visible:underline"
            onClick={() => openMemory(m)}>
            {sourceLine(m, { here })}
          </button>
        )}
      </div>
      <div className={cn('flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/mem:opacity-100', menu && 'opacity-100')}>
        {m.archived ? (
          <Button variant="ghost" size="icon-xs" title="Restore" aria-label="Restore" className="text-fg-3" onClick={() => restoreMemory(m)}>
            <RotateCcwIcon />
          </Button>
        ) : (
          <Button variant="ghost" size="icon-xs" title="Edit" aria-label="Edit" className="text-fg-3" onClick={() => { setText(m.text); setUntilText(m.until || ''); setEditing(true); }}>
            <PencilIcon />
          </Button>
        )}
        <Button variant="ghost" size="icon-xs" title="Delete" aria-label="Delete" className="text-fg-3 hover:text-failed" onClick={() => removeMemory(m)}>
          <Trash2Icon />
        </Button>
        {!m.archived && (
          <DropdownMenu open={menu} onOpenChange={setMenu}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" title="More" aria-label="More for this note" className="text-fg-3"><EllipsisIcon /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem data-slot="memory-tier" onSelect={() => setTier(m, essential ? 'searchable' : 'essential')}>
                {essential ? <SearchIcon /> : <PinIcon />}
                {essential ? 'Make searchable' : 'Make essential'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

function AddMemory({ mate, mine }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    const wrong = memoryProblems(t, mine);
    if (wrong) { setError(cap(wrong.why)); return; }
    const searchable = mine.filter((m) => m.tier === 'searchable' && !m.archived).length;
    if (searchable >= MEMORY_LIMITS.count) { setError(`${mate.name} keeps at most ${MEMORY_LIMITS.count} searchable notes. Delete one first.`); return; }
    const res = await addMemory(mate.id, t);
    if (res?.error) { setError(cap(res.error)); return; }
    setText('');
  };
  return (
    <div className="flex flex-col gap-1 px-3 py-2 [&+&]:border-line [&+&]:border-t">
      <div className="flex items-center gap-2">
        <PlusIcon className="size-4 shrink-0 text-fg-3" />
        <input
          id="memory-add"
          value={text}
          maxLength={MEMORY_LIMITS.max}
          placeholder="Add a memory"
          aria-label={`Add a note for ${mate.name}`}
          className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-3"
          onChange={(e) => { setError(''); setText(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      </div>
      {error && <p data-slot="memory-error" className="pl-6 text-[12px] text-failed">{error}</p>}
    </div>
  );
}

const thousands = (n) => Number(n || 0).toLocaleString('en-GB');
const SEARCHABLE_SHOWN = 50;

/* A fold closed by default: the Ended notes, the set-aside work. */
function Fold({ label, slot, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-slot={slot} className="[&+&]:border-line [&+&]:border-t">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-1.5 px-3 py-2 text-left text-[12px] text-fg-3 outline-none hover:text-fg-2">
        <ChevronRightIcon className={cn('size-3 transition-transform', open && 'rotate-90')} />
        {label}
      </button>
      {open && <div className="border-line border-t">{children}</div>}
    </div>
  );
}

/* Where the review stands, under the search box: up to date, how far
   behind, or paused because a plan is nearly used. */
function reviewLine(r, name) {
  if (!r) return null;
  if (r.paused) {
    const at = r.paused.resetsAt ? ` resets ${clock(Number(r.paused.resetsAt) || Date.parse(r.paused.resetsAt))}` : '';
    return `Reviews paused: ${String(r.paused.why || 'the plan is nearly used').replace(/\.$/, '')}${at ? `,${at}` : ''}`;
  }
  if (r.behind > 0) return `Review is ${r.behind} ${r.behind === 1 ? 'turn' : 'turns'} behind; next pass when ${name} is idle`;
  return 'Review is up to date';
}

/* The open-work list (phase 5b): what the teammate took on and has not
   finished, kept apart from its notes and shown in every new chat. Done and
   Drop on hover; items untouched for 14 days sit in Set aside. */
function WorkItem({ w, mate }) {
  return (
    <div data-work={w.id} className="group/work flex items-start gap-2 px-3 py-2.5 [&+&]:border-line [&+&]:border-t">
      <CircleDotIcon className="mt-[3px] size-3 shrink-0 text-fg-3" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-[1.45]">{w.text}</p>
        <span className="mt-0.5 block text-[12px] text-fg-3">Added {shortDate(w.createdAt)}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/work:opacity-100">
        <Button variant="ghost" size="xs" className="text-fg-2" onClick={() => workDo(mate.id, 'done', { id: w.id })}>Done</Button>
        <Button variant="ghost" size="xs" className="text-fg-3" onClick={() => workDo(mate.id, 'drop', { id: w.id })}>Drop</Button>
      </div>
    </div>
  );
}

function WorkSection({ mate, showing }) {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  const [text, setText] = useState('');
  useEffect(() => { if (showing) loadWork(mate.id); }, [showing, mate.id]);
  const all = workOf(mate.id);
  const open = (all || []).filter((w) => w.state === 'open');
  const now = open.filter((w) => !w.setAside);
  const aside = open.filter((w) => w.setAside);
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    const res = await workDo(mate.id, 'add', { text: t });
    if (!res?.error) setText('');
  };
  return (
    <section data-slot="teammate-work" className="mt-[22px]">
      <div className={cn(SECTION_HEAD, 'mt-0')}>
        <span className="flex items-center gap-1.5"><ListTodoIcon className="size-3.5" />Open work · {open.length}</span>
      </div>
      <div className={GROUP}>
        {now.map((w) => <WorkItem key={w.id} w={w} mate={mate} />)}
        {all !== null && !open.length && (
          <p className="px-3 py-2.5 text-[13px] text-fg-3">Nothing open. {mate.name} adds an item when it takes on work it won't finish in one turn.</p>
        )}
        {aside.length > 0 && (
          <Fold slot="work-aside" label={`Set aside · ${aside.length}`}>
            {aside.map((w) => <WorkItem key={w.id} w={w} mate={mate} />)}
          </Fold>
        )}
        <div className="flex items-center gap-2 px-3 py-2 [&+&]:border-line [&+&]:border-t">
          <PlusIcon className="size-4 shrink-0 text-fg-3" />
          <input
            data-slot="work-add"
            value={text}
            maxLength={200}
            placeholder="Add an item"
            aria-label={`Add open work for ${mate.name}`}
            className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-3"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        </div>
      </div>
    </section>
  );
}

function MemorySection({ mate, showing }) {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  const { settings } = useSettings();
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [more, setMore] = useState(SEARCHABLE_SHOWN);
  usePaneCover(menu);
  useEffect(() => { startMemory(); }, []);
  useEffect(() => { if (showing) { loadMemory(mate.id); loadReviewState(mate.id); } }, [showing, mate.id]);
  const entries = entriesOf(mate.id);
  const mine = useMemo(() => memoryOrder((entries || []).filter((m) => !m.deleted)), [entries]);
  const q = query.trim().toLowerCase();
  const match = (m) => !q || m.text.toLowerCase().includes(q);
  const essential = mine.filter((m) => m.tier !== 'searchable' && !m.archived);
  const searchable = mine.filter((m) => m.tier === 'searchable' && !m.archived);
  const ended = mine.filter((m) => m.archived).sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
  const used = essentialUsed(mine);
  const offEveryone = settings?.memory?.on === false;
  const off = offEveryone || mate.memory === false;
  const here = activeKey();
  const agentName = providerLabel(mate.provider);
  const review = reviewLine(reviewStateOf(mate.id), mate.name);
  // This teammate's chats this window holds, newest first, for Review recent chats.
  const chats = teammateChats(mate.id).filter((c) => c.key).map((c) => ({ key: c.key, session: c.id || c.session || null }));
  const row = (m) => <MemoryRow key={m.id} m={m} mine={mine} here={!!here && m.source?.chat === here} />;
  const shownSearchable = searchable.filter(match);
  const any = mine.some(match);

  return (
    <section data-slot="teammate-memory" className="mt-[22px]">
      <div className={cn(SECTION_HEAD, 'mt-0 gap-2')}>
        <span className="flex items-center gap-1.5"><BookmarkIcon className="size-3.5" />Memory · {mine.length - ended.length}
          <Policy label={`Where ${mate.name}'s memory goes`}>Kept on this computer. Essential notes go to {mate.name}'s agent ({agentName}) with each new chat; searchable ones only when {mate.name} searches. Changes reach a running chat with its next message.</Policy>
        </span>
        <div className="flex items-center gap-1">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-fg-3" />
            <input
              data-slot="memory-search"
              value={query}
              placeholder="Search"
              aria-label={`Search ${mate.name}'s memory`}
              onChange={(e) => setQuery(e.target.value)}
              className="h-6 w-[120px] rounded-md border border-line bg-sheet pr-2 pl-6 font-normal text-[12px] text-fg outline-none placeholder:text-fg-3 focus-visible:ring-[3px] focus-visible:ring-ring/50" />
          </div>
          <DropdownMenu open={menu} onOpenChange={setMenu}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="More for memory" title="More" className="text-fg-3">
                <EllipsisIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={off} onSelect={() => reviewChats(chats, mate.name)}>
                <SparklesIcon />
                Review recent chats
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!mine.length} onSelect={() => setConfirm(true)}>
                <Trash2Icon />
                Forget everything
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {review && !off && <p data-slot="memory-review-state" className="-mt-1 mb-2 px-0.5 text-[12px] text-fg-3">{review}</p>}
      {off && (
        <p data-slot="memory-off" className="mb-2 flex items-start gap-1.5 text-[12px] text-fg-3">
          <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
          {offEveryone
            ? <span>Memory is off for every teammate. Turn it on in Settings › Teammates; the notes below stay as they are.</span>
            : <span>Memory is off for {mate.name}. Turn it on in {mate.name}'s editor; the notes below stay as they are.</span>}
        </p>
      )}
      {entries === null && <div className={cn(GROUP, 'flex h-[42px] items-center justify-center')}><Spinner className="size-3.5 text-fg-3" /></div>}
      {entries !== null && (
        <>
          <div data-slot="memory-essential" className="mb-1.5 flex flex-col gap-1 px-0.5 text-[12px] text-fg-3">
            <span>Essential · Always in {mate.name}'s chats · {thousands(used)} of {thousands(MEMORY_LIMITS.block)} characters</span>
            <Progress value={Math.min(100, (used / MEMORY_LIMITS.block) * 100)} className="h-1" />
          </div>
          <div className={GROUP}>
            {essential.filter(match).map(row)}
            {!essential.length && (
              <p className="px-3 py-2.5 text-[13px] text-fg-3">
                {mine.length ? `None yet. Make a note essential for ${mate.name} to see it in every chat.` : `No notes yet. ${mate.name} saves one when you say something worth knowing next time.`}
              </p>
            )}
            <AddMemory mate={mate} mine={mine} />
          </div>
          <div data-slot="memory-searchable" className="mt-3 mb-1.5 px-0.5 text-[12px] text-fg-3">
            Searchable · Found when {mate.name} searches · {thousands(searchable.length)}
          </div>
          <div className={GROUP}>
            {shownSearchable.slice(0, more).map(row)}
            {shownSearchable.length > more && (
              <button type="button" className="w-full cursor-pointer px-3 py-2 text-left text-[12px] text-fg-3 hover:text-fg-2" onClick={() => setMore((n) => n + SEARCHABLE_SHOWN)}>
                Show more ({thousands(shownSearchable.length - more)})
              </button>
            )}
            {!searchable.length && <p className="px-3 py-2.5 text-[13px] text-fg-3">None yet.</p>}
            {ended.length > 0 && (
              <Fold slot="memory-ended" label={`Ended · ${ended.length}`}>
                {ended.filter(match).map(row)}
              </Fold>
            )}
          </div>
          {q && !any && <p className="mt-2 px-0.5 text-[13px] text-fg-3">No notes match “{query.trim()}”.</p>}
        </>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent role="alertdialog" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Forget all {mine.length} of {mate.name}'s memories?</DialogTitle>
            <DialogDescription>
              {mate.name} starts the next chat knowing none of them. This forgets notes only: the history Conn keeps of {mate.name}'s chats is not touched. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button variant="destructive" onClick={async () => { setConfirm(false); await forgetEverything(mate.id); }}>Forget everything</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ------------------------------------------------------------------ History

const HISTORY_PAGE = 20;

/* The quiet line under History's head: since when, how big, and whether
   search covers it all yet. */
function historyLine(h, status) {
  if (!h) return '';
  const parts = [];
  if (h.pending > 0) return `Reading ${h.pending} older ${h.pending === 1 ? 'chat' : 'chats'}…`;
  // The model coming down: said here, quietly, rather than as a toast over
  // the chat (recall-store.js).
  const dl = status?.on !== false && status?.model !== 'off' ? downloading() : null;
  if (dl) return `Getting search by meaning ready (${dl.mb} MB, ${dl.pct}%), keyword search already works`;
  const ix = status?.indexing;
  if (status?.model !== 'off' && ix && ix.total > ix.done && h.vectors < h.chunks) {
    return `Indexing: ${thousands(h.vectors)} of ${thousands(h.chunks)} passages, keyword search already works`;
  }
  if (h.first || h.since) parts.push(`Kept by Conn since ${shortDay(h.first || h.since)}`);
  parts.push(bytesLabel(h.bytes));
  parts.push(status?.model === 'off' || status?.on === false ? 'keyword search only' : 'search covers all of it');
  return parts.join(' · ');
}

function HistoryHit({ hit, mate }) {
  // A chat its CLI still lists opens at the turn; one only Conn has opens
  // its kept copy there.
  const open = () => {
    if (hit.kept) openKept(mate.id, hit.head, { title: hit.title, turn: hit.turn });
    else openHistoryHit(hit, mate.id);
  };
  return (
    <button
      type="button"
      data-slot="history-hit"
      data-ref={hit.ref}
      onClick={open}
      className="flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left outline-none transition-colors hover:bg-hover focus-visible:bg-hover [&+&]:border-line [&+&]:border-t">
      <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
        <span className="min-w-0 truncate font-medium">{hit.title || 'Chat'}</span>
        {hit.kept && <span className="shrink-0 text-[11px] text-fg-3">Kept by Conn</span>}
      </span>
      <span className="text-[11.5px] text-fg-3">{shortDay(hit.at)} · {providerLabel(hit.provider)} · {hit.ref}</span>
      <span className="line-clamp-3 text-[12.5px] text-fg-2 leading-[1.45]">{hit.snippet}</span>
    </button>
  );
}

function HistorySection({ mate, showing }) {
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'wipe' | { turns, calls, model }
  usePaneCover(menu);
  useEffect(() => { startRecall(); }, []);
  useEffect(() => { if (showing) { loadStatus(); loadChats(mate.id); } }, [showing, mate.id]);
  // Searched a beat after typing stops, the same search the teammate runs.
  useEffect(() => {
    const q = query.trim();
    if (!q) { setFound(null); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      const res = await recallSearch(mate.id, q, { limit: 15 });
      if (live) setFound({ q, ...res });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [query, mate.id]);
  const status = recallState().status;
  const h = statusOf(mate.id);
  const page = chatsOf(mate.id);
  const list = page?.chats || [];
  const keptIds = new Set(keptChats(mate.id, list).map((c) => c.id));
  const total = page?.total ?? h?.chats ?? 0;
  const off = status?.on === false || mate.history === false;

  const askReviewAll = async () => {
    const est = await reviewAllEstimate(mate.id);
    if (est?.error) { toast('Could not review the past chats', est.error); return; }
    setConfirm(est || { turns: 0, calls: 0 });
  };

  return (
    <section data-slot="teammate-history" className="mt-[22px]">
      <div className={cn(SECTION_HEAD, 'mt-0 gap-2')}>
        <span className="flex items-center gap-1.5"><HistoryIcon className="size-3.5" />History · {total} {total === 1 ? 'chat' : 'chats'}
          <Policy label={`Where ${mate.name}'s history goes`}>Kept on this computer only, readable only by you. When {mate.name} searches, the passages it finds are sent to {mate.name}'s agent ({providerLabel(mate.provider)}), including passages from chats {mate.name} had on another agent.</Policy>
        </span>
        <DropdownMenu open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="More for history" title="More" className="text-fg-3">
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!total || mate.memory === false} onSelect={askReviewAll}>
              <SparklesIcon />
              Review all past chats
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!total} onSelect={() => rebuildIndex(mate.id)}>
              <RotateCcwIcon />
              Rebuild the index
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={!total} onSelect={() => setConfirm('wipe')}>
              <Trash2Icon />
              Delete {mate.name}'s history
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p data-slot="history-state" className="-mt-1 mb-2 px-0.5 text-[12px] text-fg-3">
        {off ? `Conn is not keeping ${mate.name}'s new chats. What is kept stays readable and deletable.` : historyLine(h, status)}
      </p>
      {h?.overLimit && (
        <p className="mb-2 flex items-start gap-1.5 px-0.5 text-[12px] text-fg-3">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
          {mate.name}'s history is past 2 GB ({bytesLabel(h.bytes)}). Nothing is deleted on account of size; Delete history in the menu frees it.
        </p>
      )}
      <div className="relative mb-2">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
        <Input
          data-slot="history-search"
          value={query}
          placeholder={`Search what ${mate.name} would find`}
          aria-label={`Search ${mate.name}'s history`}
          className="h-8 pl-8 text-[13px]"
          onChange={(e) => setQuery(e.target.value)} />
      </div>
      {found && (
        <div data-slot="history-results" className={cn(GROUP, 'mb-3')}>
          {found.error && <p className="px-3 py-2.5 text-[13px] text-failed">{found.error}</p>}
          {!found.error && !found.hits?.length && !found.notes?.length && (
            <p className="px-3 py-2.5 text-[13px] text-fg-3">Nothing in {mate.name}'s past chats or notes matches “{found.q}”.</p>
          )}
          {(found.notes || []).map((n) => (
            <div key={n.id} data-slot="history-note" className="px-3 py-2 text-[12.5px] [&+&]:border-line [&+&]:border-t">
              <span className="text-fg-3">Note · </span>{n.text}{n.archived && <span className="text-fg-3"> · archived</span>}
            </div>
          ))}
          {(found.hits || []).map((hit) => <HistoryHit key={hit.ref} hit={hit} mate={mate} />)}
          {(found.indexing || found.keywordOnly) && (
            <p className="border-line border-t px-3 py-2 text-[11.5px] text-fg-3">
              {found.keywordOnly ? 'Keyword matches: search by meaning is off.' : 'Keyword matches: search by meaning is still indexing.'}
            </p>
          )}
        </div>
      )}
      <div data-slot="history-chats" className={GROUP}>
        {!page && <div className="flex h-[42px] items-center justify-center"><Spinner className="size-3.5 text-fg-3" /></div>}
        {page && !list.length && <p className="px-3 py-2.5 text-[13px] text-fg-3">No chats kept yet.</p>}
        {list.map((c) => {
          const kept = keptIds.has(c.head);
          return (
            <button
              key={c.head}
              type="button"
              data-slot="history-chat"
              data-head={c.head}
              data-kept={kept ? '' : undefined}
              onClick={() => {
                const row = teammateChats(mate.id).find((r) => r.id === c.head);
                if (row && !kept) window.connChat?.open(row);
                else openKept(mate.id, c.head, { title: c.title });
              }}
              className={cn(ROW, 'h-[42px] cursor-pointer hover:bg-hover')}>
              <span className="min-w-0 flex-1 truncate text-[13px]">{c.title || 'Chat'}</span>
              {kept && <span className="shrink-0 text-[11px] text-fg-3">Kept by Conn</span>}
              <span className="shrink-0 text-[11.5px] text-fg-3 tabular-nums">
                {shortDay(c.lastAt)} · {providerLabel(c.provider || c.providers?.[0])} · {c.turns} {c.turns === 1 ? 'turn' : 'turns'}
              </span>
            </button>
          );
        })}
        {list.length < total && (
          <button type="button" className="w-full cursor-pointer border-line border-t px-3 py-2 text-left text-[12px] text-fg-3 hover:text-fg-2" onClick={() => loadChats(mate.id, { more: true, limit: HISTORY_PAGE })}>
            Show more
          </button>
        )}
      </div>

      <Dialog open={!!confirm} onOpenChange={(v) => { if (!v) setConfirm(null); }}>
        <DialogContent role="alertdialog" className="sm:max-w-sm">
          {confirm === 'wipe' ? (
            <>
              <DialogHeader>
                <DialogTitle>Delete {mate.name}'s history?</DialogTitle>
                <DialogDescription>
                  Delete the copy Conn keeps of {mate.name}'s {total} {total === 1 ? 'chat' : 'chats'} ({bytesLabel(h?.bytes)})? {mate.name} can no longer search them.
                  The chats in {providerLabel(mate.provider)}'s own history are not touched, and neither are {mate.name}'s memories.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button variant="destructive" onClick={async () => { setConfirm(null); await wipeHistory(mate.id, mate.name); }}>Delete history</Button>
              </DialogFooter>
            </>
          ) : confirm && (
            <>
              <DialogHeader>
                <DialogTitle>Review all of {mate.name}'s past chats?</DialogTitle>
                <DialogDescription>
                  {confirm.turns
                    ? `${thousands(confirm.turns)} turns, about ${thousands(confirm.calls)} ${confirm.calls === 1 ? 'review' : 'reviews'}${confirm.model ? ` on ${confirm.model}` : ''}, one pass a minute. It stops early if the plan is nearly used.`
                    : 'There is nothing left to review.'}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button disabled={!confirm.turns} onClick={async () => { setConfirm(null); await reviewAll(mate.id, mate.name); }}>Review all</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ------------------------------------------------------------------ Skills

/* The skills from Conn's library this teammate is given (phase 6, spec 7.4),
   its own first. They live in Conn's library, not with the teammate: a click
   opens the skill in Customize's editor, and "Choose skills…" picks which of
   the library it gets. */
const chipOf = (s, mate) => (s.source === 'teammate' && s.owner === mate.id ? 'Its own'
  : s.source === 'teammate' ? `${teammateById(s.owner)?.name || 'A teammate'}'s`
    : s.source === 'builtin' ? 'Built in' : s.source === 'imported' ? 'Imported' : 'Yours');
const usedLine = (n) => (n ? `Used ${n} ${n === 1 ? 'time' : 'times'}` : 'Not used yet');

function SkillMenu({ mate, skill, onDelete }) {
  const [open, setOpen] = useState(false);
  usePaneCover(open);
  const own = skill.source === 'teammate' && skill.owner === mate.id;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`More for ${skill.name}`} title="More" className="shrink-0 text-fg-3">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => openSkills({ skill: skill.name })}>
          <PencilIcon />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => assignSkill(skill.name, withTeammate(skill.assign, mate.id, false))}>
          <CircleMinusIcon />
          Take away from {mate.name}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSkills({ skill: skill.name })}>
          <HistoryIcon />
          Versions
        </DropdownMenuItem>
        {own && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onDelete(skill)}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SkillsSection({ mate }) {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  const [doomed, setDoomed] = useState(null);
  const [choosing, setChoosing] = useState(false);
  usePaneCover(!!doomed);
  useEffect(() => { startSkills(); }, []);
  const loaded = allSkills() !== null;
  const given = givenTo(mate.id);
  const isOwn = (s) => s.source === 'teammate' && s.owner === mate.id;
  const skills = [...given.filter(isOwn), ...given.filter((s) => !isOwn(s))];
  const waiting = proposalsOf({ teammate: mate.id, open: true });
  return (
    <section data-slot="teammate-skills">
      <div className={SECTION_HEAD}>
        <span className="flex items-center gap-1.5"><ZapIcon className="size-3.5" />Skills · {skills.length}</span>
        <span className="flex items-center gap-0.5">
          <Button variant="ghost" size="xs" className="h-6 text-fg-3" onClick={() => setChoosing(true)}>Choose skills…</Button>
          <Button variant="ghost" size="xs" className="h-6 text-fg-3" onClick={() => openSkills({ create: true, teammate: mate.id })}>
            <PlusIcon />
            New skill
          </Button>
        </span>
      </div>
      <div className={GROUP}>
        {waiting.map((p) => (
          <button
            key={p.id}
            type="button"
            data-skill-proposal-row={p.id}
            className={cn(ROW, 'min-h-[44px] cursor-pointer py-2 hover:bg-hover')}
            onClick={() => openSkills({ proposal: p.id })}>
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-needs" />
            <span className="flex min-w-0 flex-1 flex-col items-start">
              <span className="max-w-full truncate text-[13px]">Suggests a change to <span className="font-medium">{p.title}</span></span>
              {p.why && <span className="max-w-full truncate text-[12px] text-fg-3">{p.why}</span>}
            </span>
            <span className="shrink-0 text-[12px] text-needs">Review</span>
          </button>
        ))}
        {!loaded && <div className="flex h-[42px] items-center justify-center"><Spinner className="size-3.5 text-fg-3" /></div>}
        {loaded && !skills.length && !waiting.length && (
          <p className="px-3 py-2.5 text-[13px] text-fg-3">
            {mate.name} has no skills yet. Choose some from Conn's library, or ask {mate.name} to save one after a job you will want done the same way.
          </p>
        )}
        {skills.map((sk) => (
          <div key={sk.name} data-skill={sk.name} className={cn(ROW, 'min-h-[50px] py-2 pr-1.5')}>
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left outline-none"
              title={`Open ${sk.name}`}
              onClick={() => openSkills({ skill: sk.name })}>
              <span className="flex max-w-full items-center gap-1.5">
                <span className="truncate font-medium text-[13px]">{sk.title || sk.name}</span>
                <span data-slot="skill-chip" className="shrink-0 rounded-full border border-line px-1.5 text-[10.5px] leading-[16px] text-fg-3">{chipOf(sk, mate)}</span>
              </span>
              <span className="max-w-full truncate text-[12px] text-fg-3">{sk.description}</span>
              <span className="text-[11px] text-fg-3/80">{usedLine(sk.usage?.count || 0)}</span>
            </button>
            <SkillMenu mate={mate} skill={sk} onDelete={setDoomed} />
          </div>
        ))}
      </div>

      <SkillAssignDialog mate={mate} open={choosing} onOpenChange={setChoosing} />
      <Dialog open={!!doomed} onOpenChange={(next) => { if (!next) setDoomed(null); }}>
        <DialogContent role="alertdialog" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete the skill {doomed?.name}?</DialogTitle>
            <DialogDescription>It goes from Conn's library, and {mate.name} stops being told about it from the next chat. Undo brings it back for a few seconds.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDoomed(null)}>Cancel</Button>
            <Button variant="destructive" onClick={async () => { const s = doomed; setDoomed(null); await removeSkill(s.name); }}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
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

// ------------------------------------------------------------------- Knows

const ago = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

/* Project work (teammates phase 6c): the projects this teammate may hand
   work to, and the work it handed out, live first. A row opens the project
   chat at the task. */
function ProjectWorkSection({ mate }) {
  useSyncExternalStore(subscribeProjectWork, getProjectWorkVersion, getProjectWorkVersion);
  useEffect(() => { loadProjectWork(); }, []);
  const projects = mate.projects || [];
  const all = projectWorkOf(mate.id);
  const live = all.filter((e) => LIVE_WORK.has(e.state));
  const shown = [...live, ...all.filter((e) => !LIVE_WORK.has(e.state))].slice(0, 12);
  return (
    <section data-slot="teammate-project-work" className="mt-[22px]">
      <div className={cn(SECTION_HEAD, 'mt-0')}>
        <span className="flex items-center gap-1.5"><FolderIcon className="size-3.5" />Project work · {live.length} running</span>
        <button type="button" className={SECTION_LINK} onClick={() => openEditor(mate)}>Edit projects</button>
      </div>
      <p data-slot="teammate-projects-line" className="-mt-1 mb-2 px-0.5 text-[12px] text-fg-3">
        {projects.length
          ? `${mate.name} can start work in ${projects.map((x) => x.name).join(', ')}.`
          : `No projects yet. Add one in the editor and ${mate.name} can hand engineering work to it.`}
      </p>
      <div className={GROUP}>
        {!shown.length && <p className="px-3 py-2.5 text-[13px] text-fg-3">Nothing handed out yet.</p>}
        {shown.map((e) => {
          const on = LIVE_WORK.has(e.state);
          const tone = e.state === 'waiting' ? 'text-needs' : e.state === 'failed' ? 'text-failed' : on ? 'text-working' : 'text-fg-3';
          return (
            <button
              key={e.id}
              type="button"
              data-project-work={e.id}
              data-state={e.state}
              title={e.task}
              className={cn(ROW, 'h-[46px] cursor-pointer hover:bg-hover focus-visible:bg-hover')}
              onClick={() => openProjectWork(e)}>
              {on && e.state !== 'waiting' ? <Spinner className={cn('size-4 shrink-0', tone)} /> : <FolderIcon className={cn('size-4 shrink-0', tone)} />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-[13px]">{e.title}</span>
                <span className="truncate text-[12px] text-fg-3">
                  {e.project?.name} · <span className={tone}>{WORK_WORDS[e.state] || e.state}</span> · {ago(e.at)}
                </span>
              </span>
              <ChevronRightIcon className="size-3.5 shrink-0 text-fg-3" />
            </button>
          );
        })}
      </div>
    </section>
  );
}

const KNOWS = [
  ['work', ListTodoIcon, 'Open work'],
  ['projects', FolderIcon, 'Project work'],
  ['memory', BookmarkIcon, 'Memory'],
  ['skills', ZapIcon, 'Skills'],
  ['history', HistoryIcon, 'History'],
];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* What the teammate carries from chat to chat, one row each with what is in
   it on the right; a row opens the section in place, with Back. */
function Knows({ mate, showing, drill, setDrill }) {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useSyncExternalStore(subscribeProjectWork, getProjectWorkVersion, getProjectWorkVersion);
  useEffect(() => { startMemory(); startSkills(); startRecall(); loadProjectWork(); }, []);
  useEffect(() => {
    if (!showing) return;
    loadWork(mate.id);
    loadMemory(mate.id);
    loadStatus();
    loadChats(mate.id);
  }, [showing, mate.id]);

  if (drill) {
    const label = KNOWS.find(([k]) => k === drill)?.[2] || '';
    return (
      <div data-slot="knows-section" data-section={drill}>
        <button
          type="button"
          data-slot="knows-back"
          onClick={() => setDrill(null)}
          className="mt-[18px] -mb-2 flex cursor-pointer items-center gap-1 rounded-sm text-[12px] text-fg-3 outline-none hover:text-fg focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <ChevronLeftIcon className="size-3.5" />
          Knows
          <span className="sr-only">, back from {label}</span>
        </button>
        {drill === 'work' && <WorkSection mate={mate} showing={showing} />}
        {drill === 'projects' && <ProjectWorkSection mate={mate} />}
        {drill === 'memory' && <MemorySection mate={mate} showing={showing} />}
        {drill === 'skills' && <SkillsSection mate={mate} />}
        {drill === 'history' && <HistorySection mate={mate} showing={showing} />}
      </div>
    );
  }

  const open = (workOf(mate.id) || []).filter((w) => w.state === 'open').length;
  const notes = (entriesOf(mate.id) || []).filter((m) => !m.deleted && !m.archived).length;
  const skills = givenTo(mate.id).length;
  const waiting = proposalsOf({ teammate: mate.id, open: true }).length;
  const chats = chatsOf(mate.id)?.total ?? statusOf(mate.id)?.chats ?? 0;
  const out = projectWorkOf(mate.id).filter((e) => LIVE_WORK.has(e.state)).length;
  const projects = (mate.projects || []).length;
  const value = {
    work: open ? `${open} open` : 'Nothing open',
    projects: out ? `${out} running` : projects ? plural(projects, 'project') : 'None',
    memory: mate.memory === false ? 'Off' : `${notes} saved`,
    skills: waiting ? `${skills} · ${waiting} to review` : `${skills} given`,
    history: mate.history === false ? 'Off' : plural(chats, 'chat'),
  };
  const loud = { projects: out > 0, skills: waiting > 0 };
  return (
    <section data-slot="knows" className="mt-[22px]">
      <div className={GROUP}>
        {KNOWS.map(([key, Icon, label]) => (
          <button
            key={key}
            type="button"
            data-knows={key}
            className={cn(ROW, 'h-[44px] cursor-pointer hover:bg-hover focus-visible:bg-hover')}
            onClick={() => setDrill(key)}>
            <Icon className="size-4 shrink-0 text-fg-2" />
            <span className="flex-1 truncate font-medium text-[13px]">{label}</span>
            <span data-slot="knows-value" className={cn('shrink-0 text-[12.5px] tabular-nums', loud[key] ? (key === 'skills' ? 'text-needs' : 'text-working') : 'text-fg-3')}>{value[key]}</span>
            <ChevronRightIcon className="size-3.5 shrink-0 text-fg-3" />
          </button>
        ))}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------- panel

// The header's state, a dot and a word.
const STATE_WORD = {
  working: ['Working', 'text-working', 'bg-working'],
  waiting: ['Needs you', 'text-needs', 'bg-needs'],
  failed: ['Failed', 'text-failed', 'bg-failed'],
};

const SEG_LIST = 'mx-auto mt-[18px] mb-1 h-auto gap-0.5 rounded-full border border-line bg-raised p-0.5';
const SEG_TAB = cn(
  'h-[26px] flex-none rounded-full border-0 px-3 text-[12.5px] font-medium text-fg-3 hover:text-fg',
  'data-[state=active]:bg-sheet data-[state=active]:text-fg data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/.08),inset_0_0_0_1px_hsl(var(--line))]',
  'dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-sheet dark:data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/.25),inset_0_0_0_1px_hsl(var(--line))]',
);

function Profile({ mate, st, showing, polling, tab, setTab, drill, setDrill }) {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  const memoryVersion = useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  // Asked to open at a section (the editor's counts, the palette's Open
  // Ada's memory): Knows, at that section.
  useEffect(() => {
    const f = takeFocus(mate.id);
    if (!f) return;
    setTab('knows');
    setDrill(f.section === 'skills' ? 'skills' : 'memory');
  }, [memoryVersion, mate.id, setTab, setDrill]);
  // The same status the rail and Home read, so project work out or a card
  // waiting on the person says so here too.
  useSyncExternalStore(subscribeProjectWork, getProjectWorkVersion, getProjectWorkVersion);
  useSyncExternalStore(subscribeActions, getActionsVersion, getActionsVersion);
  const { state } = teammateStatus(mate);
  const [word, tone, dot] = STATE_WORD[state] || ['Idle', 'text-fg-3', 'bg-fg-3/60'];
  // What the teammate spent in the last 30 days, its reviews included.
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useEffect(() => { startRecall(); if (showing) loadUsage(30); }, [showing, mate.id]);
  const cost = costLine(usageOf(mate.id));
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
        <TeammateAvatar teammate={mate} size={88} state={state} computer={st.state === 'running' && !!mate.computer} className="mb-3" />
        <h3 data-slot="teammate-panel-name" className="max-w-full truncate font-semibold text-[18px] tracking-[-0.01em]">{mate.name}</h3>
        <p data-slot="teammate-panel-role" className="flex max-w-full items-center justify-center gap-1.5 truncate text-[13px] text-fg-3">
          {mate.lead && <LeadChip />}
          <span className="truncate">{mate.role || runsOn(mate)}</span>
        </p>
        <p data-slot="teammate-panel-state" data-state={state} className={cn('flex items-center gap-1.5 text-[12.5px]', tone)}>
          <span aria-hidden="true" className={cn('size-[7px] rounded-full', dot)} />
          {word}
        </p>
        <TabsList className={SEG_LIST}>
          <TabsTrigger value="activity" className={SEG_TAB}>Activity</TabsTrigger>
          <TabsTrigger value="knows" className={SEG_TAB} onClick={() => tab === 'knows' && setDrill(null)}>Knows</TabsTrigger>
          <TabsTrigger value="library" className={SEG_TAB}>Library</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="activity">
        <Activity mate={mate} st={st} polling={polling} cost={cost} />
      </TabsContent>
      <TabsContent value="knows">
        <Knows mate={mate} showing={showing && tab === 'knows'} drill={drill} setDrill={setDrill} />
      </TabsContent>
      <TabsContent value="library">
        <Library mate={mate} st={st} showing={showing && tab === 'library'} />
      </TabsContent>
    </Tabs>
  );
}

export default function TeammatePanel() {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  const { rightOpen } = useLayout();
  const top = useSyncExternalStore(subscribeTop, onTop, onTop);
  const visible = useSyncExternalStore(subscribeVisible, windowVisible, windowVisible);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const [tab, setTab] = useState('activity');
  // Which of Knows' sections is open, if any; a teammate change closes it.
  const [drill, setDrill] = useState(null);
  const showing = rightOpen && top;
  const mate = teammateById(teammatesState().active);
  const st = (mate && computerOf(mate.id)) || { state: 'absent' };

  useEffect(() => { if (mate?.computer) loadComputer(mate.id); }, [mate?.id, mate?.computer]);
  useEffect(() => { setDrill(null); }, [mate?.id]);

  const editor = routinesState().editor;
  const routine = editor?.surface === 'profile' ? routineById(editor.id) : null;
  const editing = routine && routine.teammate === mate?.id;
  const polling = !editing && showing && visible && tab === 'activity' && !viewerOn();

  return (
    // The Profile is the teammate's own surface, so its switches, meters and
    // focus rings wear its colour, as its chat does (#agent-root).
    <div id="teammate-panel" data-slot="teammate-panel" data-tour="teammate-profile" className="flex h-full min-h-0 flex-col" style={tintStyle(mate)} hidden={!showing || undefined}>
      {/* Drawn only while it is the tab in front: a hidden panel's own
          Activity | Library tabs would otherwise sit in the column's DOM as
          if they were the strip's, in chats that never opened it. */}
      {!top ? null : editing ? (
        <RoutinePanel key={routine.id} id={routine.id} onClose={() => closeRoutineEditor('profile')} />
      ) : mate ? (
        <Profile mate={mate} st={st} showing={showing} polling={polling} tab={tab} setTab={setTab} drill={drill} setDrill={setDrill} />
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
