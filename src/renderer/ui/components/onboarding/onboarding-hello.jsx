/* First-run setup's hello (specs/08-onboarding.md, step 6): the person says
   hello to the teammate they just made, it answers in the bubble under its
   face, and offers its template's first jobs. The answer is written here,
   not asked of the agent: it comes at once, costs nothing, and works before
   any CLI is signed in. The job picked waits, unsent, in the teammate's real
   first chat when setup ends. */
import { useEffect, useRef, useState } from 'react';
import { ArrowUpIcon, CheckIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { tintStyle } from '@/components/teammate-avatar';
import { cn } from '@/lib/utils';
import { StepHead, TYPING } from './onboarding-steps';
import { setupTeammate, useTeammates } from './onboarding-teammate';
import { shortPath } from '../../../project.js';
import { fill, templateById } from '../../../../shared/teammate-templates.js';

// How long it "types" before it answers.
const TYPING_MS = 1100;

const greeting = (mate) => `Hi, I am ${mate.name}${mate.role ? `, your ${mate.role.toLowerCase()}` : ''}. I work in ${shortPath(mate.dir)}. Say hello!`;

function answer(words) {
  const asked = words.includes('?');
  return `${asked ? 'Good question. I will answer it properly in our chat.' : 'Hello! Good to meet you.'} Pick a first job for me and I will start when you open our chat.`;
}

function Job({ on, onClick, children }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      data-task={children}
      onClick={onClick}
      className={cn(
        'flex min-h-10 items-center gap-2 rounded-[12px] border px-3.5 py-2 text-left text-[14px] transition-colors',
        'hover:bg-hover/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        on ? 'border-primary bg-primary/8 text-fg' : 'border-line bg-sheet text-fg-2',
      )}>
      {on && <CheckIcon className="size-3.5 shrink-0 text-primary" strokeWidth={3} />}
      <span className="min-w-0">{children}</span>
    </button>
  );
}

export function HelloStep({ settings, set, guide, Footer }) {
  useTeammates();
  const mate = setupTeammate(settings);
  const [text, setText] = useState('');
  const [said, setSaid] = useState('');
  const [answered, setAnswered] = useState(false);
  const [task, setTask] = useState(settings.onboarding?.task || '');
  const timer = useRef(0);

  useEffect(() => {
    if (mate) guide({ say: greeting(mate), party: Date.now() });
    return () => clearTimeout(timer.current);
  }, [mate?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mate) return <Footer />;
  const t = templateById(settings.onboarding?.template) || templateById('blank');
  const jobs = (t.tasks.length ? t.tasks : templateById('blank').tasks).map((w) => fill(w, mate.dir));

  const send = (words = text) => {
    const w = words.trim();
    if (!w || said) return;
    setSaid(w);
    setText('');
    guide({ state: 'working', say: TYPING });
    timer.current = setTimeout(() => {
      setAnswered(true);
      guide({ state: 'idle', say: answer(w), cue: `wiggle:${Date.now()}` });
    }, TYPING_MS);
  };

  const pick = (w) => {
    const next = task === w ? '' : w;
    setTask(next);
    if (next) guide({ say: 'On it, as soon as you open our chat.', cue: `twirl:${Date.now()}`, party: Date.now() });
  };

  return (
    <>
      <StepHead title={`Say hello to ${mate.name}`} />
      <div data-slot="onboarding-hello" style={tintStyle(mate)} className="flex flex-col gap-4">
        {said ? (
          <div className="flex flex-col items-end gap-2">
            <p data-slot="onboarding-said" className="max-w-[80%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-[14px] text-primary-foreground">{said}</p>
          </div>
        ) : (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); send(); }}>
            <Input
              autoFocus
              data-slot="onboarding-hello-input"
              aria-label={`Say hello to ${mate.name}`}
              placeholder={`Say hello to ${mate.name}`}
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } }}
              className="h-10 rounded-full px-4 text-[14px]" />
            <Button type="submit" size="icon" aria-label="Send" data-slot="onboarding-hello-send" disabled={!text.trim()} className="size-10 shrink-0 rounded-full">
              <ArrowUpIcon />
            </Button>
          </form>
        )}
        {!said && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" data-slot="onboarding-hello-quick" className="rounded-full text-fg-2" onClick={() => send(`Hi ${mate.name}!`)}>
              Hi {mate.name}!
            </Button>
          </div>
        )}
        {answered && (
          <div role="radiogroup" aria-label="A first job" data-slot="onboarding-jobs" className="onb-step flex flex-col gap-2">
            {jobs.map((w) => <Job key={w} on={task === w} onClick={() => pick(w)}>{w}</Job>)}
          </div>
        )}
      </div>
      <Footer
        skippable={!answered}
        skipLabel="Skip"
        canContinue={answered}
        continueLabel={task ? 'Continue' : answered ? 'Continue without a job' : 'Continue'}
        onContinue={async () => { if (task !== (settings.onboarding?.task || '')) await set({ onboarding: { task } }); }} />
    </>
  );
}
