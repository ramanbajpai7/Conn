/* One icon per signed-in plan in the left rail, above the Marketplace: the
   CLI's mark inside a ring for its weekly window, and inside that a second
   ring for its five-hour window when the plan has one. Main pushes every
   change (a turn ending, the account saying its limits moved, a read every
   two minutes), so the rings move while you watch. A click opens Usage on
   that CLI. */
import { useEffect, useState } from 'react';
import { ProviderLogo } from '@/components/provider-logo';
import { cn } from '@/lib/utils';

const LABEL = { claude: 'Claude', codex: 'Codex' };

// Claude names its windows five_hour and seven_day; Codex says primary and
// secondary and labels them by length.
export const isSession = (w) => w.id === 'five_hour' || (w.id === 'primary' && /hour/i.test(w.label));
const isWeekly = (w) => w.id === 'seven_day' || (w.id === 'secondary' && /week|day/i.test(w.label)) || (w.id === 'primary' && /week/i.test(w.label));

// A window whose reset has passed has nothing spent in it yet.
export const used = (w) => {
  if (!w) return null;
  if (w.resetsAt && Date.parse(w.resetsAt) <= Date.now()) return 0;
  return Math.max(0, Math.min(100, Number(w.usedPercent) || 0));
};

const resetText = (iso) => {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime()) || at <= Date.now()) return '';
  const today = at.toDateString() === new Date().toDateString();
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `, resets ${today ? time : `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`}`;
};

const tone = (pct) => (pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-needs' : 'text-fg-2');

export function metersOf(plan) {
  const windows = plan?.windows || [];
  const session = windows.find(isSession) || null;
  const weekly = windows.find(isWeekly) || null;
  return { session, weekly };
}

function Ring({ r, pct, className }) {
  const c = 2 * Math.PI * r;
  return (
    <>
      <circle cx="18" cy="18" r={r} fill="none" strokeWidth="2.5" className="stroke-line" />
      <circle
        cx="18"
        cy="18"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={`${(c * pct) / 100} ${c}`}
        transform="rotate(-90 18 18)"
        className={cn('transition-[stroke-dasharray] duration-500', className)} />
    </>
  );
}

function PlanMeter({ id, plan, active }) {
  const { session, weekly } = metersOf(plan);
  const outer = weekly || session;
  const inner = weekly && session ? session : null;
  if (!outer) return null;
  const outerPct = used(outer);
  const innerPct = inner ? used(inner) : null;
  const name = `${LABEL[id] || id}${plan.name ? ` ${plan.name[0].toUpperCase()}${plan.name.slice(1)}` : ''}`;
  const line = (w) => `${isSession(w) ? '5-hour session' : 'Weekly'} ${Math.round(used(w))}%${resetText(w.resetsAt)}`;
  const title = [name, ...[session, weekly].filter(Boolean).map(line)].join('\n');
  return (
    <button
      type="button"
      title={title}
      aria-label={`${LABEL[id] || id} plan usage`}
      aria-current={active ? 'page' : undefined}
      data-active={active || undefined}
      data-slot="plan-meter"
      data-plan={id}
      data-rings={inner ? 2 : 1}
      data-weekly={weekly ? Math.round(used(weekly)) : undefined}
      data-session={session ? Math.round(used(session)) : undefined}
      onClick={() => window.connChat?.usage?.(id)}
      className="relative grid size-[36px] cursor-pointer place-items-center rounded-[10px] text-fg-2 hover:bg-hover hover:text-foreground data-[active]:bg-hover">
      <svg viewBox="0 0 36 36" aria-hidden="true" className="absolute inset-0 size-[36px]">
        <Ring r={15.5} pct={outerPct} className={tone(outerPct)} />
        {inner && <Ring r={11.5} pct={innerPct} className={tone(innerPct)} />}
      </svg>
      <ProviderLogo id={id} className={inner ? 'size-[12px]' : 'size-[15px]'} />
    </button>
  );
}

export function usePlans() {
  const [plans, setPlans] = useState({});
  const [, tick] = useState(0);
  useEffect(() => {
    const api = window.conn?.agent;
    if (!api?.plans) return undefined;
    let live = true;
    api.plans().then((p) => { if (live && p) setPlans(p); }).catch(() => {});
    const off = api.onPlans?.((p) => setPlans(p || {}));
    // A window resetting while nothing is pushed still empties its ring.
    const timer = setInterval(() => tick((n) => n + 1), 30000);
    return () => { live = false; off?.(); clearInterval(timer); };
  }, []);
  return plans;
}

export function PlanMeters({ plans, active }) {
  return Object.entries(plans).map(([id, plan]) => <PlanMeter key={id} id={id} plan={plan} active={active === id} />);
}
