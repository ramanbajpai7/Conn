/* The Schedule page: every routine, the week they make, what runs next and
   what already ran (teammates phase 4).

   It takes the chat's place the way Pipelines does, with the rail left up,
   and Escape closes it. Everything here is drawn against the scheduler's own
   clock (`data.now`, which a test can move), never the window's, so the now
   line, Upcoming and the past marks agree with what main decided.

   A run that needs the person is also amber in the list, the Board and Needs
   you; this page is the record, the place a run is looked up afterwards. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CalendarClockIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CircleIcon, EllipsisIcon, LoaderCircleIcon,
  PauseIcon, PlayIcon, PlusIcon, TriangleAlertIcon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Switch } from '@/components/ui/switch';
import { PageHead, PageTop } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { setPage } from '../shell/board-store';
import { openRun } from '../shell/team-jump';
import { getTeammatesVersion, subscribeTeammates, teammateById } from '../shell/teammates-store.js';
import {
  getRoutinesVersion, loadHistory, loadRoutines, markMissedSeen, moveWeek, openRoutineDialog, pauseRoutines, pick,
  removeRoutine, routineById, routinesState, runNow, setRoutineOn, skipRun, startRoutines, subscribeRoutines, thisWeek,
} from '../shell/routines-store';
import { foldHistory, localZone, soon, when, zoneOf } from '../../../shared/routine.js';
import { colorOf, hexOf } from '../../../shared/teammate.js';
import { usePageEscape } from './board-page';

const HOUR_PX = 44;
const DAY_MS = 24 * 60 * 60 * 1000;
// Blocks in one hour of one day before the rest fold into "+N".
const PER_HOUR = 2;

// What a run's state is called on this page.
const STATE_WORD = {
  queued: 'Waiting for the chat to be free',
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  skipped: 'Skipped',
  missed: 'Missed',
};
const STATE_TONE = {
  queued: 'text-fg-2',
  running: 'text-working',
  waiting: 'text-needs',
  done: 'text-working',
  failed: 'text-failed',
  stopped: 'text-fg-3',
  skipped: 'text-fg-3',
  missed: 'text-fg-3',
};

const zoneOfRoutine = (r) => (r ? zoneOf(r.schedule?.timezone) : localZone());
const dueMs = (run) => (run?.due ? Date.parse(run.due) : run?.startedAt || run?.at || 0);
const tmColor = (tm) => (tm ? hexOf(colorOf(tm.color, tm.id)) : '#8e8e93');

function duration(run) {
  if (!run?.startedAt || !run?.endedAt) return '';
  const s = Math.max(0, Math.round((run.endedAt - run.startedAt) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

function StateMark({ state, className }) {
  const c = cn('size-3 shrink-0', className);
  if (state === 'done') return <CheckIcon className={cn(c, 'text-working')} />;
  if (state === 'failed') return <XIcon className={cn(c, 'text-failed')} />;
  if (state === 'waiting') return <TriangleAlertIcon className={cn(c, 'text-needs')} />;
  if (state === 'running' || state === 'queued') return <LoaderCircleIcon className={cn(c, 'animate-spin text-working')} />;
  if (state === 'missed') return <CircleIcon className={cn(c, 'text-fg-3')} />;
  return null;
}

function StateChip({ state }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-2 text-[11.5px] leading-[20px]', STATE_TONE[state])}>
      <StateMark state={state} />
      {STATE_WORD[state] || state}
    </span>
  );
}

function Face({ teammate, size = 18 }) {
  return teammate ? <TeammateAvatar teammate={teammate} size={size} className="shrink-0" /> : <CircleIcon className="size-3.5 shrink-0 text-fg-3" />;
}

// --------------------------------------------------------------- the week

const dayLabel = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });

function weekTitle(start) {
  const end = start + 6 * DAY_MS + DAY_MS / 2;
  const a = new Date(start);
  const b = new Date(end);
  const sameMonth = a.getMonth() === b.getMonth();
  const left = a.toLocaleDateString(undefined, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
  const right = b.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${left} – ${right}`;
}

// The seven midnights of the week, a DST change included.
function daysOf(start) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    d.setHours(0, 0, 0, 0);
    out.push(d.getTime());
  }
  return out;
}

function Block({ occ, routine, run, now, picked }) {
  const tm = teammateById(routine?.teammate);
  const past = occ.at <= now;
  const skippedAhead = !past && routine?.skips?.includes(new Date(occ.at).toISOString());
  const state = run?.state || (skippedAhead ? 'skipped' : '');
  const struck = state === 'skipped';
  const color = tmColor(tm);
  return (
    <button
      type="button"
      data-slot="schedule-block"
      data-routine={occ.routine}
      data-at={occ.at}
      data-state={state || undefined}
      title={`${routine?.name || 'Routine'} · ${new Date(occ.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${state ? ` · ${STATE_WORD[state]}` : ''}`}
      onClick={() => pick({ routine: occ.routine, at: occ.at, run: run || null })}
      style={{ borderLeftColor: color, backgroundColor: `${color}22` }}
      className={cn(
        'flex h-[20px] w-full min-w-0 items-center gap-1 rounded-[6px] border border-line border-l-[3px] px-1 text-left text-[11px] text-fg transition-colors hover:brightness-110',
        (!occ.on || struck) && 'opacity-60',
        picked && 'ring-1 ring-ring',
      )}>
      {tm && <TeammateAvatar teammate={tm} size={12} className="shrink-0" />}
      <span className={cn('min-w-0 flex-1 truncate', struck && 'text-fg-3 line-through')}>{routine?.name || 'Routine'}</span>
      {state && state !== 'skipped' && <StateMark state={state} className="size-2.5" />}
    </button>
  );
}

function Week({ data }) {
  const st = routinesState();
  const start = st.weekStart;
  const days = useMemo(() => daysOf(start), [start]);
  const scroller = useRef(null);
  const byRoutine = useMemo(() => new Map((data.routines || []).map((r) => [r.id, r])), [data.routines]);
  const runAt = useMemo(() => {
    const m = new Map();
    for (const r of data.runs || []) if (r.due) m.set(`${r.routine}@${Date.parse(r.due)}`, r);
    return m;
  }, [data.runs]);

  // Each day's blocks, grouped by hour so a crowded hour folds into "+N".
  const cells = useMemo(() => days.map((d, i) => {
    const end = i < 6 ? days[i + 1] : d + DAY_MS + DAY_MS / 24;
    const hours = new Map();
    for (const occ of data.week || []) {
      if (occ.at < d || occ.at >= end) continue;
      const h = new Date(occ.at).getHours();
      if (!hours.has(h)) hours.set(h, []);
      hours.get(h).push(occ);
    }
    for (const list of hours.values()) list.sort((a, b) => a.at - b.at);
    return hours;
  }), [days, data.week]);

  // Scrolled to the earliest hour with a run, or 8:00, once per week shown.
  useEffect(() => {
    let first = 24;
    for (const hours of cells) for (const h of hours.keys()) first = Math.min(first, h);
    const hour = first < 24 ? Math.max(0, first - 1) : 8;
    if (scroller.current) scroller.current.scrollTop = hour * HOUR_PX;
    // Only when the week changes, not on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const now = data.now;
  const today = days.findIndex((d, i) => now >= d && now < (i < 6 ? days[i + 1] : d + DAY_MS));
  const nowDate = new Date(now);
  const nowTop = (nowDate.getHours() + nowDate.getMinutes() / 60) * HOUR_PX;
  const picked = st.picked;

  return (
    <section data-slot="schedule-week" aria-label="Week" className="flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-line bg-sheet">
      <header className="flex items-center gap-1.5 border-line border-b px-3 py-2">
        <Button size="icon-xs" variant="ghost" aria-label="Previous week" title="Previous week" onClick={() => moveWeek(-1)}><ChevronLeftIcon /></Button>
        <span data-slot="schedule-week-title" className="min-w-0 truncate font-medium text-[13px] tabular-nums">{weekTitle(start)}</span>
        <Button size="icon-xs" variant="ghost" aria-label="Next week" title="Next week" onClick={() => moveWeek(1)}><ChevronRightIcon /></Button>
        <Button size="xs" variant="outline" className="ml-1 rounded-full" onClick={thisWeek}>Today</Button>
      </header>
      <div className="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] border-line border-b text-[11.5px] text-fg-3">
        <span />
        {days.map((d, i) => (
          <span key={d} className={cn('truncate px-1.5 py-1.5 text-center', i === today && 'font-medium text-fg')}>{dayLabel(d)}</span>
        ))}
      </div>
      <div ref={scroller} className="relative h-[440px] overflow-y-auto">
        <div className="relative grid grid-cols-[44px_repeat(7,minmax(0,1fr))]" style={{ height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[10.5px] text-fg-3 tabular-nums" style={{ top: h * HOUR_PX }}>
                {h ? new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' }) : ''}
              </span>
            ))}
          </div>
          {days.map((d, i) => (
            <div
              key={d}
              data-slot="schedule-day"
              data-today={i === today || undefined}
              className={cn('relative border-line border-l', i === today && 'bg-hover/40')}>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="absolute inset-x-0 border-line/60 border-t" style={{ top: h * HOUR_PX }} />
              ))}
              {[...cells[i].entries()].map(([h, list]) => {
                const shown = list.slice(0, list.length > PER_HOUR ? PER_HOUR - 1 : PER_HOUR);
                const more = list.length - shown.length;
                return shown.map((occ, k) => {
                  const at = new Date(occ.at);
                  const top = (h + at.getMinutes() / 60) * HOUR_PX + k * 21;
                  return (
                    <div key={`${occ.routine}@${occ.at}`} className="absolute inset-x-0.5" style={{ top }}>
                      <Block
                        occ={occ}
                        routine={byRoutine.get(occ.routine)}
                        run={runAt.get(`${occ.routine}@${occ.at}`)}
                        now={now}
                        picked={picked?.routine === occ.routine && picked?.at === occ.at} />
                    </div>
                  );
                }).concat(more > 0 ? [(
                  <button
                    key={`more-${h}`}
                    type="button"
                    data-slot="schedule-more"
                    title={list.slice(shown.length).map((o) => byRoutine.get(o.routine)?.name || 'Routine').join(', ')}
                    onClick={() => {
                      const o = list[shown.length];
                      pick({ routine: o.routine, at: o.at, run: runAt.get(`${o.routine}@${o.at}`) || null });
                    }}
                    className="absolute right-1 rounded-full px-1 text-[10.5px] text-fg-3 hover:bg-hover hover:text-fg"
                    style={{ top: (h + 1) * HOUR_PX - 16 }}>
                    +{more}
                  </button>
                )] : []);
              })}
              {i === today && (
                <div data-slot="schedule-now" aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-[2px] bg-brand" style={{ top: nowTop }} />
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* The block picked in the calendar: a past one's run, or a future one with
   Run now and Skip this one. */
function Picked({ data }) {
  const p = routinesState().picked;
  if (!p) return null;
  const r = routineById(p.routine);
  const tm = teammateById(r?.teammate);
  const zone = zoneOfRoutine(r);
  const run = p.run;
  const future = p.at > data.now && !run;
  const skipped = future && r?.skips?.includes(new Date(p.at).toISOString());
  return (
    <section data-slot="schedule-picked" aria-label="Run" className="flex flex-col gap-2 rounded-[10px] border border-line bg-sheet p-3.5">
      <div className="flex items-center gap-2">
        <Face teammate={tm} />
        <span className="min-w-0 flex-1 truncate font-medium text-[13px]">{r?.name || run?.name || 'Routine'}</span>
        <Button size="icon-xs" variant="ghost" aria-label="Close" title="Close" onClick={() => pick(null)}><XIcon /></Button>
      </div>
      <span className="text-[12.5px] text-fg-2">{when(p.at, { zone })}</span>
      {run && (
        <>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-fg-3">
            <StateChip state={run.state} />
            {run.late >= 60000 && <span>ran {Math.round(run.late / 60000)} min late</span>}
            {duration(run) && <span>{duration(run)}</span>}
          </div>
          {run.why && <p className="text-[12px] text-fg-3">{run.why}</p>}
          {run.reply && <p className="line-clamp-4 whitespace-pre-wrap text-[12.5px] text-fg-2">{run.reply}</p>}
          {(run.chat || run.session) && (
            <Button size="xs" variant="outline" className="self-start rounded-full" onClick={() => { setPage(null); openRun(run); }}>Open the chat</Button>
          )}
        </>
      )}
      {future && r && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" className="rounded-full" onClick={() => runNow(r.id)}><PlayIcon />Run now</Button>
          {skipped
            ? <Button size="xs" variant="outline" className="rounded-full" onClick={() => skipRun(r.id, p.at, true)}>Don't skip</Button>
            : <Button size="xs" variant="outline" className="rounded-full" onClick={() => skipRun(r.id, p.at)}>Skip this one</Button>}
        </div>
      )}
      {!run && !future && <p className="text-[12px] text-fg-3">Nothing was recorded for this time.</p>}
    </section>
  );
}

// ------------------------------------------------------------ the column

function Side({ label, children, slot }) {
  return (
    <section data-slot={slot} aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <h3 className="px-0.5 font-medium text-[12px] text-fg-3">{label}</h3>
      <div className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-sheet">{children}</div>
    </section>
  );
}

function Upcoming({ data }) {
  const off = (data.routines || []).filter((r) => !r.on);
  return (
    <Side label="Upcoming runs" slot="schedule-upcoming">
      {!data.upcoming?.length && !off.length && <p className="px-3 py-2.5 text-[12.5px] text-fg-3">Nothing coming up.</p>}
      {(data.upcoming || []).map((u) => {
        const r = routineById(u.routine);
        const tm = teammateById(r?.teammate);
        return (
          <div key={`${u.routine}@${u.at}`} data-slot="upcoming-run" data-routine={u.routine} data-at={u.at} className="flex min-w-0 items-center gap-2 px-3 py-1.5">
            <span className={cn('w-[86px] shrink-0 truncate text-[12.5px] tabular-nums', u.skipped ? 'text-fg-3 line-through' : 'text-fg-2')}>
              {soon(u.at, data.now, { zone: zoneOfRoutine(r) })}
            </span>
            <Face teammate={tm} />
            <span className={cn('min-w-0 flex-1 truncate text-[13px]', u.skipped && 'text-fg-3')}>{r?.name || 'Routine'}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label={`More for ${r?.name || 'this run'}`} title="More"><EllipsisIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => runNow(u.routine)}>Run now</DropdownMenuItem>
                {u.skipped
                  ? <DropdownMenuItem onSelect={() => skipRun(u.routine, u.at, true)}>Don't skip</DropdownMenuItem>
                  : <DropdownMenuItem onSelect={() => skipRun(u.routine, u.at)}>Skip this one</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => r && openRoutineDialog({ routine: r })}>Edit routine</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
      {off.map((r) => (
        <div key={r.id} data-slot="upcoming-paused" data-routine={r.id} className="flex min-w-0 items-center gap-2 px-3 py-1.5 opacity-60">
          <span className="w-[86px] shrink-0 text-[12.5px] text-fg-3">Paused</span>
          <Face teammate={teammateById(r.teammate)} />
          <span className="min-w-0 flex-1 truncate text-[13px] text-fg-3">{r.name}</span>
        </div>
      ))}
    </Side>
  );
}

const GOING_WORD = { queued: 'Waiting for the chat to be free', running: 'Running', waiting: 'Waiting for you' };

function Routines({ data, onDelete }) {
  return (
    <Side label="Routines" slot="schedule-routines">
      {(data.routines || []).map((r) => {
        const tm = teammateById(r.teammate);
        const next = r.on && r.next?.[0] ? `next ${soon(r.next[0], data.now, { zone: zoneOfRoutine(r) })}` : r.on ? '' : 'Off';
        return (
          <div key={r.id} data-routine={r.id} data-on={r.on || undefined} className="flex min-w-0 items-center gap-2 px-3 py-2">
            <Face teammate={tm} size={22} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium text-[13px]">{r.name}</span>
              <span className="truncate text-[12px] text-fg-3">
                {[r.sentence, next].filter(Boolean).join(' · ')}
                {r.going && <span className={cn('ml-1', STATE_TONE[r.going.state])}>· {GOING_WORD[r.going.state] || r.going.state}</span>}
              </span>
            </div>
            <Switch
              checked={!!r.on}
              aria-label={`Turn ${r.name} ${r.on ? 'off' : 'on'}`}
              onCheckedChange={(on) => setRoutineOn(r.id, on)} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label={`More for ${r.name}`} title="More"><EllipsisIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openRoutineDialog({ routine: r })}>Edit</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => runNow(r.id)}>Run now</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openRoutineDialog({ routine: r, duplicate: true })}>Duplicate</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => onDelete(r)}>Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
    </Side>
  );
}

// ------------------------------------------------------------ history

const FILTERS = [['all', 'All'], ['needs', 'Needs you'], ['failed', 'Failed'], ['missed', 'Missed']];

function HistoryRow({ run, now }) {
  const r = routineById(run.routine);
  const tm = teammateById(run.teammate);
  const zone = zoneOfRoutine(r);
  const folded = run.folded;
  if (folded) {
    // Oldest first inside the fold reads like a sentence.
    const times = folded.map((e) => when(dueMs(e), { zone, short: true })).reverse();
    const head = folded.length === 1 ? `Missed · ${times[0]}` : `Missed ${folded.length} runs (${times.join(', ')})`;
    return (
      <div data-run={run.id} data-state="missed" data-folded={folded.length} className="flex min-w-0 items-center gap-2.5 px-3 py-2">
        <StateChip state="missed" />
        <Face teammate={tm} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px]"><span className="font-medium">{run.name}</span> · {head}</span>
          {run.why && <span className="truncate text-[12px] text-fg-3">{run.why.charAt(0).toUpperCase() + run.why.slice(1)}</span>}
        </div>
        {r && <Button size="xs" variant="outline" className="shrink-0 rounded-full" onClick={() => runNow(r.id)}>Run now</Button>}
      </div>
    );
  }
  const bits = [
    run.manual ? `Run now · ${when(run.startedAt || run.at, { zone, short: run.at > now - 6 * DAY_MS })}` : run.due ? when(dueMs(run), { zone, short: dueMs(run) > now - 6 * DAY_MS }) : '',
    run.late >= 60000 ? `ran ${Math.round(run.late / 60000)} min late` : '',
    duration(run),
  ].filter(Boolean);
  const reply = String(run.reply || '').split('\n').filter((l) => l.trim()).slice(0, 2).join('\n');
  return (
    <div data-run={run.id} data-state={run.state} className="flex min-w-0 items-start gap-2.5 px-3 py-2">
      <StateChip state={run.state} />
      <Face teammate={tm} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px]"><span className="font-medium">{run.name}</span>{bits.length ? ` · ${bits.join(' · ')}` : ''}</span>
        {run.why && <span className="truncate text-[12px] text-fg-3">{run.why.charAt(0).toUpperCase() + run.why.slice(1)}</span>}
        {reply && <span data-slot="run-reply" className="line-clamp-2 whitespace-pre-wrap text-[12.5px] text-fg-2">{reply}</span>}
      </div>
      {(run.chat || run.session) && (
        <Button size="xs" variant="ghost" className="shrink-0 rounded-full" onClick={() => { setPage(null); openRun(run); }}>Open</Button>
      )}
    </div>
  );
}

function History({ data }) {
  const h = routinesState().history;
  const rows = foldHistory(h.runs || []);
  return (
    <section data-slot="schedule-history" aria-label="History" className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 px-0.5">
        <h3 className="mr-2 font-medium text-[12px] text-fg-3">History</h3>
        {FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-history-filter={id}
            aria-pressed={h.filter === id}
            onClick={() => loadHistory({ filter: id })}
            className={cn(
              'rounded-full border border-line px-2.5 text-[12px] leading-[22px] transition-colors hover:bg-hover',
              h.filter === id ? 'bg-hover text-fg' : 'text-fg-3',
            )}>
            {label}
          </button>
        ))}
      </div>
      <div className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-sheet">
        {!rows.length && (
          <p className="px-3 py-2.5 text-[12.5px] text-fg-3">{h.loading ? 'Loading…' : h.filter === 'all' ? 'No runs yet.' : 'None of these.'}</p>
        )}
        {rows.map((run) => <HistoryRow key={run.id} run={run} now={data.now} />)}
      </div>
      {h.more && (
        <Button size="sm" variant="outline" className="self-center rounded-full" disabled={h.loading} onClick={() => loadHistory({ older: true })}>Show older</Button>
      )}
    </section>
  );
}

// ------------------------------------------------------------ the page

function DeleteConfirm({ routine, onClose }) {
  return (
    <Dialog open={!!routine} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Delete {routine?.name}?</DialogTitle>
          <DialogDescription>It stops running. Its past runs stay in History, and their chats stay where they are.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={() => { removeRoutine(routine.id); onClose(); }}>Delete routine</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Whether runs happen with the window closed, said under the title.
function Background({ data }) {
  if (data?.settings?.background) {
    return (
      <span data-slot="schedule-background" data-on="">
        Runs in the background when the window is closed ·{' '}
        <button type="button" className="text-fg-2 underline-offset-2 hover:underline" onClick={() => window.connChat?.settings('startup')}>Settings</button>
      </span>
    );
  }
  return (
    <span data-slot="schedule-background">
      Routines run only while Conn is open ·{' '}
      <button
        type="button"
        className="text-fg-2 underline-offset-2 hover:underline"
        onClick={async () => {
          await window.conn.settings.set({ routines: { background: true } }).catch(() => {});
          loadRoutines();
        }}>
        Keep running in the background
      </button>
    </span>
  );
}

export function SchedulePage() {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  usePageEscape(() => setPage(null), '120px');
  const st = routinesState();
  const data = st.data;
  const [deleting, setDeleting] = useState(null);

  useEffect(() => {
    startRoutines();
    loadRoutines();
    loadHistory();
  }, []);
  // Looking at the page is what clears the rail's dot for missed runs.
  useEffect(() => { if (data) markMissedSeen(); }, [data]);

  const paused = !!data?.settings?.paused;
  const empty = st.loaded && !(data?.routines || []).length;

  return (
    <div data-slot="schedule-page" className="flex h-full min-h-0 flex-col bg-sheet text-foreground">
      <div data-drag className="flex-none">
        <PageTop />
        <PageHead
          className="mx-auto w-full max-w-[1240px] px-10 pt-2"
          title="Schedule"
          description={data ? <Background data={data} /> : 'Routines and their runs.'}>
          <Button
            size="sm"
            variant="outline"
            className="rounded-full"
            data-slot="schedule-pause"
            aria-pressed={paused}
            title={paused ? 'Due runs are skipped until routines are back on' : 'Skip due runs until you turn routines back on'}
            onClick={() => pauseRoutines()}>
            {paused ? <PlayIcon /> : <PauseIcon />}
            {paused ? 'Resume routines' : 'Pause routines'}
          </Button>
          <Button size="sm" className="rounded-full" onClick={() => openRoutineDialog({})}>
            <PlusIcon />
            New routine
          </Button>
        </PageHead>
      </div>
      {empty ? (
        <Empty className="flex-1 pb-24">
          <EmptyHeader>
            <EmptyMedia variant="icon"><CalendarClockIcon /></EmptyMedia>
            <EmptyTitle>No routines yet</EmptyTitle>
            <EmptyDescription>A routine has a teammate do something at set times, such as a morning summary or a weekly check.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" className="rounded-full" onClick={() => openRoutineDialog({})}>
              <PlusIcon />
              New routine
            </Button>
          </EmptyContent>
        </Empty>
      ) : data && st.weekStart !== null ? (
        <div data-slot="schedule-body" className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-7 px-10 pb-16">
            <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <Week data={data} />
              <div className="flex min-w-0 flex-col gap-5">
                <Picked data={data} />
                <Upcoming data={data} />
                <Routines data={data} onDelete={setDeleting} />
              </div>
            </div>
            <History data={data} />
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[13px] text-fg-3">Loading…</div>
      )}
      <DeleteConfirm routine={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
