/* The chat rail. Teammates first, one row each the way a messenger lists
   people: a face, a name, and the last thing they said. Then one section per
   open project, each holding that folder's chats that belong to no teammate,
   newest first. The folder you worked in last sits on top.

   The shadcn Sidebar runs with collapsible="none": the resizable panel around
   it owns the width and the collapsing, so all this needs from the component is
   its structure and its palette. The folders fold on their own, which is a
   different thing and belongs to the Collapsible inside each group. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { RENAME_MAX } from '../../../shared/chat-title';
import { useCommandState } from 'cmdk';
import {
  BlocksIcon, CheckCheckIcon, CheckIcon, ChevronRightIcon, CircleCheckIcon, DownloadIcon, EllipsisIcon, FolderIcon, FolderMinusIcon, GitForkIcon,
  FolderOpenIcon, FolderPlusIcon, GaugeIcon, LayoutDashboardIcon, LoaderCircleIcon, MessageSquareIcon, PencilIcon, PinIcon, PinOffIcon, PlusIcon, RotateCcwIcon, SearchIcon, SquarePenIcon, Trash2Icon, UserRoundPlusIcon, WorkflowIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { railBadge } from './chat-attention.js';
import { IDLE } from '@/lib/activity';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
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
  pinChat, pinProject, projectOpen, refreshRail, relative, setDoneOpen, setProjectOpen, subscribeRail, teammateChats, teammateLatest,
} from './rail-store';
import { toast } from './toast';
import { boardState, getBoardVersion, needsHere, subscribeBoard } from './board-store';
import { getRunsVersion, isGoing, runsState, subscribeRuns } from './pipeline-store';
import { useUpdates } from '../useSettings';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  getTeammatesVersion, loadTeammates, openEditor, runsOn, subscribeTeammates, teammatesState,
} from './teammates-store.js';
import { computerOf, getComputersVersion, isRunning, loadComputer, subscribeComputers } from './computers-store.js';

/* The box is a contenteditable, not the textarea this used to reach for, so
   focusing it was quietly doing nothing. A new chat you have to click into is
   half a new chat. The frame is for the chat to be on screen first. */
const focusComposer = () =>
  requestAnimationFrame(() => window.connChat?.focusComposer?.());

/* Starting a chat in a folder by name rather than in whichever one the window
   is looking at. The folder is unfolded on the way: a chat whose row lands in a
   shut group is a chat that looks like it was never made. */
/* The repository a worktree folder belongs to, by where Conn and Claude Code
   put them (<repo>/.claude/worktrees/<name>), so the rail can say "of shop"
   rather than show the worktree as a project of its own. */
function worktreeOf(dir) {
  const m = /[\\/]([^\\/]+)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(dir || '');
  return m ? `of ${m[1]}` : null;
}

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

// The icon row's buttons. 32px squares, so five fit across the narrowest rail.
function RailIcon({ title, active = false, className, onClick, children }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active || undefined}
      onClick={onClick}
      className={cn(
        'relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground [&>svg]:size-4',
        active && 'bg-sidebar-accent text-sidebar-foreground',
        className,
      )}>
      {children}
    </button>
  );
}

function useRail() {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  // The store owns which folders are open and what is in them, including the
  // fold state, which has to survive a restart.
  useEffect(() => { refreshRail(); loadTeammates(); }, []);
}

/* One teammate, as a messenger draws a contact. The face carries whether any
   of its chats is working, waiting on you, or finished while you were away,
   the same three states a chat row's dot shows. The second line is what that
   chat is doing now, or failing that the last thing the teammate said, or
   failing that what it runs on, for a teammate nobody has talked to yet.

   A click opens its newest chat. A teammate with none gets a new one in its
   folder, which is opened first if this window does not have it. */
function teammateState(chats) {
  const waiting = chats.find((c) => c.activity?.state === 'waiting' || c.waiting);
  if (waiting) return { state: 'waiting', chat: waiting };
  const busy = chats.find((c) => railBadge(c)?.tone === 'busy');
  if (busy) return { state: 'working', chat: busy };
  const finished = chats.find((c) => c.activity?.state === 'finished');
  if (finished) return { state: 'finished', chat: finished };
  return { state: 'idle', chat: null };
}

function TeammateRow({ teammate, current, onDelete }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const chats = teammateChats(teammate.id);
  // Main's record covers a chat in a folder this window has not got open, so
  // the row still says when it last spoke and what it said.
  const stored = teammateLatest(teammate.id);
  const latest = chats[0] || (stored ? { ...stored, project: stored.dir } : null);
  const { state, chat: loud } = teammateState(chats);
  const pinned = chats.some(isPinned);
  const line = (state === 'working' || state === 'waiting') && loud?.activity?.line
    ? loud.activity.line
    : latest?.reply || latest?.title || runsOn(teammate);
  /* The newest chat, wherever it ran. One in a folder the window has not got
     is reached by opening that folder first; the rail then lists it, with the
     agent it ran on, and it opens like any other. With none, a new one. */
  const open = async () => {
    let chat = chats[0] || null;
    if (!chat && stored?.dir) {
      const res = await window.conn.project.open({ dir: stored.dir }).catch((e) => ({ error: e.message }));
      if (res?.error) toast(`Could not open ${teammate.name}'s folder`, res.error, [{ label: 'OK' }]);
      await refreshRail();
      chat = teammateChats(teammate.id)[0] || null;
    }
    if (chat) window.connChat?.open(chat);
    else await window.connChat?.startTeammate(teammate);
    focusComposer();
  };
  const fresh = () => { window.connChat?.startTeammate(teammate); focusComposer(); };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={current}
            title={teammate.name}
            data-teammate={teammate.id}
            data-activity={state}
            className="h-[52px] gap-2.5 px-2 text-[13px]"
            onClick={open}>
            <TeammateAvatar teammate={teammate} size={32} state={state} computer={isRunning(teammate.id)} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{teammate.name}</span>
                {pinned && <PinIcon aria-label="Has a pinned chat" className="!size-3 shrink-0 text-muted-foreground" />}
                {latest?.at > 0 && (
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{relative(latest.at)}</span>
                )}
              </span>
              <span
                data-slot="teammate-line"
                className={cn('truncate text-[12px] font-normal', LINE_TONE[state] || 'text-muted-foreground')}>
                {line}
              </span>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={fresh}>
          <SquarePenIcon />
          New conversation
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => openEditor(teammate)}>
          <PencilIcon />
          Edit
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={() => onDelete(teammate)}>
          <Trash2Icon />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

// The fold for the Teammates section, kept with the folders' folds. A team of
// twenty would otherwise push the projects off the bottom of the rail.
const TEAM_FOLD = 'conn:teammates';

function Teammates({ onDelete }) {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const { list, active } = teammatesState();
  const open = projectOpen(TEAM_FOLD);
  // Whose computer is running, for the mark on the face. Asked once per
  // teammate with one; main pushes every change after that.
  const withComputer = list.filter((t) => t.computer).map((t) => t.id).join(',');
  useEffect(() => {
    for (const id of withComputer.split(',').filter(Boolean)) if (!computerOf(id)) loadComputer(id);
  }, [withComputer]);

  return (
    <Collapsible asChild open={open} onOpenChange={(next) => setProjectOpen(TEAM_FOLD, next)}>
      <SidebarGroup className="group/team gap-0.5">
        <SidebarGroupLabel asChild className={cn(GROUP_LABEL, 'cursor-pointer hover:text-sidebar-foreground')}>
          <CollapsibleTrigger data-slot="teammates-fold">
            Teammates
            {!!list.length && <span className="ml-1.5 tabular-nums text-muted-foreground/70">{list.length}</span>}
            <ChevronRightIcon className="ml-1 !size-3 transition-transform group-data-[state=open]/team:rotate-90" />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <SidebarGroupAction className={GROUP_ACTION} title="New teammate" onClick={() => openEditor()}>
          <PlusIcon />
        </SidebarGroupAction>
        <CollapsibleContent asChild>
          <SidebarGroupContent>
            {list.length ? (
              <SidebarMenu className="gap-px">
                {list.map((t) => (
                  <TeammateRow key={t.id} teammate={t} current={active === t.id} onDelete={onDelete} />
                ))}
              </SidebarMenu>
            ) : (
              <div className="flex flex-col items-start gap-1.5 px-2 py-1 text-[12px] text-muted-foreground">
                <span>Agents you talk to by name.</span>
                <Button variant="outline" size="xs" onClick={() => openEditor()}>
                  <UserRoundPlusIcon />
                  New teammate
                </Button>
              </div>
            )}
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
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
function ConfirmRemoveTeammate({ teammate, onCancel, onConfirm }) {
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

// Chats hang off their folder by the indent alone.
const SUB = 'mx-0 ml-4 border-l-0 px-0 pr-0';

// The root font is 13px, so text-xs comes out under 10px. Sizes here are pixels.
const ROW = 'h-9 text-[13px]';
const FOOT = 'h-8 text-[13px] text-sidebar-foreground/60 [&>svg]:size-3.5';
const GROUP_LABEL = 'h-8 font-normal text-[12px] text-muted-foreground';
const GROUP_ACTION = 'top-3 text-sidebar-foreground/60 hover:text-sidebar-foreground [&>svg]:size-3.5';

const LINE_TONE = {
  working: 'text-[hsl(var(--success))]/85',
  waiting: 'text-amber-700/85 dark:text-amber-500/85',
  finished: 'text-muted-foreground',
};

const TALL = 'h-[46px] items-start py-1.5';

// The hover actions float over the row's end on a fade, so the row does not
// keep the sidebar's room for them. The age then ends where the folder's does.
const ROW_END = 'group-has-data-[sidebar=menu-action]/menu-item:pr-2';
const TALL_ACTION = 'peer-data-[size=default]/menu-button:top-0.5';

function Row({ chat, current, onDelete, onRename }) {
  const done = isDone(chat);
  const saved = isSaved(chat);
  const pinned = isPinned(chat);
  const badge = railBadge(chat);
  const working = badge?.tone === 'busy';
  const activity = chat.activity ?? IDLE;
  const tall = activity.state !== 'idle';
  // The spinner and the line already say working, so only waiting and a count
  // of what runs in the background earn a chip beside the line.
  const chip = badge && (badge.tone === 'wait' || chat.agents > 0 || chat.shells > 0);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={current}
            title={chat.title}
            data-activity={activity.state}
            className={cn(ROW, ROW_END, tall && TALL)}
            onClick={() => window.connChat?.open(chat)}>
            <span className="flex h-lh w-3.5 shrink-0 items-center justify-center">
              {working ? (
                <LoaderCircleIcon className="size-3.5 animate-spin text-[hsl(var(--success))]" />
              ) : activity.state === 'finished' ? (
                <span data-slot="finished-dot" aria-hidden className="size-2 rounded-full bg-[hsl(var(--token-conn))]" />
              ) : activity.state === 'waiting' ? (
                <span aria-hidden className="size-2 rounded-full bg-amber-500" />
              ) : pinned ? (
                <PinIcon className="size-3.5 text-muted-foreground" />
              ) : done ? (
                <CircleCheckIcon className="size-3.5 text-muted-foreground" />
              ) : (
                <span
                  aria-hidden
                  className={cn('size-1.5 rounded-full', current ? 'bg-sidebar-foreground' : 'bg-sidebar-foreground/30')} />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums transition-opacity group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0">{relative(chat.at)}</span>
              </span>
              {tall && (
                <span className="flex items-center gap-2">
                  <span data-slot="activity-line" className={cn('min-w-0 flex-1 truncate text-[11px] font-normal', LINE_TONE[activity.state])}>
                    {activity.line}
                  </span>
                  {chip && (
                    <Badge
                      variant="secondary"
                      className={cn(
                        'shrink-0 px-1.5 py-0 text-[10px]',
                        badge.tone === 'wait' && 'bg-amber-500/15 text-amber-700 dark:text-amber-500',
                        badge.tone === 'busy' && 'bg-[hsl(var(--success))]/15 text-[hsl(var(--success))]',
                      )}>
                      {badge.label}
                    </Badge>
                  )}
                </span>
              )}
            </span>
          </SidebarMenuButton>
          <div
            aria-hidden
            className={cn(
              'pointer-events-none absolute right-0 w-28 rounded-r-md bg-gradient-to-l from-sidebar-accent from-55% to-transparent opacity-0 transition-opacity group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100',
              tall ? 'top-0.5 h-[18px]' : 'inset-y-0.5',
            )} />
          <SidebarMenuAction
            showOnHover
            className={cn(saved ? 'right-14' : 'right-7', tall && TALL_ACTION)}
            title={pinned ? 'Unpin' : 'Pin'}
            aria-label={`${pinned ? 'Unpin' : 'Pin'} ${chat.title}`}
            onClick={(e) => { e.stopPropagation(); pinChat(chat, !pinned); }}>
            <PinIcon />
          </SidebarMenuAction>
          {saved && (
            <SidebarMenuAction
              showOnHover
              className={cn('right-7 hover:text-[hsl(var(--success))]', tall && TALL_ACTION)}
              title={done ? 'Move back to the list' : 'Mark completed'}
              aria-label={`${done ? 'Move back' : 'Mark completed'}: ${chat.title}`}
              onClick={(e) => { e.stopPropagation(); markDone(chat, !done); }}>
              {done ? <RotateCcwIcon /> : <CheckIcon />}
            </SidebarMenuAction>
          )}
          <SidebarMenuAction
            showOnHover
            className={cn('hover:text-destructive', tall && TALL_ACTION)}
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

  return (
    <Collapsible
      className="group/done mt-0.5"
      open={doneOpen(folder.dir)}
      onOpenChange={(open) => setDoneOpen(folder.dir, open)}>
      <CollapsibleTrigger
        className="ml-4 flex w-[calc(100%-1rem)] cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-sidebar-foreground">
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
              onDelete={onDelete}
              onRename={onRename} />
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* One project and its chats. The Collapsible wraps the whole group, so the
   folder's row folds the chats under it and nothing else, and the trigger is
   the row itself rather than a chevron you have to aim at.

   The folder reads as a row with a folder in front of it, and its chats hang
   off it indented, each behind a dot. No rules between folders and no heading
   type: the indent and the folder icon are what say where one ends.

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
  const count = folder.rows.length + folder.done.length;
  const finishable = folder.rows.filter(canMarkDone);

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
        {/* A row like the chats under it, only with a folder in front. The
            heading stays put while its chats scroll under it, so a folder with
            ninety chats does not scroll its own name away. The rail's colour is
            a tint over the window, so the row is the window's colour and the
            ::before lays the tint back over it: opaque, and the same colour as
            the rail around it. */}
        <div
          className="group/head sticky -top-2 z-10 flex h-9 items-center gap-1 rounded-md bg-background pr-1 pl-2
            before:absolute before:inset-0 before:-z-10 before:rounded-md before:bg-sidebar before:transition-colors hover:before:bg-sidebar-accent">
          <CollapsibleTrigger
            title={folder.dir}
            className={cn(
              'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 text-[13px] [&>svg]:size-3.5 [&>svg]:shrink-0',
              current ? 'text-sidebar-foreground' : 'text-sidebar-foreground/80',
            )}>
            {worktreeOf(folder.dir) ? <GitForkIcon /> : open ? <FolderOpenIcon /> : <FolderIcon />}
            <span className="truncate">{folder.name}</span>
            {pinned && <PinIcon aria-label="Pinned" className="!size-3 text-muted-foreground" />}
            {worktreeOf(folder.dir) && (
              <span className="min-w-0 shrink truncate text-[11px] text-muted-foreground">{worktreeOf(folder.dir)}</span>
            )}
          </CollapsibleTrigger>

          {/* The newest chat's age, where the actions go on hover. Both share
              the same corner, so neither costs the name any width. */}
          {!!folder.at && (
            <span className="pointer-events-none absolute right-2 text-[11px] text-muted-foreground tabular-nums transition-opacity group-hover/head:opacity-0 group-has-[[aria-haspopup=menu][aria-expanded=true]]/head:opacity-0">
              {relative(folder.at)}
            </span>
          )}

          <div className="flex items-center opacity-0 transition-opacity group-hover/head:opacity-100 focus-within:opacity-100 has-[[aria-haspopup=menu][aria-expanded=true]]:opacity-100">
            {/* A chat in this folder, started from the folder. It sits beside
                the name rather than inside it: the name is the fold's trigger,
                and a button inside a button is neither valid nor clickable. The
                window goes with it, because asking for a chat in another
                folder is asking for that folder: the panes follow the chat. */}
            <button
              type="button"
              title={`New chat in ${folder.name}`}
              aria-label={`New chat in ${folder.name}`}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/60 transition-colors hover:bg-sidebar hover:text-sidebar-foreground"
              onClick={() => startChatIn(folder.dir)}>
              <PlusIcon className="size-3.5" />
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={`More for ${folder.name}`}
                  aria-label={`More for ${folder.name}`}
                  className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/60 transition-colors hover:bg-sidebar hover:text-sidebar-foreground">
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
            {/* A folder you have just opened has no chats yet, and the guide
                line down the left of an empty list is a stub hanging off
                nothing. Say what is there instead. */}
            <Completed folder={folder} active={active} onDelete={onDelete} onRename={onRename} />

            {!folder.rows.length && !folder.done.length ? (
              /* Sitting where the rows would, so the note reads as the folder's
                 contents rather than as something loose under the heading. */
              <button
                type="button"
                className="ml-4 flex w-[calc(100%-1rem)] cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
                onClick={() => startChatIn(folder.dir)}>
                <PlusIcon className="size-3.5 shrink-0" />
                Start a chat
              </button>
            ) : (
              <SidebarMenuSub className={SUB}>
                {folder.rows.map((chat) => (
                  <Row
                    key={chat.key || chat.id}
                    chat={chat}
                    current={!!chat.key && chat.key === active}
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

/* The chats with no project, pinned above the projects. They have no folder to
   fold, open or remove, so this is a plain list under a label with a way to
   start another one. */
function Chats({ folder, active, onDelete, onRename }) {
  /* Empty, it would be a heading over nothing above the projects. New chat
     still offers "No folder, just chat". */
  if (!folder.rows.length && !folder.done.length) return null;

  return (
    <SidebarGroup className="gap-0.5">
      <SidebarGroupLabel className={GROUP_LABEL}>Chats</SidebarGroupLabel>
      <SidebarGroupAction className={GROUP_ACTION} title="New chat without a folder" onClick={() => startChatIn(folder.dir)}>
        <PlusIcon />
      </SidebarGroupAction>
      <SidebarGroupContent>
        <Completed folder={folder} active={active} onDelete={onDelete} onRename={onRename} />
        <SidebarMenu>
          {folder.rows.map((chat) => (
            <Row
              key={chat.key || chat.id}
              chat={chat}
              current={!!chat.key && chat.key === active}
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

        {!!window_.projects?.length && (
          <CommandGroup heading="Open in this window">
            {window_.projects.map((p) => (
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
  useSyncExternalStore(subscribeBoard, getBoardVersion, getBoardVersion);
  const page = boardState().page;
  // Chats in this window waiting on you. Counted from the rail's own rows, so
  // it moves with them and needs nothing polled.
  const needs = needsHere();
  useSyncExternalStore(subscribeRuns, getRunsVersion, getRunsVersion);
  const going = runsState().runs.filter(isGoing).length;
  const updates = useUpdates();
  const [doomed, setDoomed] = useState(null);
  const [naming, setNaming] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const [starting, setStarting] = useState(false);
  const [parting, setParting] = useState(null);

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

  // A teammate's chats are drawn under the teammate, not under the folder.
  const all = grouped('', { teammates: false });
  const chats = all.find((f) => f.folderless);
  const folders = all.filter((f) => !f.folderless);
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

  const removeTeammate = async (teammate, { computer = false } = {}) => {
    if (computer) {
      const gone = await window.conn.computers.remove(teammate.id, { volume: true }).catch((e) => ({ error: e.message }));
      if (gone?.error) toast(`Could not delete ${teammate.name}'s computer`, gone.error, [{ label: 'OK' }]);
    }
    const res = await window.conn.teammates.remove(teammate.id).catch((e) => ({ error: e.message }));
    setParting(null);
    if (res?.error) toast(`Could not delete ${teammate.name}`, res.error, [{ label: 'OK' }]);
    refreshRail();
  };

  // project.js toasts the reason on its own, the last-folder one included.
  const removeFolder = async (folder) => {
    await closeProject(folder.dir);
    setLeaving(null);
  };

  const downloading = updates.progress !== null;
  const percent = updates.progress?.total
    ? Math.max(0, Math.min(100, Math.round(updates.progress.received / updates.progress.total * 100)))
    : 0;
  const updateReady = updates.app.behind && updates.app.asset && updates.kind !== 'dev';
  const needsRestart = updates.restart?.ready;

  const updateClick = async () => {
    if (updates.checking || downloading || updates.installing) return;
    if (needsRestart) return updates.relaunch();
    if (updates.file) return updates.install();
    if (updateReady) return updates.download();
    if (updates.app.behind) return window.connChat?.customize('updates');
    return updates.check();
  };

  const updateLabel = updates.checking ? 'Checking…'
    : downloading ? `Downloading ${percent}%`
      : updates.installing ? 'Installing…'
        : needsRestart ? 'Restart to update'
          : updates.file ? (updates.kind === 'appimage' ? 'Show update' : 'Install update')
            : updateReady ? 'Download update'
              : updates.app.behind ? 'View update'
                : 'Check for updates';

  const updateTitle = updates.error ? `Update error: ${updates.error}` : updateLabel;

  // The handle beside this pane is the seam. A border here too sits against
  // it, and the line reads twice as thick.
  return (
    <Sidebar collapsible="none" className="h-full w-full">
      <SidebarHeader className="gap-0 pb-0">
        {/* One row of icons, the way a messenger heads its list: the things
            you start from, each with its count where it has one. */}
        <div data-slot="rail-actions" className="flex items-center gap-0.5 px-1 pt-0.5">
          <RailIcon title="New chat in this folder" onClick={() => window.connRail.newChat()}>
            <SquarePenIcon />
          </RailIcon>
          {/* The palette, which finds chats, folders, files and commands in
              one list. It used to sit in the title bar as a search field. */}
          <RailIcon title="Search chats, folders, files and commands (Ctrl+K)" onClick={() => window.connPalette?.open()}>
            <SearchIcon />
          </RailIcon>
          {/* Every agent in every window on one page, sorted by what each
              wants from you. The count is this window's chats waiting on you. */}
          <RailIcon title="Board: every agent at once (Ctrl+Shift+M)" active={page === 'board'} onClick={() => window.connChat?.board()}>
            <LayoutDashboardIcon />
            {needs > 0 && (
              <span
                data-slot="board-needs"
                title={`${needs} ${needs === 1 ? 'chat needs' : 'chats need'} you`}
                className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-amber-500 px-1 text-center text-[10px] leading-4 font-medium text-white tabular-nums">
                {needs}
              </span>
            )}
          </RailIcon>
          {/* Runs that go through several agents in stages. The count is the
              runs still going, gates waiting on you included. */}
          <RailIcon title="Pipelines: runs, and starting one" active={page === 'pipelines'} onClick={() => window.connChat?.pipelines()}>
            <WorkflowIcon />
            {going > 0 && (
              <span
                data-slot="pipelines-going"
                title={`${going} ${going === 1 ? 'run' : 'runs'} going`}
                className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-muted-foreground px-1 text-center text-[10px] leading-4 font-medium text-background tabular-nums">
                {going}
              </span>
            )}
          </RailIcon>
          <RailIcon title="New teammate" className="ml-auto" onClick={() => openEditor()}>
            <UserRoundPlusIcon />
          </RailIcon>
        </div>
      </SidebarHeader>

      <SidebarContent className="pt-1">
        <Teammates onDelete={setParting} />
        {chats && <Chats folder={chats} active={active} onDelete={setDoomed} onRename={setNaming} />}
        <SidebarGroup className="gap-0.5">
          {/* The rail is the list of folders, so the way to add one belongs at
              the top of it. The picker is main's, so a folder already open here
              is brought forward instead of opened twice. */}
          <SidebarGroupLabel className={GROUP_LABEL}>Projects</SidebarGroupLabel>
          {/* New chat used to carry this as its hover action. The icon row has
              no room for a second target, so it sits with the folders. */}
          <SidebarGroupAction className={cn(GROUP_ACTION, 'right-9')} title="New chat in…" aria-label="New chat in…" onClick={() => setStarting(true)}>
            <FolderIcon />
          </SidebarGroupAction>
          <SidebarGroupAction className={GROUP_ACTION} title="Open another folder in this window" onClick={() => openFolder()}>
            <PlusIcon />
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
      </SidebarContent>

      <SidebarFooter data-slot="rail-foot" className="gap-0 border-t px-2 py-1.5">
        <SidebarMenu className="gap-px">
          <SidebarMenuItem>
            <SidebarMenuButton
              className={FOOT}
              title={updateTitle}
              aria-label={updateLabel}
              disabled={updates.checking || !!downloading || updates.installing}
              onClick={updateClick}>
              {downloading ? (
                <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2.5" />
                  <circle
                    cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5"
                    strokeDasharray={2 * Math.PI * 9}
                    strokeDashoffset={2 * Math.PI * 9 * (1 - percent / 100)}
                    strokeLinecap="round" transform="rotate(-90 12 12)" />
                </svg>
              ) : updates.checking || updates.installing ? (
                <LoaderCircleIcon className="size-4 animate-spin" />
              ) : needsRestart ? (
                <RotateCcwIcon />
              ) : updates.file ? (
                updates.kind === 'appimage' ? <FolderOpenIcon /> : <CheckIcon />
              ) : updateReady ? (
                <DownloadIcon />
              ) : (
                <RotateCcwIcon />
              )}
              <span>{updateLabel}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            {/* Skills, agents and MCP servers for this folder, and the app's
                settings, on a page in the chat's place. */}
            <SidebarMenuButton className={FOOT} title="Skills, MCP servers and settings" onClick={() => window.connChat?.customize()}>
              <BlocksIcon />
              <span>Customize</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton className={FOOT} title="Tokens, cost and plan limits for every chat and agent" onClick={() => window.connChat?.usage()}>
              <GaugeIcon />
              <span>Usage</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <NewChatDialog open={starting} onOpenChange={setStarting} />
      <ConfirmRemove folder={leaving} onCancel={() => setLeaving(null)} onConfirm={removeFolder} />
      <ConfirmDelete chat={doomed} onCancel={() => setDoomed(null)} onConfirm={remove} />
      <RenameDialog key={naming?.id || naming?.key || 'rename'} chat={naming} onCancel={() => setNaming(null)} onConfirm={rename} />
      <ConfirmRemoveTeammate teammate={parting} onCancel={() => setParting(null)} onConfirm={removeTeammate} />
    </Sidebar>
  );
}
