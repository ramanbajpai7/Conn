/* First-run setup, part 3 (docs/plans/teammates/specs/08-onboarding.md,
   steps 7 and 8): keeping Conn running so routines happen, and a first thing
   for the new teammate to do, a task for its first chat and a routine. */
import { useEffect, useState } from 'react';
import { BellRingIcon, CheckIcon, RepeatIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { tintStyle } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { StepHead } from './onboarding-steps';
import { Toggle, setupTeammate, useTeammates } from './onboarding-teammate';
import { loadRoutines } from '../../shell/routines-store.js';
import { fill, templateById } from '../../../../shared/teammate-templates.js';
import { normalizeSchedule, sentence } from '../../../../shared/routine.js';

/* ------------------------------------------------------- 7. Keep it running */

export function KeepRunningStep({ settings, set, Footer }) {
  useTeammates();
  const mate = setupTeammate(settings);
  const who = mate?.name || 'your teammates';
  const [want, setWant] = useState(() => ({
    background: !!settings.routines?.background,
    openAtLogin: !!settings.routines?.openAtLogin,
    notify: settings.notifications?.enabled !== false,
  }));
  // null, 'sent', or 'none' when this system shows no notifications.
  const [test, setTest] = useState(null);
  const put = (k) => (v) => setWant((w) => ({ ...w, [k]: v }));

  const sendTest = async () => {
    const res = await window.conn.onboarding.testNotification().catch(() => null);
    setTest(res?.shown ? 'sent' : 'none');
  };

  return (
    <>
      <StepHead title="Routines run while Conn is open">
        Keep Conn running in the background so {who} can work on schedule.
      </StepHead>
      <div data-slot="onboarding-running" style={tintStyle(mate)} className="flex flex-col divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-sheet">
        <Toggle
          id="background"
          label="Keep running in the background"
          hint="Closing the window leaves Conn running, so routines still happen. Quit from the tray or Conn's menu."
          checked={want.background}
          onChange={put('background')} />
        {want.background && (
          <Toggle
            id="login"
            label="Start with your computer"
            hint="Conn starts hidden when you sign in."
            checked={want.openAtLogin}
            onChange={put('openAtLogin')} />
        )}
        <Toggle
          id="notify"
          label="Notifications"
          hint="When a chat finishes or needs you while Conn is in the background."
          checked={want.notify}
          onChange={put('notify')}>
          {want.notify && (
            <span className="mt-1.5 flex items-center gap-2">
              <Button type="button" variant="outline" size="xs" data-slot="onboarding-test-notification" onClick={sendTest}>
                <BellRingIcon />Send a test
              </Button>
              {test === 'sent' && <span className="text-[12.5px] text-fg-3">Sent. Nothing showed? Allow Conn in your system's notification settings.</span>}
              {test === 'none' && <span className="text-[12.5px] text-needs">This system can't show notifications.</span>}
            </span>
          )}
        </Toggle>
      </div>
      <Footer
        skippable
        onContinue={async () => {
          await set({
            routines: { background: want.background, openAtLogin: want.background && want.openAtLogin },
            notifications: { enabled: want.notify },
          });
        }} />
    </>
  );
}

/* -------------------------------------------------- 8. A first thing to do */

function Chip({ on, onClick, children, ...rest }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        'flex min-h-9 items-center gap-2 rounded-[10px] border px-3 py-1.5 text-left text-[13.5px] transition-colors',
        'hover:bg-hover/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        on ? 'border-primary bg-primary/8 text-fg' : 'border-line bg-sheet text-fg-2',
      )}
      {...rest}>
      {on && <CheckIcon className="size-3.5 shrink-0 text-primary" strokeWidth={3} />}
      <span className="min-w-0">{children}</span>
    </button>
  );
}

export function FirstThingStep({ settings, set, Footer }) {
  useTeammates();
  const mate = setupTeammate(settings);
  const t = templateById(settings.onboarding?.template) || templateById('blank');
  const tasks = (t.tasks.length ? t.tasks : templateById('blank').tasks).map((w) => fill(w, mate?.dir));
  const routines = (t.routines?.length ? t.routines : templateById('blank').routines)
    .map((r) => ({ ...r, prompt: fill(r.prompt, mate?.dir), when: sentence(normalizeSchedule(r.schedule)) }));

  const [task, setTask] = useState(settings.onboarding?.task || '');
  // The routine picked, by name; a routine made on an earlier pass is read
  // back so its chip shows picked.
  const [routine, setRoutine] = useState('');
  const [made, setMade] = useState(null);
  const [failed, setFailed] = useState(null);
  useEffect(() => {
    const id = settings.onboarding?.routine;
    if (!id) return;
    window.conn.routines.list().then((d) => {
      const r = (d?.routines || []).find((x) => x.id === id);
      if (r) { setMade(r); setRoutine(r.name); }
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mate) return <Footer />;
  const nothing = !task && !routine;
  const picked = routines.find((r) => r.name === routine);

  /* Each pass leaves at most one routine from setup: a changed pick replaces
     the one made before, and "Nothing for now" removes it. */
  const save = async () => {
    setFailed(null);
    let id = settings.onboarding?.routine || '';
    if (made && made.name !== routine) {
      await window.conn.routines.remove(made.id).catch(() => {});
      id = '';
    }
    if (picked && (!made || made.name !== routine)) {
      const res = await window.conn.routines.create({
        teammate: mate.id, name: picked.name, prompt: picked.prompt, schedule: picked.schedule, on: true,
      }).catch((e) => ({ error: e.message }));
      if (res?.error || !res?.routine) {
        setFailed(res?.error || 'Could not make that routine.');
        return false;
      }
      id = res.routine.id;
      setMade(res.routine);
    }
    await set({ onboarding: { task, routine: id } });
    loadRoutines();
    return true;
  };

  return (
    <>
      <StepHead title={`Give ${mate.name} something to do`}>
        Pick a first job, a routine, both, or neither. The task waits in the chat for you to send.
      </StepHead>
      <div data-slot="onboarding-first" style={tintStyle(mate)} className="flex flex-col gap-5">
        <section className="flex flex-col gap-2">
          <h2 className="text-[13px] font-medium text-fg-2">A task now</h2>
          <div role="radiogroup" aria-label="A task now" className="flex flex-col gap-1.5">
            {tasks.map((w) => (
              <Chip key={w} on={task === w} data-task={w} onClick={() => setTask(task === w ? '' : w)}>{w}</Chip>
            ))}
          </div>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="text-[13px] font-medium text-fg-2">A routine</h2>
          <div role="radiogroup" aria-label="A routine" className="flex flex-col gap-1.5">
            {routines.map((r) => (
              <Chip key={r.name} on={routine === r.name} data-routine={r.name} onClick={() => setRoutine(routine === r.name ? '' : r.name)}>
                <span className="flex items-center gap-1.5">
                  <RepeatIcon className="size-3.5 shrink-0 text-fg-3" />
                  <span className="text-fg">{r.name}</span>
                  <span className="text-fg-3">· {r.when}</span>
                </span>
                {routine === r.name && <span data-slot="routine-prompt" className="mt-0.5 block text-[12.5px] text-fg-3">{r.prompt}</span>}
              </Chip>
            ))}
          </div>
        </section>
        <div role="radiogroup" aria-label="Nothing" className="flex">
          <Chip on={nothing} data-nothing="" onClick={() => { setTask(''); setRoutine(''); }}>Nothing for now</Chip>
        </div>
      </div>
      {failed && <p data-slot="onboarding-first-failed" className="mt-3 text-[13px] text-failed">{failed}</p>}
      <Footer onContinue={save} />
    </>
  );
}
