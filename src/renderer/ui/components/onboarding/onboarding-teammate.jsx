/* First-run setup's teammate step (specs/08-onboarding.md, step 5): pick a
   starter, give it a name and a face, and watch the big bot wear it as you
   go. The teammate is made when the step continues, through the same create
   the editor uses, and remembered in settings.onboarding.teammate, so going back or
   resuming edits that one rather than making another. From here on the big
   bot at the top is the new teammate's own. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronRightIcon } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TeammateBot } from '@/components/teammate-bot';
import { TemplateGallery } from '@/components/teammate-templates';
import { cn } from '@/lib/utils';
import { SETUP_POPUP } from './setup-scale';
import { StepHead } from './onboarding-steps';
import { getTeammatesVersion, loadTeammates, subscribeTeammates, teammateById, teammatesState } from '../../shell/teammates-store.js';
import { onProject, project, shortPath } from '../../../project.js';
import { COLORS, MARKS, colorOf, hexOf, markOf, problems } from '../../../../shared/teammate.js';
import { freeName } from '../../../../shared/teammate-templates.js';

const OWN = '__own';
const CHOOSE = '__choose';
const getProjects = () => project.projects;

export function useTeammates() {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useEffect(() => { loadTeammates(); }, []);
  return teammatesState().list;
}

// The teammate this run of setup made, if it still exists.
export function setupTeammate(settings) {
  return teammateById(settings?.onboarding?.teammate) || null;
}

/* A template's form: its words and face, with a name and a colour nobody has
   yet where it can, and the first folder from the step before. */
function formFrom(t, others, dir) {
  const color = t.color && !others.some((m) => m.color === t.color) ? t.color
    : COLORS.find((c) => !others.some((m) => m.color === c.id))?.id || COLORS[0].id;
  const mark = t.mark || MARKS.find((m) => !others.some((o) => o.mark === m)) || MARKS[0];
  return {
    template: t.id,
    name: freeName(t, others.map((m) => m.name)),
    role: t.role,
    color,
    mark,
    instructions: t.instructions,
    lead: !!t.lead && !others.some((m) => m.lead),
    dir,
  };
}

// What the new face says when you change its colour or body.
const LOOKS = ['Ooh, I like this look.', 'Looking sharp.', 'That is very me.', 'Nice. What else?'];

export function TeammateStep({ settings, set, guide, Footer }) {
  const list = useTeammates();
  const projects = useSyncExternalStore(onProject, getProjects, getProjects) || [];
  const made = setupTeammate(settings);
  const others = list.filter((m) => m.id !== made?.id);
  const [form, setForm] = useState(() => (made
    ? { template: 'made', name: made.name, role: made.role || '', color: colorOf(made.color, made.id), mark: markOf(made.mark, made.id), instructions: made.instructions || '', lead: !!made.lead, dir: made.dir }
    : null));
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState(null);
  const [told, setTold] = useState(false);
  const typed = useRef(0);

  /* The big bot at the top wears the face being built and speaks as it: it
     says who it is as the name and role change, and hops and says so when
     its colour or body does. */
  const faceKey = form ? `${form.color}:${form.mark}` : '';
  const looks = useRef(0);
  useEffect(() => {
    if (!form) { guide({ say: 'Pick a starter. Each one comes with a job and a way of working.' }); return; }
    guide({ face: { id: made?.id || 'draft', name: form.name || '?', color: form.color, mark: form.mark }, cue: `hop:${faceKey}`, say: LOOKS[looks.current++ % LOOKS.length] });
  }, [faceKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!form) return;
    const name = form.name.trim();
    const role = form.role.trim();
    guide({
      face: { id: made?.id || 'draft', name: form.name || '?', color: form.color, mark: form.mark },
      say: name ? `Hi, I am ${name}${role ? `, your ${role.toLowerCase()}` : ''}. Change anything you like.` : 'What should I be called?',
    });
  }, [form?.name, form?.role, form?.template]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (t) => {
    setTried(false);
    setRefused(null);
    setForm(formFrom(t, others, projects[0]?.dir || OWN));
  };
  const put = (key) => (value) => {
    setRefused(null);
    setForm((f) => ({ ...f, [key]: value }));
    // Typing a name: it glances over, now and then.
    if (key === 'name' && Date.now() - typed.current > 1400) {
      typed.current = Date.now();
      guide({ cue: `glance-l:${typed.current}` });
    }
  };

  const chooseFolder = async (v) => {
    if (v !== CHOOSE) return put('dir')(v);
    const dir = await window.conn.teammates.pickFolder(form.dir && form.dir !== OWN ? form.dir : undefined).catch(() => null);
    if (dir) put('dir')(dir);
  };

  const check = (f) => problems({ ...f, dir: f.dir === OWN ? '/own' : f.dir }, others);
  const errors = form && tried ? { ...(check(form) || {}), ...(refused || {}) } : refused || {};

  const save = async () => {
    setTried(true);
    if (!form || check(form)) return false;
    let dir = form.dir;
    if (dir === OWN) {
      const res = await window.conn.onboarding.ownFolder(form.name.trim()).catch((e) => ({ error: e.message }));
      if (res?.error) { setRefused({ dir: res.error }); return false; }
      dir = res.dir;
    }
    const face = { name: form.name.trim(), role: form.role.trim(), color: form.color, mark: form.mark, instructions: form.instructions, lead: !!form.lead, dir };
    const res = made
      ? await window.conn.teammates.update(made.id, face).catch((e) => ({ error: e.message }))
      : await window.conn.teammates.create({
        ...face,
        provider: settings.agent.provider || 'claude',
        model: '',
        mode: settings.agent.mode || 'ask',
        effort: '',
        memory: true,
        review: true,
        history: true,
        projects: [],
        // A computer of its own is set up later, on its Profile, where Docker is checked.
        computer: false,
      }).catch((e) => ({ error: e.message }));
    if (res?.fields) { setRefused(res.fields); return false; }
    if (res?.error) { setRefused({ form: res.error }); return false; }
    const id = res?.teammate?.id || made?.id;
    // The template rides along for the hello step's first jobs; editing the made one keeps its own.
    const template = form.template === 'made' ? settings.onboarding.template : form.template;
    if (id && (id !== settings.onboarding.teammate || template !== settings.onboarding.template)) {
      await set({ onboarding: { teammate: id, template: template || '' } });
    }
    await loadTeammates();
    return true;
  };

  const ownName = (form?.name || '').trim() || 'it';
  const haveTeam = !made && others.length > 0;

  return (
    <>
      <StepHead title={made ? `Meet ${made.name}` : 'Meet your first teammate'}>
        {form ? 'Give it a name and a face. You can change any of it later.' : 'Start from a role. Everything it brings can be changed.'}
      </StepHead>
      {!form || form.template !== 'made' ? (
        <TemplateGallery picked={form?.template || null} onPick={pick} compact={!!form} />
      ) : null}
      {form && (
        <div data-slot="onboarding-face" className={cn('flex flex-col gap-4', form.template !== 'made' && 'mt-6')}>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5 text-[13px] text-fg-2">
              Name
              <Input id="onboarding-name" value={form.name} maxLength={64} onChange={(e) => put('name')(e.target.value)} aria-invalid={!!errors.name || undefined} />
              {errors.name && <span className="text-[12px] text-failed">{errors.name}</span>}
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] text-fg-2">
              Role
              <Input id="onboarding-role" value={form.role} maxLength={32} placeholder="Researcher" onChange={(e) => put('role')(e.target.value)} aria-invalid={!!errors.role || undefined} />
              {errors.role && <span className="text-[12px] text-failed">{errors.role}</span>}
            </label>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-fg-2">Colour</span>
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2">
              {COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={form.color === c.id}
                  aria-label={c.name}
                  title={c.name}
                  data-color-choice={c.id}
                  onClick={() => put('color')(c.id)}
                  style={{ background: c.hex, '--tw-ring-color': c.hex }}
                  className={cn('size-6 rounded-full transition-transform hover:scale-110', form.color === c.id && 'ring-2 ring-offset-2 ring-offset-background')} />
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-fg-2">Body</span>
            <div role="radiogroup" aria-label="Body" className="grid grid-cols-12 gap-1.5">
              {MARKS.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={form.mark === m}
                  aria-label={m}
                  data-mark-choice={m}
                  onClick={() => put('mark')(m)}
                  className={cn(
                    'grid aspect-square place-items-center rounded-[8px] border transition-colors hover:bg-hover/50',
                    form.mark === m ? 'border-brand bg-brand/8' : 'border-line',
                  )}>
                  <TeammateBot mark={m} hex={hexOf(form.color)} size={26} full={false} still />
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1.5 text-[13px] text-fg-2">
            Works in
            <Select value={form.dir} onValueChange={chooseFolder}>
              <SelectTrigger data-slot="onboarding-folder" aria-label="Works in" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent style={SETUP_POPUP}>
                <SelectGroup>
                  {projects.map((p) => <SelectItem key={p.dir} value={p.dir}>{p.name} <span className="text-fg-3">{shortPath(p.dir)}</span></SelectItem>)}
                  {form.dir && form.dir !== OWN && !projects.some((p) => p.dir === form.dir) && (
                    <SelectItem value={form.dir}>{shortPath(form.dir)}</SelectItem>
                  )}
                  <SelectItem value={OWN}>A folder of its own <span className="text-fg-3">~/Conn/{ownName}</span></SelectItem>
                </SelectGroup>
                <SelectSeparator />
                <SelectItem value={CHOOSE}>Choose a folder…</SelectItem>
              </SelectContent>
            </Select>
            {errors.dir && <span className="text-[12px] text-failed">{errors.dir}</span>}
          </label>
          <div className="rounded-[10px] border border-line">
            <button
              type="button"
              data-slot="onboarding-told"
              aria-expanded={told}
              onClick={() => setTold((o) => !o)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] text-fg-2 hover:text-fg">
              <ChevronRightIcon className={cn('size-3.5 transition-transform', told && 'rotate-90')} />
              What it is told
              {!told && form.instructions && <span className="min-w-0 flex-1 truncate text-fg-3">{form.instructions}</span>}
            </button>
            {told && (
              <div className="px-3 pb-3">
                <Textarea
                  id="onboarding-instructions"
                  rows={5}
                  value={form.instructions}
                  placeholder="What this teammate should always know: its role, how terse to be, what to check before it says done."
                  onChange={(e) => put('instructions')(e.target.value)} />
              </div>
            )}
          </div>
          {errors.form && <p className="text-[13px] text-failed">{errors.form}</p>}
        </div>
      )}
      <Footer
        continueLabel={made ? 'Continue' : form ? `Add ${form.name.trim() || 'teammate'}` : 'Continue'}
        canContinue={!!form}
        onContinue={save}
        skippable={haveTeam}
        skipLabel="Skip, I have a team" />
    </>
  );
}
