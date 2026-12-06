/* First-run setup (docs/plans/teammates/specs/08-onboarding.md): a full
   screen over the whole window, one step per screen, with Conn's own bot
   showing the way. It shows on a new install (settings.onboarding.done is
   false; main marks a settings file from before setup existed as done), and
   again on demand from Settings and the palette.

   Each step writes what it sets when you continue, and the step on screen is
   kept in settings, so quitting half way resumes there with nothing lost.
   Enter continues, Alt+Left goes back; Esc does nothing, so setup is never
   dropped by a stray key. Skip setup asks once. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeftIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TeammateBot } from '@/components/teammate-bot';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { useSettings } from '../../useSettings.js';
import { getTeammatesVersion, openEditor, subscribeTeammates } from '../../shell/teammates-store.js';
import { runCommand } from '../../../app.js';
import { AgentStep, FoldersStep, LookStep, ReadyStep, WelcomeStep } from './onboarding-steps';
import { PowersStep, TeammateStep, setupTeammate } from './onboarding-teammate';
import { FirstThingStep, KeepRunningStep } from './onboarding-running';
import { useSetupScale } from './setup-scale';

const FooterCtx = createContext(null);

/* The step's own footer: Back, an optional Skip, and Continue, which runs the
   step's save first. Continue is also what Enter presses. */
function Footer({
  continueLabel = 'Continue', canContinue = true, onContinue, skippable = false, skipLabel = 'Skip', first = false, last = false,
  doneLabel = 'Add your first teammate', onDone = () => openEditor(),
}) {
  const { step, go, finish, cont } = useContext(FooterCtx);
  // A step's save can refuse (a name already taken): it says why and stays.
  const next = async () => {
    if (!canContinue) return;
    if ((await onContinue?.()) === false) return;
    go(step + 1);
  };
  cont.current = last ? () => finish(onDone) : next;
  return (
    <div className="mt-9 flex items-center gap-2">
      {!first && (
        <Button variant="ghost" data-slot="onboarding-back" className="text-fg-2" onClick={() => go(step - 1)}>
          <ArrowLeftIcon />Back
        </Button>
      )}
      <span className="flex-1" />
      {last ? (
        <>
          <Button variant="ghost" data-slot="onboarding-home" className="text-fg-2" onClick={() => finish(() => runCommand('home'))}>Go to Home</Button>
          <Button data-slot="onboarding-continue" onClick={() => finish(onDone)}>{doneLabel}</Button>
        </>
      ) : (
        <>
          {skippable && <Button variant="ghost" data-slot="onboarding-skip-step" className="text-fg-3" onClick={() => go(step + 1)}>{skipLabel}</Button>}
          <Button data-slot="onboarding-continue" disabled={!canContinue} onClick={next}>{continueLabel}</Button>
        </>
      )}
    </div>
  );
}

const STEPS = [
  { id: 'welcome', View: WelcomeStep },
  { id: 'agent', View: AgentStep },
  { id: 'look', View: LookStep },
  { id: 'folders', View: FoldersStep },
  { id: 'teammate', View: TeammateStep },
  // Only with a teammate from this run: skipped when the person had a team.
  { id: 'powers', View: PowersStep, needsTeammate: true },
  { id: 'running', View: KeepRunningStep },
  { id: 'first', View: FirstThingStep, needsTeammate: true },
  { id: 'ready', View: ReadyStep },
];
const TEAMMATE_STEP = STEPS.findIndex((s) => s.id === 'teammate');

export default function Onboarding() {
  const { settings, set } = useSettings();
  const [again, setAgain] = useState(false);
  const [at, setAt] = useState(null);
  const [dir, setDir] = useState(1);
  const [guide, setGuideState] = useState({ state: 'idle', cue: 'hop:start' });
  const [skipping, setSkipping] = useState(false);
  const scale = useSetupScale();
  const cont = useRef(null);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);

  const ob = settings?.onboarding;
  const showing = !!ob && (again || !ob.done);
  const step = Math.min(Math.max(at ?? (again ? 0 : ob?.step || 0), 0), STEPS.length - 1);

  useEffect(() => {
    // A rerun meets a new teammate, or skips; the last run's is left alone.
    window.connOnboarding = {
      open: () => {
        window.conn.settings.set({ onboarding: { teammate: '' } });
        setAt(0);
        setAgain(true);
      },
    };
    return () => { delete window.connOnboarding; };
  }, []);

  const go = useCallback((n) => {
    let next = Math.min(Math.max(n, 0), STEPS.length - 1);
    const way = next >= step ? 1 : -1;
    // Read fresh: the teammate step may have just made one.
    const mate = setupTeammate(window.conn.settings.snapshot());
    while (STEPS[next]?.needsTeammate && !mate) next += way;
    setDir(next >= step ? 1 : -1);
    setAt(next);
    // A new step: the guide hops, and lets go of whatever the last one asked.
    // Set here rather than in an effect, which would run after the new step's
    // own effects and undo what they asked of it.
    setGuideState({ state: 'idle', cue: `hop:${next}`, face: null });
    if (!ob?.done) set({ onboarding: { step: next } });
  }, [step, ob?.done, set]);

  const finish = useCallback(async (then) => {
    await set({ onboarding: { done: true, step: 0 } });
    setAgain(false);
    setAt(null);
    then?.();
  }, [set]);

  useEffect(() => {
    if (!showing) return undefined;
    const onKey = (e) => {
      // A dialog over setup (the sign-in terminal, Skip) keeps its own keys.
      if (document.querySelector('[role="dialog"]:not([data-slot="onboarding"])')) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        const t = e.target;
        if (t?.closest?.('button, [role="radio"], [role="combobox"], a, input, textarea')) return;
        e.preventDefault();
        cont.current?.();
      } else if (e.key === 'ArrowLeft' && e.altKey) {
        e.preventDefault();
        go(step - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showing, step, go]);

  const setGuide = useCallback((g) => setGuideState((was) => ({ ...was, ...g })), []);
  /* From the teammate step on, the big bot is the new teammate's: the face
     being built while it is, then the saved one. */
  const made = setupTeammate(settings);
  const face = step >= TEAMMATE_STEP ? (guide.face || made) : null;

  if (!showing) return null;
  const { View, id } = STEPS[step];

  return (
    <div
      data-slot="onboarding"
      data-step={id}
      role="dialog"
      aria-modal="true"
      aria-label="Set up Conn"
      className="fixed inset-0 z-[19] flex flex-col bg-background text-foreground">
      {/* Level with the window buttons, which sit in #sheet below its 8px
          margin and 1px border and stay on top of this screen. */}
      <div className="relative mt-[9px] flex h-[38px] flex-none items-center justify-center" style={{ WebkitAppRegion: 'drag' }}>
        <div role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} aria-label="Setup progress" className="flex items-center gap-1.5">
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              type="button"
              data-progress={s.id}
              aria-label={`Step ${i + 1}`}
              disabled={i >= step}
              onClick={() => go(i)}
              style={{ WebkitAppRegion: 'no-drag' }}
              className={cn(
                'h-1.5 rounded-full transition-all duration-300',
                i === step ? 'w-6 bg-brand' : i < step ? 'w-1.5 cursor-pointer bg-fg-3 hover:bg-fg-2' : 'w-1.5 bg-fg-3/30',
              )} />
          ))}
        </div>
        {step < STEPS.length - 1 && (
          <Button
            variant="ghost"
            size="xs"
            data-slot="onboarding-skip"
            className="absolute right-[156px] text-fg-3"
            style={{ WebkitAppRegion: 'no-drag' }}
            onClick={() => setSkipping(true)}>
            Skip setup
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
        <div data-slot="onboarding-column" className="mx-auto flex w-full max-w-[560px] flex-col px-6 pt-[5vh] pb-12" style={{ zoom: scale }}>
          <div className="mb-5 flex justify-center">
            {face ? (
              <TeammateAvatar teammate={face} size={120} cue={guide.cue} lively />
            ) : (
              <TeammateBot mark="guide" hex="hsl(var(--brand))" size={120} state={guide.state} cue={guide.cue} lively />
            )}
          </div>
          <FooterCtx.Provider value={{ step, go, finish, cont }}>
            <div key={id} data-dir={dir > 0 ? 'next' : 'back'} className="onb-step">
              <View settings={settings} set={set} guide={setGuide} Footer={Footer} />
            </div>
          </FooterCtx.Provider>
        </div>
      </div>
      <Dialog open={skipping} onOpenChange={setSkipping}>
        <DialogContent className="max-w-[400px] sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Skip setup?</DialogTitle>
            <DialogDescription>You can run it again from Settings or the command palette.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSkipping(false)}>Keep going</Button>
            <Button data-slot="onboarding-skip-confirm" onClick={() => { setSkipping(false); finish(() => runCommand('home')); }}>Skip setup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
