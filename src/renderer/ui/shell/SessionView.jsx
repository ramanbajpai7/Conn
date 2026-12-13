/* The Session tab: one chat at a glance. Where it runs, what it has spent
   against the plan and on its own, and the files it made or changed.

   Nothing here is new data. The chat publishes its useAgent value to the
   agents store, the plan windows are the rail's meters, the tokens are the
   chat's own usage meter and the files are the overview's list. A field a
   provider does not report reads "—" rather than a zero that looks measured.

   Buttons say what they do with `title` rather than a Tooltip, for the reason
   ChangesView gives: the preview is a native view over this document. */
import { Component, useEffect, useState, useSyncExternalStore } from 'react';
import {
  BookOpenIcon, BrainIcon, ChevronRightIcon, FileIcon, FilePenIcon, FolderIcon, GitBranchIcon, GitForkIcon, LaptopIcon, MonitorIcon, XIcon,
} from 'lucide-react';

import { cn } from '@/lib/utils';
import { changedFiles } from '@/lib/overview';
import { compact, money } from '@/lib/usage';
import { useTick } from '@/lib/clock';
import { useProject, shortPath } from '../useProject';
import { runCommand } from '../../app.js';
import { project as focus } from '../../project.js';
import { agentsState, getAgentsVersion, subscribeAgents } from './agents-store';
import { isSession, metersOf, usePlans, used } from './plan-meters';
import { usePaneCover } from './Shell';
import { sessionFloatOpen, setSessionFloat, subscribeSessionFloat } from './session-float';
import { getTeammatesVersion, subscribeTeammates, teammateById } from './teammates-store';
import { useWorktrees } from './worktrees-store';

const DASH = '—';
const PLAN_LABEL = { claude: 'Claude', codex: 'Codex' };
const INSTRUCTIONS = ['CLAUDE.md', 'AGENTS.md'];

const ROW = 'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[14px] outline-none';
const LINK = 'transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/60';
const ICON = 'size-4 shrink-0 text-fg-3';

function Section({ title, action, children }) {
  return (
    <section className="flex flex-col gap-0.5 border-line border-b px-2 py-3 last:border-b-0">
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
  // The Files and Worktrees tabs show the focused folder, so they only speak
  // for this chat when it runs there.
  const here = (fn) => (mine ? fn : undefined);

  return (
    <Section title="Environment">
      <Row icon={WhereIcon} label="Runs" value={where} />
      <Row
        icon={FolderIcon}
        label="Folder"
        value={dir ? proj.name || dir.split('/').pop() : 'No folder'}
        title={dir ? shortPath(dir, info.home) : undefined}
        onClick={dir ? here(() => runCommand('files', true)) : undefined} />
      {dir && (
        <Row
          icon={GitBranchIcon}
          label="Branch"
          value={proj.branch || DASH}
          onClick={proj.branch ? here(() => runCommand('worktrees', true)) : undefined} />
      )}
      {dir && (
        <Row
          icon={BookOpenIcon}
          label="Instructions"
          value={instructions || (instructions === '' ? 'None' : DASH)}
          title={instructions ? `Open ${instructions}` : undefined}
          onClick={instructions ? here(() => runCommand('openFile', instructions)) : undefined} />
      )}
      {mate && (
        <Row icon={BrainIcon} label="Memory" value={`${mate.name}'s memory`} onClick={() => runCommand('openMemory', mate.id)} />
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

// ----------------------------------------------------------------- outputs

function Outputs({ agent, mine }) {
  const files = agent.project ? changedFiles(agent.items, agent.project) : [];
  return (
    <Section title="Outputs">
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
// The overview panel's corner: below the chat header, short of the composer.
const FLOAT = 'conn-rise absolute top-[52px] right-4 z-20 flex max-h-[calc(100%-52px-9rem)] w-80 flex-col overflow-hidden rounded-xl border bg-card shadow-xs';
// Clicks on these open or close the panel themselves, so they are not "outside".
const OWN = '[data-slot=session-float],[data-slot=session-toggle],[data-slot=chat-menu],[data-slot=dropdown-menu-content]';

/* Session details float over the chat's right corner, the way the chat
   overview does, rather than taking a side panel tab. Escape or a click
   outside puts them away. */
export default function SessionFloat() {
  const open = useSyncExternalStore(subscribeSessionFloat, sessionFloatOpen, sessionFloatOpen);
  usePaneCover(open);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) setSessionFloat(false); };
    const onDown = (e) => { if (!e.target.closest?.(OWN)) setSessionFloat(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div data-slot="session-float" role="dialog" aria-label="Session details" style={UNSCALED} className={FLOAT}>
      <div className="flex h-10 flex-none items-center gap-2 border-line border-b pr-1.5 pl-4">
        <span className="flex-1 font-medium text-[13px]">Session details</span>
        <button
          type="button"
          aria-label="Close session details"
          title="Close session details"
          className="rounded-md p-1 text-fg-3 transition-colors hover:bg-hover hover:text-foreground"
          onClick={() => setSessionFloat(false)}>
          <XIcon className="size-4" />
        </button>
      </div>
      <Contained><SessionBody /></Contained>
    </div>
  );
}

function SessionBody() {
  useSyncExternalStore(subscribeAgents, getAgentsVersion, getAgentsVersion);
  const info = useProject();
  const { agent } = agentsState();
  if (!agent) return <div id="session-view" className="p-4 text-[13px] text-fg-2">No chat open</div>;
  const mine = !!agent.project && agent.project === (focus.focused || focus.dir);
  return (
    <div id="session-view" data-slot="session-view" className="min-h-0 flex-1 overflow-y-auto">
      <Environment agent={agent} info={info} mine={mine} />
      <Usage agent={agent} />
      <Outputs agent={agent} mine={mine} />
    </div>
  );
}
