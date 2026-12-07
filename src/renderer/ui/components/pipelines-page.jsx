/* Pipelines: every run in this window, the ones still going first.
   One card per run, its stages in order, and the one button that run needs
   now. Continue past a gate, Stop a running one, Retry where it stopped, or
   put away a finished one. A stage opens its chat.

   It opens as a modal over whatever is on screen. A run stopped at a gate is
   also on the Board, in Needs you, because that is where you look for what is
   waiting on you.

   Until the person has run a pipeline once (main's ranOnce: the runs folder
   exists), the empty page is an intro instead: a small loop of work passing
   between bots, a starter pipeline to run in one click, and the Pipelines
   tour, which also starts on its own the first time. After a first run the
   plain empty page is back for good, and the tour stays in Take a tour. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckIcon, CircleIcon, LoaderCircleIcon, PauseIcon, PlayIcon, SparklesIcon, WorkflowIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { PageHead } from '@/components/page';
import { ProviderTile } from '@/components/teammate-avatar';
import { TeammateBot } from '@/components/teammate-bot';
import { cn } from '@/lib/utils';
import { relative } from '../shell/rail-store';
import { focusDialog, modalStore } from '../shell/modal-store';
import { startTour, tourArea } from '../tours/tour-store';
import { toast } from '../shell/toast';
import { STARTER_ID } from './pipeline-dialog';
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
      data-tour="pipeline-run"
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

/* Work passing along a pipeline, on a loop: the first bot works, its note
   travels to you at the gate, then on to the next bot, which works, and the
   run is done. With reduced motion it holds on the gate. */
const FLOW = [
  { id: 'look', label: 'Look around', mark: 'ring', hex: '#4f8ef7' },
  { id: 'gate', label: 'You read it' },
  { id: 'suggest', label: 'Suggest', mark: 'dots', hex: '#3fb27f' },
];
const PHASES = 5; // look works, note to gate, note to suggest, suggest works, done
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function PipelineFlow() {
  const [phase, setPhase] = useState(reduced() ? 1 : 0);
  useEffect(() => {
    if (reduced()) return undefined;
    const t = setInterval(() => setPhase((p) => (p + 1) % PHASES), 1300);
    return () => clearInterval(t);
  }, []);
  // Where the note sits: leaving the first bot, then arriving at the gate,
  // then at the last bot.
  const at = phase === 0 ? 0 : phase === 1 ? 1 : 2;
  return (
    <div data-slot="pipeline-flow" data-tour="pipelines-intro" data-phase={phase} aria-hidden className="relative mx-auto w-[380px] px-2 pt-2 pb-1">
      <div className="absolute top-[38px] right-[58px] left-[58px] h-px bg-line-2" />
      <span
        data-slot="pipeline-flow-note"
        className="absolute top-[31px] z-10 h-3.5 w-5 rounded-[4px] border border-line-2 bg-raised shadow-sm transition-[left] duration-700 ease-in-out motion-reduce:transition-none"
        style={{ left: [86, 150, 282][at] }}>
        <span className="absolute top-[4px] right-1 left-1 h-px bg-fg-3/60" />
        <span className="absolute top-[7px] right-2 left-1 h-px bg-fg-3/60" />
      </span>
      <ol className="relative flex justify-between">
        {FLOW.map((f, i) => {
          const live = (i === 0 && phase === 0) || (i === 1 && phase === 1) || (i === 2 && phase === 3);
          const done = (i === 0 && phase > 0) || (i === 2 && phase === 4);
          return (
            <li key={f.id} className="flex w-[100px] flex-col items-center gap-1.5">
              <span className="grid h-[60px] place-items-center">
                {f.mark ? (
                  <TeammateBot mark={f.mark} hex={f.hex} size={52} state={live ? 'working' : 'idle'} cue={done ? `hop:${f.id}:${phase}` : undefined} lively={false} />
                ) : (
                  <span className={cn('grid size-9 place-items-center rounded-full border bg-sheet transition-colors', live ? 'border-needs text-needs' : 'border-line text-fg-3')}>
                    <PauseIcon className="size-4" />
                  </span>
                )}
              </span>
              <span className={cn('flex items-center gap-1 text-[12.5px] transition-colors', live ? 'text-fg' : 'text-fg-3')}>
                {done && <CheckIcon className="size-3 text-working" strokeWidth={3} />}
                {f.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Intro({ onStarter }) {
  return (
    <Empty data-slot="pipelines-intro" className="pt-2 pb-14">
      <PipelineFlow />
      <EmptyHeader className="max-w-[460px]">
        <EmptyTitle>Hand work from one bot to the next</EmptyTitle>
        <EmptyDescription>
          A pipeline runs agents in stages, each in its own chat. Each stage gets the last one's reply, and the pipeline can stop between them for you to read it first.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-2">
        <Button size="sm" className="rounded-full" data-slot="pipelines-starter" onClick={onStarter}>
          <PlayIcon />
          Try a starter pipeline
        </Button>
        <Button size="sm" variant="ghost" className="rounded-full text-fg-2" data-slot="pipelines-show-me" onClick={() => startTour('pipelines')}>
          <SparklesIcon />
          Show me how
        </Button>
      </EmptyContent>
    </Empty>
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

  // For the empty page: where saved pipelines live, and whether a pipeline
  // was ever run (null until main says).
  const [userDir, setUserDir] = useState('');
  const [ran, setRan] = useState(null);
  useEffect(() => {
    if (runs.length) return;
    window.conn.pipelines.list().then((res) => {
      setUserDir(res?.userDir || '');
      setRan(!!res?.ran);
      if (!res?.ran) tourArea('pipelines');
    }).catch(() => {});
  }, [runs.length]);

  const starter = async () => {
    const res = await window.conn.pipelines.starter().catch((e) => ({ error: e.message }));
    if (res?.error) { toast('Could not save the starter pipeline', res.error); return; }
    openRunDialog(STARTER_ID);
  };

  return (
    <div data-slot="pipelines-page" className="flex min-h-0 flex-1 flex-col text-foreground">
      <div className="flex-none">
        <PageHead
          className="px-7 pt-5 pr-14"
          title="Pipelines"
          description="Agents in stages, each in its own chat, stopping between them for you when the pipeline says so.">
          <Button size="sm" className="rounded-full" title="Start a saved pipeline" data-tour="pipelines-run" onClick={() => openRunDialog()}>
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
      ) : ran === false ? (
        <Intro onStarter={starter} />
      ) : ran ? (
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
            <Button size="sm" className="rounded-full" onClick={() => openRunDialog()}>
              <PlayIcon />
              Run pipeline
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}
    </div>
  );
}
