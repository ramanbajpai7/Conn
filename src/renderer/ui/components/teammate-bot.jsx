/* A teammate as a little bot: a body in its colour, shaped by its mark (the
   twelve marks are twelve bodies), two eyes that look about, a pair of feet
   and an antenna. Conn's own drawing.

   It is always drawn whole, feet and antenna included, at every size.
   `lively` faces (the Profile, an empty chat, Home's cards, the editor,
   onboarding) live a little: every few seconds, while the window is in
   front, they pick a move (blink, glance, look both ways, hop, walk off a
   step and back, wiggle, twirl) and hop when pointed at. Small faces (the
   list, the chat's header, chat rows) hold still at rest, so a column of
   them never fidgets. What it is doing sets its pose at every size: while it
   works it sits at a little laptop and types, hands tapping, eyes reading the
   screen, feet going and antenna pulsing, which is the whole working signal
   (no ring round it);
   eyes up and a hop now and then while it waits on you; a droop when its
   last run failed. Someone who asked the system for less motion gets a
   still bot.

   The moves are CSS (index.css, .tm-bot): this only says which one is on, in
   data-move, and clears it when the move is done. */
import { useCallback, useEffect, useId, useRef } from 'react';

import { cn } from '@/lib/utils';

// The scalloped body, worked out once: bumps round a circle.
function scallop(cx, cy, r, bump, n) {
  const at = (a, rr) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)].map((v) => v.toFixed(2)).join(' ');
  const step = (Math.PI * 2) / n;
  let d = `M${at(-Math.PI / 2, r)}`;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * step;
    d += `Q${at(a + step / 2, r + bump)} ${at(a + step, r)}`;
  }
  return `${d}Z`;
}

/* Bodies in a 64 by 64 frame, face centred near (32, 32). `top` is where the
   antenna leaves the body; `rot` leans the whole body. */
const BODIES = {
  ring: { d: 'M32 7a26.5 26.5 0 1 1 0 53a26.5 26.5 0 1 1 0-53Z', top: 7 },
  halfdisc: { d: 'M6 38C6 20 17 8 32 8s26 12 26 30v12c0 7-4 10-11 10H17c-7 0-11-3-11-10Z', top: 8 },
  bars: { d: 'M13 26c0-12 8-20 19-20s19 8 19 20v14c0 12-8 20-19 20s-19-8-19-20Z', top: 6 },
  dots: { d: 'M7 30C7 12 14 6 32 6s25 6 25 24v6c0 18-7 24-25 24S7 54 7 36Z', top: 6 },
  wave: { d: 'M11 22C15 8 42 4 52 16c8 10 5 20 4 30-1 10-10 16-24 15C16 60 6 50 8 38c1-6 1-11 3-16Z', top: 9 },
  chevron: { d: 'M5 27C5 13 17 7 32 7s27 6 27 20c0 17-12 33-27 33S5 44 5 27Z', top: 7 },
  cross: { d: 'M32 6c8 0 13 6 13 12 7-1 13 5 13 13s-5 13-12 13c0 8-6 16-14 16s-14-7-14-14c-8 1-13-6-13-13s6-13 14-13c0-7 5-14 13-14Z', top: 6 },
  diamond: { d: 'M27 7.5a7 7 0 0 1 10 0l19.5 19.5a7 7 0 0 1 0 10L37 56.5a7 7 0 0 1-10 0L7.5 37a7 7 0 0 1 0-10Z', top: 6 },
  arcs: { d: 'M4 34c0-12 10-20 28-20s28 8 28 20v6c0 12-10 20-28 20S4 52 4 40Z', top: 14 },
  slash: { d: 'M13 26c0-12 8-20 19-20s19 8 19 20v14c0 12-8 20-19 20s-19-8-19-20Z', top: 6, rot: 12 },
  sun: { d: scallop(32, 33, 23, 6, 10), top: 5 },
  stack: { d: 'M8 16c0-5 3-8 8-8h32c5 0 8 3 8 8v34c0 7-4 10-10 10H18c-6 0-10-3-10-10Z', top: 8 },
  // Conn's own bot, first-run setup's guide: a chat bubble, tail and all. Not
  // one of the marks, so no teammate wears it.
  guide: { d: 'M16 8h32c6 0 10 4 10 10v26c0 6-4 10-10 10h-1c1 3 3 6 6 8-5 0-10-2-13-8H16c-6 0-10-4-10-10V18c0-6 4-10 10-10Z', top: 8 },
};
export const BOT_MARKS = Object.keys(BODIES).filter((m) => m !== 'guide');

const MOUTHS = {
  idle: 'M28 42.5q4 3.6 8 0',
  working: 'M29 43.5h6',
  waiting: 'M30.4 42.6a1.6 1.9 0 1 0 3.2 0a1.6 1.9 0 1 0-3.2 0',
  failed: 'M28.5 44.5q3.5-3 7 0',
};

// How long each move runs, in ms: the CSS animations' lengths.
const MOVES = {
  blink: 180, 'glance-l': 1200, 'glance-r': 1200, look: 1800, hop: 750,
  'walk-l': 2200, 'walk-r': 2200, wiggle: 620, twirl: 800,
};
// Weighted: a quiet bot mostly blinks and looks about.
const POOLS = {
  lively: ['blink', 'blink', 'blink', 'look', 'look', 'glance-l', 'glance-r', 'hop', 'hop', 'walk-l', 'walk-r', 'wiggle', 'twirl'],
  still: ['blink'],
};
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const awake = () => document.visibilityState === 'visible' && document.hasFocus();

/**
 * `mark` picks the body and `hex` fills it. `size` is the square it sits in,
 * in px. `full` draws the feet, antenna, mouth and cheeks (on by default;
 * the editor's mark pickers turn it off to show the body alone); `lively` lets it hop and walk (on by default from 56px); `still`
 * stops it moving at all (the editor's pickers). `cue` plays one move when
 * it changes: "hop", or "hop:3" to play the same move again for a new reason.
 */
export function TeammateBot({ mark, hex, size = 32, state = 'idle', full, lively, still = false, cue, className }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef(null);
  const timer = useRef(0);
  const body = BODIES[mark] || BODIES.ring;
  const showFull = full ?? true;
  const isLively = !still && (lively ?? size >= 56);
  const mood = MOUTHS[state] ? state : 'idle';

  const play = useCallback((move) => {
    const el = ref.current;
    if (!el || el.dataset.move || reduced()) return;
    el.dataset.move = move;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (ref.current) delete ref.current.dataset.move; }, MOVES[move] || 600);
  }, []);

  useEffect(() => {
    if (!cue || still) return undefined;
    const t = setTimeout(() => play(String(cue).split(':')[0]), 60);
    return () => clearTimeout(t);
  }, [cue, still, play]);

  useEffect(() => {
    // A small face holds still at rest; working, its pose is the motion.
    if (still || reduced() || !isLively || state === 'working') return undefined;
    const pool = state === 'waiting' || state === 'failed' ? POOLS.still : POOLS.lively;
    let next;
    const wait = () => {
      const gap = 4000 + Math.random() * 6000;
      next = setTimeout(() => { if (awake()) play(pick(pool)); wait(); }, gap);
    };
    // A lively bot says hello when it arrives.
    const hello = state === 'idle' ? setTimeout(() => awake() && play('hop'), 500 + Math.random() * 700) : 0;
    wait();
    return () => { clearTimeout(next); clearTimeout(hello); clearTimeout(timer.current); };
  }, [state, isLively, still, play]);

  const view = showFull ? '-14 -17 92 92' : '0 0 64 64';
  const eye = showFull ? { rx: 5.6, ry: 6.6, r: 3.3, y: 30 } : { rx: 6.6, ry: 7.8, r: 3.9, y: 30 };
  const lean = body.rot ? `rotate(${body.rot} 32 34)` : undefined;

  return (
    <span
      ref={ref}
      aria-hidden
      data-slot="teammate-bot"
      data-mark={mark}
      data-state={state}
      data-lively={isLively || undefined}
      onPointerEnter={isLively ? () => play('hop') : undefined}
      className={cn('tm-bot relative inline-block shrink-0', className)}
      style={{ width: size, height: size, '--c': hex }}>
      <svg viewBox={view} width={size} height={size} overflow="visible" className="block">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'color-mix(in oklab, var(--c) 66%, white)' }} />
            <stop offset=".55" style={{ stopColor: 'var(--c)' }} />
            <stop offset="1" style={{ stopColor: 'color-mix(in oklab, var(--c) 80%, black)' }} />
          </linearGradient>
        </defs>
        {showFull && <ellipse className="tm-bot-shadow" cx="32" cy="70" rx="18" ry="2.6" />}
        <g className="tm-bot-walk">
          <g className="tm-bot-hop">
            <g className="tm-bot-tilt">
              {showFull && (
                <>
                  <g className="tm-bot-feet">
                    <rect className="tm-bot-foot tm-bot-foot-l" x="17" y="54" width="11" height="13" rx="5.5" />
                    <rect className="tm-bot-foot tm-bot-foot-r" x="36" y="54" width="11" height="13" rx="5.5" />
                  </g>
                  <g className="tm-bot-antenna">
                    <path d={`M32 ${body.top + 4}V-6`} />
                    <circle className="tm-bot-bulb" cx="32" cy="-8" r="3.8" />
                  </g>
                </>
              )}
              <g transform={lean}>
                <path d={body.d} fill={`url(#g${id})`} />
                <path d={body.d} className="tm-bot-rim" />
              </g>
              <g className="tm-bot-face">
                <g className="tm-bot-eyes">
                  {[24, 40].map((x) => (
                    <g key={x} transform={`translate(${x} ${eye.y})`}>
                      <ellipse rx={eye.rx} ry={eye.ry} fill="#fff" />
                      <g className="tm-bot-pupil">
                        <circle r={eye.r} fill="#1c1c22" />
                        <circle cx={eye.r * 0.38} cy={-eye.r * 0.45} r={eye.r * 0.34} fill="#fff" />
                      </g>
                    </g>
                  ))}
                </g>
                {showFull && mood === 'working' && (
                  // The laptop it works at, lid towards us, and its hands on
                  // the keys. Drawn over the lower face, so the mouth goes.
                  <g className="tm-bot-laptop">
                    <rect x="15" y="39" width="34" height="16" rx="2.6" className="tm-bot-lid" />
                    <circle cx="32" cy="47" r="2.6" className="tm-bot-logo" />
                    <path d="M10 55h44l-3 4.6H13Z" className="tm-bot-base" />
                    <ellipse cx="20.5" cy="55.8" rx="4" ry="2.9" className="tm-bot-hand tm-bot-hand-l" />
                    <ellipse cx="43.5" cy="55.8" rx="4" ry="2.9" className="tm-bot-hand tm-bot-hand-r" />
                  </g>
                )}
                {showFull && mood !== 'working' && (
                  <>
                    <ellipse cx="15.5" cy="40" rx="3.6" ry="2.2" className="tm-bot-cheek" />
                    <ellipse cx="48.5" cy="40" rx="3.6" ry="2.2" className="tm-bot-cheek" />
                    <path d={MOUTHS[mood]} className={cn('tm-bot-mouth', mood === 'waiting' && 'tm-bot-mouth-o')} />
                  </>
                )}
              </g>
            </g>
          </g>
        </g>
      </svg>
    </span>
  );
}
