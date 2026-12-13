/* The tour on screen: the window dimmed but for a rounded cut-out round the
   step's target, and a bubble beside it where Conn's guide says what it is.
   Mounted once, at the top of the shell, in a portal above every dialog.

   Clicks on the dim do nothing. The cut-out lets clicks through to the real
   element only on steps that wait for the person to do something. Enter or
   → goes on, ← goes back, Escape skips the tour. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TeammateBot } from '@/components/teammate-bot';
import { cn } from '@/lib/utils';
import { useSettings } from '../useSettings.js';
import { subscribeTeammates } from '../shell/teammates-store.js';
import { TOURS } from './tours.js';
import {
  backStep, closeTourPicker, findTarget, nextStep, openTourPicker, rectOf, setTourRect, skipTour, startTour,
  stepContext, tourArea, tourFirstRun, tourState, useTour,
} from './tour-store.js';

const PAD = 6;
const GAP = 14;
const EDGE = 12;
const DIM = 'rgb(0 0 0 / 0.6)';
const MOVE = 'transition-[left,top,width,height,transform,opacity] duration-(--dur-base) ease-out motion-reduce:transition-none';

const padded = (r) => ({ x: r.x - PAD, y: r.y - PAD, w: r.w + 2 * PAD, h: r.h + 2 * PAD });

const OPPOSITE = { right: 'left', left: 'right', top: 'bottom', bottom: 'top' };

/* Beside the hole on the side the step asks for, else the opposite side,
   else any side with room; slid along that side to stay on screen. */
function place(hole, { w, h }, want = 'bottom') {
  const vw = innerWidth;
  const vh = innerHeight;
  const clampX = (x) => Math.min(Math.max(x, EDGE), vw - w - EDGE);
  const clampY = (y) => Math.min(Math.max(y, EDGE), vh - h - EDGE);
  if (!hole) return { x: (vw - w) / 2, y: (vh - h) / 2 };
  const cx = hole.x + hole.w / 2;
  const cy = hole.y + hole.h / 2;
  const at = {
    right: { x: hole.x + hole.w + GAP, y: clampY(cy - h / 2), fits: hole.x + hole.w + GAP + w <= vw - EDGE },
    left: { x: hole.x - GAP - w, y: clampY(cy - h / 2), fits: hole.x - GAP - w >= EDGE },
    bottom: { x: clampX(cx - w / 2), y: hole.y + hole.h + GAP, fits: hole.y + hole.h + GAP + h <= vh - EDGE },
    top: { x: clampX(cx - w / 2), y: hole.y - GAP - h, fits: hole.y - GAP - h >= EDGE },
  };
  const order = [want, OPPOSITE[want], ...['bottom', 'right', 'left', 'top'].filter((s) => s !== want && s !== OPPOSITE[want])];
  const side = order.find((s) => at[s].fits);
  // A target with no room beside it (one as big as the window): the bubble
  // sits over its bottom edge.
  return side ? at[side] : { x: clampX(cx - w / 2), y: vh - h - EDGE };
}

function useViewport() {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  return size;
}

function Bubble({ tour, index, hole, bubble }) {
  const step = tour.steps[index];
  const last = index === tour.steps.length - 1;
  const [size, setSize] = useState(null);
  useViewport();

  useLayoutEffect(() => {
    const el = bubble.current;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bubble]);

  // Focus comes into the bubble on every step, so Enter and the arrows work
  // straight away; nothing holds it there.
  useEffect(() => {
    const el = bubble.current;
    (el?.querySelector('[data-tour-primary]') || el)?.focus({ preventScroll: true });
  }, [bubble, tour.id, index]);

  // A step inside a dialog sits beside the dialog rather than over it.
  const beside = step.around && findTarget(step.around);
  const pos = size && place(beside ? padded(rectOf(beside)) : hole, size, step.placement);
  const waits = step.advance !== 'next' && step.advance;
  const cue = last ? `twirl:${tour.id}` : `hop:${tour.id}:${index}`;

  return (
    <div
      ref={bubble}
      role="dialog"
      aria-modal="false"
      aria-label={`${tour.title}, step ${index + 1} of ${tour.steps.length}`}
      tabIndex={-1}
      data-slot="tour-bubble"
      data-tour-id={tour.id}
      data-tour-step={step.id}
      className={cn(
        'pointer-events-auto absolute top-0 left-0 w-[320px] rounded-2xl border border-line bg-sheet p-4 text-foreground shadow-2xl outline-none',
        MOVE,
      )}
      style={{ transform: pos ? `translate(${Math.round(pos.x)}px, ${Math.round(pos.y)}px)` : undefined, opacity: pos ? 1 : 0 }}>
      <div className="flex gap-3">
        <TeammateBot mark="guide" hex="hsl(var(--brand))" size={46} cue={cue} lively className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-[15px] leading-snug">{step.title}</h2>
          <p className="mt-1 text-[13.5px] text-fg-2 leading-relaxed">{step.body}</p>
        </div>
      </div>

      {waits && (
        <div data-slot="tour-hint" className="mt-3 flex items-center gap-2 rounded-lg bg-raised px-3 py-2 text-[12.5px] text-fg-2">
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none" />
          <span className="min-w-0 flex-1">{waits.hint || 'Click it to carry on'}</span>
          {waits.until && (
            <button type="button" data-slot="tour-skip-step" className="shrink-0 cursor-pointer text-fg-3 hover:text-foreground hover:underline" onClick={nextStep}>
              Skip this step
            </button>
          )}
        </div>
      )}

      <div className="mt-3.5 flex items-center gap-1">
        <div aria-hidden className="mr-auto flex items-center gap-1">
          {tour.steps.map((s, i) => (
            <span key={s.id} className={cn('h-1.5 rounded-full transition-all motion-reduce:transition-none', i === index ? 'w-4 bg-brand' : i < index ? 'w-1.5 bg-fg-3' : 'w-1.5 bg-fg-3/35')} />
          ))}
        </div>
        <Button variant="ghost" size="sm" data-slot="tour-skip" className="text-fg-3" onClick={skipTour}>Skip tour</Button>
        {index > 0 && <Button variant="ghost" size="sm" data-slot="tour-back" className="text-fg-2" onClick={backStep}>Back</Button>}
        {!waits && (
          <Button size="sm" data-slot="tour-next" data-tour-primary className="min-w-16" onClick={nextStep}>
            {last ? 'Done' : 'Next'}
          </Button>
        )}
      </div>
    </div>
  );
}

function Spotlight({ tour, index, rect }) {
  const step = tour.steps[index];
  const root = useRef(null);
  const bubble = useRef(null);
  const hole = step.target && rect ? padded(rect) : null;
  // Steps that wait on the person let clicks through the cut-out.
  const through = step.advance !== 'next';

  // A dialog under the tour closes on a press outside it, and the dim and
  // the bubble are outside it. The press stops here; the click still lands.
  useEffect(() => {
    const el = root.current;
    const stop = (e) => e.stopPropagation();
    el.addEventListener('pointerdown', stop);
    el.addEventListener('mousedown', stop);
    return () => { el.removeEventListener('pointerdown', stop); el.removeEventListener('mousedown', stop); };
  }, []);

  const block = (style) => <div className="pointer-events-auto absolute" style={style} />;

  return (
    <div ref={root} data-slot="tour-layer" className="fixed inset-0 z-[200]" style={{ pointerEvents: 'none' }}>
      {hole ? (
        <>
          <div
            aria-hidden
            data-slot="tour-hole"
            className={cn('absolute rounded-xl', MOVE)}
            style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h, boxShadow: `0 0 0 2px hsl(var(--brand)), 0 0 18px 2px hsl(var(--brand) / 0.35), 0 0 0 200vmax ${DIM}` }} />
          {block({ left: 0, top: 0, right: 0, height: Math.max(0, hole.y) })}
          {block({ left: 0, top: hole.y + hole.h, right: 0, bottom: 0 })}
          {block({ left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h })}
          {block({ left: hole.x + hole.w, top: hole.y, right: 0, height: hole.h })}
          {!through && block({ left: hole.x, top: hole.y, width: hole.w, height: hole.h })}
        </>
      ) : (
        <div aria-hidden className="pointer-events-auto absolute inset-0" style={{ background: DIM }} />
      )}
      <Bubble tour={tour} index={index} hole={hole} bubble={bubble} />
    </div>
  );
}

function TourPicker({ open }) {
  const { settings } = useSettings();
  const done = settings?.tours?.done || {};
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) closeTourPicker(); }}>
      <DialogContent data-slot="tour-picker" className="max-w-[440px] sm:max-w-[440px]">
        <DialogHeader className="flex-row items-center gap-3 text-left">
          <TeammateBot mark="guide" hex="hsl(var(--brand))" size={44} lively />
          <div className="flex flex-col gap-1">
            <DialogTitle>Take a tour</DialogTitle>
            <DialogDescription>Conn’s guide walks you through the real app.</DialogDescription>
          </div>
        </DialogHeader>
        <div className="-mx-2 flex flex-col gap-0.5">
          {Object.values(TOURS).map((t) => (
            <button
              key={t.id}
              type="button"
              data-tour-pick={t.id}
              onClick={() => startTour(t.id)}
              className="flex cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none">
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-[14px]">{t.title}</span>
                <span className="block text-[12.5px] text-fg-2">{t.summary}</span>
              </span>
              {done[t.id] && <CheckIcon aria-label="Taken" data-slot="tour-done" className="mt-0.5 size-4 shrink-0 text-working" />}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function TourLayer() {
  const { tour: id, shown: index, rect, picker } = useTour();
  const tour = TOURS[id];
  const step = tour?.steps[index];

  useEffect(() => {
    window.connTours = { picker: openTourPicker, start: startTour, area: tourArea };
    tourFirstRun(window.conn.settings.snapshot());
    const off = window.conn.settings.onChanged((next) => tourFirstRun(next));
    return () => { off?.(); delete window.connTours; };
  }, []);

  // The cut-out follows its target as it moves or resizes.
  useEffect(() => {
    if (!step?.target) return undefined;
    let el = findTarget(step.target);
    let frame = 0;
    const ro = new ResizeObserver(() => schedule());
    const measure = () => {
      frame = 0;
      const now = findTarget(step.target);
      if (now !== el) {
        if (el) ro.unobserve(el);
        el = now;
        if (el) ro.observe(el);
      }
      if (el) setTourRect(rectOf(el));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    if (el) ro.observe(el);
    addEventListener('scroll', schedule, true);
    addEventListener('resize', schedule);
    // A target can move without resizing (a panel opening beside it).
    const poll = setInterval(schedule, 300);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      clearInterval(poll);
      removeEventListener('scroll', schedule, true);
      removeEventListener('resize', schedule);
    };
  }, [step]);

  // Moves on only if the tour is still on the step that asked.
  const onStep = () => tourState().tour === id && tourState().step === index && tourState().shown === index;

  // { on: 'click' }: the click reaches the target, then the tour goes on.
  useEffect(() => {
    if (!step?.target || step.advance?.on !== 'click') return undefined;
    const onClick = (e) => {
      const el = findTarget(step.target);
      if (el?.contains(e.target)) setTimeout(() => { if (onStep()) nextStep(); }, 0);
    };
    addEventListener('click', onClick, true);
    return () => removeEventListener('click', onClick, true);
  }, [step]);

  // { until }: checked when the app changes and every little while.
  useEffect(() => {
    const until = step?.advance?.until;
    if (!until) return undefined;
    const check = () => {
      let ok = false;
      try { ok = until(stepContext()); } catch { ok = false; }
      if (ok && onStep()) nextStep();
    };
    const poll = setInterval(check, 400);
    const offSettings = window.conn.settings.onChanged(check);
    const offTeam = subscribeTeammates(check);
    return () => { clearInterval(poll); offSettings?.(); offTeam(); };
  }, [step]);

  useEffect(() => {
    if (!step) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        skipTour();
        return;
      }
      const t = e.target;
      const inBubble = !!t?.closest?.('[data-slot="tour-bubble"]');
      if (!inBubble && t?.closest?.('input, textarea, select, [contenteditable="true"], .xterm')) return;
      // Enter on Skip tour or Back is that button's; on Next it is Next.
      if (inBubble && e.key === 'Enter' && t.closest('button:not([data-tour-primary])')) return;
      if ((e.key === 'Enter' || e.key === 'ArrowRight') && step.advance === 'next') {
        e.preventDefault();
        e.stopImmediatePropagation();
        nextStep();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopImmediatePropagation();
        backStep();
      }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [step]);

  return (
    <>
      {tour && step && createPortal(<Spotlight tour={tour} index={index} rect={rect} />, document.body)}
      <TourPicker open={picker} />
    </>
  );
}
