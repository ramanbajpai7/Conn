/* Schedule: every routine, the week they make, what runs next and what
   already ran (teammates phase 4).

   It opens as a modal over whatever is on screen, the way Pipelines does,
   and Escape closes it. Everything here is drawn against the scheduler's own
   clock (`data.now`, which a test can move), never the window's, so the now
   line, Upcoming and the past marks agree with what main decided.

   A run that needs the person is also amber in the list, the Board and Needs
   you; this page is the record, the place a run is looked up afterwards. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CalendarClockIcon, ChevronLeftIcon, ChevronRightIcon, CircleIcon, EllipsisIcon,
  PauseIcon, PlayIcon, PlusIcon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Switch } from '@/components/ui/switch';
import { PageHead } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { focusDialog, modalStore } from '../shell/modal-store';
import { openRun } from '../shell/team-jump';
import { getTeammatesVersion, subscribeTeammates, teammateById } from '../shell/teammates-store.js';
import {
  closeRoutineEditor, editRoutine, getRoutinesVersion, loadHistory, loadRoutines, markMissedSeen, moveWeek, openRoutineDialog, pauseRoutines, pick,
  removeRoutine, routineById, routinesState, runNow, setRoutineOn, skipRun, startRoutines, subscribeRoutines, thisWeek,
} from '../shell/routines-store';
import { calendarEntries } from '../lib/schedule-calendar.js';
import { foldHistory, localZone, soon, when, zoneOf } from '../../../shared/routine.js';
import { colorOf, hexOf } from '../../../shared/teammate.js';
import { STATE_TONE, STATE_WORD, StateChip, StateMark } from './routine-run-status';
import { RoutinePanel } from './routine-panel';

export const scheduleModal = modalStore();

const HOUR_PX = 68;
const BLOCK_PX = 32;
const DAY_MS = 24 * 60 * 60 * 1000;
// Blocks in one hour of one day before the rest fold into "+N".
const PER_HOUR = 2;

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

// Each midnight of the week, plus the next week’s start.
function daysOf(start) {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    d.setHours(0, 0, 0, 0);
    out.push(d.getTime());
  }
  return out;
}

function Block({ occ, routine, run, now, picked }) {
  const tm = teammateById(routine?.teammate || run?.teammate);
  const past = occ.at <= now;
  const skippedAhead = !past && routine?.skips?.includes(new Date(occ.at).toISOString());
  const state = run?.state || (skippedAhead ? 'skipped' : '');
  const struck = state === 'skipped';
  const color = tmColor(tm);
  const name = routine?.name || run?.name || 'Routine';
  const label = `${name}${run?.manual ? ' · Run now' : ''} · ${new Date(occ.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${state ? ` · ${STATE_WORD[state]}` : ''}`;
  return (
    <button
      type="button"
      data-slot="schedule-block"
      data-routine={occ.routine}
      data-run={run?.id}
      data-manual={run?.manual || undefined}
      data-at={occ.at}
      data-state={state || undefined}
      title={label}
      aria-label={label}
      onClick={() => pick({ routine: occ.routine, at: occ.at, run: run || null })}
      style={{ height: BLOCK_PX, borderLeftColor: color, backgroundColor: `${color}22` }}
      className={cn(
        'flex w-full min-w-0 items-center justify-center gap-1 rounded-[6px] border border-line border-l-[3px] px-0.5 text-left text-[11px] leading-[12px] text-fg hover:brightness-110 @[56px]/day:justify-start @[56px]/day:px-1',
        (!occ.on || struck) && 'opacity-60',
        picked && 'ring-1 ring-ring',
      )}>
      <Face teammate={tm} size={14} />
      <span className={cn('hidden min-w-0 flex-1 break-words @[56px]/day:line-clamp-2', struck && 'text-fg-3 line-through')}>{name}</span>
      {state && state !== 'skipped' && <StateMark state={state} className="hidden size-2.5 @[90px]/day:block" />}
    </button>
  );
}

function Week({ data }) {
  const st = routinesState();
  const start = st.weekStart;
  const dates = useMemo(() => daysOf(start), [start]);
  const days = dates.slice(0, 7);
  const scroller = useRef(null);
  const byRoutine = useMemo(() => new Map((data.routines || []).map((r) => [r.id, r])), [data.routines]);
  const entries = useMemo(() => calendarEntries(data), [data.week, data.runs]);

  // Each day's blocks, grouped by hour so a crowded hour folds into "+N".
  const cells = useMemo(() => dates.slice(0, 7).map((d, i) => {
    const end = dates[i + 1];
    const hours = new Map();
    for (const occ of entries) {
      if (occ.at < d || occ.at >= end) continue;
      const h = new Date(occ.at).getHours();
      if (!hours.has(h)) hours.set(h, []);
      hours.get(h).push(occ);
    }
    for (const list of hours.values()) list.sort((a, b) => a.at - b.at);
    return hours;
  }), [dates, entries]);

  const now = data.now;
  const today = days.findIndex((d, i) => now >= d && now < dates[i + 1]);
  const hours = today >= 0 && cells[today].size ? [...cells[today].keys()] : cells.flatMap((cell) => [...cell.keys()]);
  const firstHour = hours.length ? Math.min(...hours) : 8;
  const scrolledWeek = useRef(null);
  useEffect(() => {
    if (st.weekDataStart !== start || scrolledWeek.current === start) return;
    scrolledWeek.current = start;
    if (scroller.current) scroller.current.scrollTop = Math.max(0, firstHour * HOUR_PX - 12);
  }, [start, st.weekDataStart, firstHour]);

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
              className={cn('@container/day relative border-line border-l', i === today && 'bg-hover/40')}>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="absolute inset-x-0 border-line/60 border-t" style={{ top: h * HOUR_PX }} />
              ))}
              {[...cells[i].entries()].map(([h, list]) => {
                const crowded = list.length > PER_HOUR;
                const shown = crowded ? list.slice(0, 1) : list;
                const more = list.slice(shown.length);
                return (
                  <div key={h} className="absolute inset-x-0.5" style={{ top: h * HOUR_PX }}>
                    {shown.map((occ, k) => {
                      const minutes = new Date(occ.at).getMinutes();
                      const top = list.length === 1
                        ? Math.min(minutes / 60 * HOUR_PX, HOUR_PX - BLOCK_PX)
                        : k * (BLOCK_PX + 2);
                      return (
                        <div key={occ.key} className="absolute inset-x-0" style={{ top }}>
                          <Block
                            occ={occ}
                            routine={byRoutine.get(occ.routine)}
                            run={occ.run}
                            now={now}
                            picked={picked?.run?.id ? picked.run.id === occ.run?.id
                              : picked?.routine === occ.routine && picked?.at === occ.at && !occ.run?.manual} />
                        </div>
                      );
                    })}
                    {crowded && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button" size="xs" variant="ghost" data-slot="schedule-more"
                            aria-label={`Show ${more.length} more runs`}
                            className="absolute inset-x-0 bottom-auto px-0 text-[10.5px] text-fg-3"
                            style={{ top: BLOCK_PX + 2 }}>
                            +{more.length}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="max-w-72">
                          <DropdownMenuGroup>
                            {more.map((occ) => (
                              <DropdownMenuItem key={occ.key} onSelect={() => {
                                pick({ routine: occ.routine, at: occ.at, run: occ.run });
                              }}>
                                <span className="min-w-0 break-words">{byRoutine.get(occ.routine)?.name || occ.run?.name || 'Routine'}</span>
                                <span className="ml-auto shrink-0 text-xs text-fg-3">
                                  {new Date(occ.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                                </span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                );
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
  const run = p.run && ((data.runs || []).find((r) => r.id === p.run.id) || p.run);
  const tm = teammateById(r?.teammate || run?.teammate);
  const zone = zoneOfRoutine(r);
  const future = p.at > data.now && !run;
  const skipped = future && r?.skips?.includes(new Date(p.at).toISOString());
  return (
    <section data-slot="schedule-picked" aria-label="Run" className="flex flex-col gap-2 rounded-[10px] border border-line bg-sheet p-3.5">
      <div className="flex items-center gap-2">
        <Face teammate={tm} />
        <span className="min-w-0 flex-1 truncate font-medium text-[13px]">{r?.name || run?.name || 'Routine'}</span>
        <Button size="icon-xs" variant="ghost" aria-label="Close" title="Close" onClick={() => pick(null)}><XIcon /></Button>
      </div>
      <span className="text-[12.5px] text-fg-2">{when(run?.manual ? run.startedAt || run.at : p.at, { zone })}</span>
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
            <Button size="xs" variant="outline" className="self-start rounded-full" onClick={() => { scheduleModal.close(); openRun(run); }}>Open the chat</Button>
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
      {r && <Button size="xs" variant="ghost" className="self-start" onClick={() => editRoutine(r.id, 'schedule')}>Edit routine</Button>}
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
  const paused = !!data.settings?.paused;
  const off = (data.routines || []).filter((r) => !r.on);
  const rows = [...(data.upcoming || []), ...off.map((r) => ({ routine: r.id }))];
  return (
    <Side label="Upcoming runs" slot="schedule-upcoming">
      {!rows.length && <p className="px-3 py-2.5 text-[12.5px] text-fg-3">Nothing coming up.</p>}
      {rows.map((u) => {
        const r = routineById(u.routine);
        const tm = teammateById(r?.teammate);
        const state = u.skipped ? 'Skipped' : !u.at || paused ? 'Paused' : 'Scheduled';
        const time = u.at ? soon(u.at, data.now, { zone: zoneOfRoutine(r) }) : '';
        return (
          <div key={`${u.routine}@${u.at || 'paused'}`} data-slot={u.at ? 'upcoming-run' : 'upcoming-paused'} data-routine={u.routine} data-at={u.at} className="flex min-w-0 items-center gap-2 px-3 py-2">
            <button
              type="button"
              title={r?.name}
              className="flex min-w-0 flex-1 flex-col rounded-sm text-left hover:text-foreground focus-visible:outline-ring"
              onClick={() => u.at ? pick({ routine: u.routine, at: u.at, run: null }) : editRoutine(u.routine, 'schedule')}>
              <span className="line-clamp-2 break-words font-medium text-[13px]">{r?.name || 'Routine'}</span>
              <span className="text-[12px] text-fg-2">{[state, time].filter(Boolean).join(' · ')}</span>
              {r?.sentence && <span className="line-clamp-2 break-words text-[12px] text-fg-3">{r.sentence}</span>}
            </button>
            <Face teammate={tm} size={22} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label={`More for ${r?.name || 'this run'}`} title="More"><EllipsisIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => runNow(u.routine)}>Run now</DropdownMenuItem>
                  {!!u.at && (
                    <DropdownMenuItem onSelect={() => skipRun(u.routine, u.at, u.skipped)}>
                      {u.skipped ? "Don't skip" : 'Skip this one'}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => editRoutine(u.routine, 'schedule')}>Edit routine</DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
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
            <button
              type="button"
              aria-label={`Edit ${r.name}`}
              className="flex min-w-0 flex-1 flex-col rounded-sm text-left focus-visible:outline-ring"
              onClick={() => editRoutine(r.id, 'schedule')}>
              <span className="max-w-full truncate font-medium text-[13px]">{r.name}</span>
              <span className="max-w-full truncate text-[12px] text-fg-3">
                {[r.sentence, next].filter(Boolean).join(' · ')}
                {r.going && <span className={cn('ml-1', STATE_TONE[r.going.state])}>· {GOING_WORD[r.going.state] || r.going.state}</span>}
              </span>
            </button>
            <Switch
              checked={!!r.on}
              aria-label={`Turn ${r.name} ${r.on ? 'off' : 'on'}`}
              onCheckedChange={(on) => setRoutineOn(r.id, on)} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label={`More for ${r.name}`} title="More"><EllipsisIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => editRoutine(r.id, 'schedule')}>Edit</DropdownMenuItem>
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
        <Button size="xs" variant="ghost" className="shrink-0 rounded-full" onClick={() => { scheduleModal.close(); openRun(run); }}>Open</Button>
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

export function ScheduleDialog() {
  const open = scheduleModal.use() !== null;
  // Escape puts the routine editor away first, then Schedule.
  const onEscapeKeyDown = (e) => {
    if (routinesState().editor?.surface !== 'schedule') return;
    e.preventDefault();
    closeRoutineEditor('schedule');
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) scheduleModal.close(); }}>
      <DialogContent
        data-slot="schedule-dialog"
        className="flex h-[min(88vh,900px)] flex-col gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[min(1180px,calc(100%-4rem))]"
        onOpenAutoFocus={focusDialog}
        onEscapeKeyDown={onEscapeKeyDown}>
        <DialogTitle className="sr-only">Schedule</DialogTitle>
        {open && <SchedulePage />}
      </DialogContent>
    </Dialog>
  );
}

function SchedulePage() {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const st = routinesState();
  const editor = st.editor?.surface === 'schedule' ? st.editor : null;
  const data = st.data;
  const [deleting, setDeleting] = useState(null);

  useEffect(() => {
    startRoutines();
    loadRoutines();
    loadHistory();
    return () => closeRoutineEditor('schedule');
  }, []);
  // Looking at the page is what clears the rail's dot for missed runs.
  useEffect(() => { if (data) markMissedSeen(); }, [data]);

  const paused = !!data?.settings?.paused;
  const empty = st.loaded && !(data?.routines || []).length;

  return (
    <div data-slot="schedule-page" className="flex min-h-0 flex-1 flex-col text-foreground">
      <div className="flex-none">
        <PageHead
          className="px-7 pt-5 pr-14"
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
        <div className="relative flex min-h-0 flex-1">
          <div data-slot="schedule-body" className="@container/schedule min-w-0 flex-1 overflow-y-auto">
            <div className="flex flex-col gap-7 px-7 pb-8">
              <div className="grid min-w-0 items-start gap-5 @[950px]/schedule:grid-cols-[minmax(0,1fr)_300px]">
                <Week data={data} />
                <div className="flex min-w-0 flex-col gap-5">
                  <Picked data={data} />
                  <Routines data={data} onDelete={setDeleting} />
                  <Upcoming data={data} />
                </div>
              </div>
              <History data={data} />
            </div>
          </div>
          {editor && (
            <div className="absolute inset-y-0 right-0 z-20 w-full max-w-[390px] border-l border-line shadow-lg lg:relative lg:w-[370px] lg:shrink-0 lg:shadow-none">
              <RoutinePanel key={editor.id} id={editor.id} onClose={() => closeRoutineEditor('schedule')} />
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[13px] text-fg-3">Loading…</div>
      )}
      <DeleteConfirm routine={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
