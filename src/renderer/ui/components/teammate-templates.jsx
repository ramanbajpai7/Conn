/* The template gallery (audit item 14, specs/08-onboarding.md step 5): one
   tile per template, each with its bot, its role and a line on what it does,
   and Blank last. First-run setup and New teammate both open on it.
   The gallery shows the starters; the Marketplace has the rest.
   `compact` folds it to one row of small chips once a pick has filled the
   form below, so the form and the face above it stay in view. */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowRightIcon, BanIcon, CheckIcon, ChevronDownIcon, MailIcon, MessageSquareIcon, MonitorIcon, PlusIcon, RepeatIcon, SparklesIcon, UsersRoundIcon } from 'lucide-react';

import { TeammateBot } from '@/components/teammate-bot';
import { Empty, Pills, SearchBox, TabHeader, matches } from '@/components/catalog-layout';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getTeammatesVersion, openEditor, subscribeTeammates, teammatesState } from '../shell/teammates-store';
import { cn } from '@/lib/utils';
import { CATEGORIES, STARTERS, TEMPLATES, freeName } from '../../../shared/teammate-templates.js';
import { normalizeSchedule, sentence } from '../../../shared/routine.js';
import { hexOf } from '../../../shared/teammate.js';

export function TemplateGallery({ picked = null, onPick, compact = false, className }) {
  if (compact) {
    return (
      <div role="radiogroup" aria-label="Start from" data-slot="template-gallery" data-compact="" className={cn('flex flex-wrap gap-1.5', className)}>
        {STARTERS.map((t) => {
          const on = picked === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-template={t.id}
              onClick={() => onPick(t)}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-full border pr-3 pl-1.5 text-[13px] transition-colors',
                'hover:bg-hover/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                on ? 'border-brand bg-brand/6 text-fg' : 'border-line bg-sheet text-fg-2',
              )}>
              {t.mark ? (
                <TeammateBot mark={t.mark} hex={hexOf(t.color)} size={22} lively={false} />
              ) : (
                <span className="grid size-[22px] place-items-center text-fg-3"><PlusIcon className="size-3.5" /></span>
              )}
              {t.role || 'Blank'}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-label="Start from" data-slot="template-gallery" className={cn('grid grid-cols-3 gap-2.5', className)}>
      {STARTERS.map((t) => {
        const on = picked === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-template={t.id}
            onClick={() => onPick(t)}
            className={cn(
              'group/tpl flex flex-col items-center gap-1.5 rounded-[12px] border px-3 pt-3 pb-3.5 text-center transition-colors',
              'hover:bg-hover/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              on ? 'border-brand bg-brand/6 ring-2 ring-brand/25' : 'border-line bg-sheet',
            )}>
            {t.mark ? (
              <TeammateBot mark={t.mark} hex={hexOf(t.color)} size={56} lively={false} className="mb-0.5" />
            ) : (
              <span className="mb-0.5 grid size-14 place-items-center rounded-[16px] border border-dashed border-line-strong text-fg-3">
                <PlusIcon className="size-5" />
              </span>
            )}
            <span className="font-medium text-[14px]">{t.role || 'Blank'}</span>
            <span className="text-[12.5px] leading-snug text-fg-3">{t.pitch}</span>
          </button>
        );
      })}
    </div>
  );
}

/* The Marketplace's teammates: every template, by category, with search.
   A card opens the template's sheet (its job, what it will not do, its first
   tasks and routines, and the whole of its instructions), and Add opens the
   editor filled from it, so nothing is saved until the person says so. */
const FEATURED = 'designer';
const APP_LABEL = { gmail: 'Gmail', github: 'GitHub' };

function useTeam() {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  return teammatesState().list || [];
}

const searchable = (t) => [t.role, t.pitch, t.instructions, ...(t.anti || []), ...(t.tasks || []), ...(t.routines || []).map((r) => r.name)];

export function MarketplaceTemplates() {
  const team = useTeam();
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(null);
  const listed = TEMPLATES.filter((t) => t.id !== 'blank');
  const shown = listed.filter((t) => (category === 'all' || t.category === category) && matches(query, ...searchable(t)));
  const browsing = category === 'all' && !query.trim();
  const featured = browsing ? listed.find((t) => t.id === FEATURED) : null;
  const onTeam = (t) => team.some((m) => (m.role || '').toLowerCase() === t.role.toLowerCase());
  const options = useMemo(() => [
    ['all', 'All', listed.length],
    ...CATEGORIES.map((c) => [c.id, c.label, listed.filter((t) => t.category === c.id).length]).filter(([, , n]) => n),
  ], [listed]);

  return (
    <>
      <TabHeader title="Teammates" subtitle="Ready-made teammates, each with one job, the things it won't do, and routines to start with. Add one and change anything.">
        <Pills value={category} onChange={setCategory} options={options} />
        <SearchBox value={query} onChange={setQuery} placeholder="Search teammates" />
      </TabHeader>
      <div data-slot="marketplace-teammates" className="min-h-0 flex-1 overflow-y-auto">
        {featured && <Featured template={featured} added={onTeam(featured)} onOpen={() => setOpen(featured)} />}
        {shown.length === 0 ? (
          <Empty>No teammate matches “{query.trim()}”.</Empty>
        ) : (
          <div className="grid gap-3 @[500px]/catalog:grid-cols-2 @[860px]/catalog:grid-cols-3">
            {shown.filter((t) => t !== featured).map((t) => (
              <TemplateCard key={t.id} template={t} added={onTeam(t)} onOpen={() => setOpen(t)} />
            ))}
            {browsing && <BlankCard />}
          </div>
        )}
      </div>
      {open && <TemplateSheet template={open} team={team} onClose={() => setOpen(null)} />}
    </>
  );
}

function Traits({ template: t, className }) {
  const traits = [
    t.lead && [UsersRoundIcon, 'Lead'],
    t.hires && [SparklesIcon, 'Adds teammates'],
    t.computer && [MonitorIcon, 'Own computer'],
    ...(t.apps || []).map((a) => [MailIcon, APP_LABEL[a] || a]),
    t.routines?.length > 0 && [RepeatIcon, t.routines.length === 1 ? '1 routine' : `${t.routines.length} routines`],
  ].filter(Boolean);
  if (!traits.length) return null;
  return (
    <span className={cn('flex flex-wrap gap-1.5', className)}>
      {traits.map(([Icon, label]) => (
        <span key={label} className="flex h-6 items-center gap-1 rounded-full border border-line px-2 text-[11.5px] text-fg-2">
          <Icon aria-hidden="true" className="size-3" />{label}
        </span>
      ))}
    </span>
  );
}

function OnTeam() {
  return <span data-slot="template-on-team" className="flex items-center gap-1 text-[11.5px] text-fg-2"><CheckIcon className="size-3.5 text-working" />On your team</span>;
}

function Featured({ template: t, added, onOpen }) {
  return (
    <button
      type="button"
      data-marketplace-template={t.id}
      data-featured=""
      onClick={onOpen}
      className="mb-4 flex w-full min-w-0 items-center gap-5 rounded-2xl border border-line bg-list p-5 text-left hover:border-line-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
      <TeammateBot mark={t.mark} hex={hexOf(t.color)} size={88} />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-[11.5px] font-medium uppercase tracking-wide text-fg-3">Featured</span>
        <span className="text-lg font-semibold">{t.names[0]} <span className="font-normal text-fg-2">· {t.role}</span></span>
        <span className="text-[13.5px] text-fg-2">{t.pitch} Tell it the job; it asks a couple of questions and adds a teammate built to the same bar as these.</span>
        <Traits template={t} className="mt-1" />
      </span>
      <span className="flex flex-none flex-col items-end gap-2">
        {added && <OnTeam />}
        <span className="flex items-center gap-1.5 text-[13px] font-medium">See it <ArrowRightIcon aria-hidden="true" className="size-3.5" /></span>
      </span>
    </button>
  );
}

function TemplateCard({ template: t, added, onOpen }) {
  return (
    <button
      type="button"
      data-marketplace-template={t.id}
      onClick={onOpen}
      className="group flex min-w-0 flex-col items-start gap-3 rounded-2xl border border-line bg-list p-4 text-left hover:border-line-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
      <span className="flex w-full items-start justify-between gap-2">
        <TeammateBot mark={t.mark} hex={hexOf(t.color)} size={56} lively={false} />
        {added && <OnTeam />}
      </span>
      <span className="flex flex-1 flex-col gap-1">
        <span className="text-base font-semibold">{t.role}</span>
        <span className="text-[13px] text-fg-2">{t.pitch}</span>
      </span>
      <Traits template={t} />
    </button>
  );
}

function BlankCard() {
  return (
    <button
      type="button"
      data-marketplace-template="blank"
      onClick={() => openEditor(null, { template: TEMPLATES.find((t) => t.id === 'blank') })}
      className="group flex min-w-0 flex-col items-start gap-3 rounded-2xl border border-dashed border-line-strong p-4 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
      <span className="grid size-14 place-items-center rounded-2xl border border-dashed border-line-strong text-fg-3"><PlusIcon className="size-5" /></span>
      <span className="flex flex-1 flex-col gap-1">
        <span className="text-base font-semibold">Blank teammate</span>
        <span className="text-[13px] text-fg-2">Start from nothing and set it up yourself.</span>
      </span>
      <span className="flex items-center gap-2 text-xs font-medium text-fg-2 group-hover:text-fg">Start from scratch <ArrowRightIcon aria-hidden="true" className="size-3.5" /></span>
    </button>
  );
}

function Section({ title, icon: Icon, children }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wide text-fg-3"><Icon aria-hidden="true" className="size-3.5" />{title}</h3>
      {children}
    </section>
  );
}

function TemplateSheet({ template: t, team, onClose }) {
  const name = freeName(t, team.map((m) => m.name));
  const job = [].concat(t.job || []);
  const add = () => { onClose(); openEditor(null, { template: t }); };
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent data-slot="template-sheet" data-template={t.id} className="flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-[560px]">
        <DialogHeader className="flex-none items-center gap-2 border-line border-b px-6 pt-6 pb-5 text-center">
          <TeammateBot mark={t.mark} hex={hexOf(t.color)} size={80} />
          <DialogTitle className="text-lg">{t.role}</DialogTitle>
          <DialogDescription>{t.pitch}</DialogDescription>
          <Traits template={t} className="justify-center" />
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5 text-[13.5px]">
          <Section title="Its job" icon={SparklesIcon}>
            {job.map((line) => <p key={line} className="text-fg">{line}</p>)}
          </Section>
          {t.anti?.length > 0 && (
            <Section title="Won't do" icon={BanIcon}>
              <ul data-slot="template-anti" className="flex flex-col gap-1">
                {t.anti.map((a) => <li key={a} className="flex gap-2 text-fg-2"><span aria-hidden="true">–</span><span>{a[0].toUpperCase() + a.slice(1)}</span></li>)}
              </ul>
            </Section>
          )}
          {t.tasks?.length > 0 && (
            <Section title="Try asking" icon={MessageSquareIcon}>
              <ul className="flex flex-col gap-1">
                {t.tasks.map((task) => <li key={task} className="text-fg-2">“{task.replace(/\{folder\}/g, 'your project')}”</li>)}
              </ul>
            </Section>
          )}
          {t.routines?.length > 0 && (
            <Section title="Routines it starts with" icon={RepeatIcon}>
              <ul className="flex flex-col gap-2">
                {t.routines.map((r) => (
                  <li key={r.name} className="flex flex-col">
                    <span className="font-medium">{r.name} <span className="font-normal text-fg-3">· {sentence(normalizeSchedule(r.schedule))}</span></span>
                    <span className="text-fg-2">{r.prompt.replace(/\{folder\}/g, 'your project')}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Collapsible>
            <CollapsibleTrigger className="group/ins flex items-center gap-1 text-[12.5px] font-medium text-fg-2 hover:text-fg">
              <ChevronDownIcon aria-hidden="true" className="size-3.5 transition-transform group-data-[state=open]/ins:rotate-180" />
              Everything it is told
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p data-slot="template-instructions" className="mt-2 whitespace-pre-wrap rounded-lg border border-line bg-list p-3 text-[12.5px] leading-relaxed text-fg-2">{t.instructions}</p>
            </CollapsibleContent>
          </Collapsible>
        </div>
        <DialogFooter className="flex-none items-center border-line border-t px-6 py-3">
          <span className="mr-auto text-[12px] text-fg-3">You can change anything before it is added.</span>
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
          <Button type="button" data-slot="template-add" onClick={add}><PlusIcon data-icon="inline-start" />Add {name || t.role}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
