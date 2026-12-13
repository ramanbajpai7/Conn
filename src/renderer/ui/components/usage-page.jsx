/* Usage: what Claude and Codex have spent, on a page in the chat's place. A
   big number for the period, split by CLI or by model, then the plan windows,
   the days, models and projects. Overall adds them up; each CLI has its own
   view too. Both are read from their own transcripts, so the page has history
   from the first time it opens. The other CLIs keep no
   history Conn can read, so they are not shown here. Money is API list prices,
   for scale. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { RefreshCwIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Group, PageHead, Seg } from '@/components/page';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ProviderLogo } from '@/components/provider-logo';
import { PROVIDERS } from '@/components/settings-panel';
import { PlanRow } from '@/components/usage-meter';
import { blankUsage, compact, money, shortModel, totals } from '@/lib/usage';
import { cn } from '@/lib/utils';
import { teammatesState } from '../shell/teammates-store.js';

const DAY = 24 * 60 * 60 * 1000;
const COUNTS = ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens', 'costUSD'];

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// The last n calendar days, oldest first, today last.
const lastDays = (n) => Array.from({ length: n }, (_, i) => dayKey(Date.now() - (n - 1 - i) * DAY));

// {model: counts} maps added together.
function merge(...maps) {
  const out = {};
  for (const map of maps) {
    for (const [model, m] of Object.entries(map || {})) {
      const into = (out[model] ||= Object.fromEntries(COUNTS.map((k) => [k, 0])));
      for (const k of COUNTS) into[k] += m[k] || 0;
    }
  }
  return out;
}

// The popover's own arithmetic, so the two never disagree about a model's cost.
const price = (models) => totals({ ...blankUsage(), banked: models });
const tokensOf = (t) => t.input + t.output + t.cacheRead + t.cacheWrite;
const spanOf = (byDay, n) => merge(...lastDays(n).map((d) => byDay?.[d]));

// The series of the stacked bar, in order. Brand first, as the prototype's
// "You" is; Other is always the quiet one.
const SERIES = ['hsl(var(--brand))', 'hsl(var(--info))', '#9d7cf4', 'hsl(var(--working))', 'hsl(var(--needs))'];
const OTHER = 'color-mix(in srgb, hsl(var(--fg-3)) 60%, transparent)';
const MOST = 4;

// The span's parts, biggest first, cut to a few and the rest as Other. Shares
// are of money while there is any, of tokens otherwise.
function partsOf(rows) {
  const priced = rows.map((r) => ({ ...r, t: price(r.models) })).filter((r) => tokensOf(r.t) > 0);
  const byCost = priced.some((r) => r.t.cost > 0);
  const size = (r) => (byCost ? r.t.cost : tokensOf(r.t));
  priced.sort((a, b) => size(b) - size(a));
  const head = priced.slice(0, priced.length > MOST + 1 ? MOST : MOST + 1);
  const rest = priced.slice(head.length);
  const parts = head.map((r, i) => ({ key: r.key, label: r.label, size: size(r), t: r.t, color: SERIES[i] }));
  if (rest.length) {
    const t = price(merge(...rest.map((r) => r.models)));
    parts.push({ key: 'other', label: `${rest.length} more`, size: byCost ? t.cost : tokensOf(t), t, color: OTHER });
  }
  const total = parts.reduce((n, x) => n + x.size, 0);
  return { parts, total, byCost };
}

function Stacked({ title, rows }) {
  const { parts, total, byCost } = partsOf(rows);
  if (!total) return null;
  return (
    <div data-slot="usage-split" className="mt-6">
      <div className="sr-only">{title}</div>
      <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-[6px]" role="img" aria-label={title}>
        {parts.map((x) => (
          <div
            key={x.key}
            className="h-full first:rounded-l-[4px] last:rounded-r-[4px]"
            title={`${typeof x.label === 'string' ? x.label : x.key}: ${byCost ? money(x.t.cost) : `${compact(tokensOf(x.t))} tokens`}`}
            // By share, not raw size: grow factors that add up to less than 1
            // only fill that fraction of the bar, and costs are fractions of a cent.
            style={{ flex: `${x.size / total} 1 0`, background: x.color, minWidth: 3 }} />
        ))}
      </div>
      <div className="mt-3.5 flex flex-wrap gap-x-7 gap-y-2 text-[13px]">
        {parts.map((x) => (
          <span key={x.key} className="flex items-baseline gap-2">
            <span className="size-2.5 shrink-0 translate-y-px self-center rounded-[3px]" style={{ background: x.color }} />
            <span className="flex items-center gap-1.5">{x.label}</span>
            <span className="font-semibold tabular-nums">{byCost ? money(x.t.cost) : compact(tokensOf(x.t))}</span>
            <span className="text-[12px] text-fg-3 tabular-nums">{Math.round((x.size / total) * 100)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

const SPANS = [[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']];
const SPAN_WORD = { 1: 'today', 7: 'in the last 7 days', 30: 'in the last 30 days' };

// The big number for the span, what it is made of, and the split under it.
function Hero({ byDay, span, title, rows }) {
  const t = price(spanOf(byDay, span));
  const tokens = tokensOf(t);
  return (
    <section>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <span data-slot="usage-total" className="font-semibold text-[48px] leading-none tracking-[-0.03em] tabular-nums">
          {t.cost ? money(t.cost) : compact(tokens)}
        </span>
        <span className="pb-1.5 text-[13px] text-fg-3" title="Fresh input and cache writes, output, cache reads">
          {t.cost ? `${SPAN_WORD[span]} · ${compact(tokens)} tokens` : `tokens ${SPAN_WORD[span]}`}
          {' · '}{compact(t.input + t.cacheWrite)} in · {compact(t.output)} out · {compact(t.cacheRead)} cached
          {t.cost > 0 && t.unpriced && ' · plus models with no list price'}
        </span>
      </div>
      <Stacked title={title} rows={rows} />
    </section>
  );
}

// One bar per day. Height is every token the day moved, cache included, since
// that is the one measure every CLI reports; the tooltip carries the money.
function Days({ byDay }) {
  const days = lastDays(30).map((d) => ({ d, t: price(byDay?.[d] || {}) }));
  const max = Math.max(1, ...days.map(({ t }) => tokensOf(t)));
  return (
    <Group label="Tokens per day, last 30 days">
      <div>
        <div className="flex h-32 items-end gap-[3px] px-4 pt-4">
          {days.map(({ d, t }) => (
            <div
              key={d}
              className="flex h-full flex-1 items-end"
              title={`${d}: ${compact(tokensOf(t))} tokens${t.cost ? `, ${money(t.cost)}` : ''}`}>
              <div className="w-full rounded-t-[3px] bg-brand/80" style={{ height: `${(tokensOf(t) / max) * 100}%`, minHeight: tokensOf(t) ? 2 : 0 }} />
            </div>
          ))}
        </div>
        <div className="flex justify-between px-4 pt-1.5 pb-3 text-[11px] text-fg-3">
          <span>{days[0].d}</span>
          <span>today</span>
        </div>
      </div>
    </Group>
  );
}

const Num = ({ children }) => <span className="text-right tabular-nums">{children}</span>;

function Grid({ children, className = '' }) {
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_repeat(5,5.5rem)] items-baseline gap-x-3 px-4 ${className}`}>
      {children}
    </div>
  );
}

// Rows of {label, models}, biggest first, with the five columns the popover uses.
function Table({ title, first, rows, limit }) {
  const priced = rows
    .map((r) => ({ ...r, t: price(r.models) }))
    .filter((r) => tokensOf(r.t) > 0)
    .sort((a, b) => b.t.cost - a.t.cost || tokensOf(b.t) - tokensOf(a.t))
    .slice(0, limit);
  if (!priced.length) return null;
  return (
    <Group label={title} cardClassName="text-[13px]">
      <Grid className="py-2 text-[12px] text-fg-3">
        <span>{first}</span>
        {['Input', 'Cache read', 'Cache write', 'Output', 'Cost'].map((c) => <span key={c} className="text-right">{c}</span>)}
      </Grid>
      {priced.map(({ key, label, hint, t }) => (
        <Grid key={key} className="py-2.5">
          <span className="flex min-w-0 items-center gap-1.5 truncate font-medium" title={hint || label}>{label}</span>
          <Num>{compact(t.input)}</Num>
          <Num>{compact(t.cacheRead)}</Num>
          <Num>{compact(t.cacheWrite)}</Num>
          <Num>{compact(t.output)}</Num>
          <Num>{t.cost ? money(t.cost) : '—'}</Num>
        </Grid>
      ))}
    </Group>
  );
}

const modelRows = (byDay, span) => Object.entries(spanOf(byDay, span))
  .map(([model, m]) => ({ key: model, label: shortModel(model), hint: model, models: { [model]: m } }));

const projectName = (p) => (p === 'unknown' ? 'Unknown folder' : p.split(/[\\/]/).filter(Boolean).pop() || p);

const agoText = (t) => {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

const Plain = ({ children }) => <p className="px-4 py-3.5 text-[13px] text-fg-2">{children}</p>;

function PlanWindows({ label, windows, note, extra }) {
  return (
    <Group label={label} action={note && <span className="shrink-0 text-[12px] text-fg-3">{note}</span>} cardClassName="text-[13px]">
      {windows.map((w) => (
        <div key={w.id} className="px-4 py-3">
          <PlanRow label={w.label} limit={{ utilization: w.usedPercent, resets_at: w.resetsAt }} />
        </div>
      ))}
      {extra && (
        <div className="flex items-baseline gap-2 px-4 py-3">
          <span className="text-fg-2">Extra usage this month</span>
          <span className="ml-auto tabular-nums">{money(extra.used)} of {money(extra.limit)}</span>
        </div>
      )}
    </Group>
  );
}

function Plan({ id, plan }) {
  const label = PROVIDERS[id]?.label || id;
  if (!plan?.windows?.length) {
    return (
      <Group label="Plan">
        <Plain>
          {id === 'claude' || id === 'codex'
            ? `${label} did not report plan limits. It may be signed in with an API key, which is billed per token instead.`
            : `${label} does not report plan limits to Conn.`}
        </Plain>
      </Group>
    );
  }
  const asOf = Math.min(...plan.windows.map((w) => w.asOf || Date.now()));
  return (
    <PlanWindows
      label={`Plan${plan.name ? ` · ${plan.name}` : ''}`}
      windows={plan.windows}
      extra={plan.extra}
      note={Date.now() - asOf > 5 * 60000 ? `as of ${agoText(asOf)}, from the last ${label} session` : null} />
  );
}

const SPAN_LABEL = { 1: 'today', 7: 'last 7 days', 30: 'last 30 days' };

function ProviderTab({ id, p, span }) {
  const label = PROVIDERS[id]?.label || id;
  const projects = Object.entries(p.byProject || {}).map(([project, models]) => ({
    key: project, label: projectName(project), hint: project, models,
  }));
  const empty = !Object.keys(p.byDay || {}).length;
  return (
    <div className="flex flex-col">
      {empty ? (
        <Group label={label}>
          <Plain>
            {p.source === 'transcripts'
              ? `No ${label} requests in the last 30 days.`
              : `Nothing spent in a ${label} chat in Conn yet. ${label} keeps no usage history Conn can read, so only chats run here count.`}
          </Plain>
        </Group>
      ) : (
        <Hero byDay={p.byDay} span={span} title={`${label} by model`} rows={modelRows(p.byDay, span)} />
      )}
      <div className="mt-8 flex flex-col">
        <Plan id={id} plan={p.plan} />
        {!empty && (
          <>
            <Days byDay={p.byDay} />
            <Table title={`Models, ${SPAN_LABEL[span]}`} first="Model" rows={modelRows(p.byDay, span)} />
            {/* Projects are kept for the whole 30 days, not per day. */}
            <Table title="Projects, last 30 days" first="Project" rows={projects} limit={10} />
            <p className="px-0.5 text-[12px] text-fg-3">
              {p.source === 'transcripts'
                ? `Read from ${label}'s own transcripts on this machine, so chats outside Conn count too.`
                : 'Only chats run in Conn count here.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/* By teammate (phase 5b): what each teammate's chats, routine runs and
   messages spent, and of that what its memory reviews spent, each review
   line under its teammate. From Conn's own daily rollup, so it covers every
   agent, priced or not. */
function ByTeammate({ span }) {
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    let live = true;
    window.conn.recall?.usage(span).then((u) => { if (live) setUsage(u || {}); }).catch(() => { if (live) setUsage({}); });
    return () => { live = false; };
  }, [span]);
  const mates = teammatesState().list || [];
  const rows = mates
    .map((m) => ({ m, u: usage?.[m.id] }))
    .filter((r) => r.u && ((r.u.tokens || 0) + (r.u.reviewTokens || 0)) > 0)
    .sort((a, b) => ((b.u.cost || 0) + (b.u.reviewCost || 0)) - ((a.u.cost || 0) + (a.u.reviewCost || 0)) || (b.u.tokens - a.u.tokens));
  if (!rows.length) return null;
  const line = (cls) => `grid grid-cols-[minmax(0,1fr)_repeat(2,7rem)] items-baseline gap-x-3 px-4 ${cls}`;
  return (
    <Group label={`By teammate, ${SPAN_LABEL[span]}`} cardClassName="text-[13px]">
      <div data-slot="usage-by-teammate">
        <div className={line('py-2 text-[12px] text-fg-3')}>
          <span>Teammate</span>
          <span className="text-right">Tokens</span>
          <span className="text-right">Cost</span>
        </div>
        {rows.map(({ m, u }) => (
          <div key={m.id} data-teammate={m.id}>
            <div className={line('py-2.5')}>
              <span className="truncate font-medium">{m.name}</span>
              <Num>{compact((u.tokens || 0) + (u.reviewTokens || 0))}</Num>
              <Num>{u.priced ? money((u.cost || 0) + (u.reviewCost || 0)) : '—'}</Num>
            </div>
            {(u.reviewTokens || 0) > 0 && (
              <div data-slot="usage-teammate-reviews" className={line('pb-2.5 text-fg-3')}>
                <span className="truncate pl-3">of which reviews</span>
                <Num>{compact(u.reviewTokens)}</Num>
                <Num>{u.priced ? money(u.reviewCost || 0) : '—'}</Num>
              </div>
            )}
          </div>
        ))}
      </div>
    </Group>
  );
}

function OverallTab({ ids, data, span }) {
  const all = {};
  for (const id of ids) {
    for (const [day, models] of Object.entries(data[id]?.byDay || {})) all[day] = merge(all[day], models);
  }
  const perProvider = ids.map((id) => ({
    key: id,
    label: <><ProviderLogo id={id} className="size-3.5" />{PROVIDERS[id]?.label || id}</>,
    hint: PROVIDERS[id]?.label || id,
    models: spanOf(data[id]?.byDay, span),
  }));
  // By CLI while more than one spent anything in the span, by model otherwise:
  // a bar of one colour says nothing.
  const spending = perProvider.filter((r) => tokensOf(price(r.models)) > 0);
  const split = spending.length > 1 ? perProvider : modelRows(all, span);
  const windows = ids.flatMap((id) => (data[id]?.plan?.windows || []).map((w) => ({ ...w, id: `${id}:${w.id}`, label: `${PROVIDERS[id]?.label || id}, ${w.label}` })));
  return (
    <div className="flex flex-col">
      <Hero byDay={all} span={span} title={spending.length > 1 ? 'By CLI' : 'By model'} rows={split} />
      <div className="mt-8 flex flex-col">
        {windows.length > 0 && <PlanWindows label="Plan windows" windows={windows} />}
        <Days byDay={all} />
        <Table title={`By CLI, ${SPAN_LABEL[span]}`} first="CLI" rows={perProvider} />
        <Table title={`Top models, ${SPAN_LABEL[span]}`} first="Model" rows={modelRows(all, span)} limit={10} />
        <ByTeammate span={span} />
      </div>
    </div>
  );
}

/* Usage: what Claude and Codex have spent, on a page in the chat's place. */
// Usage opens as a modal over whatever is up, from a plan meter in the rail
// (on that CLI's tab) or the Usage icon. Read when it opens, and passed on
// to one already open.
let askedTab = null;
let usageOpen = false;
const listeners = new Set();
const tell = () => listeners.forEach((fn) => fn());
export function openUsage(id) {
  askedTab = id || null;
  usageOpen = true;
  window.dispatchEvent(new CustomEvent('conn:usage-tab', { detail: askedTab }));
  tell();
}
export function closeUsage() { usageOpen = false; tell(); }
export const usageTab = () => (usageOpen ? askedTab || 'overall' : null);
// The tab showing while Usage is open, else null.
export function useUsageOpen() {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, usageTab);
}

export function UsageDialog({ providers }) {
  const open = !!useUsageOpen();
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) closeUsage(); }}>
      <DialogContent data-slot="usage-dialog" className="flex max-h-[86vh] flex-col gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[920px]">
        <DialogTitle className="sr-only">Usage</DialogTitle>
        {open && <UsageBody providers={providers} />}
      </DialogContent>
    </Dialog>
  );
}

function UsageBody({ providers }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [tab, pickTab] = useState(() => askedTab || 'overall');
  const setTab = useCallback((id) => { askedTab = id === 'overall' ? null : id; pickTab(id); tell(); }, []);
  useEffect(() => {
    const on = (e) => pickTab(e.detail || 'overall');
    window.addEventListener('conn:usage-tab', on);
    return () => window.removeEventListener('conn:usage-tab', on);
  }, []);
  const [span, setSpan] = useState(30);

  const load = useCallback(() => {
    setLoading(true);
    window.conn.agent.allUsage()
      .then((r) => setData(r?.providers || {}))
      .catch(() => setData({}))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  // Claude and Codex only. Cursor, Grok and OpenCode keep no usage history
  // Conn can read, so a tab for them is empty. A CLI removed since still
  // shows when it has spend on record.
  const ids = useMemo(() => {
    const installed = new Set((providers || []).filter((p) => p.installed).map((p) => p.id));
    return ['claude', 'codex'].filter((id) => installed.has(id) || Object.keys(data?.[id]?.byDay || {}).length);
  }, [providers, data]);
  const shown = tab === 'overall' || ids.includes(tab) ? tab : 'overall';

  return (
    <div data-slot="usage-page" className="flex min-h-0 flex-1 flex-col text-foreground">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="w-full px-7 pt-5 pb-8">
          <PageHead title="Usage" description="What your agents spent, read from each CLI's own history on this machine.">
            <Seg label="Period" value={span} onChange={setSpan} options={SPANS} />
            <Button variant="ghost" size="icon-sm" title="Read again" aria-label="Read again" onClick={load} disabled={loading}>
              <RefreshCwIcon className={cn(loading && 'animate-spin')} />
            </Button>
          </PageHead>

          {ids.length > 0 && (
            <Seg
              label="Agent"
              value={shown}
              onChange={setTab}
              options={[
                ['overall', 'Overall'],
                ...ids.map((id) => [id, <><ProviderLogo id={id} className="size-3.5" />{PROVIDERS[id]?.label || id}</>]),
              ]} />
          )}

          <div className="mt-6">
            {!data ? (
              <p className="text-[13px] text-fg-3">Reading usage from each CLI's history…</p>
            ) : shown === 'overall' ? (
              <OverallTab ids={ids} data={data} span={span} />
            ) : (
              <ProviderTab id={shown} p={data[shown] || { byDay: {}, byProject: {}, plan: null, source: 'conn' }} span={span} />
            )}
          </div>

          <p className="mt-4 px-0.5 text-[12px] text-fg-3 leading-relaxed">
            Money is API list prices, for scale. A subscription bills against its plan windows instead. Models with no known list price show tokens only.
          </p>
        </div>
      </div>
    </div>
  );
}
