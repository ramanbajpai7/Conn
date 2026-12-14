/* Session details: one chat at a glance, a column docked on the chat's right
   (floating over its top right corner where a column has no room).
   Where it runs, its plan and running work, the MCP servers it has, the files
   it made or changed, its pull requests and open places, and what it has
   spent against the plan and on its own. It took over from the chat overview
   panel, whose sections (chat-overview.jsx) live on here.

   Nothing here is new data. The chat publishes its useAgent value to the
   agents store, the plan windows are the rail's meters, the tokens are the
   chat's own usage meter and the files are the overview's list. A field a
   provider does not report reads "—" rather than a zero that looks measured.

   Buttons say what they do with `title` rather than a Tooltip, for the reason
   ChangesView gives: the preview is a native view over this document. */
import { Component, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  BookOpenIcon, BrainIcon, CheckIcon, CircleCheckIcon, CircleDotIcon, CircleIcon, ChevronRightIcon, CodeXmlIcon, FileIcon, FilePenIcon, FolderIcon, GitBranchIcon, GitForkIcon, LaptopIcon, MonitorIcon,
} from 'lucide-react';

import { cn } from '@/lib/utils';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { openLink } from '@/lib/links';
import { chosenEditor, editors, getEditorsVersion, loadEditors, openEditor, subscribeEditors } from './editors-store';
import { Background, Places, Prs, useOverview } from '@/components/chat-overview';
import { useCatalog } from '../useCatalog';
import { changedFiles } from '@/lib/overview';
import { compact, money } from '@/lib/usage';
import { useTick } from '@/lib/clock';
import { useProject, shortPath } from '../useProject';
import { runCommand } from '../../app.js';
import { project as focus } from '../../project.js';
import { agentsState, getAgentsVersion, subscribeAgents } from './agents-store';
import { isSession, metersOf, usePlans, used } from './plan-meters';
import { usePaneCover } from './Shell';
import { dismissSessionFloat, sessionFits, sessionFloatOpen, setSessionFits, setSessionFloat, subscribeSessionFloat } from './session-float';
import { getTeammatesVersion, subscribeTeammates, teammateById } from './teammates-store';
import { useWorktrees } from './worktrees-store';

const DASH = '—';
const PLAN_LABEL = { claude: 'Claude', codex: 'Codex' };
const INSTRUCTIONS = ['CLAUDE.md', 'AGENTS.md'];

const ROW = 'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[14px] outline-none';
const LINK = 'transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60';
const ICON = 'size-4 shrink-0 text-fg-3';

function Section({ title, action, children, slot }) {
  return (
    <section data-session-section={slot} className="flex flex-col gap-0.5 border-line border-b px-2 py-3 last:border-b-0">
      <div className="flex h-7 items-center px-2 font-medium text-[13px] text-foreground">
        <span className="flex-1">{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

// A label on the left and what it says on the right; a row with an onClick
// is a button and gets a chevron.
function Row({ icon: Icon, label, value, title, onClick, mono }) {
  const body = (
    <>
      {Icon && <Icon className={ICON} />}
      <span className="shrink-0 text-fg-2">{label}</span>
      <span className={cn('min-w-0 flex-1 truncate text-right', mono ? 'font-mono text-[13px]' : 'tabular-nums')} title={title}>{value}</span>
      {onClick && <ChevronRightIcon className="size-4 shrink-0 text-fg-3" />}
    </>
  );
  return onClick
    ? <button type="button" className={cn(ROW, LINK)} onClick={onClick} title={title}>{body}</button>
    : <div className={ROW}>{body}</div>;
}

/* An Environment row as Claude Desktop draws it: an icon and what it is, no
   label. With children it is a button whose click drops a menu of what can be
   done with it, as wide as the row. */
function Fact({ icon: Icon, text, hint, title, slot, children }) {
  const [open, setOpen] = useState(false);
  usePaneCover(open);
  const body = (
    <>
      <Icon className={ICON} />
      <span className="min-w-0 flex-1 truncate">
        {text}
        {hint && <span className="text-fg-3"> · {hint}</span>}
      </span>
    </>
  );
  if (!children) return <div data-session-fact={slot} className={ROW} title={title}>{body}</div>;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" data-session-fact={slot} className={cn(ROW, LINK, 'data-[state=open]:bg-hover')} title={title}>{body}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" data-session-menu={slot} className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ------------------------------------------------------------- environment

// Which of CLAUDE.md and AGENTS.md the folder has at its top, read once per folder.
function useInstructions(dir) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    setFound(null);
    if (!dir) return undefined;
    let live = true;
    window.conn.files.list('', dir)
      .then((res) => {
        if (!live) return;
        const names = new Set((res?.entries || []).filter((e) => !e.dir).map((e) => e.name));
        setFound(INSTRUCTIONS.find((n) => names.has(n)) || '');
      })
      .catch(() => live && setFound(''));
    return () => { live = false; };
  }, [dir]);
  return found;
}

function Environment({ agent, info, mine }) {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const mate = teammateById(agent.teammate);
  const proj = agent.folderless ? null : info.projects?.find((p) => p.dir === agent.project) || null;
  const dir = proj?.dir || null;
  const { worktrees } = useWorktrees(dir, !!dir);
  const tree = dir && worktrees.find((w) => w.dir === dir);
  const instructions = useInstructions(dir);

  const where = mate?.computer ? `${mate.name}'s computer` : tree && !tree.main ? 'Worktree' : 'Local';
  const WhereIcon = mate?.computer ? MonitorIcon : tree && !tree.main ? GitForkIcon : LaptopIcon;
  // Files, the terminal and the editors act on the focused folder, so the
  // menus only offer them when this chat runs there.
  useSyncExternalStore(subscribeEditors, getEditorsVersion, getEditorsVersion);
  useEffect(() => { loadEditors(); }, []);
  const pick = chosenEditor();
  const copy = (text) => navigator.clipboard.writeText(text);

  return (
    <Section title="Environment" slot="environment">
      <Fact icon={WhereIcon} text={where} slot="runs" />
      {!dir && <Fact icon={FolderIcon} text="No folder" slot="folder" />}
      {dir && (
        <Fact icon={FolderIcon} text={proj.name || dir.split('/').pop()} hint={shortPath(dir, info.home)} title={dir} slot="folder">
          {mine && <DropdownMenuItem onSelect={() => window.conn.files.openExternal('')}>Show in file manager</DropdownMenuItem>}
          {proj.repo && <DropdownMenuItem onSelect={() => openLink(proj.repo, false)}>Open repository on GitHub</DropdownMenuItem>}
          {(mine || proj.repo) && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => copy(dir)}>Copy path</DropdownMenuItem>
          {mine && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => runCommand('files', true)}>Show files</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runCommand('newTerminal')}>Open in terminal pane</DropdownMenuItem>
            </>
          )}
          {mine && editors.list.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>Open in</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-56">
                  {[...editors.list].sort((x, y) => (y.id === pick?.id) - (x.id === pick?.id)).map((e) => (
                    <DropdownMenuItem key={e.id} title={e.bin} onSelect={() => openEditor(e.id)}>
                      {e.icon ? <img src={e.icon} alt="" className="size-4 rounded-xs" /> : <CodeXmlIcon />}
                      <span className="truncate">{e.name}</span>
                      {e.id === pick?.id && <CheckIcon className="ml-auto size-3.5 text-fg-3" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </>
          )}
        </Fact>
      )}
      {dir && proj.branch && (
        <Fact icon={GitBranchIcon} text={proj.branch} slot="branch">
          <DropdownMenuItem onSelect={() => copy(proj.branch)}>Copy branch name</DropdownMenuItem>
          {mine && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => runCommand('newTerminal')}>Open in terminal</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runCommand('worktrees', true)}>Show worktrees</DropdownMenuItem>
            </>
          )}
        </Fact>
      )}
      {dir && instructions && (
        <button type="button" data-session-fact="instructions" className={cn(ROW, LINK)} title={`Open ${instructions}`} disabled={!mine} onClick={() => runCommand('openFile', instructions)}>
          <BookOpenIcon className={ICON} />
          <span className="min-w-0 flex-1 truncate">{instructions}</span>
        </button>
      )}
      {mate && (
        <button type="button" data-session-fact="memory" className={cn(ROW, LINK)} onClick={() => runCommand('openMemory', mate.id)}>
          <BrainIcon className={ICON} />
          <span className="min-w-0 flex-1 truncate">{mate.name}'s memory</span>
        </button>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------- usage

const resetLine = (iso) => {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime()) || at <= Date.now()) return '';
  const today = at.toDateString() === new Date().toDateString();
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `Resets ${today ? time : `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`}`;
};

const tone = (pct) => (pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-needs' : 'bg-primary');

function Meter({ w }) {
  const pct = Math.round(used(w));
  return (
    <div className="flex flex-col gap-1 px-2 py-1.5" data-slot="session-meter" data-window={w.id} data-used={pct}>
      <div className="flex items-baseline gap-2 text-[14px]">
        <span className="flex-1">{isSession(w) ? '5-hour limit' : 'Weekly limit'}</span>
        <span className="text-[13px] tabular-nums text-fg-2">{pct}%</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-hover">
        <div className={cn('h-full rounded-full transition-[width] duration-500', tone(pct))} style={{ width: `${pct}%` }} />
      </div>
      {resetLine(w.resetsAt) && <span className="text-[12px] text-fg-2">{resetLine(w.resetsAt)}</span>}
    </div>
  );
}

const duration = (ms) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};

// The turns' own durations, which each provider's result carries, and the one
// running now. Zero when the chat was reopened from disk: replays have no notes
// that say how long a turn took.
function activeMs(agent) {
  let ms = 0;
  for (const it of agent.items) if (it.kind === 'note' && it.ended) ms += it.ms || 0;
  if (agent.busy && agent.startedAt) ms += Date.now() - agent.startedAt;
  return ms;
}

function Usage({ agent }) {
  const plans = usePlans();
  useTick(agent.busy);
  const id = agent.provider || 'claude';
  const { session, weekly } = metersOf(plans[id]);
  // useAgent hands out its usage already totalled.
  const t = agent.usage || {};
  const tokens = (t.input || 0) + (t.output || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0);
  const asked = (t.input || 0) + (t.cacheRead || 0);
  const ms = activeMs(agent);
  const cost = t.unpriced || !tokens ? DASH : money(t.cost) + (t.estimated ? ' est.' : '');

  return (
    <Section
      title="Usage"
      slot="usage"
      action={(
        <button
          type="button"
          className="rounded px-1 font-normal text-[13px] text-fg-2 transition-colors hover:text-foreground"
          title="Open Usage"
          onClick={() => window.connChat?.usage?.(PLAN_LABEL[id] ? id : null)}>
          See all →
        </button>
      )}>
      {session || weekly
        ? [session, weekly].filter(Boolean).map((w) => <Meter key={w.id} w={w} />)
        : <div className={cn(ROW, 'text-fg-2')}>No plan limits reported for this agent</div>}
      <div className="px-2 pt-3 pb-0.5 font-medium text-[12px] text-fg-3">This session</div>
      <Row label="Tokens" value={tokens ? compact(tokens) : DASH} title={tokens ? `${tokens.toLocaleString()} in, out and cache` : undefined} />
      <Row label="Cache hit" value={asked && t.cacheRead ? `${Math.round((t.cacheRead / asked) * 100)}%` : asked ? '0%' : DASH} />
      <Row label="Active time" value={ms ? duration(ms) : DASH} />
      <Row label="Cost" value={cost} />
    </Section>
  );
}

// -------------------------------------------------------------- plan, mcp

// The main thread's latest TodoWrite, as useAgent keeps it among the items.
function Plan({ agent }) {
  const plan = agent.items?.findLast((it) => it.kind === 'plan' && !it.parent);
  if (!plan?.entries?.length) return null;
  const done = plan.entries.filter((e) => e.status === 'completed').length;
  return (
    <Section title="Plan" slot="plan" action={<span className="text-[13px] font-normal tabular-nums text-fg-3">{done}/{plan.entries.length}</span>}>
      {plan.entries.map((e, i) => {
        const Icon = e.status === 'completed' ? CircleCheckIcon : e.status === 'in_progress' ? CircleDotIcon : CircleIcon;
        return (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} data-plan-status={e.status} className={cn(ROW, 'items-start')}>
            <Icon className={cn(ICON, 'mt-0.5', e.status === 'in_progress' && 'text-working', e.status === 'completed' && 'text-fg-3')} />
            <span className={cn('min-w-0 flex-1', e.status === 'completed' ? 'text-fg-3 line-through' : 'text-foreground')}>
              {e.status === 'in_progress' && e.activeForm ? e.activeForm : e.content}
            </span>
          </div>
        );
      })}
    </Section>
  );
}

const MCP_STATE = {
  connected: ['bg-working', 'Connected'],
  failed: ['bg-failed', 'Failed'],
  'needs-auth': ['bg-needs', 'Needs sign-in'],
  pending: ['bg-working/50', 'Connecting'],
  disabled: ['bg-fg-3/50', 'Off'],
  configured: ['bg-fg-3/50', 'Configured'],
  absent: ['bg-fg-3/50', 'Not in this chat'],
};

// The MCP servers this folder gives a chat, with what the session says of each.
function Connectors({ onAct }) {
  const catalog = useCatalog();
  const manage = () => { window.connChat?.customize?.('mcp'); onAct(); };
  return (
    <Section
      title="Connectors"
      slot="connectors"
      action={<button type="button" className="rounded px-1 font-normal text-[13px] text-fg-2 transition-colors hover:text-foreground" onClick={manage}>Manage</button>}>
      {!catalog.mcp.length && <div className={cn(ROW, 'text-fg-2')}>No MCP servers</div>}
      {catalog.mcp.map((m) => {
        const [dot, word] = MCP_STATE[m.status] || MCP_STATE.configured;
        return (
          <button key={`${m.scope}:${m.name}`} type="button" data-connector={m.name} data-state={m.status} className={cn(ROW, LINK)} onClick={manage} title={m.error || word}>
            <span className={cn('mx-1 size-2 shrink-0 rounded-full', dot)} />
            <span className="min-w-0 flex-1 truncate">{m.name}</span>
            <span className="shrink-0 text-[13px] text-fg-2">{word}</span>
          </button>
        );
      })}
    </Section>
  );
}

// ----------------------------------------------------------------- outputs

function Outputs({ agent, mine }) {
  const files = agent.project ? changedFiles(agent.items, agent.project) : [];
  return (
    <Section title="Outputs" slot="outputs">
      {!files.length && <div className={cn(ROW, 'text-fg-2')}>Nothing written yet</div>}
      {files.map((f) => {
        const Icon = f.added && !f.removed ? FileIcon : FilePenIcon;
        const body = (
          <>
            <Icon className={ICON} />
            <span className="min-w-0 flex-1 truncate">
              {f.name}
              {f.dir && <span className="ml-1.5 text-[13px] text-fg-3">{f.dir}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-[13px] tabular-nums">
              {f.added > 0 && <span className="text-working">+{f.added}</span>}
              {f.removed > 0 && <span className="text-failed">-{f.removed}</span>}
            </span>
          </>
        );
        return mine
          ? <button key={f.rel} type="button" data-session-file={f.rel} title={f.rel} className={cn(ROW, LINK)} onClick={() => runCommand('openFile', f.rel)}>{body}</button>
          : <div key={f.rel} title={f.rel} className={ROW}>{body}</div>;
      })}
    </Section>
  );
}

// -------------------------------------------------------------------- view

// A fault in the panel says so in the panel. Without this it unmounted the
// root and left the whole window black.
class Contained extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error('Session details:', error); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div id="session-view" className="p-4 text-[13px] text-destructive">Session details hit an error: {String(this.state.error.message || this.state.error)}</div>;
  }
}

// The chat pane is zoomed to the chat text size; this panel is chrome, as the
// overview is, so it undoes that zoom.
const UNSCALED = { zoom: 'calc(1 / var(--chat-scale, 1))' };
// Floating: the chat's right corner, short of the composer.
const FLOAT = 'conn-rise absolute right-4 z-20 flex flex-col overflow-hidden rounded-xl border border-line bg-card shadow-pop';
// Clicks on these open or close the panel themselves, so they are not "outside".
const OWN = '[data-slot=session-float],[data-slot=session-toggle],[data-slot=chat-menu],[data-slot=dropdown-menu-content]';

// The panel's width, and the narrowest chat a docked panel may leave beside it.
const WIDTH = 360;
const CHAT_MIN = 480;

/* Whether a docked column fits beside the chat: the row it would sit in is
   wide enough to leave the chat CHAT_MIN. `row` is null where nothing docks. */
function useFits(row) {
  useLayoutEffect(() => {
    if (!row) { setSessionFits(false); return undefined; }
    const measure = () => {
      // The pane is zoomed and the panel is not, so its pixels are the pane's over the scale.
      const scale = parseFloat(getComputedStyle(row).getPropertyValue('--chat-scale')) || 1;
      setSessionFits(row.clientWidth - WIDTH / scale >= CHAT_MIN);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(row);
    return () => watch.disconnect();
  }, [row]);
}

/* Session details. With `dock` (the chat's main view) they are a column on
   the chat's right, open by default like the conversation list, and stay
   until the header's button hides them. Without it, or in a pane too narrow
   to share, they float over the chat's right corner and Escape or a click
   outside puts them away. `top` is how far below its box's top the floating
   panel starts. */
export default function SessionPanel({ agent, dock = false, top = 52 }) {
  const [row, setRow] = useState(null);
  const anchor = useRef(null);
  useLayoutEffect(() => { setRow(dock ? anchor.current?.parentElement || null : null); }, [dock]);
  useFits(row);
  const open = useSyncExternalStore(subscribeSessionFloat, sessionFloatOpen, sessionFloatOpen);
  const fits = useSyncExternalStore(subscribeSessionFloat, sessionFits, sessionFits);
  const floating = open && !fits;
  usePaneCover(floating);
  useEffect(() => {
    if (!floating) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) setSessionFloat(false); };
    const onDown = (e) => { if (!e.target.closest?.(OWN)) setSessionFloat(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [floating]);
  if (!open) return dock ? <span ref={anchor} hidden /> : null;
  if (fits) {
    return (
      <aside ref={anchor} data-slot="session-float" data-docked aria-label="Session details" style={{ ...UNSCALED, width: WIDTH }} className="flex min-h-0 flex-none flex-col border-line border-l pt-1">
        <Contained><SessionBody agent={agent} /></Contained>
      </aside>
    );
  }
  return (
    <div ref={anchor} data-slot="session-float" role="dialog" aria-label="Session details" style={{ ...UNSCALED, top, maxHeight: `calc(100% - ${top}px - 9rem)`, width: WIDTH }} className={FLOAT}>
      <Contained><SessionBody agent={agent} /></Contained>
    </div>
  );
}

function SessionBody({ agent: given }) {
  useSyncExternalStore(subscribeAgents, getAgentsVersion, getAgentsVersion);
  const info = useProject();
  const agent = given || agentsState().agent;
  if (!agent) return <div id="session-view" className="p-4 text-[13px] text-fg-2">No chat open</div>;
  return <SessionSections agent={agent} info={info} />;
}

function SessionSections({ agent, info }) {
  const mine = !!agent.project && agent.project === (focus.focused || focus.dir);
  const overview = useOverview(agent);
  const close = dismissSessionFloat;
  return (
    <div id="session-view" data-slot="session-view" className="min-h-0 flex-1 overflow-y-auto">
      <Environment agent={agent} info={info} mine={mine} />
      <Plan agent={agent} />
      {overview.background && (
        <Section title="Running" slot="running" action={<span className="text-[13px] font-normal tabular-nums text-fg-3">{overview.background.tasks.length}</span>}>
          <Background {...overview.background} onAct={close} />
        </Section>
      )}
      <Connectors onAct={close} />
      <Outputs agent={agent} mine={mine} />
      {overview.prs && (
        <Section title="Pull requests" slot="prs">
          <Prs {...overview.prs} onAct={close} />
        </Section>
      )}
      {overview.places && (
        <Section title="Open in this chat" slot="places">
          <Places {...overview.places} onAct={close} />
        </Section>
      )}
      <Usage agent={agent} />
    </div>
  );
}
