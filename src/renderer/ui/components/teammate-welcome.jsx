/* A teammate's chat before anything is said in it (UI pass 3, audit item 9):
   who you are talking to, not the project's prompt. Its face, name and role,
   what it is good at (the skills it was given), its next routine, and three
   things to say to it, picked from what it has: a routine to run now, a
   project to look at, what it remembers, and plain openers to fill the rest.

   A suggestion puts its words in the composer, the way the Profile's
   Suggested rows do, so the person can finish or change them first. */
import { useEffect, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { countdown } from '@/lib/home';
import { entriesOf, getMemoryVersion, loadMemory, startMemory, subscribeMemory } from '../shell/memory-store.js';
import { getRoutinesVersion, loadRoutines, routinesState, startRoutines, subscribeRoutines } from '../shell/routines-store.js';
import { getSkillsVersion, givenTo, startSkills, subscribeSkills } from '../shell/skills-store.js';
import { nextRunOf } from '../shell/teammate-status.js';
import { titleOf } from '../../../shared/conn-skill.js';

const SHOWN = 3;

/* The words, in order of how much they say about this teammate. */
export function welcomeSuggestions(mate, { next = null, notes = 0 } = {}) {
  const out = [];
  if (next) out.push(`Run ${next.routine.name} now`);
  const project = (mate.projects || [])[0];
  if (project) out.push(`What needs doing in ${project.name}?`);
  if (notes > 0) out.push('What do you remember about me?');
  out.push('What can you help me with?');
  out.push('Set up a routine: every weekday at 9am, ');
  out.push('Plan my day with me');
  return [...new Set(out)].slice(0, SHOWN);
}

export function TeammateWelcome({ mate, onPick }) {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  useEffect(() => { startRoutines(); loadRoutines(); startSkills(); startMemory(); }, []);
  useEffect(() => { if (mate.memory !== false) loadMemory(mate.id); }, [mate.id, mate.memory]);

  const next = nextRunOf(mate.id);
  const now = routinesState().data?.now || Date.now();
  const skills = givenTo(mate.id).slice(0, 3).map((s) => titleOf(s) || s.name);
  const notes = mate.memory === false ? 0 : (entriesOf(mate.id) || []).filter((m) => !m.deleted && !m.archived).length;
  const picks = welcomeSuggestions(mate, { next, notes });

  return (
    <div data-slot="teammate-welcome" className="flex flex-col items-center gap-1 pt-8 pb-3 text-center">
      <TeammateAvatar teammate={mate} size={96} className="mb-2" />
      <h1 className="font-semibold text-2xl tracking-tight">{mate.name}</h1>
      {mate.role && <p data-slot="welcome-role" className="text-[14px] text-fg-2">{mate.role}</p>}
      {skills.length > 0 && (
        <p data-slot="welcome-good-at" className="max-w-[520px] truncate text-[13px] text-fg-3">Good at {skills.join(', ')}</p>
      )}
      {next && (
        <p data-slot="welcome-next" className="text-[13px] text-fg-3">
          Next: {next.routine.name} {countdown(next.at, now)}
        </p>
      )}
      <div role="group" aria-label={`Things to say to ${mate.name}`} data-welcome-suggestions className="mt-5 flex flex-wrap justify-center gap-2">
        {picks.map((p) => (
          <Button
            key={p}
            variant="outline"
            size="sm"
            data-welcome-suggestion={p}
            className="rounded-full text-muted-foreground"
            onClick={() => onPick(p)}>
            {p.trimEnd().replace(/,$/, '…')}
          </Button>
        ))}
      </div>
    </div>
  );
}
