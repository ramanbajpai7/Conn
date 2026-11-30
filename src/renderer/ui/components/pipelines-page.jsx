/* The Pipelines page: every run in this window, the ones still going first.
   One card per run, its stages in order, and the one button that run needs
   now. Continue past a gate, Stop a running one, Retry where it stopped, or
   put away a finished one. A stage opens its chat.

   It takes the chat's place the way the Board does, with the rail left up. A
   run stopped at a gate is also on the Board, in Needs you, because that is
   where you look for what is waiting on you. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckIcon, CircleIcon, LoaderCircleIcon, PauseIcon, WorkflowIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { cn } from '@/lib/utils';
import { relative } from '../shell/rail-store';
import { setPage } from '../shell/board-store';
import { continueRun, getRunsVersion, isGoing, nameOf, openRunDialog, openStage, removeRun, retryRun, runsState, stopRun, subscribeRuns } from '../shell/pipeline-store';
import { usePageEscape } from './board-page';

const STATUS = {
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
};

function StageMark({ status }) {
  if (status === 'done') return <CheckIcon className="size-3 text-[hsl(var(--success))]" />;
  if (status === 'running') return <LoaderCircleIcon className="size-3 animate-spin text-[hsl(var(--success))]" />;
  if (status === 'gated') return <PauseIcon className="size-3 text-amber-500" />;
  if (status === 'failed') return <XIcon className="size-3 text-destructive" />;
  return <CircleIcon className="size-2.5 text-muted-foreground/50" />;
}

function RunCard({ run }) {
  const failedStage = run.stages.find((s) => s.status === 'failed');
  return (
    <div
      data-slot="pipeline-run"
      data-status={run.status}
      aria-label={`${nameOf(run)} run`}
      className={cn('flex min-w-0 flex-col gap-1.5 rounded-lg border bg-card px-3 py-2 shadow-xs', run.status === 'waiting' && 'border-amber-500/60')}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{nameOf(run)}</span>
        {Number.isFinite(run.at || run.startedAt) && (
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums" title={`Started ${new Date(run.startedAt).toLocaleString()}`}>{relative(run.at || run.startedAt)}</span>
        )}
      </div>
      {run.input && <p className="truncate text-[12px] text-foreground/75" title={run.input}>{run.input}</p>}
      <ol className="flex flex-wrap items-center gap-1">
        {run.stages.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              data-slot="pipeline-stage"
              data-stage={s.id}
              data-status={s.status}
              disabled={!s.chat && !s.session}
              title={s.error || (s.chat || s.session ? `Open ${s.title}` : `${s.title} has not started`)}
              onClick={() => openStage(run, s)}
              className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] hover:bg-secondary/60 disabled:cursor-default disabled:hover:bg-transparent">
              <StageMark status={s.status} />
              {s.title}
            </button>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-1.5">
        <span data-slot="pipeline-status" className={cn('min-w-0 flex-1 truncate text-[11px]', run.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')} title={failedStage?.error || ''}>
          {STATUS[run.status] || run.status}
          {failedStage?.error ? `: ${failedStage.error}` : ''}
        </span>
        {run.status === 'waiting' && <Button size="xs" data-action="continue" onClick={() => continueRun(run.id)}>Continue</Button>}
        {(run.status === 'running' || run.status === 'waiting') && <Button size="xs" variant="outline" data-action="stop" onClick={() => stopRun(run.id)}>Stop</Button>}
        {(run.status === 'failed' || run.status === 'stopped') && <Button size="xs" variant="outline" data-action="retry" onClick={() => retryRun(run.id)}>Retry</Button>}
        {(run.status === 'done' || run.status === 'failed' || run.status === 'stopped') && (
          <Button size="icon-xs" variant="ghost" data-action="remove" aria-label={`Put away the ${nameOf(run)} run`} title="Put this run away" onClick={() => removeRun(run.id)}>
            <XIcon />
          </Button>
        )}
      </div>
    </div>
  );
}

function Runs({ label, runs }) {
  if (!runs.length) return null;
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <header className="flex items-center gap-2">
        <span className="text-[12px] font-medium">{label}</span>
        <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{runs.length}</span>
      </header>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] gap-2">
        {runs.map((r) => <RunCard key={r.id} run={r} />)}
      </div>
    </section>
  );
}

export function PipelinesPage() {
  useSyncExternalStore(subscribeRuns, getRunsVersion, getRunsVersion);
  const runs = runsState().runs;
  const going = runs.filter(isGoing);
  const over = runs.filter((r) => !isGoing(r));
  usePageEscape(() => setPage(null));

  // Where saved pipelines live, for the empty page. Main knows the folder.
  const [userDir, setUserDir] = useState('');
  useEffect(() => {
    if (runs.length) return;
    window.conn.pipelines.list().then((res) => setUserDir(res?.userDir || '')).catch(() => {});
  }, [runs.length]);

  return (
    <div data-slot="pipelines-page" className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex h-[38px] flex-none items-center gap-2 border-b border-border/60 px-4 text-sm">
        <WorkflowIcon className="size-4 text-muted-foreground" />
        <span className="font-medium">Pipelines</span>
        <Button variant="outline" size="xs" title="Start a saved pipeline" onClick={openRunDialog}>
          Run pipeline
        </Button>
        <Button className="ml-auto shrink-0" variant="ghost" size="icon-xs" aria-label="Close pipelines" title="Back to the chat (Esc)" onClick={() => setPage(null)}>
          <XIcon />
        </Button>
      </div>
      {runs.length ? (
        <div data-slot="pipeline-runs" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
          <Runs label="Going" runs={going} />
          <Runs label="Finished" runs={over} />
        </div>
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon"><WorkflowIcon /></EmptyMedia>
            <EmptyTitle>No pipeline runs yet</EmptyTitle>
            <EmptyDescription>
              A pipeline runs agents in stages, each in its own chat, and can stop between them for you to read and reply before it goes on.
              Saved pipelines are YAML files in <code>.conn/pipelines/</code> in a project, or in <code>{userDir || '~/.conn/pipelines'}</code> for every project.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={openRunDialog}>Run pipeline</Button>
          </EmptyContent>
        </Empty>
      )}
    </div>
  );
}
