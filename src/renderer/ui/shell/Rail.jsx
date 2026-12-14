/* The conversation list. Search and a "+" up top; the teammates you pinned as
   large faces; filter tabs; then one list: teammates first, one row each the
   way a messenger lists people (a face, a name, a role, the last thing they
   said), then one section per open project holding that folder's chats that
   belong to no teammate, newest first.

   The shadcn Sidebar runs with collapsible="none": the resizable panel around
   it owns the width and the collapsing, so all this needs from the component is
   its structure and its palette. The folders fold on their own, which is a
   different thing and belongs to the Collapsible inside each group. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { RENAME_MAX } from '../../../shared/chat-title';
import { useCommandState } from 'cmdk';
import {
  CheckCheckIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, CircleCheckIcon, EllipsisIcon, FolderIcon, FolderMinusIcon, FolderOpenIcon,
  FolderPlusIcon, GitForkIcon, MessageSquareIcon, PencilIcon, PinIcon, PinOffIcon, PlusIcon, RotateCcwIcon, SearchIcon, SquarePenIcon,
  Trash2Icon, UserRoundPlusIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { railBadge } from './chat-attention.js';
import { IDLE } from '@/lib/activity';
import { formatChord, keyOf } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { useSettings } from '../useSettings';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
} from '@/components/ui/sidebar';
import { closeProject, needsFolder, openFolder, project } from '../../project.js';
import { shortPath, useProject } from '../useProject.js';
import {
  activeKey, activeProject, canMarkDone, doneOpen, forgetPin, getRailVersion, grouped, isDone, isPinned, isProjectPinned, isSaved, markAllDone, markDone,
  pinChat, pinProject, projectOpen, railFilter, refreshRail, relative, setDoneOpen, setProjectOpen, subscribeRail, teammateChats, latestTeammateChat,
  teammateState,
} from './rail-store';
import { toast } from './toast';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { ProviderLogo } from '@/components/provider-logo';
import { TeammateBot } from '@/components/teammate-bot';
import { STARTERS, TEMPLATES } from '../../../shared/teammate-templates.js';
import { hexOf } from '../../../shared/teammate.js';
import { statusTone, teammateStatus } from './teammate-status.js';
import { getTeamVersion, loadTeam, subscribeTeam } from './team-store.js';
import { getRoutinesVersion, loadRoutines, subscribeRoutines, teammateRoutines } from './routines-store.js';
import { getMemoryVersion, loadCounts, memoryCount, startMemory, subscribeMemory } from './memory-store.js';
import { getSkillsVersion, ownedBy, startSkills, subscribeSkills } from './skills-store.js';
import {
  bytesLabel, getRecallVersion, loadStatus as loadRecallStatus, startRecall, statusOf as recallStatusOf, subscribeRecall,
} from './recall-store.js';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  askRemoveTeammate, getTeammatesVersion, loadTeammates, openEditor, runsOn, subscribeTeammates, teammateById, teammatesState,
} from './teammates-store.js';
import { delegatedBy, getWorkVersion, subscribeWork } from './work-store.js';
import { getActionsVersion, subscribeActions } from './actions-store.js';
import { computerOf, getComputersVersion, isRunning, loadComputer, subscribeComputers } from './computers-store.js';

/* The box is a contenteditable, not the textarea this used to reach for, so
   focusing it was quietly doing nothing. A new chat you have to click into is
   half a new chat. The frame is for the chat to be on screen first. */
const focusComposer = () =>
  requestAnimationFrame(() => window.connChat?.focusComposer?.());

/* The repository a worktree folder belongs to, by where Conn and Claude Code
   put them (<repo>/.claude/worktrees/<name>), so the rail can say "of shop"
   rather than show the worktree as a project of its own. */
function worktreeOf(dir) {
  const m = /[\\/]([^\\/]+)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(dir || '');
  return m ? `of ${m[1]}` : null;
}

/* Starting a chat in a folder by name rather than in whichever one the window
   is looking at. The folder is unfolded on the way: a chat whose row lands in a
   shut group is a chat that looks like it was never made. */
function startChatIn(dir) {
  if (!dir) return;
  setProjectOpen(dir, true);
  window.connChat?.newChat(dir);
  focusComposer();
}

/* The folder New chat means: the one the chat on screen runs in, which is not
   always the one the window is focused on. A chat with no folder counts, so
   New chat from one starts another. */
const hereDir = () => activeProject() || project.focused || project.dir;

function useRail() {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  useSyncExternalStore(subscribeActions, getActionsVersion, getActionsVersion);
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  // The store owns which folders are open and what is in them, including the
  // fold state, which has to survive a restart.
  useEffect(() => { refreshRail(); loadTeammates(); loadTeam(); }, []);
}

// The pinned strip holds this many; a fifth pin waits for a free place.
const PIN_MAX = 4;

/* A teammate's newest chat, wherever it ran. One in a folder the window has
   not got is reached by opening that folder first; the rail then lists it,
   with the agent it ran on, and it opens like any other. With none, a new
   one. */
export async function openTeammate(teammate) {
  let chat = latestTeammateChat(teammate.id);
  if (chat?.dir && !grouped().some((folder) => folder.dir === chat.dir)) {
    const stored = chat;
    const res = await window.conn.project.open({ dir: stored.dir }).catch((e) => ({ error: e.message }));
    if (res?.error) toast(`Could not open ${teammate.name}'s folder`, res.error, [{ label: 'OK' }]);
    await refreshRail();
    chat = latestTeammateChat(teammate.id);
  }
  if (chat) window.connChat?.open(chat);
  else await window.connChat?.startTeammate(teammate);
  focusComposer();
}

async function pinTeammate(teammate, on) {
  const res = await window.conn.teammates.update(teammate.id, { pinned: on }).catch((e) => ({ error: e.message }));
  const error = res?.error || (res?.fields && Object.values(res.fields)[0]);
  if (error) toast(`Could not ${on ? 'pin' : 'unpin'} ${teammate.name}`, error, [{ label: 'OK' }]);
}

/* The one mark at a row's end. Working has none: the ring on the face says
   it. Finished while you were away is the unread dot. */
function StatusMark({ state, done = false }) {
  if (state === 'waiting') {
    return <span data-slot="needs-dot" aria-label="Needs you" className="mx-[3px] size-2 shrink-0 rounded-full bg-needs shadow-[0_0_0_3px_hsl(var(--needs)/.22)]" />;
  }
  if (state === 'failed') return <span data-slot="failed-mark" aria-label="Failed" className="mx-[3px] size-2 shrink-0 rounded-full bg-failed" />;
  if (state === 'finished') return <span data-slot="finished-dot" aria-label="Unread" className="mx-[3px] size-2 shrink-0 rounded-full bg-info" />;
  if (done) return <CircleCheckIcon aria-label="Completed" className="size-3.5 shrink-0 text-fg-3" />;
  return null;
}

function TeammateMenu({ teammate, onDelete, pinFull }) {
  const fresh = () => { window.connChat?.startTeammate(teammate); focusComposer(); };
  return (
    <ContextMenuContent>
      <ContextMenuItem onSelect={fresh}>
        <SquarePenIcon />
        New conversation
      </ContextMenuItem>
      <ContextMenuItem disabled={!teammate.pinned && pinFull} onSelect={() => pinTeammate(teammate, !teammate.pinned)}>
        {teammate.pinned ? <PinOffIcon /> : <PinIcon />}
        {teammate.pinned ? 'Unpin' : pinFull ? `Pin (${PIN_MAX} pinned already)` : 'Pin'}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => openEditor(teammate)}>
        <PencilIcon />
        Edit
      </ContextMenuItem>
      {onDelete && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={() => onDelete(teammate)}>
            <Trash2Icon />
            Delete
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}

/* One teammate, as a messenger draws a contact. The second line is the
   status line Home's card shows (teammate-status.js): what its chat is doing
   now, or the last thing it said, or what it runs next. What it runs on is a
   config fact, not a status, so it is only the line's tooltip. (The row's
   own title stays the bare name: scripts read rows by it.) */
function TeammateRow({ teammate, current, onDelete, pinFull }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  useSyncExternalStore(subscribeTeam, getTeamVersion, getTeamVersion);
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  // Main's record covers a chat in a folder this window has not got open, so
  // the row still says when it last spoke.
  const latest = latestTeammateChat(teammate.id);
  const status = teammateStatus(teammate);
  const { state } = status;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={current}
            title={teammate.name}
            data-teammate={teammate.id}
            data-tour="teammate-row"
            data-activity={state}
            className="h-auto gap-[11px] rounded-lg px-2.5 py-2 font-normal data-[active=true]:bg-hover data-[active=true]:font-normal"
            onClick={() => openTeammate(teammate)}>
            <TeammateAvatar teammate={teammate} size={36} state={state} lead={!!teammate.lead} computer={teammate.computer && isRunning(teammate.id)} />
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="flex min-w-0 items-center gap-1.5">
                {/* The name is who this is, so it is the last thing to give
                    way. The line wraps rather than squeezes: the role chip
                    drops to a second line, clipped out of sight, as soon as
                    it would not fit at a readable width beside the name, and
                    the name truncates only when it alone is wider than the
                    row. Lead is the crown on the face. */}
                <span data-slot="teammate-head" className="flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-hidden">
                  <span className="max-w-full shrink-0 truncate text-[14px] font-medium tracking-[-0.005em]">{teammate.name}</span>
                  {teammate.lead && <span className="sr-only">, lead</span>}
                  {teammate.role && (
                    <span data-slot="role-chip" className="inline-flex h-[18px] min-w-0 max-w-fit grow basis-[4.5rem] items-center rounded-full border border-line px-1.5 text-[11px] text-fg-3">
                      <span className="truncate">{teammate.role}</span>
                    </span>
                  )}
                </span>
                {latest?.at > 0 && (
                  <span className="shrink-0 pl-1.5 text-[11.5px] text-fg-3 tabular-nums">{relative(latest.replyAt || latest.at)}</span>
                )}
              </span>
              <span className="flex min-w-0 items-center gap-2">
                <span
                  data-slot="teammate-line"
                  data-team-line={status.team}
                  title={runsOn(teammate)}
                  className={cn('min-w-0 flex-1 truncate text-[13px]', statusTone(status))}>
                  {status.line}
                </span>
                <StatusMark state={state} />
              </span>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </ContextMenuTrigger>
      <TeammateMenu teammate={teammate} onDelete={onDelete} pinFull={pinFull} />
    </ContextMenu>
  );
}

/* The pinned teammates, as large faces across the top. Not a row: it has no
   data-teammate, so anything looking a teammate up by id finds its row. */
function PinnedStrip({ list, active }) {
  const pins = list.filter((t) => t.pinned).slice(0, PIN_MAX);
  if (!pins.length) return null;
  return (
    <div data-slot="pinned-teammates" className="flex gap-1.5 px-3 pt-2.5 pb-1.5">
      {pins.map((t) => <PinnedTeammate key={t.id} teammate={t} current={active === t.id} />)}
    </div>
  );
}

function PinnedTeammate({ teammate, current }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const { state } = teammateState(teammateChats(teammate.id));
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          data-pinned-teammate={teammate.id}
          title={teammate.name}
          aria-label={`${teammate.name}, pinned`}
          aria-current={current || undefined}
          onClick={() => openTeammate(teammate)}
          className={cn(
            'relative flex w-16 shrink-0 cursor-pointer flex-col items-center gap-[7px] rounded-[10px] pt-2 pb-1.5 transition-colors hover:bg-hover',
            current && 'bg-hover',
          )}>
          <TeammateAvatar teammate={teammate} size={44} state={state} lead={!!teammate.lead} computer={teammate.computer && isRunning(teammate.id)} />
          {state === 'finished' && (
            <span aria-label="Unread" className="absolute top-1 right-2 size-[11px] rounded-full bg-info ring-2 ring-list" />
          )}
          <span className={cn('max-w-[60px] truncate text-[12px]', current ? 'text-fg' : 'text-fg-2')}>{teammate.name}</span>
        </button>
      </ContextMenuTrigger>
      <TeammateMenu teammate={teammate} pinFull={false} />
    </ContextMenu>
  );
}

// The fold for the Teammates section, kept with the folders' folds. A team of
// twenty would otherwise push the projects off the bottom of the rail.
const TEAM_FOLD = 'conn:teammates';

function Teammates({ list, onDelete, only }) {
  const { active } = teammatesState();
  const open = projectOpen(TEAM_FOLD);
  const pinFull = list.filter((t) => t.pinned).length >= PIN_MAX;
  const shown = only ? list.filter((t) => only.has(t.id)) : list;
  if (only && !shown.length) return null;

  return (
    <Collapsible asChild open={open} onOpenChange={(next) => setProjectOpen(TEAM_FOLD, next)}>
      <SidebarGroup className="group/team gap-0.5 px-1.5 py-1">
        <SidebarGroupLabel asChild className={cn(SECTION_LABEL, 'cursor-pointer hover:text-fg-2')}>
          <CollapsibleTrigger data-slot="teammates-fold">
            Teammates
            {!!shown.length && <span className="ml-1.5 font-normal tabular-nums text-fg-3/80">{shown.length}</span>}
            <ChevronRightIcon className="ml-1 !size-3 transition-transform group-data-[state=open]/team:rotate-90" />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <SidebarGroupAction className={SECTION_ACTION} title="New teammate" aria-label="New teammate" data-tour="new-teammate" onClick={() => openEditor()}>
          <PlusIcon />
        </SidebarGroupAction>
        <CollapsibleContent asChild>
          <SidebarGroupContent>
            {shown.length ? (
              <SidebarMenu className="gap-px">
                {shown.map((t) => (
                  <TeammateRow key={t.id} teammate={t} current={active === t.id} onDelete={onDelete} pinFull={pinFull} />
                ))}
              </SidebarMenu>
            ) : (
              <TeamEmpty />
            )}
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

// No teammates yet: the starters, each a click from a filled-in editor.
const STARTER_BOTS = STARTERS.filter((t) => t.mark);
const CATALOGUE_SIZE = TEMPLATES.filter((t) => t.mark).length;

function TeamEmpty() {
  return (
    <div data-slot="teammates-empty" className="flex flex-col gap-3 px-1 pt-1 pb-2">
      <div className="flex items-end justify-center gap-2 pt-3" aria-hidden="true">
        {STARTER_BOTS.slice(0, 3).map((t) => <TeammateBot key={t.id} mark={t.mark} hex={hexOf(t.color)} size={40} lively />)}
      </div>
      <div className="px-2 text-center">
        <div className="font-medium text-[13.5px] text-foreground">Build your team</div>
        <p className="mt-1 text-[12px] leading-snug text-fg-3">Agents with a name, a job and their own memory. Message them like people.</p>
      </div>
      <div className="flex flex-col gap-px">
        {STARTER_BOTS.map((t) => (
          <button key={t.id} type="button" title={t.pitch} data-starter={t.id}
            className="group/starter flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover"
            onClick={() => openEditor(null, { template: t })}>
            <TeammateBot mark={t.mark} hex={hexOf(t.color)} size={26} lively={false} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-foreground">{t.role}</span>
              <span className="block truncate text-[11.5px] text-fg-3">{t.pitch}</span>
            </span>
            <PlusIcon className="size-3.5 shrink-0 text-fg-3 opacity-0 transition-opacity group-hover/starter:opacity-100" />
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-1 px-1">
        <Button size="sm" className="w-full" onClick={() => openEditor()}>
          <UserRoundPlusIcon />
          New teammate
        </Button>
        <Button size="sm" variant="ghost" className="w-full text-fg-2" onClick={() => window.connChat?.customize()}>
          Browse all {CATALOGUE_SIZE} in Marketplace
        </Button>
      </div>
    </div>
  );
}

// "312 MB": a disk size the way a file manager says it.
function bytes(n) {
  if (!(n >= 0)) return '';
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i += 1; }
  return `${i ? v.toFixed(v < 10 ? 1 : 0) : v} ${units[i]}`;
}

/* Removing a teammate. Its chats are not touched: they go back under the
   folders they ran in, as plain chats, so the question says that. A teammate
   with a computer is asked about that too, with what its home holds; the
   default keeps it, because a home is files nobody can get back. */
/* The routines that go with a teammate, named, so deleting one is not a
   surprise the next morning. */
function routinesGone(teammate) {
  const mine = teammate ? teammateRoutines(teammate.id) : [];
  if (!mine.length) return null;
  const names = mine.map((r) => `"${r.name}"`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return <span data-slot="teammate-routines-gone"> {mine.length === 1 ? 'Its routine' : `Its ${mine.length} routines`} {list} {mine.length === 1 ? 'is' : 'are'} deleted with it.</span>;
}

/* Its notes and the skills it made go with it: the notes are its alone,
   and the skills it saved are deleted from Conn's library with it (phase 6,
   the owner's decision 3). Skills it was only given stay. Said with the
   counts, so nothing is a surprise. */
function memoryGone(teammate) {
  if (!teammate) return null;
  const n = memoryCount(teammate.id);
  const k = ownedBy(teammate.id).length;
  if (!n && !k) return null;
  const parts = [n && (n === 1 ? 'its 1 memory' : `its ${n} memories`), k && (k === 1 ? 'the 1 skill it made' : `the ${k} skills it made`)].filter(Boolean);
  return (
    <span data-slot="teammate-memory-gone">
      {' '}{parts.join(' and ').replace(/^i/, 'I').replace(/^t/, 'T')} {n + k === 1 ? 'is' : 'are'} deleted with it.
      {k > 0 && ' Skills it was only given stay in the library.'}
    </span>
  );
}

/* The copy Conn kept of its chats goes with it (phase 5b): said with how
   much, so the person knows what they lose besides the notes. */
function historyGone(teammate) {
  const h = teammate ? recallStatusOf(teammate.id) : null;
  if (!h?.chats) return null;
  return (
    <span data-slot="teammate-history-gone">
      {' '}The copy Conn kept of {h.chats === 1 ? 'its 1 chat' : `its ${h.chats} chats`} ({bytesLabel(h.bytes)}) is deleted too.
    </span>
  );
}

function ConfirmRemoveTeammate({ teammate, onCancel, onConfirm }) {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useEffect(() => { if (teammate) { startMemory(); loadCounts(); startSkills(); startRecall(); loadRecallStatus(); } }, [teammate?.id]);
  const [working, setWorking] = useState(false);
  const [home, setHome] = useState(null);
  const [dropHome, setDropHome] = useState(false);

  useEffect(() => {
    setHome(null);
    setDropHome(false);
    if (!teammate) return undefined;
    let live = true;
    (async () => {
      const st = await loadComputer(teammate.id);
      if (!live || !st || !['running', 'sleeping', 'starting', 'error'].includes(st.state)) return;
      setHome({ size: null });
      const size = await window.conn.computers.size(teammate.id).catch(() => null);
      if (live) setHome({ size });
    })();
    return () => { live = false; };
  }, [teammate?.id]);

  return (
    <Dialog open={!!teammate} onOpenChange={(next) => { if (!next && !working) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {teammate?.name}?</DialogTitle>
          <DialogDescription>
            Its chats are kept. They move back under the folders they ran in, as plain chats.
            {routinesGone(teammate)}
            {memoryGone(teammate)}
            {historyGone(teammate)}
          </DialogDescription>
        </DialogHeader>
        {home && (
          <div className="flex items-start gap-2.5 rounded-md border px-3 py-2.5">
            <Checkbox id="drop-computer" checked={dropHome} onCheckedChange={(v) => setDropHome(v === true)} className="mt-0.5" />
            <Label htmlFor="drop-computer" className="flex flex-col items-start gap-0.5 font-normal">
              <span className="text-[13px]">Also delete its computer</span>
              <span className="text-muted-foreground text-xs">
                Its home{home.size != null ? ` (${bytes(home.size)})` : ''} goes too: the browser profile, downloads and settings. Your folder is not touched.
              </span>
            </Label>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={working} onClick={onCancel}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={working}
            onClick={async () => { setWorking(true); await onConfirm(teammate, { computer: !!home && dropHome }); setWorking(false); }}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* The Delete dialog, once for the window: the list's menu, the editor and
   Home all ask through the store. */
export function RemoveTeammate() {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const parting = teammatesState().parting;
  const removeTeammate = async (teammate, { computer = false } = {}) => {
    if (computer) {
      const gone = await window.conn.computers.remove(teammate.id, { volume: true }).catch((e) => ({ error: e.message }));
      if (gone?.error) toast(`Could not delete ${teammate.name}'s computer`, gone.error, [{ label: 'OK' }]);
    }
    const res = await window.conn.teammates.remove(teammate.id).catch((e) => ({ error: e.message }));
    askRemoveTeammate(null);
    if (res?.error) toast(`Could not delete ${teammate.name}`, res.error, [{ label: 'OK' }]);
    refreshRail();
    loadRoutines();
  };

  return <ConfirmRemoveTeammate teammate={parting} onCancel={() => askRemoveTeammate(null)} onConfirm={removeTeammate} />;
}

// Chats hang off their folder by the indent alone.
const SUB = 'mx-0 ml-3 border-l-0 px-0 pr-0';

const SECTION_LABEL = 'h-8 px-2.5 text-[11.5px] font-medium text-fg-3';
const SECTION_ACTION = 'top-[5px] right-2.5 size-[22px] text-fg-3 hover:bg-hover hover:text-fg [&>svg]:size-3.5';

// The hover actions float over the row's end on a fade, so the row does not
// keep the sidebar's room for them. The age then ends where the folder's does.
const ROW_END = 'group-has-data-[sidebar=menu-action]/menu-item:pr-2';
const ACTION_TOP = 'peer-data-[size=default]/menu-button:top-1.5';

/* What a chat row's tile and mark say: waiting on you, working, failed, or
   finished while you were away. */
function chatState(chat) {
  const activity = chat.activity ?? IDLE;
  if (activity.state === 'waiting' || chat.waiting) return 'waiting';
  if (railBadge(chat)?.tone === 'busy') return 'working';
  if (chat.failed) return 'failed';
  if (activity.state === 'finished') return 'finished';
  return 'idle';
}

/* The chip a row earns, and only when it says something is going on: working
   (or what keeps running in the background) and waiting on you. Unread and
   failed stay the quiet dot at the end. */
function stateChip(chat, state) {
  if (state === 'waiting') return { label: 'Needs you', tone: 'wait' };
  if (state !== 'working') return null;
  const badge = railBadge(chat);
  return { label: badge?.tone === 'busy' && badge.label !== 'working' ? badge.label : 'Running', tone: 'busy' };
}

/* One quiet line per chat: the title, and at the end only what means state.
   No age, no preview, no logo: the folder heading says where, and the list is
   newest first. A chat a teammate started keeps that teammate's face, and the
   agent's mark shows only where the folder mixes agents. What the agent is
   doing rides along for screen readers and as the chip's tooltip. */
/* Whether a folder's chats run on more than one agent, the one case a row
   still needs the agent's mark to tell them apart. */
const mixedAgents = (folder) => new Set([...folder.rows, ...folder.done].map((c) => c.agent || c.provider || 'claude')).size > 1;

function Row({ chat, current, onDelete, onRename, mixed = false }) {
  const done = isDone(chat);
  const saved = isSaved(chat);
  const pinned = isPinned(chat);
  const activity = chat.activity ?? IDLE;
  const state = chatState(chat);
  const live = activity.state !== 'idle' && !!activity.line;
  const chip = stateChip(chat, state);
  // A project chat a teammate started (phase 6c) wears that teammate's face.
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  const by = teammateById(chat.delegatedBy || delegatedBy({ key: chat.key, head: chat.id })?.teammate);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={current}
            title={chat.title}
            data-activity={activity.state}
            data-state-chip={chip?.tone}
            className={cn(
              'h-8 gap-2 rounded-lg py-0 pl-2.5 font-normal text-fg data-[active=true]:bg-hover data-[active=true]:font-normal',
              ROW_END,
              // While the actions show, the row gives them their width so the
              // title truncates before them instead of running under them.
              saved
                ? 'group-hover/menu-item:pr-[80px]! group-focus-within/menu-item:pr-[80px]!'
                : 'group-hover/menu-item:pr-[56px]! group-focus-within/menu-item:pr-[56px]!',
            )}
            onClick={() => window.connChat?.open(chat)}>
            {by ? (
              <span data-delegated-by={by.id} title={`Started by ${by.name}`} className="shrink-0">
                <TeammateAvatar teammate={by} size={16} />
              </span>
            ) : mixed && (
              <ProviderLogo id={chat.agent || chat.provider || 'claude'} className="size-3.5 shrink-0 text-fg-3" />
            )}
            <span className="min-w-0 flex-1 truncate text-[14px]">{chat.title}</span>
            {live && <span data-slot="activity-line" className="sr-only">{activity.line}</span>}
            {pinned && <PinIcon aria-label="Pinned" className="size-3 shrink-0 text-fg-3" />}
            {chip && (
              <Badge
                variant="secondary"
                title={live ? activity.line : undefined}
                className={cn(
                  'h-[18px] shrink-0 gap-1 rounded-full px-1.5 py-0 text-[10.5px] font-normal group-focus-within/menu-item:hidden group-hover/menu-item:hidden',
                  chip.tone === 'wait' ? 'bg-needs/15 text-needs' : 'bg-working/12 text-working',
                )}>
                {chip.tone === 'busy' && <span data-slot="working-ring" aria-hidden className="size-1.5 rounded-full bg-working motion-safe:animate-pulse" />}
                {chip.label}
              </Badge>
            )}
            {!chip && <StatusMark state={state} done={done} />}
          </SidebarMenuButton>
          <SidebarMenuAction
            showOnHover
            className={cn(saved ? 'right-14' : 'right-7', ACTION_TOP)}
            title={pinned ? 'Unpin' : 'Pin'}
            aria-label={`${pinned ? 'Unpin' : 'Pin'} ${chat.title}`}
            onClick={(e) => { e.stopPropagation(); pinChat(chat, !pinned); }}>
            <PinIcon />
          </SidebarMenuAction>
          {saved && (
            <SidebarMenuAction
              showOnHover
              className={cn('right-7 hover:text-working', ACTION_TOP)}
              title={done ? 'Move back to the list' : 'Mark completed'}
              aria-label={`${done ? 'Move back' : 'Mark completed'}: ${chat.title}`}
              onClick={(e) => { e.stopPropagation(); markDone(chat, !done); }}>
              {done ? <RotateCcwIcon /> : <CheckIcon />}
            </SidebarMenuAction>
          )}
          <SidebarMenuAction
            showOnHover
            className={cn('hover:text-destructive', ACTION_TOP)}
            title="Delete chat"
            aria-label={`Delete ${chat.title}`}
            onClick={(e) => { e.stopPropagation(); onDelete(chat); }}>
            <Trash2Icon />
          </SidebarMenuAction>
        </SidebarMenuItem>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => onRename(chat)}>
          <PencilIcon />
          Rename
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => pinChat(chat, !pinned)}>
          <PinIcon />
          {pinned ? 'Unpin' : 'Pin'}
        </ContextMenuItem>
        <ContextMenuItem disabled={!saved} onSelect={() => markDone(chat, !done)}>
          {done ? <RotateCcwIcon /> : <CheckIcon />}
          {done ? 'Move back to the list' : 'Mark completed'}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={() => onDelete(chat)}>
          <Trash2Icon />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/* The chats in a folder that have been marked done.

   Shut by default and counted on its own line, so a folder with two live chats
   and forty finished ones reads as two. It is a fold rather than a separate
   place: the chats are still that folder's, still open with one click, and
   still resumable. Nothing was archived and nothing moved on disk.

   It sits under the folder's own heading and above its live chats. The bottom
   of the list is where this belongs by rank, and it is also where you would
   never find it: a folder with ninety chats puts it ninety rows down. One quiet
   line at the top costs the live chats nothing and can always be reached.

   A folder with nothing put away draws no line at all. An empty "Completed 0"
   under every folder would be the same clutter this exists to remove. */
function Completed({ folder, active, onDelete, onRename }) {
  if (!folder.done.length) return null;
  const mixed = mixedAgents(folder);

  return (
    <Collapsible
      className="group/done mt-0.5"
      open={doneOpen(folder.dir)}
      onOpenChange={(open) => setDoneOpen(folder.dir, open)}>
      <CollapsibleTrigger
        className="ml-3 flex w-[calc(100%-0.75rem)] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] text-fg-3 transition-colors hover:text-fg-2">
        <ChevronRightIcon
          className="size-3.5 shrink-0 transition-transform group-data-[state=open]/done:rotate-90" />
        <span>Completed</span>
        <span className="ml-auto tabular-nums">{folder.done.length}</span>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <SidebarMenuSub className={SUB}>
          {folder.done.map((chat) => (
            <Row
              key={chat.key || chat.id}
              chat={chat}
              current={!!chat.key && chat.key === active}
              mixed={mixed}
              onDelete={onDelete}
              onRename={onRename} />
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

const HEAD_BUTTON = 'flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-list hover:text-fg';

/* One project and its chats, as a collapsible group: chevron, folder, name
   and how many chats it holds, the chats hanging under it. The Collapsible
   wraps the whole group, so the folder's row folds the chats under it and
   nothing else, and the trigger is the row itself rather than a chevron you
   have to aim at.

   The rows stay SidebarMenuItem rather than SidebarMenuSubItem. The row
   actions read their hover and active state off the menu-item group and the
   menu-button peer, and the sub variants carry neither. */
function Folder({ folder, active, current, onDelete, onRename, onRemove }) {
  const open = projectOpen(folder.dir);
  const pinned = isProjectPinned(folder.dir);
  const togglePin = async () => {
    const res = await pinProject(folder.dir, !pinned);
    if (res?.error) toast(`Could not ${pinned ? 'unpin' : 'pin'} ${folder.name}`, res.error, [{ label: 'OK' }]);
  };
  const rows = folder.rows;
  const mixed = mixedAgents(folder);
  const count = folder.rows.length + folder.done.length;
  const finishable = folder.rows.filter(canMarkDone);
  const worktree = worktreeOf(folder.dir);

  // No confirm: every chat it moves is one click from coming back.
  const markAll = async () => {
    const failed = await markAllDone(finishable);
    if (failed) toast(`Could not mark ${failed} of those chats completed`, 'They are still in the list.', [{ label: 'OK' }]);
  };

  return (
    <Collapsible
      className="group/folder"
      open={open}
      onOpenChange={(next) => setProjectOpen(folder.dir, next)}>
      <SidebarGroup className="gap-0 p-0">
        {/* The heading stays put while its chats scroll under it, so a folder
            with ninety chats does not scroll its own name away. It is opaque,
            in the list's own colour, so rows pass under it cleanly. */}
        <div
          className="group/head sticky -top-2 z-10 flex h-8 items-center gap-1 rounded-md bg-list pr-1 pl-2.5
            before:absolute before:inset-0 before:-z-10 before:rounded-md before:transition-colors hover:before:bg-hover">
          <CollapsibleTrigger
            title={folder.dir}
            className={cn(
              'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 text-[13px] font-medium [&>svg]:size-3.5 [&>svg]:shrink-0',
              current ? 'text-fg' : 'text-fg-2',
            )}>
            <ChevronDownIcon className="!size-3 text-fg-3 transition-transform group-data-[state=closed]/folder:-rotate-90" />
            {worktree ? <GitForkIcon /> : open ? <FolderOpenIcon /> : <FolderIcon />}
            <span className="truncate">{folder.name}</span>
            {!worktree && <span data-slot="folder-count" className="shrink-0 text-[12px] font-normal text-fg-3 tabular-nums">{count}</span>}
            {pinned && <PinIcon aria-label="Pinned" className="!size-3 text-fg-3" />}
            {worktree && (
              <span className="min-w-0 shrink truncate text-[11px] font-normal text-fg-3">{worktree}</span>
            )}
          </CollapsibleTrigger>

          <div className="flex items-center opacity-0 transition-opacity group-hover/head:opacity-100 focus-within:opacity-100 has-[[aria-haspopup=menu][aria-expanded=true]]:opacity-100">
            {/* A chat in this folder, started from the folder. It sits beside
                the name rather than inside it: the name is the fold's trigger,
                and a button inside a button is neither valid nor clickable. */}
            <button
              type="button"
              title={`New chat in ${folder.name}`}
              aria-label={`New chat in ${folder.name}`}
              className={HEAD_BUTTON}
              onClick={() => startChatIn(folder.dir)}>
              <PlusIcon className="size-3.5" />
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={`More for ${folder.name}`}
                  aria-label={`More for ${folder.name}`}
                  className={HEAD_BUTTON}>
                  <EllipsisIcon className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => startChatIn(folder.dir)}>
                  <PlusIcon />
                  New chat here
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={togglePin}>
                  {pinned ? <PinOffIcon /> : <PinIcon />}
                  {pinned ? 'Unpin project' : 'Pin project'}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!finishable.length} onSelect={markAll}>
                  <CheckCheckIcon />
                  Mark all completed
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => onRemove(folder)}>
                  <FolderMinusIcon />
                  Remove from this window
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <CollapsibleContent>
          <SidebarGroupContent className="pb-1">
            <Completed folder={folder} active={active} onDelete={onDelete} onRename={onRename} />

            {!rows.length && !folder.done.length ? (
              /* A folder you have just opened has no chats yet. Sitting where
                 the rows would, so the note reads as the folder's contents. */
              <button
                type="button"
                title="Start a chat in this folder"
                className="ml-3 flex w-[calc(100%-0.75rem)] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] text-fg-3 transition-colors hover:bg-hover hover:text-fg"
                onClick={() => startChatIn(folder.dir)}>
                <PlusIcon className="size-3.5 shrink-0" />
                Start a chat
              </button>
            ) : (
              <SidebarMenuSub className={SUB}>
                {rows.map((chat) => (
                  <Row
                    key={chat.key || chat.id}
                    chat={chat}
                    current={!!chat.key && chat.key === active}
                    mixed={mixed}
                    onDelete={onDelete}
                    onRename={onRename} />
                ))}
              </SidebarMenuSub>
            )}
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

/* The chats with no project, above the projects. They have no folder to fold,
   open or remove, so this is a plain list under a label with a way to start
   another one. */
function Chats({ folder, active, onDelete, onRename }) {
  const rows = folder.rows;
  const mixed = mixedAgents(folder);
  /* Empty, it would be a heading over nothing above the projects. New chat
     still offers "No folder, just chat". */
  if (!rows.length && !folder.done.length) return null;

  return (
    <SidebarGroup className="gap-0.5 px-1.5 py-1">
      <SidebarGroupLabel className={SECTION_LABEL}>Chats</SidebarGroupLabel>
      <SidebarGroupAction className={SECTION_ACTION} title="New chat without a folder" onClick={() => startChatIn(folder.dir)}>
        <PlusIcon />
      </SidebarGroupAction>
      <SidebarGroupContent>
        <Completed folder={folder} active={active} onDelete={onDelete} onRename={onRename} />
        <SidebarMenu className="gap-px">
          {rows.map((chat) => (
            <Row
              key={chat.key || chat.id}
              chat={chat}
              current={!!chat.key && chat.key === active}
              mixed={mixed}
              onDelete={onDelete}
              onRename={onRename} />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function StartWithText({ onStart }) {
  const search = useCommandState((s) => s.search).trim();
  const matches = useCommandState((s) => s.filtered.count);
  if (!search || matches) return null;

  return (
    <CommandItem forceMount value={`start a chat with ${search}`} onSelect={() => onStart(search)}>
      <SquarePenIcon />
      <span className="truncate">Start a chat with “{search}”</span>
    </CommandItem>
  );
}

/* Starting a chat somewhere other than here.

   New chat goes to the folder the chat on screen runs in, with no question.
   This is the question, for when that is not the folder you meant, and for a
   window that has no folder yet.

   Three ways to answer, in the order they are worth offering: a folder this
   window already holds, one you had open recently, or one you go and find. The
   last two have to be opened before a chat can run in them, which is why they
   go the long way round. */
function NewChatDialog({ open, onOpenChange }) {
  const window_ = useProject();
  const here = new Set((window_.projects || []).map((p) => p.dir));
  const recents = (window_.recents || []).filter((r) => !here.has(r.path)).slice(0, 8);
  // A teammate's own folder is the teammate's, not a place to start a chat of yours.
  const listed = (window_.projects || []).filter((p) => !p.own);

  /* Picking a folder here is choosing where to work, not only where to file the
     chat, so the window goes with it and the terminal, the files and the preview
     are the ones the chat is about to talk about. The plus on a folder heading
     is the other half of this: that one starts a chat over there and leaves you
     where you are. Opening a folder focuses it in main already. */
  const start = (dir) => {
    onOpenChange(false);
    window.conn.project.focus(dir);
    startChatIn(dir);
  };

  // Main answers with the folder it landed on, which is not always the one that
  // was asked for: a folder already open under another path is raised rather
  // than opened twice, and the picker can be dismissed.
  const openThenStart = async (dir) => {
    onOpenChange(false);
    const res = await openFolder(dir ? { dir } : {});
    if (!res || res.error || res.canceled) return;
    startChatIn(res.focused || res.dir || dir);
  };

  // Words that name no folder are taken as the first message, sent in the
  // folder New chat would have used, or with no folder at all when the window
  // has none yet.
  const startWith = (text) => {
    onOpenChange(false);
    startChatIn(needsFolder() ? window_.chats : hereDir());
    window.sendToAgent?.(text);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New chat"
      description="Pick the folder the chat runs in.">
      <CommandInput placeholder="Search folders" />
      <CommandList>
        <CommandEmpty>No folder by that name.</CommandEmpty>
        <StartWithText onStart={startWith} />

        {/* This one leaves the window where it is, because a chat with no
            folder has no files or shells to put beside it. */}
        {window_.chats && (
          <CommandGroup>
            <CommandItem value="no folder just chat" onSelect={() => { onOpenChange(false); startChatIn(window_.chats); }}>
              <MessageSquareIcon />
              <span>No folder, just chat</span>
            </CommandItem>
          </CommandGroup>
        )}

        {!!listed.length && (
          <CommandGroup heading="Open in this window">
            {listed.map((p) => (
              <CommandItem key={p.dir} value={`${p.name} ${p.dir}`} onSelect={() => start(p.dir)}>
                <FolderIcon />
                <span className="truncate">{p.name}</span>
                {/* Left to right. The composer's copy of this list runs the
                    paths rtl to keep the tail of a long one, which reads a
                    short path back to front: ~/projects/x comes out as
                    projects/x/~. There is room for the whole thing here. */}
                <span className="ml-auto truncate text-muted-foreground text-xs">
                  {shortPath(p.dir, window_.home)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {!!recents.length && (
          <CommandGroup heading="Recent">
            {recents.map((r) => (
              <CommandItem key={r.path} value={`${r.name} ${r.path}`} onSelect={() => openThenStart(r.path)}>
                <FolderIcon />
                <span className="truncate">{r.name}</span>
                <span className="ml-auto truncate text-muted-foreground text-xs">
                  {shortPath(r.path, window_.home)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Elsewhere">
          <CommandItem value="find browse folder machine" onSelect={() => openThenStart(null)}>
            <FolderPlusIcon />
            <span>Find a folder on this machine…</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

/* Taking a folder out of this window. Nothing on disk is touched: the folder,
   its files and its transcripts are all still there, and opening it again picks
   up where this left off. What does go is everything this window was running
   for it, which is the part worth asking about, and it is why this is a
   question rather than a click.

   The last folder cannot go. Main says so and the toast in project.js says it
   back, so this does not have to guess which one is last. */
function ConfirmRemove({ folder, onCancel, onConfirm }) {
  const [working, setWorking] = useState(false);

  return (
    <Dialog open={!!folder} onOpenChange={(next) => { if (!next && !working) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove this folder from the window?</DialogTitle>
          <DialogDescription>
            Its chats stop, its terminals close and its file watches go. Nothing is deleted:
            the folder stays on disk with its transcripts, and opening it again brings them back.
          </DialogDescription>
        </DialogHeader>

        <p className="truncate rounded-md bg-muted px-3 py-2 text-sm">{folder?.dir}</p>

        <DialogFooter>
          <Button variant="ghost" disabled={working} onClick={onCancel}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={working}
            onClick={async () => { setWorking(true); await onConfirm(folder); setWorking(false); }}>
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* The confirm. A transcript is the only copy of a conversation and this unlinks
   it, so the question gets asked, and it names the chat: the rail is a list of
   near-identical rows and the wrong one is easy to hit. */
function ConfirmDelete({ chat, onCancel, onConfirm }) {
  const [working, setWorking] = useState(false);

  return (
    <Dialog open={!!chat} onOpenChange={(next) => { if (!next && !working) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this chat?</DialogTitle>
          <DialogDescription>
            {chat?.busy
              ? 'This chat is mid-turn. Deleting stops it and removes its transcript for good.'
              : 'Its transcript goes with it, here and in the CLI that wrote it. This cannot be undone.'}
          </DialogDescription>
        </DialogHeader>

        <p className="truncate rounded-md bg-muted px-3 py-2 text-sm">{chat?.title}</p>

        <DialogFooter>
          <Button variant="ghost" disabled={working} onClick={onCancel}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={working}
            onClick={async () => { setWorking(true); await onConfirm(chat); setWorking(false); }}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* The name is the first thing typed, unless someone has typed another. The
   question names the chat it is about to replace, for the same reason delete
   does: the rail is a list of near-identical rows. */
function RenameDialog({ chat, onCancel, onConfirm }) {
  const [name, setName] = useState(chat?.title || '');
  const [working, setWorking] = useState(false);
  const trimmed = name.trim();

  return (
    <Dialog open={!!chat} onOpenChange={(next) => { if (!next && !working) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename this chat</DialogTitle>
          <DialogDescription>
            The new name is what the sidebar shows. The conversation itself stays as it is.
          </DialogDescription>
        </DialogHeader>

        <Input
          autoFocus
          value={name}
          maxLength={RENAME_MAX}
          placeholder="Chat name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !trimmed || trimmed === chat?.title || working) return;
            e.preventDefault();
            setWorking(true);
            onConfirm(chat, trimmed).finally(() => setWorking(false));
          }} />

        <DialogFooter>
          <Button variant="ghost" disabled={working} onClick={onCancel}>Cancel</Button>
          <Button
            disabled={working || !trimmed || trimmed === chat?.title}
            onClick={async () => { setWorking(true); await onConfirm(chat, trimmed); setWorking(false); }}>
            Rename
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


export default function Rail() {
  useRail();
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const { settings } = useSettings();
  const team = teammatesState().list;
  const filter = railFilter();
  const [doomed, setDoomed] = useState(null);
  const [naming, setNaming] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const [starting, setStarting] = useState(false);

  // Without a folder the chat has nowhere to run, so the picker opens instead.
  // Everywhere else New chat goes straight to a composer in the current folder.
  // The palette and the menu reach this through runCommand. The peek mounts a
  // second rail over the docked one, and closing it hands the docked one back.
  useEffect(() => {
    const before = window.connRail.newChat;
    const mine = () => (needsFolder() ? setStarting(true) : startChatIn(hereDir()));
    window.connRail.newChat = mine;
    return () => { if (window.connRail.newChat === mine) window.connRail.newChat = before; };
  }, []);

  // The chat header's … menu renames the chat on screen through the rail's own
  // dialog, so there is one rename and it checks the same limits.
  useEffect(() => {
    const before = window.connRail.renameActive;
    const mine = () => {
      const key = activeKey();
      const chat = key && grouped('', { teammates: true }).flatMap((f) => [...f.rows, ...f.done]).find((c) => c.key === key);
      if (chat) setNaming(chat);
      return !!chat;
    };
    window.connRail.renameActive = mine;
    return () => { if (window.connRail.renameActive === mine) window.connRail.renameActive = before; };
  }, []);

  // Whose computer is running, for the ring on the face. Asked once per
  // teammate with one; main pushes every change after that.
  const withComputer = team.filter((t) => t.computer).map((t) => t.id).join(',');
  useEffect(() => {
    for (const id of withComputer.split(',').filter(Boolean)) if (!computerOf(id)) loadComputer(id);
  }, [withComputer]);

  // A teammate's chats are drawn under the teammate, not under the folder,
  // and a teammate's own folder is not drawn at all: it is not a project.
  const all = grouped('', { teammates: false });
  const chats = all.find((f) => f.folderless);
  const folders = all.filter((f) => !f.folderless && !f.own);
  const active = activeKey();
  /* The folder holding the chat you are in. Its heading brightens, which is the
     one thing the rail was not saying: with three folders open and a chat from
     each on screen at some point, the row's own marker tells you which chat and
     nothing tells you whose. */
  const currentDir = folders.find((f) => [...f.rows, ...f.done].some((c) => c.key && c.key === active))?.dir;

  const remove = async (chat) => {
    const res = await window.connChat?.remove(chat);
    setDoomed(null);
    if (!res?.error) forgetPin(chat);
    // Deleting is one click and a confirm; failing at it silently would leave
    // the row sitting there looking like nothing happened.
    if (res?.error) toast('Could not delete that chat', res.error, [{ label: 'OK' }]);
  };

  const rename = async (chat, title) => {
    const res = await window.connChat?.rename(chat, title);
    setNaming(null);
    if (res?.error) toast('Could not rename that chat', res.error, [{ label: 'OK' }]);
  };

  // project.js toasts the reason on its own, the last-folder one included.
  const removeFolder = async (folder) => {
    await closeProject(folder.dir);
    setLeaving(null);
  };

  // Teammates and projects are two lists, one at a time.
  const showTeam = filter === 'teammates';
  const showProjects = filter === 'projects';

  const chord = (id) => formatChord(keyOf(settings?.keybindings, id));
  const searchChord = chord('palette');

  // The handle beside this pane is the seam. A border here too sits against
  // it, and the line reads twice as thick.
  return (
    <Sidebar collapsible="none" className="h-full w-full" data-tour="chat-list">
      <SidebarHeader className="gap-0 p-0">
        {/* Search and the one "+", the way a messenger heads its list. */}
        <div data-slot="rail-actions" data-drag className="flex h-[52px] shrink-0 items-center gap-1.5 pt-2.5 pr-2.5 pb-1.5 pl-3">
          <button
            type="button"
            title={`Search chats, folders, files and commands${searchChord ? ` (${searchChord})` : ''}`}
            aria-label="Search"
            onClick={() => window.connPalette?.open()}
            className="flex h-8 min-w-0 flex-1 cursor-text items-center gap-2 rounded-lg border border-transparent bg-raised px-2.5 text-fg-3 transition-colors hover:border-line">
            <SearchIcon className="size-3.5 shrink-0" />
            <span className="flex-1 truncate text-left text-[13px]">Search</span>
            {searchChord && (
              <kbd className="shrink-0 rounded border border-line px-1.5 font-mono text-[10.5px] leading-4 text-fg-3">{searchChord}</kbd>
            )}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="New"
                aria-label="New"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line text-fg-2 transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-hover">
                <PlusIcon className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem onSelect={() => window.connRail.newChat()}>
                <SquarePenIcon />
                New chat
                {chord('newChat') && <DropdownMenuShortcut>{chord('newChat')}</DropdownMenuShortcut>}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openEditor()}>
                <UserRoundPlusIcon />
                New teammate
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setStarting(true)}>
                <MessageSquareIcon />
                New chat in…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => openFolder()}>
                <FolderPlusIcon />
                Open folder…
                {chord('openFolder') && <DropdownMenuShortcut>{chord('openFolder')}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <PinnedStrip list={team} active={teammatesState().active} />

      </SidebarHeader>

      <SidebarContent className="gap-0 pt-0.5 pb-16">
        {showTeam && <Teammates list={team} onDelete={askRemoveTeammate} />}
        {showProjects && chats && <Chats folder={chats} active={active} onDelete={setDoomed} onRename={setNaming} />}
        {showProjects && (
          <SidebarGroup className="gap-0.5 px-1.5 py-1">
            {/* The rail is the list of folders, so the way to add one belongs at
                the top of it. The picker is main's, so a folder already open here
                is brought forward instead of opened twice. */}
            <SidebarGroupLabel className={SECTION_LABEL}>Projects</SidebarGroupLabel>
            <SidebarGroupAction className={cn(SECTION_ACTION, 'right-9')} title="New chat in…" aria-label="New chat in…" onClick={() => setStarting(true)}>
              <FolderIcon />
            </SidebarGroupAction>
            <SidebarGroupAction className={SECTION_ACTION} title="Open another folder in this window" onClick={() => openFolder()}>
              <FolderPlusIcon />
            </SidebarGroupAction>

            {folders.length === 0 ? (
              <Empty className="px-4">
                <EmptyHeader>
                  <EmptyDescription>No folders open. Open one with the + above to give chats a place to run.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              folders.map((folder) => (
                <Folder
                  key={folder.dir}
                  folder={folder}
                  active={active}
                  current={folder.dir === currentDir}
                  onDelete={setDoomed}
                  onRename={setNaming}
                  onRemove={setLeaving} />
              ))
            )}
          </SidebarGroup>
        )}
      </SidebarContent>

      <NewChatDialog open={starting} onOpenChange={setStarting} />
      <ConfirmRemove folder={leaving} onCancel={() => setLeaving(null)} onConfirm={removeFolder} />
      <ConfirmDelete chat={doomed} onCancel={() => setDoomed(null)} onConfirm={remove} />
      <RenameDialog key={naming?.id || naming?.key || 'rename'} chat={naming} onCancel={() => setNaming(null)} onConfirm={rename} />
    </Sidebar>
  );
}
