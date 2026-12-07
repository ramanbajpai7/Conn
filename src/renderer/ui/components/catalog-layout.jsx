/* The pieces every Customize marketplace tab is built from: the page's title
   with the tab's controls under it, and one bordered card of rows with a
   hairline between them. */
import { SearchIcon } from 'lucide-react';

import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { PageHead } from '@/components/page';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

export function TabHeader({ title, subtitle, children }) {
  return (
    <div className="flex flex-none flex-col gap-4 pb-5">
      {/* The same head as every other page, so the title sits where theirs do. */}
      <PageHead title={title} description={subtitle} className="pb-0" />
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Pills({ value, onChange, options }) {
  return (
    <ToggleGroup type="single" size="sm" spacing={1} className="flex-wrap" aria-label="Filter catalog" value={value} onValueChange={(v) => v && onChange(v)}>
      {options.map(([id, label, count]) => (
        <ToggleGroupItem key={id} value={id} className="h-7 gap-1.5 rounded-full px-3 text-xs">
          {label}
          {count != null && <span className="text-muted-foreground tabular-nums">{count}</span>}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function SearchBox({ value, onChange, placeholder, className, ...rest }) {
  return (
    <InputGroup className={cn("ml-auto h-8 w-64 min-w-0", className)} {...rest}>
      <InputGroupAddon><SearchIcon /></InputGroupAddon>
      <InputGroupInput value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </InputGroup>
  );
}

export function RowList({ className, children }) {
  return <div className={cn('divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-sheet', className)}>{children}</div>;
}

export function Empty({ children }) {
  return <p className="px-1 py-10 text-center text-[13px] text-fg-3">{children}</p>;
}

export const ROW = 'group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-hover';

export const matches = (query, ...fields) => {
  const q = query.trim().toLowerCase();
  return !q || fields.some((f) => (f || '').toLowerCase().includes(q));
};
