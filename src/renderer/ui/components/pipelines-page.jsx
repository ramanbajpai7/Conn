/* Pipelines: every run in this window, the ones still going first.
   One card per run, its stages in order, and the one button that run needs
   now. Continue past a gate, Stop a running one, Retry where it stopped, or
   put away a finished one. A stage opens its chat.

   It opens as a modal over whatever is on screen. A run stopped at a gate is
   also on the Board, in Needs you, because that is where you look for what is
   waiting on you. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckIcon, CircleIcon, LoaderCircleIcon, PauseIcon, PlayIcon, WorkflowIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { PageHead } from '@/components/page';
import { ProviderTile } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { relative } from '../shell/rail-store';
import { focusDialog, modalStore } from '../shell/modal-store';
import { continueRun, getRunsVersion, isGoing, loadRuns, nameOf, openRunDialog, openStage, removeRun, retryRun, runsState, stopRun, subscribeRuns } from '../shell/pipeline-store';

export const pipelinesModal = modalStore();

const STATUS = {
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
};

function StageMark({ status }) {
  if (status === 'done') return <CheckIcon className="size-3.5 text-working" />;
  if (status === 'running') return <LoaderCircleIcon className="size-3.5 animate-spin text-working" />;
  if (status === 'gated') return <PauseIcon className="size-3.5 text-needs" />;
  if (status === 'failed') return <XIcon className="size-3.5 text-failed" />;
  return null;
}

function RunCard({ run }) {
  const failedStage = run.stages.find((s) => s.status === 'failed');
  const at = run.at || run.startedAt;
  return (
    <div
      data-slot="pipeline-run"
      data-status={run.status}
      aria-label={`${nameOf(run)} run`}
      className={cn('flex min-w-0 flex-col gap-4 rounded-[14px] border border-line bg-sheet px-[18px] py-4', run.status === 'waiting' && 'border-needs/50')}>
      <div className="flex min-w-0 items-center gap-2.5">
        <WorkflowIcon className="size-4 shrink-0 text-fg-2" />
        <span className="min-w-0 shrink truncate font-semibold text-[14px]">{nameOf(run)}</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-3" title={run.input || ''}>
          {[run.input, Number.isFinite(at) && relative(at)].filter(Boolean).join(' · ')}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {run.status === 'waiting' && <Button size="xs" className="rounded-full" data-action="continue" onClick={() => continueRun(run.id)}>Continue</Button>}
          {(run.status === 'running' || run.status === 'waiting') && <Button size="xs" variant="outline" className="rounded-full" data-action="stop" onClick={() => stopRun(run.id)}>Stop</Button>}
          {(run.status === 'failed' || run.status === 'stopped') && <Button size="xs" variant="outline" className="rounded-full" data-action="retry" onClick={() => retryRun(run.id)}>Retry</Button>}
          {(run.status === 'done' || run.status === 'failed' || run.status === 'stopped') && (
            <Button size="icon-xs" variant="ghost" data-action="remove" aria-label={`Put away the ${nameOf(run)} run`} title="Put this run away" onClick={() => removeRun(run.id)}>
              <XIcon />
            </Button>
          )}
        </div>
      </div>
      {/* The stages in order, joined by a hairline: each one opens its chat. */}
      <ol className="flex min-w-0 flex-wrap items-center gap-y-2">
        {run.stages.map((s, i) => (
          <li key={s.id} className={cn('flex min-w-0 items-center', i > 0 && 'flex-1')}>
            {i > 0 && <span aria-hidden className="h-px min-w-4 flex-1 bg-line-2" />}
            <button
              type="button"
              data-slot="pipeline-stage"
              data-stage={s.id}
              data-status={s.status}
              disabled={!s.chat && !s.session}
              title={s.error || (s.chat || s.session ? `Open ${s.title}` : `${s.title} has not started`)}
              onClick={() => openStage(run, s)}
              className={cn(
                'flex h-[34px] min-w-0 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-raised pr-3 pl-2 font-medium text-[12.5px] transition-colors hover:bg-hover',
                'disabled:cursor-default disabled:bg-transparent disabled:text-fg-3 disabled:hover:bg-transparent',
                s.status === 'running' && 'border-working/45',
                s.status === 'gated' && 'border-needs/50',
                s.status === 'failed' && 'border-failed/50',
              )}>
              {s.provider ? <ProviderTile provider={s.provider} size={20} /> : <CircleIcon className="size-2.5 text-fg-3" />}
              <span className="truncate">{s.title}</span>
              <StageMark status={s.status} />
            </button>
          </li>
        ))}
      </ol>
      <span data-slot="pipeline-status" className={cn('min-w-0 truncate text-[12px]', run.status === 'failed' ? 'text-failed' : 'text-fg-3')} title={failedStage?.error || ''}>
        {STATUS[run.status] || run.status}
        {failedStage?.error ? `: ${failedStage.error}` : ''}
      </span>
    </div>
  );
}

function Runs({ label, runs }) {
  if (!runs.length) return null;
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <header className="flex items-center gap-2 px-0.5">
        <span className="font-medium text-[12px] text-fg-3">{label}</span>
        <span className="text-[12px] text-fg-3 tabular-nums">{runs.length}</span>
      </header>
      {runs.map((r) => <RunCard key={r.id} run={r} />)}
    </section>
  );
}

export function PipelinesDialog() {
  const open = pipelinesModal.use() !== null;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) pipelinesModal.close(); }}>
      <DialogContent
        data-slot="pipelines-dialog"
        className="flex max-h-[86vh] flex-col gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[920px]"
        onOpenAutoFocus={focusDialog}>
        <DialogTitle className="sr-only">Pipelines</DialogTitle>
        {open && <PipelinesPage />}
      </DialogContent>
    </Dialog>
  );
}

function PipelinesPage() {
  useSyncExternalStore(subscribeRuns, getRunsVersion, getRunsVersion);
  const runs = runsState().runs;
  const going = runs.filter(isGoing);
  const over = runs.filter((r) => !isGoing(r));
  // A run another window let go of since this one started is picked up here.
  useEffect(() => { loadRuns(); }, []);

  // Where saved pipelines live, for the empty page. Main knows the folder.
  const [userDir, setUserDir] = useState('');
  useEffect(() => {
    if (runs.length) return;
    window.conn.pipelines.list().then((res) => setUserDir(res?.userDir || '')).catch(() => {});
  }, [runs.length]);

  return (
    <div data-slot="pipelines-page" className="flex min-h-0 flex-1 flex-col text-foreground">
      <div className="flex-none">
        <PageHead
          className="px-7 pt-5 pr-14"
          title="Pipelines"
          description="Agents in stages, each in its own chat, stopping between them for you when the pipeline says so.">
          <Button size="sm" className="rounded-full" title="Start a saved pipeline" onClick={openRunDialog}>
            <PlayIcon />
            Run pipeline
          </Button>
        </PageHead>
      </div>
      {runs.length ? (
        <div data-slot="pipeline-runs" className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-7 px-7 pb-8">
            <Runs label="Going" runs={going} />
            <Runs label="Finished" runs={over} />
          </div>
        </div>
      ) : (
        <Empty className="pt-6 pb-16">
          <EmptyHeader>
            <EmptyMedia variant="icon"><WorkflowIcon /></EmptyMedia>
            <EmptyTitle>No pipeline runs yet</EmptyTitle>
            <EmptyDescription>
              A pipeline runs agents in stages, each in its own chat, and can stop between them for you to read and reply before it goes on.
              Saved pipelines are YAML files in <code>.conn/pipelines/</code> in a project, or in <code>{userDir || '~/.conn/pipelines'}</code> for every project.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" className="rounded-full" onClick={openRunDialog}>
              <PlayIcon />
              Run pipeline
            </Button>
          </EmptyContent>
        </Empty>
      )}
    </div>
  );
}
