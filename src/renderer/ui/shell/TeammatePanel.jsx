/* The teammate panel: the tab that leads the right column in a teammate's
   chat. Who the chat is with, its computer at a glance, and what it made.

   Activity holds the Computer card: a small live picture of the desktop, its
   state in a word, and Wake or Sleep. The picture is a JPEG main makes on
   request (computers.thumb), never a live connection, and it is asked for
   only while somebody can see it: this tab in front, the column open, the
   window not hidden, Activity chosen and the large viewer shut. Asleep, it is
   not asked for at all, since main would not wake the computer for it anyway.
   Clicking the picture opens the large viewer (ComputerViewer.jsx).

   Library is what the teammate made on its computer: the screenshots it took
   and the files in its Downloads, newest first.

   Like every tab that is not a preview this is HTML in the preview's slot, so
   app.js parks the native view while it is in front, and the strip above is
   untouched. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  DownloadIcon, EllipsisIcon, ExternalLinkIcon, FileIcon, FolderOpenIcon, ImagesIcon, Maximize2Icon, MonitorIcon,
  MonitorOffIcon, MoonIcon, PencilIcon, PowerIcon, RotateCcwIcon, Trash2Icon, TriangleAlertIcon,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { sizeLabel } from '@/lib/attachments';
import { cn } from '@/lib/utils';
import { toast } from '../../app.js';
import { onProject, project } from '../../project.js';
import { useLayout, usePaneCover } from './Shell';
import { DOT, FixText, buildLine } from './computer-screen.jsx';
import { activeKind, openTab, subscribeTabs, tabsOf } from './tabs-store';
import { activeKey, relative } from './rail-store';
import {
  getTeammatesVersion, openEditor, runsOn, subscribeTeammates, teammateById, teammatesState,
} from './teammates-store.js';
import {
  checkDocker, computerOf, getComputersVersion, libraryDelete, libraryFull, libraryOf, libraryOpen, libraryPicture,
  loadComputer, loadLibrary, loadThumb, openViewer, sleep, subscribeComputers, thumbOf, viewerOn, wake,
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
  building: 'Building',
  unavailable: 'Unavailable',
  error: 'Stopped',
  absent: 'Off',
};

// ---------------------------------------------------------------- Activity

function StatusPill({ st }) {
  return (
    <span data-slot="computer-state" data-state={st.state} className="flex items-center gap-1.5 text-muted-foreground text-xs">
      <span className={cn('size-1.5 rounded-full bg-muted-foreground/40', DOT[st.state])} />
      {WORD[st.state] || st.state}
    </span>
  );
}

/* The picture, or what stands in for one. A computer that is awake but has
   not been photographed yet shows a spinner; one asleep shows that, and a
   click on it still opens the viewer, which wakes it. */
function Thumb({ mate, st, thumb }) {
  const running = st.state === 'running';
  const canOpen = ['running', 'sleeping', 'absent', 'starting'].includes(st.state);
  return (
    <button
      type="button"
      data-slot="computer-thumb"
      data-at={thumb?.at || undefined}
      disabled={!canOpen}
      title={canOpen ? `Open ${mate.name}'s computer` : undefined}
      onClick={() => openViewer(mate.id)}
      className={cn(
        'group/thumb relative block aspect-[16/10] w-full overflow-hidden bg-muted/50 outline-none',
        'focus-visible:ring-[3px] focus-visible:ring-ring/50 enabled:cursor-pointer disabled:cursor-default',
      )}>
      {running && thumb?.url ? (
        <img src={thumb.url} alt={`${mate.name}'s screen`} draggable={false} className="size-full object-cover" />
      ) : (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-foreground">
          {running || st.state === 'starting' || st.state === 'building'
            ? <Spinner className="size-4" />
            : st.state === 'sleeping' ? <MoonIcon className="size-5 opacity-70" /> : <MonitorIcon className="size-5 opacity-70" />}
          <span className="text-xs">
            {running ? 'Looking at the screen…' : st.state === 'sleeping' ? 'Asleep. Open it to wake it.' : st.state === 'starting' ? 'Starting…' : st.state === 'building' ? 'Setting up…' : ''}
          </span>
        </span>
      )}
      {canOpen && (
        <span className="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-1 text-[11px] text-foreground opacity-0 shadow-sm backdrop-blur-sm transition-opacity group-hover/thumb:opacity-100 group-focus-visible/thumb:opacity-100">
          <Maximize2Icon className="size-3" />
          Open
        </span>
      )}
      {st.control && running && (
        <span className="absolute top-2 left-2 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground">You have control</span>
      )}
    </button>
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

  let detail = null;
  if (running) {
    detail = st.control ? `${mate.name} waits until you hand it back.`
      : busy ? `In use by ${busy.name}.`
        : st.mode === 'shared' ? 'Shared by the team.' : null;
  } else if (st.state === 'sleeping') detail = `${st.why === 'idle' ? 'Nobody used it for a while. ' : ''}Its files and browser are kept.`;
  else if (st.state === 'starting') detail = 'The desktop comes up in a few seconds.';
  else if (st.state === 'absent') detail = 'It starts the first time it is needed.';

  return (
    <section data-slot="computer-card" data-state={st.state} className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <header className="flex h-10 items-center gap-2 border-b px-3">
        <MonitorIcon className="size-3.5 text-muted-foreground" />
        <span className="flex-1 font-medium text-[13px]">Computer</span>
        <StatusPill st={st} />
      </header>

      {!['unavailable', 'error'].includes(st.state) && <Thumb mate={mate} st={st} thumb={thumb} />}

      <div className="flex flex-col gap-2.5 px-3 py-3">
        {st.state === 'building' && (
          <div className="flex flex-col gap-1.5">
            <Progress value={total ? pct : 4} className="h-1" />
            <p data-slot="computer-card-progress" className="truncate font-mono text-[11px] text-muted-foreground" title={line}>
              {total ? `Step ${step} of ${total} · ` : ''}{line || 'Starting the build'}
            </p>
          </div>
        )}
        {st.state === 'unavailable' && (
          <div className="flex gap-2.5">
            <MonitorOffIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 text-[13px]">
              <p className="font-medium">{st.reason || 'Docker is not available.'}</p>
              {st.fix && <p className="mt-0.5 text-muted-foreground"><FixText>{st.fix}</FixText></p>}
            </div>
          </div>
        )}
        {st.state === 'error' && (
          <div className="flex gap-2.5">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0 text-[13px]">
              <p className="font-medium">The computer did not start</p>
              {st.reason && <p className="mt-0.5 break-words text-muted-foreground">{st.reason}</p>}
            </div>
          </div>
        )}
        {detail && <p data-slot="computer-detail" className="text-muted-foreground text-xs">{detail}</p>}

        <div className="flex items-center gap-1.5">
          {running && (
            <Button size="sm" variant="outline" onClick={() => openViewer(mate.id)}>
              <Maximize2Icon />
              Open
            </Button>
          )}
          {running && (
            <Button size="sm" variant="ghost" className="text-muted-foreground" title="Put the computer to sleep. Its files are kept." onClick={() => sleep(mate.id)}>
              <MoonIcon />
              Sleep
            </Button>
          )}
          {['sleeping', 'absent'].includes(st.state) && (
            <Button size="sm" onClick={() => wake(mate.id)}>
              <PowerIcon />
              Wake
            </Button>
          )}
          {st.state === 'error' && (
            <Button size="sm" variant="outline" onClick={() => wake(mate.id)}>
              <RotateCcwIcon />
              Try again
            </Button>
          )}
          {st.state === 'unavailable' && (
            <Button size="sm" variant="outline" onClick={() => checkDocker().then(() => loadComputer(mate.id))}>
              Check again
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

function NoComputer({ mate }) {
  return (
    <section data-slot="computer-card" data-state="off" className="rounded-xl border border-dashed px-4 py-4">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <MonitorOffIcon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium text-[13px]">No computer</p>
          <p className="text-muted-foreground text-xs">
            A Linux desktop of its own, with a browser where sign-ins stick, a terminal and your folder. You can watch it work and take over.
          </p>
          <Button size="sm" variant="outline" className="mt-1.5 self-start" onClick={() => openEditor(mate)}>Turn it on</Button>
        </div>
      </div>
    </section>
  );
}

// ----------------------------------------------------------------- Library

const DAY = 24 * 60 * 60 * 1000;

// Today, the six days before it, and everything older.
function groupsOf(items, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  const week = today - 6 * DAY;
  const groups = [['Today', []], ['This week', []], ['Earlier', []]];
  for (const it of [...items].sort((a, b) => b.at - a.at)) {
    groups[it.at >= today ? 0 : it.at >= week ? 1 : 2][1].push(it);
  }
  return groups.filter(([, list]) => list.length);
}

function ItemMenu({ id, item, onDelete }) {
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
          className="shrink-0 text-muted-foreground"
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
    <div ref={setEl} data-slot="library-item" data-kind="screenshot" data-name={item.name} className="group/shot flex min-w-0 flex-col gap-1">
      <button
        type="button"
        onClick={() => onOpen(item)}
        title="Show it larger"
        className="relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-lg border bg-muted/50 outline-none transition-shadow hover:ring-2 hover:ring-ring/30 focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {url && <img src={url} alt="" draggable={false} className="size-full object-cover" />}
      </button>
      <div className="flex items-center gap-1 pl-0.5">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground" title={new Date(item.at).toLocaleString()}>
          Screenshot · {relative(item.at)}
        </span>
        <ItemMenu id={id} item={item} onDelete={onDelete} />
      </div>
    </div>
  );
}

function Download({ id, item, onDelete }) {
  return (
    <div data-slot="library-item" data-kind="download" data-name={item.name} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent/40">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <FileIcon className="size-4" />
      </span>
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left"
        title={`Open ${item.name}`}
        onClick={async () => {
          const res = await libraryOpen(id, item);
          if (res?.error) toast('Could not open it', res.error);
        }}>
        <span className="w-full truncate text-[13px]">{item.name}</span>
        <span className="text-[11px] text-muted-foreground">{[sizeLabel(item.size || 0), relative(item.at)].filter(Boolean).join(' · ')}</span>
      </button>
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
    <div data-slot="library" className="flex flex-col gap-5">
      {mate.computer && asleep && (
        <p data-slot="library-asleep" className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <MoonIcon className="size-3" />
          The computer is asleep, so Downloads show what it last reported.
        </p>
      )}
      {!items.length ? (
        <Empty className="border-0 p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon"><ImagesIcon /></EmptyMedia>
            <EmptyTitle className="text-base">Nothing here yet</EmptyTitle>
            <EmptyDescription className="text-[13px]">
              Screenshots {mate.name} takes and files it downloads on its computer show up here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : groups.map(([title, list]) => {
        const shots = list.filter((i) => i.kind === 'screenshot');
        const files = list.filter((i) => i.kind === 'download');
        return (
          <section key={title} className="flex flex-col gap-2">
            <h4 className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">{title}</h4>
            {shots.length > 0 && (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
                {shots.map((it) => <Shot key={it.name} id={mate.id} item={it} onOpen={open} onDelete={setDoomed} />)}
              </div>
            )}
            {files.length > 0 && (
              <div className="-mx-2 flex flex-col">
                {files.map((it) => <Download key={it.name} id={mate.id} item={it} onDelete={setDoomed} />)}
              </div>
            )}
          </section>
        );
      })}
      {!hasDownloads && items.length > 0 && (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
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
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          <div className="flex shrink-0 flex-col gap-3 px-4 pt-4">
            <div className="flex items-center gap-3">
              <TeammateAvatar teammate={mate} size={40} computer={st.state === 'running' && !!mate.computer} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span data-slot="teammate-panel-name" className="truncate font-medium text-[15px]">{mate.name}</span>
                <span className="truncate text-muted-foreground text-xs">{runsOn(mate)}</span>
              </div>
              <Button size="icon-sm" variant="ghost" className="text-muted-foreground" title={`Edit ${mate.name}`} aria-label={`Edit ${mate.name}`} onClick={() => openEditor(mate)}>
                <PencilIcon />
              </Button>
            </div>
            <TabsList className="h-8 w-full">
              <TabsTrigger value="activity" className="text-xs">Activity</TabsTrigger>
              <TabsTrigger value="library" className="text-xs">Library</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="activity" className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
            {mate.computer ? <ComputerCard mate={mate} st={st} polling={polling} /> : <NoComputer mate={mate} />}
          </TabsContent>
          <TabsContent value="library" className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
            <Library mate={mate} st={st} showing={showing && tab === 'library'} />
          </TabsContent>
        </Tabs>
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
