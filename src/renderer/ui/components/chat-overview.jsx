/* The pieces of the old chat overview that live on as sections of the
   floating Session panel (SessionView.jsx): the places this chat has open,
   its pull requests and its running work, all built by lib/overview.js. */
import { useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BotIcon, GitBranchIcon, GitMergeIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon, GitPullRequestIcon,
  SquareTerminalIcon,
} from 'lucide-react';

import { linkHint, openLink, wantsExternal } from '@/lib/links';
import { chatOverview, PRS_SHOWN } from '@/lib/overview';
import { cn } from '@/lib/utils';
import { clock, useTick } from '@/lib/clock';

import { useProject } from '../useProject';
import { runCommand } from '../../app.js';
import { openSheet } from '../shell/agents-store.js';
import { useFocusedDir, useLayout, VIEW_KINDS } from '../shell/Shell';
import { activeKind, getTabsVersion, revealTab, subscribeTabs, tabsOf } from '../shell/tabs-store';
import { changesState, getChangesVersion, MARK, primeChanges, selectFile, subscribeChanges } from '../shell/changes-store';
import { filesState, getFilesVersion, subscribeFiles } from '../shell/files-store';
import { useWorktrees } from '../shell/worktrees-store';

// Every row in every section is this one shape, so the panel reads as a list.
const ROW = 'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[14px] text-fg-2 outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60';
const ICON = 'size-4 shrink-0 text-fg-3';

// ------------------------------------------------------------------- facts

// The folder is the one this chat runs in, resolved the way the composer does,
// which is not always the one the window has focused.
export function useFacts(agent) {
  const info = useProject();
  const layout = useLayout();
  const dir = useFocusedDir();
  useSyncExternalStore(subscribeTabs, getTabsVersion, getTabsVersion);
  useSyncExternalStore(subscribeChanges, getChangesVersion, getChangesVersion);
  useSyncExternalStore(subscribeFiles, getFilesVersion, getFilesVersion);

  const project = agent.folderless ? null : info.projects?.find((p) => p.dir === agent.project) || info;
  const { worktrees } = useWorktrees(project?.dir || null, !agent.folderless);
  // The Changes and Files stores hold the focused folder, so they only speak
  // for this chat when it runs in that folder.
  const mine = !!project?.dir && project.dir === dir;
  useEffect(() => { if (mine) primeChanges(); }, [mine]);
  return {
    project: project?.dir || null,
    name: project?.name || 'No folder',
    branch: project?.branch || null,
    changes: layout.changesCount,
    pane: layout.rightOpen ? activeKind(dir) : null,
    tabs: tabsOf(dir)
      .filter((t) => t.kind === 'browser' || t.kind === 'terminal')
      .map(({ id, kind, title }) => ({ id, kind, title })),
    folderless: !!agent.folderless,
    changedFiles: mine && changesState.repo && !changesState.error
      ? changesState.files.map(({ path, kind }) => ({ path, status: kind })) : [],
    openFile: mine ? filesState.view?.path || null : null,
    worktrees,
  };
}

// ---------------------------------------------------------------- sections

// One per row, labelled, with the browser pages and shells this chat has open
// listed under their row so they can be brought back with the column shut.
const PLACE_ROW = 'flex min-h-9 min-w-0 items-center gap-2.5 rounded-md px-2 text-[14px] text-fg-2 outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60';


// Bringing back whatever a row under a place stands for.
function actOn(act) {
  if (act.tab) revealTab(act.tab);
  else if (act.change) { runCommand('changes', true); selectFile(act.change); }
  else if (act.file) runCommand('openFile', act.file);
  else if (act.worktree) window.conn.project.open({ dir: act.worktree });
}

export function Places({ places, onAct }) {
  return (
    <div className="flex flex-col gap-0.5">
      {places.map(({ kind, open, count, items = [], more = 0 }) => {
        const { icon: Icon, label, command } = VIEW_KINDS[kind];
        const shown = count > 0 ? count : items.length + more;
        return (
          <div key={kind} className="flex flex-col gap-0.5">
            <button
              type="button"
              data-overview-place={kind}
              aria-current={open ? 'true' : undefined}
              title={shown > 0 ? `${label} · ${shown}` : label}
              className={cn(PLACE_ROW, open && 'bg-hover text-foreground')}
              onClick={() => { runCommand(command, true); onAct(); }}>
              <Icon className={ICON} />
              <span className="truncate">{label}</span>
              {shown > 0 && <span className="ml-auto text-[13px] tabular-nums text-fg-3">{shown}</span>}
            </button>
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                data-overview-item={item.id}
                title={item.detail ? `${item.label} · ${item.detail}` : item.label}
                aria-current={item.current ? 'true' : undefined}
                className={cn(PLACE_ROW, 'ml-[26px] min-h-8 text-[13px]', item.current && 'text-foreground')}
                onClick={() => { actOn(item.act); onAct(); }}>
                {item.mark
                  ? <span className="w-2.5 shrink-0 text-center font-mono text-[10px] opacity-70">{MARK[item.mark] || '•'}</span>
                  : <span className="size-1 shrink-0 rounded-full bg-current opacity-50" />}
                <span className="min-w-0 shrink truncate">{item.label}</span>
                {item.detail && <span className="min-w-0 flex-1 truncate text-right text-[12px] text-fg-3">{item.detail}</span>}
              </button>
            ))}
            {more > 0 && (
              <button
                type="button"
                className={cn(PLACE_ROW, 'ml-[26px] min-h-8 text-[13px]')}
                onClick={() => { runCommand(command, true); onAct(); }}>
                {more} more
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const PR_LOOK = {
  open: { icon: GitPullRequestIcon, tone: 'text-working', word: 'open' },
  draft: { icon: GitPullRequestDraftIcon, tone: 'text-muted-foreground', word: 'draft' },
  merged: { icon: GitMergeIcon, tone: 'text-violet-600 dark:text-violet-400', word: 'merged' },
  closed: { icon: GitPullRequestClosedIcon, tone: 'text-failed', word: 'closed' },
};
const PR_REFRESH_MS = 60_000;

// gh answers for each PR; until it does, or if it cannot, the row has no state.
function usePrStates(prs) {
  const [states, setStates] = useState({});
  const wanted = prs.map(({ repo, number }) => `${repo}#${number}`).join(' ');
  useEffect(() => {
    const ask = window.conn?.prs?.states;
    if (!wanted || !ask) return undefined;
    let live = true;
    const list = wanted.split(' ').map((k) => {
      const at = k.lastIndexOf('#');
      return { repo: k.slice(0, at), number: Number(k.slice(at + 1)) };
    });
    const read = () => ask(list).then((got) => { if (live && got) setStates(got); }).catch(() => {});
    read();
    const t = setInterval(read, PR_REFRESH_MS);
    return () => { live = false; clearInterval(t); };
  }, [wanted]);
  return states;
}

export function Prs({ prs, repos, onAct }) {
  const [all, setAll] = useState(false);
  const states = usePrStates(prs);
  const open = (e, url, external) => {
    e.preventDefault();
    openLink(url, external);
    onAct();
  };
  const shown = all ? prs : prs.slice(0, PRS_SHOWN);
  return (
    <div className="flex flex-col">
      {shown.map(({ url, repo, number, title }) => {
        const look = PR_LOOK[states[`${repo.toLowerCase()}#${number}`]];
        const Icon = look?.icon || GitPullRequestIcon;
        // With no title the repo heads the row, so the number is not said twice.
        const meta = [`#${number}`, title && repos > 1 ? repo : null, look?.word].filter(Boolean).join(' · ');
        return (
          <a
            key={url}
            href={url}
            data-overview-pr={`${repo}#${number}`}
            data-state={look?.word}
            title={[title, linkHint(url)].filter(Boolean).join('\n')}
            className={cn(ROW, 'h-auto items-start py-1.5')}
            onClick={(e) => open(e, url, wantsExternal(e))}
            onAuxClick={(e) => { if (e.button === 1) open(e, url, true); }}>
            <Icon className={cn(ICON, 'mt-0.5', look && cn(look.tone, 'opacity-100'))} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-foreground">{title || repo}</span>
              <span className="truncate text-[12px] text-fg-3">{meta}</span>
            </span>
          </a>
        );
      })}
      {prs.length > shown.length && (
        <button type="button" className={ROW} onClick={() => setAll(true)}>
          <span className="pl-[26px]">{prs.length - shown.length} more</span>
        </button>
      )}
    </div>
  );
}

export function Background({ tasks, onAct }) {
  useTick(tasks.some((t) => t.at));
  const show = (task) => {
    if (task.kind === 'agent') openSheet(task.id);
    else {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById(`row-${task.id}`)?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    }
    onAct();
  };
  return (
    <div className="flex flex-col">
      {tasks.map((task) => {
        const Icon = task.kind === 'agent' ? BotIcon : SquareTerminalIcon;
        return (
          <button key={task.id} type="button" data-overview-task={task.id} title={task.name} className={ROW} onClick={() => show(task)}>
            <Icon className={cn(ICON, 'text-working opacity-100')} />
            <span className="min-w-0 flex-1 truncate text-foreground">{task.name}</span>
            {task.at && (
              <span className="shrink-0 text-[13px] tabular-nums text-fg-3">{clock(Date.now() - task.at)}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}


// What lib/overview.js makes of this chat, keyed by section kind.
export function useOverview(agent) {
  const facts = useFacts(agent);
  const items = useDeferredValue(agent.items);
  const { project, name, branch, changes, pane, tabs, folderless, changedFiles, openFile, worktrees } = facts;
  // Fresh lists each render; their contents are what decide a recompute.
  const listsKey = JSON.stringify([tabs, changedFiles, worktrees]);
  return useMemo(
    () => Object.fromEntries(chatOverview(items, { project, name, branch, changes, pane, tabs, folderless, changedFiles, openFile, worktrees })
      .map(({ kind, ...rest }) => [kind, rest])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, project, name, branch, changes, pane, listsKey, folderless, openFile],
  );
}
