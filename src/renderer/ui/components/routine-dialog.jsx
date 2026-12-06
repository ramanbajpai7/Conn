/* The form shared by the creation dialog and the routine editor.

   Opened from a teammate's Profile (the teammate fixed) or from the Schedule
   page (a teammate picker). What it can save is judged by the same
   problems() main uses (shared/routine.js), so the reason a routine cannot
   be saved shows here, inline, before Save is pressed, in the words main
   would use. The live preview of the next runs is the same arithmetic the
   scheduler runs. */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { PlusIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { toast } from '../shell/toast';
import { getTeammatesVersion, subscribeTeammates, teammateById, teammatesState } from '../shell/teammates-store.js';
import {
  closeRoutineDialog, getRoutinesVersion, loadRoutines, routinesState, subscribeRoutines, weekFirstDay,
} from '../shell/routines-store';
import { DAY_IDS, EVERY_HOURS, localZone, next, problems, when, zoneOf } from '../../../shared/routine.js';

const REPEATS = [['daily', 'Daily'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['hourly', 'Every few hours'], ['days', 'Custom days']];
const MODE_LABEL = { plan: 'Plan', ask: 'Ask', auto: 'Auto', bypass: 'Full bypass' };
// Radix Select has no empty value, so the teammate's own mode has a word.
const MATE_MODE = 'mate';
const DAY_WORD = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };

const MODE_NOTE = {
  plan: 'Stops at the first step that needs you; the run waits for you in Needs you.',
  ask: 'Stops at the first step that needs you; the run waits for you in Needs you.',
  auto: 'Runs edits and ordinary commands without asking; risky commands still wait for you.',
  bypass: 'Runs every step without asking.',
};

const blank = (teammate) => ({
  teammate: teammate || '',
  name: '',
  prompt: '',
  repeat: 'weekdays',
  at: ['09:00'],
  days: ['mon'],
  everyHours: 2,
  from: '08:00',
  until: '18:00',
  timezone: 'local',
  chat: 'new',
  mode: MATE_MODE,
});

// A saved routine as the form's fields.
function fromRoutine(r, duplicate) {
  const s = r.schedule || {};
  return {
    teammate: r.teammate,
    name: duplicate ? `${r.name} copy` : r.name,
    prompt: r.prompt || '',
    repeat: s.repeat || 'daily',
    at: s.at?.length ? [...s.at] : ['09:00'],
    days: s.days?.length ? [...s.days] : ['mon'],
    everyHours: s.everyHours || 2,
    from: s.from || '08:00',
    until: s.until || '18:00',
    timezone: s.timezone || 'local',
    chat: r.chat?.kind === 'keep' ? 'keep' : 'new',
    mode: r.mode || MATE_MODE,
  };
}

// The form's fields as the schedule grammar main takes.
function scheduleOf(f) {
  const tz = { timezone: f.timezone || 'local' };
  if (f.repeat === 'hourly') return { repeat: 'hourly', everyHours: Number(f.everyHours), from: f.from, until: f.until, ...tz };
  if (f.repeat === 'weekly' || f.repeat === 'days') return { repeat: f.repeat, days: f.days, at: f.at, ...tz };
  return { repeat: f.repeat, at: f.at, ...tz };
}

function fieldsOf(f) {
  return {
    name: f.name.trim(),
    prompt: f.prompt,
    schedule: scheduleOf(f),
    chat: { kind: f.chat },
    mode: f.mode === MATE_MODE ? '' : f.mode,
  };
}

const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function Row({ label, htmlFor, children, note }) {
  return (
    <Field className="gap-1.5">
      {label && <FieldLabel htmlFor={htmlFor} className="text-[13px] font-medium">{label}</FieldLabel>}
      {children}
      {note && <FieldDescription className="text-[12px] text-fg-3">{note}</FieldDescription>}
    </Field>
  );
}

function Days({ value, onChange }) {
  const first = weekFirstDay();
  const order = Array.from({ length: 7 }, (_, i) => DAY_IDS[(first + i) % 7]);
  return (
    <ToggleGroup type="multiple" variant="outline" value={value} onValueChange={(v) => onChange(v)} aria-label="Days" className="flex-wrap">
      {order.map((d) => <ToggleGroupItem key={d} value={d} aria-label={DAY_WORD[d]}>{DAY_WORD[d]}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

/* "This computer's time (Europe/London) · Change", opening to a search over
   every zone Intl knows. */
function Zone({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const here = localZone();
  const all = useMemo(() => {
    try { return Intl.supportedValuesOf('timeZone'); } catch { return []; }
  }, []);
  const hits = useMemo(() => {
    const want = q.trim().toLowerCase().replace(/\s+/g, '_');
    return (want ? all.filter((z) => z.toLowerCase().includes(want)) : all).slice(0, 50);
  }, [all, q]);
  const label = value === 'local' ? `This computer's time (${here})` : value;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[13px]">
        <span data-slot="routine-zone" className="truncate text-fg-2">{label}</span>
        <span className="text-fg-3">·</span>
        <button type="button" className="text-fg-2 underline-offset-2 hover:underline" onClick={() => setOpen((v) => !v)}>
          {open ? 'Done' : 'Change'}
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-1 rounded-[10px] border border-line p-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search time zones" aria-label="Search time zones" className="h-8" />
          <div className="max-h-[180px] overflow-y-auto">
            {[['local', `This computer's time (${here})`], ...hits.map((z) => [z, z.replace(/_/g, ' ')])].map(([z, text]) => (
              <button
                key={z}
                type="button"
                onClick={() => { onChange(z); setOpen(false); }}
                className={cn('block w-full truncate rounded-[6px] px-2 py-1 text-left text-[13px] hover:bg-hover', value === z && 'bg-hover text-fg')}>
                {text}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function RoutineDialog() {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  const dlg = routinesState().dialog;

  return (
    <Dialog open={!!dlg} onOpenChange={(open) => { if (!open) closeRoutineDialog(); }}>
      <DialogContent data-slot="routine-dialog" className="max-h-[calc(100vh-48px)] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>New routine</DialogTitle>
          <DialogDescription>A prompt the teammate is given at set times, in its own chat, while you may be away.</DialogDescription>
        </DialogHeader>
        {dlg && <RoutineForm source={dlg.routine} duplicate={dlg.duplicate} teammate={dlg.teammate} onClose={() => { if (routinesState().dialog === dlg) closeRoutineDialog(); }} />}
      </DialogContent>
    </Dialog>
  );
}

export function RoutineForm({ source, duplicate, teammate, onClose }) {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const st = routinesState();
  const editing = source && !duplicate ? source : null;
  const fixed = !!teammate && !source;
  const [f, setF] = useState(() => source
    ? fromRoutine(source, duplicate)
    : blank(teammate || teammatesState().list[0]?.id));
  const [saved, setSaved] = useState(f);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (patch) => { setF((cur) => ({ ...cur, ...patch })); setError(''); };
  const mate = teammateById(f.teammate);
  const mateName = mate?.name || 'the teammate';
  const schedule = scheduleOf(f);
  const others = (st.data?.routines || []).filter((r) => r.id !== editing?.id);
  const draft = {
    ...(editing && { id: editing.id }),
    teammate: f.teammate,
    name: f.name,
    prompt: f.prompt,
    schedule,
    chat: { kind: f.chat },
    ...(f.mode !== MATE_MODE && { mode: f.mode }),
  };
  const wrong = !mate ? ['pick a teammate.'] : problems(draft, editing ? [editing, ...others] : others, { by: 'person', mate });
  const zone = zoneOf(f.timezone);
  const runs = wrong.length ? [] : next(schedule, st.data?.now || Date.now(), 3);
  const fields = fieldsOf(f);
  const savedFields = fieldsOf(saved);
  const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(savedFields[key])));
  const dirty = !editing || Object.keys(patch).length > 0;

  async function save(e) {
    e?.preventDefault?.();
    if (!dirty || wrong.length || saving) return;
    setSaving(true);
    const first = !(st.data?.routines || []).length;
    const background = !!st.data?.settings?.background;
    const res = editing
      ? await window.conn.routines.update(editing.id, patch).catch((err) => ({ error: err.message }))
      : await window.conn.routines.create({ teammate: f.teammate, ...fields }).catch((err) => ({ error: err.message }));
    if (res?.error) {
      setSaving(false);
      setError(capital(res.error));
      return;
    }
    if (!editing) onClose();
    else {
      const normalized = res?.routine ? fromRoutine(res.routine, false) : f;
      setSaved(normalized);
      setF((cur) => cur === f ? normalized : cur);
    }
    await loadRoutines();
    setSaving(false);
    // The owner's decision: background mode is offered where it matters,
    // the first routine's save among them.
    if (!editing && first && !background) {
      toast('Routines run only while Conn is open', 'Keep Conn running in the background so they still happen with the window closed.', [{
        label: 'Keep running',
        run: () => { window.conn.settings.set({ routines: { background: true } }).then(() => loadRoutines()).catch(() => {}); },
      }]);
    }
  }

  const times = (
    <div className="flex flex-wrap items-center gap-1.5">
      {f.at.map((t, i) => (
        <span key={i} data-slot="routine-time" className="flex items-center gap-0.5 rounded-full border border-line bg-raised pr-1 pl-2">
          <input
            type="time"
            step="60"
            value={t}
            aria-label={`Time ${i + 1}`}
            onChange={(e) => set({ at: f.at.map((x, k) => (k === i ? e.target.value : x)) })}
            className="h-7 bg-transparent text-[13px] text-fg outline-none [color-scheme:light_dark]" />
          {f.at.length > 1 && (
            <button type="button" aria-label="Remove this time" title="Remove this time" className="rounded-full p-0.5 text-fg-3 hover:bg-hover hover:text-fg" onClick={() => set({ at: f.at.filter((_, k) => k !== i) })}>
              <XIcon className="size-3" />
            </button>
          )}
        </span>
      ))}
      {f.at.length < 12 && (
        <Button type="button" size="xs" variant="ghost" className="rounded-full" onClick={() => set({ at: [...f.at, '09:00'] })}>
          <PlusIcon />
          Add a time
        </Button>
      )}
    </div>
  );

  return (
    <form onSubmit={save} noValidate>
      <FieldGroup className="gap-4">
        {!editing && <Row label="Teammate">
          {fixed ? (
            <span className="flex items-center gap-2 text-[13px]">
              {mate && <TeammateAvatar teammate={mate} size={20} />}
              <span className="font-medium">{mate?.name || 'No longer on the team'}</span>
            </span>
          ) : (
            <Select value={f.teammate || undefined} onValueChange={(v) => set({ teammate: v })}>
              <SelectTrigger aria-label="Teammate" className="w-full"><SelectValue placeholder="Pick a teammate" /></SelectTrigger>
              <SelectContent><SelectGroup>
                {teammatesState().list.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectGroup></SelectContent>
            </Select>
          )}
        </Row>}

        <Row label="Name" htmlFor="routine-name">
          <Input id="routine-name" value={f.name} maxLength={64} placeholder="Morning report" onChange={(e) => set({ name: e.target.value })} />
        </Row>

        <Row label={`What should ${mateName} do?`} htmlFor="routine-prompt">
          <Textarea id="routine-prompt" rows={4} value={f.prompt} placeholder="Summarise the new orders and anything that needs me." onChange={(e) => set({ prompt: e.target.value })} />
        </Row>

        <Row label="Repeats">
          <ToggleGroup
            type="single"
            variant="outline"
            value={f.repeat}
            aria-label="Repeats"
            className="flex-wrap"
            onValueChange={(v) => { if (v) set({ repeat: v }); }}>
            {REPEATS.map(([v, label]) => <ToggleGroupItem key={v} value={v} className="px-2.5">{label}</ToggleGroupItem>)}
          </ToggleGroup>
          {(f.repeat === 'weekly' || f.repeat === 'days') && <Days value={f.days} onChange={(days) => set({ days })} />}
          {f.repeat === 'hourly' ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-fg-2">
              Every
              <Select value={String(f.everyHours)} onValueChange={(v) => set({ everyHours: Number(v) })}>
                <SelectTrigger aria-label="Every how many hours" className="h-8 w-[70px]"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{EVERY_HOURS.map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
              {f.everyHours === 1 ? 'hour' : 'hours'} from
              <input type="time" step="60" aria-label="From" value={f.from} onChange={(e) => set({ from: e.target.value })} className="h-8 rounded-full border border-line bg-raised px-2 text-fg outline-none [color-scheme:light_dark]" />
              to
              <input type="time" step="60" aria-label="Until" value={f.until} onChange={(e) => set({ until: e.target.value })} className="h-8 rounded-full border border-line bg-raised px-2 text-fg outline-none [color-scheme:light_dark]" />
            </div>
          ) : times}
        </Row>

        <Row label="Time zone"><Zone value={f.timezone} onChange={(timezone) => set({ timezone })} /></Row>

        <Row label="Each run">
          <ToggleGroup type="single" variant="outline" value={f.chat} className="flex-wrap" aria-label="Each run" onValueChange={(v) => { if (v) set({ chat: v }); }}>
            <ToggleGroupItem value="new" className="px-2.5">New chat each time</ToggleGroupItem>
            <ToggleGroupItem value="keep" className="px-2.5">Keep one chat</ToggleGroupItem>
          </ToggleGroup>
        </Row>

        <Row label="Mode" note={MODE_NOTE[f.mode === MATE_MODE ? (mate?.mode || 'ask') : f.mode]}>
          <Select value={f.mode} onValueChange={(v) => set({ mode: v })}>
            <SelectTrigger aria-label="Mode" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectGroup>
              <SelectItem value={MATE_MODE}>{`${mateName}'s mode (${MODE_LABEL[mate?.mode] || 'Ask'})`}</SelectItem>
              {Object.entries(MODE_LABEL).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
            </SelectGroup></SelectContent>
          </Select>
        </Row>

        <p aria-live="polite" data-slot="routine-preview" className={cn('text-[12.5px]', wrong.length || error ? 'text-failed' : 'text-fg-2')}>
          {error || (wrong.length ? capital(wrong[0]) : `Next runs: ${runs.map((ms) => when(ms, { zone })).join(', ')}`)}
        </p>

        <div className={cn(
          'flex flex-wrap justify-end gap-2',
          editing && 'sticky -bottom-4 z-10 -mx-4 border-t border-line bg-sheet px-4 py-2',
        )}>
          {!editing && <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>}
          <Button type="submit" disabled={!dirty || !!wrong.length || saving}>
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create routine'}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
