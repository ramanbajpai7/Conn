/* The template gallery (audit item 14, specs/08-onboarding.md step 5): one
   tile per template, each with its bot, its role and a line on what it does,
   and Blank last. First-run setup and New teammate both open on it.
   `compact` folds it to one row of small chips once a pick has filled the
   form below, so the form and the face above it stay in view. */
import { ArrowRightIcon, PlusIcon } from 'lucide-react';

import { TeammateBot } from '@/components/teammate-bot';
import { TabHeader } from '@/components/catalog-layout';
import { openEditor } from '../shell/teammates-store';
import { cn } from '@/lib/utils';
import { TEMPLATES } from '../../../shared/teammate-templates.js';
import { hexOf } from '../../../shared/teammate.js';

export function TemplateGallery({ picked = null, onPick, compact = false, className }) {
  if (compact) {
    return (
      <div role="radiogroup" aria-label="Start from" data-slot="template-gallery" data-compact="" className={cn('flex flex-wrap gap-1.5', className)}>
        {TEMPLATES.map((t) => {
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
      {TEMPLATES.map((t) => {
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

export function MarketplaceTemplates() {
  return (
    <>
      <TabHeader title="Teammate templates" subtitle="Start with a role, a face, and instructions you can edit." />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-3 @[500px]/catalog:grid-cols-2 @[860px]/catalog:grid-cols-3">
          {TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              data-marketplace-template={template.id}
              onClick={() => openEditor(null, { template })}
              className="group flex min-w-0 flex-col items-start gap-3 rounded-2xl border border-line bg-list p-4 text-left hover:border-line-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
              {template.mark ? (
                <TeammateBot mark={template.mark} hex={hexOf(template.color)} size={65} lively={false} />
              ) : (
                <span className="grid size-[65px] place-items-center rounded-2xl border border-dashed border-line-strong text-fg-3">
                  <PlusIcon className="size-5" />
                </span>
              )}
              <span className="flex flex-1 flex-col gap-1">
                <span className="text-base font-semibold">{template.role || 'Blank teammate'}</span>
                <span className="text-[13px] text-fg-2">{template.pitch}</span>
              </span>
              <span className="flex items-center gap-2 text-xs font-medium text-fg-2 group-hover:text-fg">
                {template.id === 'blank' ? 'Start from scratch' : 'Use template'}
                <ArrowRightIcon aria-hidden="true" className="size-3.5" />
              </span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
