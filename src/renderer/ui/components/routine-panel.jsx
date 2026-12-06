import { useEffect, useState, useSyncExternalStore } from 'react';
import { PlayIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { localZone, when, zoneOf } from '../../../shared/routine.js';
import { setPage } from '../shell/board-store';
import { openRun } from '../shell/team-jump';
import { getTeammatesVersion, subscribeTeammates, teammateById } from '../shell/teammates-store';
import {
  getRoutinesVersion, routineById, routinesState, runNow, setRoutineOn, subscribeRoutines,
} from '../shell/routines-store';
import { RoutineForm } from './routine-dialog';
import { StateChip } from './routine-run-status';

function RecentRuns({ id, zone }) {
  const data = routinesState().data;
  const [result, setResult] = useState(null);

  useEffect(() => {
    let current = true;
    window.conn.routines.history({ routine: id, limit: 5 }).then((res) => {
      if (current) setResult(res);
    }).catch(() => {
      if (current) setResult({ error: true });
    });
    return () => { current = false; };
  }, [id, data]);

  return (
    <section className="flex flex-col gap-2" aria-labelledby="routine-history-title" data-slot="routine-history">
      <h3 tabIndex={-1} id="routine-history-title" className="font-medium text-[13px]">Recent runs</h3>
      <div className="divide-y divide-line rounded-[10px] border border-line">
        {!result?.runs?.length && (
          <p className="p-3 text-xs text-fg-3">
            {!result ? 'Loading…' : result.error ? 'Could not load recent runs.' : 'No runs yet.'}
          </p>
        )}
        {result?.runs?.map((run) => {
          const at = run.due ? Date.parse(run.due) : run.startedAt || run.at;
          return (
            <div key={run.id} data-run={run.id} data-state={run.state} className="flex flex-col gap-1.5 p-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StateChip state={run.state} />
                <span className="flex-1 text-xs text-fg-3">{when(at, { zone })}</span>
                {(run.chat || run.session) && (
                  <Button size="xs" variant="ghost" onClick={() => { setPage(null); openRun(run); }}>Open chat</Button>
                )}
              </div>
              {run.why && <p className="break-words text-xs text-fg-2">{run.why}</p>}
              {run.reply && <p className="line-clamp-2 whitespace-pre-line break-words text-xs text-fg-2">{run.reply}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function RoutinePanel({ id, onClose }) {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const [running, setRunning] = useState(false);
  const [toggling, setToggling] = useState(false);
  const routine = routineById(id);
  const mate = teammateById(routine?.teammate);
  const zone = zoneOf(routine?.schedule?.timezone);

  return (
    <aside
      aria-labelledby="routine-panel-title"
      data-slot="routine-panel"
      className="flex h-full min-h-0 min-w-0 flex-col bg-sheet"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.target.closest('input, textarea')) {
          e.preventDefault();
          onClose();
        }
      }}>
      <header className="flex shrink-0 items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="routine-panel-title" className="break-words font-semibold text-sm">{routine?.name || 'Routine'}</h2>
          {mate && (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-fg-3">
              <TeammateAvatar teammate={mate} size={16} />
              <span className="truncate">{mate.name}</span>
            </div>
          )}
        </div>
        <Button autoFocus size="icon-sm" variant="ghost" aria-label="Close routine" onClick={onClose}><XIcon /></Button>
      </header>
      {routine ? (
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto scroll-pb-14 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Switch
                id="routine-active"
                checked={!!routine.on}
                disabled={toggling}
                onCheckedChange={async (on) => {
                  setToggling(true);
                  try { await setRoutineOn(id, on); } finally { setToggling(false); }
                }} />
              <Label htmlFor="routine-active">Active</Label>
            </div>
            <Button size="sm" variant="outline" disabled={running || !!routine.going} onClick={async () => {
              setRunning(true);
              try { await runNow(id); } finally { setRunning(false); }
            }}>
              <PlayIcon data-icon="inline-start" />
              {running || routine.going ? 'Run in progress' : 'Run now'}
            </Button>
          </div>
          <section className="flex flex-col gap-1 rounded-[10px] border border-line p-3" aria-label="When">
            <h3 className="font-medium text-[13px]">When</h3>
            <p className="break-words text-[13px] text-fg-2">{routine.sentence}</p>
            <p className="text-xs text-fg-3">
              {routine.schedule?.timezone === 'local' ? `This computer’s time (${localZone()})` : zone}
            </p>
            <Button
              size="xs"
              variant="link"
              className="self-start px-0"
              onClick={() => document.getElementById('routine-history-title')?.focus()}>
              Recent runs
            </Button>
          </section>
          <RoutineForm key={id} source={routine} />
          <RecentRuns id={id} zone={zone} />
        </div>
      ) : <p className="p-4 text-sm text-fg-3">This routine is no longer available.</p>}
    </aside>
  );
}
