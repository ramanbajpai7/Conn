import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { compact, money, resetsIn, shortModel } from '@/lib/usage';
import { meterReading } from '../../../shared/context-policy.js';

// The window fills up long before anything is wrong, so the meter stays grey
// through the range where the number is only interesting, and changes colour
// only where it starts to mean something.
const toneOf = (pct) => (pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-needs' : 'text-muted-foreground');

// One shade per category, darkest first, so the bar reads as a single object
// rather than a pie chart. Anything past the last step shares the faintest one.
const SHADES = [0.85, 0.66, 0.52, 0.40, 0.30, 0.22, 0.16];
const shade = (i) => `hsl(var(--foreground) / ${SHADES[Math.min(i, SHADES.length - 1)]})`;

// Biggest first, so the darkest band is the one filling the window and the bar
// and the list below it agree about which category that is.
const spend = (detail) => (detail?.categories || [])
  .filter((c) => c.tokens > 0 && !c.isDeferred && !/free/i.test(c.name))
  .sort((a, b) => b.tokens - a.tokens);

function Ring({ pct }) {
  const r = 5.25;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 14 14" className="-rotate-90 size-3.5 shrink-0" aria-hidden="true">
      <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="1.75" className="opacity-20" />
      <circle
        cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, pct / 100))} />
    </svg>
  );
}

export function Row({ label, value, note, swatch, dim }) {
  return (
    <div className="flex items-baseline gap-2">
      {swatch && <span className="size-2 shrink-0 translate-y-px rounded-[2px]" style={{ background: swatch }} />}
      <span className={cn('min-w-0 truncate', dim && 'text-muted-foreground')}>{label}</span>
      <span className="ml-auto shrink-0 font-mono tabular-nums">{value}</span>
      {note && <span className="w-14 shrink-0 text-right text-muted-foreground">{note}</span>}
    </div>
  );
}

function Meter({ pct, className }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn('h-full rounded-full transition-[width] duration-500', className || 'bg-foreground/70')}
        style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  );
}

// The window, drawn as what is in it when the CLI will say, and as one bar when
// it will not. `categories` come straight from /context, minus the row for the
// space still free: that is the track showing through.
function ContextBar({ pct, detail, measure = 0 }) {
  const rows = spend(detail);
  const max = measure || detail?.rawMaxTokens || 0;
  if (!rows.length || !max) return <Meter pct={pct} />;
  return (
    <div className="flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-muted">
      {rows.map((c, i) => (
        <div key={c.name} style={{ width: `${(c.tokens / max) * 100}%`, background: shade(i) }} />
      ))}
    </div>
  );
}

export function PlanRow({ label, limit }) {
  const pct = Math.round(limit?.utilization ?? 0);
  const left = resetsIn(limit?.resets_at);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <span className="text-muted-foreground">{label}</span>
        <span className="ml-auto font-mono tabular-nums">{pct}%</span>
        {left && <span className="min-w-14 shrink-0 whitespace-nowrap text-right text-muted-foreground">{left} left</span>}
      </div>
      <Meter pct={pct} className={pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-needs' : 'bg-foreground/70'} />
    </div>
  );
}

/* What Conn does about this chat's size (phase 5b, sections 1.3 and 8), for a
   teammate's chat: main's answer to session:state, asked again after every
   turn and whenever main says it changed. */
function useSessionSize(chat, turns) {
  const [size, setSize] = useState(null);
  useEffect(() => {
    if (!chat || !window.conn?.session) { setSize(null); return undefined; }
    let live = true;
    const ask = () => window.conn.session.state(chat).then((s) => { if (live) setSize(s); }).catch(() => {});
    ask();
    const offs = [
      window.conn.session.onState?.((s) => { if (live && s?.chat === chat) setSize(s); }),
      window.conn.session.onShrunk?.((s) => { if (s?.chat === chat) ask(); }),
    ];
    return () => { live = false; offs.forEach((off) => { try { off?.(); } catch {} }); };
  }, [chat, turns]);
  return [size?.teammate ? size : null, setSize];
}

const LAST = { compact: 'Compacted', fresh: 'Fresh session', idle: 'Fresh session after an idle break' };

// The Session size block: the threshold and what it is measured against, the
// last shrink, and the three things the person can do about it.
function SessionSize({ chat, size, onChange }) {
  const [busy, setBusy] = useState(false);
  const act = (fn) => async () => {
    setBusy(true);
    try { onChange(await fn()); } finally { setBusy(false); }
  };
  const last = size.lastShrink;
  return (
    <div data-slot="session-size" className="flex flex-col gap-2 border-t pt-3">
      <div className="flex items-baseline gap-2">
        <span className="font-medium">Session size</span>
        {size.next?.sentence && <span className="ml-auto truncate text-muted-foreground">{size.next.sentence}</span>}
      </div>
      <Row label={size.how === 'fresh' ? 'Fresh session at' : size.how === 'off' ? 'Left to the agent' : 'Shrinks at'} value={size.how === 'off' ? '—' : `${size.threshold}%`} />
      {size.measure > 0 && (
        <Row label={size.effective ? 'Measured against the CLI\'s own compaction point' : 'Measured against the window'} value={compact(size.measure)} dim />
      )}
      {last && (
        <Row
          label={`${LAST[last.kind] || 'Shrunk'}${last.ok === false ? ', failed' : ''}`}
          value={last.before ? `${compact(last.before)} → ${compact(last.after || 0)}` : '—'}
          dim />
      )}
      <div className="flex flex-wrap gap-1.5">
        {size.canCompact && (
          <Button variant="outline" size="xs" disabled={busy || size.compacting} onClick={act(() => window.conn.session.compact(chat).then(() => window.conn.session.state(chat)))}>
            {size.compacting ? 'Compacting…' : 'Compact now'}
          </Button>
        )}
        <Button variant="outline" size="xs" disabled={busy || !!size.armed} onClick={act(() => window.conn.session.fresh(chat).then(() => window.conn.session.state(chat)))}>
          {size.armed ? 'Fresh session at next message' : 'Fresh session now'}
        </Button>
      </div>
      <label className="flex items-center gap-2">
        <Switch
          size="sm"
          data-slot="session-manage"
          checked={size.manage}
          onCheckedChange={(on) => window.conn.session.manage(chat, on).then(onChange).catch(() => {})} />
        <span>Let Conn manage this chat's size</span>
      </label>
    </div>
  );
}

// Sits in the composer footer. The running numbers come from the message stream
// and are always current; the breakdown behind them is asked for only when
// somebody opens this, because it costs a round trip to the running session.
export function UsageMeter({ usage, chat }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [plan, setPlan] = useState(null);
  const [asked, setAsked] = useState(false);
  const [why, setWhy] = useState(null);
  const [size, setSize] = useSessionSize(chat, usage.turns);
  const next = size ? size.next?.sentence : '';

  // A chat that has been parked has no session to answer, and a turn in flight
  // holds the request until it ends. Asking again on every finished turn is what
  // makes the panel fill in by itself rather than sitting on "reading" forever,
  // and the last good answer stays up meanwhile: a section that vanishes reads
  // as a bug, and a slightly stale one is still true of what it was read from.
  useEffect(() => {
    if (!open || !chat) return undefined;
    let live = true;
    window.conn.agent.usage(chat).then((r) => {
      if (!live) return;
      if (r?.context?.categories) setDetail(r.context);
      if (r?.plan && !r.plan.error) setPlan(r.plan);
      setWhy(r?.context?.error || null);
      setAsked(true);
    }).catch((e) => { if (live) { setWhy(e?.message || String(e)); setAsked(true); } });
    return () => { live = false; };
  }, [open, chat, usage.turns]);

  // Nothing has been spent yet, and a meter reading zero is just noise.
  if (!usage.any) return null;

  // A chat whose size Conn manages reads in percent of what the threshold is
  // measured against (the CLI's own compaction point, near 400k on a 1M
  // model), so "compacts at 70%" means 70% of the number beside it. Any
  // other chat reads against its window, the CLI's own number first.
  const { pct, used, max, window: full } = meterReading({ usage, detail, size });
  const deferred = (detail?.categories || []).filter((c) => c.isDeferred && c.tokens > 0);
  const limits = plan?.rate_limits;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          title="What this chat has used"
          // Same weight as the folder and branch beside it: no border, so it
          // only stands out once its colour says the window is filling.
          className={cn('h-6 gap-1.5 px-1.5 font-normal text-[11px]', toneOf(pct))}>
          <Ring pct={pct} />
          <span className="font-mono tabular-nums">{pct}%</span>
          {!usage.unpriced && (
            <>
              <span className="opacity-40">·</span>
              <span className="font-mono tabular-nums">{money(usage.cost)}</span>
            </>
          )}
          {next && (
            <>
              <span className="opacity-40">·</span>
              <span data-slot="meter-next" className="text-muted-foreground">{next}</span>
            </>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent align="start" side="top" className="flex flex-col w-[330px] gap-3.5 p-3.5 text-xs">
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline gap-2">
            <span className="font-medium">Context</span>
            <span className={cn('ml-auto font-mono tabular-nums', toneOf(pct))}>{pct}%</span>
          </div>
          <ContextBar pct={pct} detail={detail} measure={full ? max : 0} />
          <div className="flex items-baseline gap-2 text-muted-foreground">
            <span className="font-mono tabular-nums">{compact(used)} of {compact(max)}{full ? ` · window ${compact(full)}` : ''}</span>
            {usage.model && <span className="ml-auto truncate">{shortModel(usage.model)}</span>}
          </div>
        </div>

        {size && <SessionSize chat={chat} size={size} onChange={(s) => s?.chat === chat && setSize(s)} />}

        {!detail && (
          <p className="text-muted-foreground">
            {!asked ? 'Reading the breakdown…'
              : why ? `No breakdown: ${why}`
              : 'The breakdown arrives once this chat is idle.'}
          </p>
        )}

        {!!detail?.categories?.length && (
          <div className="flex flex-col gap-1">
            {spend(detail).map((c, i) => (
              <Row key={c.name} label={c.name} value={compact(c.tokens)} swatch={shade(i)} />
            ))}
            <Row label="Free" value={compact(Math.max(0, max - used))} swatch="hsl(var(--muted))" dim />
            {deferred.length > 0 && (
              <p className="pt-1 text-muted-foreground">
                {deferred.length} deferred tool {deferred.length === 1 ? 'schema' : 'schemas'} sit outside the window until searched for.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1 border-t pt-3">
          <div className="mb-1.5 font-medium">This chat</div>
          <Row label="Fresh input" value={compact(usage.input)} />
          <Row label="Cache read" value={compact(usage.cacheRead)} note="90% off" />
          <Row label="Cache write" value={compact(usage.cacheWrite)} note="+25%" />
          <Row label="Output" value={compact(usage.output)} />
          <div className="flex items-baseline gap-2 border-t pt-1.5">
            <span className="font-medium">{usage.reported ? 'Reported cost' : 'At API rates'}</span>
            <span className="ml-auto font-mono tabular-nums">
              {usage.unpriced ? '—' : money(usage.cost)}
            </span>
            <span className="w-14 shrink-0 text-right text-muted-foreground">
              {usage.turns} {usage.turns === 1 ? 'turn' : 'turns'}
            </span>
          </div>
          {usage.rows.length > 1 && (
            <div className="flex flex-col gap-1 pt-1.5">
              {usage.rows.map((r) => (
                <Row
                  key={r.model}
                  label={shortModel(r.model)}
                  value={r.cost ? money(r.cost) : '—'}
                  note={compact(r.tokens)}
                  dim />
              ))}
            </div>
          )}
        </div>

        {limits && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <div className="font-medium">
              Plan{plan?.subscription_type ? ` · ${plan.subscription_type}` : ''}
            </div>
            {limits.five_hour && <PlanRow label="5 hours" limit={limits.five_hour} />}
            {limits.seven_day && <PlanRow label="7 days" limit={limits.seven_day} />}
            {limits.seven_day_opus && <PlanRow label="7 days, Opus" limit={limits.seven_day_opus} />}
          </div>
        )}

        <Button
          variant="ghost"
          size="xs"
          className="-mx-1.5 -mb-1 justify-start px-1.5 font-normal text-muted-foreground"
          onClick={() => { setOpen(false); window.connChat?.usage?.(); }}>
          Usage across every chat and agent
        </Button>

        <p className="border-t pt-3 text-muted-foreground leading-relaxed">
          {usage.reported
            ? usage.unpriced
              ? 'This agent reported no cost in dollars, so the money is left blank rather than guessed at.'
              : 'The dollar figure is what this agent reported for the session.'
            : usage.unpriced
              ? 'No list price is known for this model, so the tokens are counted and the money is left blank rather than guessed at.'
              : plan?.rate_limits_available === false || !limits
                ? 'A subscription is not billed per token. The figure is what these tokens would cost at API list prices.'
                : 'The dollar figure is API list prices, for scale. Your plan bills against the windows above instead.'}
          {usage.estimated && ' Priced here, not by the CLI.'}
        </p>
      </PopoverContent>
    </Popover>
  );
}
