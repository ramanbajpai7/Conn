/* What the pages are built from: Customize, Home and the Board in the sheet,
   and Settings, Usage, Pipelines and Schedule in their modals. A strip along the top that drags the window and leaves
   the window buttons their corner, a title with one line under it and the
   page's own buttons at the right, and groups of rows in bordered cards. */
import { ArrowLeftIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/* One column for every page, so Board, Pipelines, Schedule, Usage and
   Customize put their titles and actions on the same lines: 32px in from the
   page's left edge and left-aligned, not centred, which put each page's title
   at its own x (its own max width centred in its own room). Settings is
   narrower, rows of text and a control, but starts at the same gutter. */
export const PAGE_COLUMN = 'w-full max-w-[1280px] px-8';
export const SETTINGS_COLUMN = 'w-full max-w-[760px] px-8';

// The window buttons float over the sheet's top right, so a page starts below
// them.
export const PageTop = () => <div data-drag data-head-right className="h-[44px] flex-none" />;

export function PageHead({ title, description, children, className }) {
  return (
    <div className={cn('flex items-end gap-4 pb-6', className)}>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-semibold text-[22px] tracking-[-0.015em]">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-fg-3">{description}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

// A small label over a card of rows, hairlines between them.
export function Group({ label, note, action, children, className, cardClassName }) {
  return (
    <section className={cn('mb-7', className)}>
      {(label || action) && (
        <div className="mb-2 flex items-center gap-2 px-0.5">
          <h3 className="min-w-0 flex-1 truncate font-medium text-[12px] text-fg-3">{label}</h3>
          {action}
        </div>
      )}
      {note && <p className="-mt-1 mb-2 px-0.5 text-[12px] text-fg-3 leading-relaxed">{note}</p>}
      {children && (
        <div className={cn('divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-sheet', cardClassName)}>
          {children}
        </div>
      )}
    </section>
  );
}

// The left column of Settings and Customize, on the list's colour.
export function PageNav({ title, onBack, children }) {
  return (
    <nav className="flex w-[232px] shrink-0 flex-col overflow-y-auto border-line border-r bg-list px-2.5 pb-3">
      {/* Settings is a modal, closed with its X, so it has no way back. */}
      {onBack ? (
        <div data-drag className="flex h-[44px] flex-none items-center gap-1 px-0.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            title="Back to the chat"
            className="h-7 gap-1.5 px-2 font-normal text-fg-2 hover:text-foreground">
            <ArrowLeftIcon />
            Back
          </Button>
        </div>
      ) : <div className="h-4 flex-none" />}
      <h2 className="px-2.5 pt-1 pb-2 font-semibold text-[15px]">{title}</h2>
      {children}
    </nav>
  );
}

export const NavLabel = ({ children }) => (
  <div className="px-2.5 pt-3.5 pb-1.5 font-medium text-[11.5px] text-fg-3">{children}</div>
);

export function NavItem({ on, icon: Icon, label, note, onClick }) {
  return (
    <button
      type="button"
      aria-current={on ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-[32px] w-full flex-none items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] text-fg-2 transition-colors hover:bg-hover hover:text-foreground',
        '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        on && 'bg-hover font-medium text-foreground [&_svg]:text-foreground',
      )}>
      <Icon />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note}
    </button>
  );
}

// A pill toggle of a few choices, the page headers' period and tab pickers.
export function Seg({ value, onChange, options, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-0.5 rounded-full border border-line bg-raised p-0.5">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={cn(
            'inline-flex h-[26px] items-center gap-1.5 rounded-full px-3 font-medium text-[12.5px] text-fg-3 transition-colors hover:text-foreground [&_svg]:size-3.5',
            value === id && 'bg-sheet text-foreground shadow-[0_1px_2px_rgba(0,0,0,.2),inset_0_0_0_1px_hsl(var(--line))]',
          )}>
          {text}
        </button>
      ))}
    </div>
  );
}
