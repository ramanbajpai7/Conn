/* A teammate's face: a rounded tile in its colour with a soft diagonal
   gradient, carrying one of twelve geometric marks or its initials. Shape and
   colour together are who it is. A ring round the tile says what it is doing:
   a green arc turning while it works, amber while it waits on you; a red dot
   in the corner when its last run failed. The ring classes live in index.css
   (.tm-ring) because the turning arc needs a registered custom property. */
import { colorOf, hexOf, initials, markOf } from '../../../shared/teammate.js';
import { CrownIcon } from 'lucide-react';
import { ProviderLogo } from '@/components/provider-logo';
import { cn } from '@/lib/utils';

const S = { stroke: 'currentColor', fill: 'none' };
const F = { fill: 'currentColor', stroke: 'none' };

export const MARK_SHAPES = {
  ring: <circle cx="12" cy="12" r="6.2" strokeWidth="2.6" {...S} />,
  halfdisc: (
    <>
      <path d="M4.8 14.5a7.2 7.2 0 0 1 14.4 0Z" {...F} />
      <path d="M5 18h14" strokeWidth="2.2" {...S} />
    </>
  ),
  bars: (
    <g strokeWidth="2.6" {...S}>
      <path d="M7.5 17v-6" /><path d="M12 17V7" /><path d="M16.5 17v-4" />
    </g>
  ),
  dots: (
    <g {...F}>
      {[7.5, 12, 16.5].flatMap((y) => [7.5, 12, 16.5].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />))}
    </g>
  ),
  wave: (
    <g strokeWidth="2.3" {...S}>
      <path d="M4 10c2.67-3 5.33-3 8 0s5.33 3 8 0" /><path d="M4 15.5c2.67-3 5.33-3 8 0s5.33 3 8 0" />
    </g>
  ),
  chevron: <path d="m6 8.5 6 6 6-6" strokeWidth="2.7" {...S} />,
  cross: (
    <g strokeWidth="2.7" {...S}>
      <path d="M12 5.5v13" /><path d="M5.5 12h13" />
    </g>
  ),
  diamond: <path d="M12 4.5 19.5 12 12 19.5 4.5 12Z" {...F} />,
  arcs: (
    <g strokeWidth="2.4" {...S}>
      <path d="M5.5 17a6.5 6.5 0 0 1 13 0" /><path d="M9 17a3 3 0 0 1 6 0" />
    </g>
  ),
  slash: <path d="M8.5 18.5 15.5 5.5" strokeWidth="2.8" {...S} />,
  sun: (
    <>
      <circle cx="12" cy="12" r="3.3" {...F} />
      <g strokeWidth="2" {...S}>
        <path d="M12 3.8v1.6" /><path d="M12 18.6v1.6" /><path d="M3.8 12h1.6" /><path d="M18.6 12h1.6" />
        <path d="m6.2 6.2 1.1 1.1" /><path d="m16.7 16.7 1.1 1.1" /><path d="m6.2 17.8 1.1-1.1" /><path d="m16.7 7.3 1.1-1.1" />
      </g>
    </>
  ),
  stack: (
    <g strokeWidth="2.4" {...S}>
      <path d="M6 7.5h12" /><path d="M8 12h8" /><path d="M6 16.5h12" />
    </g>
  ),
};

export function MarkGlyph({ mark, className }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {MARK_SHAPES[mark] || MARK_SHAPES.ring}
    </svg>
  );
}

// "220 100% 65%": a hex as the HSL triple the palette's tokens are written in.
export function hslTriple(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return `${h.toFixed(1)} ${(s * 100).toFixed(1)}% ${(l * 100).toFixed(1)}%`;
}

/* The teammate's colour as the chat's brand: what reads --primary or --ring
   under it (the send button, focus rings) takes the teammate's colour, and so
   does whatever is "on" (switches, the selected tile, meters), which is info
   blue outside a teammate's surfaces. */
export function tintStyle(teammate) {
  if (!teammate) return undefined;
  const hex = hexOf(colorOf(teammate.color, teammate.id));
  const on = onColor(hex);
  return {
    '--tm': hslTriple(hex), '--on-tm': on, '--primary': 'var(--tm)', '--primary-foreground': on, '--ring': 'var(--tm)',
    '--switch-on': 'var(--tm)',
  };
}

/* Text on a teammate's colour: white, except on the light ones (amber, lime),
   where white washes out and near-black reads. WCAG relative luminance. */
function onColor(hex) {
  const lin = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const y = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return y > 0.45 ? '240 4% 9.8%' : '0 0% 100%';
}

/* The ring and the corner dot, shared by the teammate's tile and the provider
   tile a project chat shows. `state` is the rail's word for it: working,
   waiting (needs you) or failed. */
function StateMarks({ state, computer, own = false }) {
  return (
    <>
      {own && !computer && state !== 'working' && state !== 'waiting' && <span data-slot="own-ring" className="tm-ring tm-ring-own" />}
      {computer && <span data-slot="computer-on" title="Its computer is awake" className="tm-ring tm-ring-computer" />}
      {state === 'working' && <span data-slot="working-ring" className="tm-ring tm-ring-working" />}
      {state === 'waiting' && <span data-slot="waiting-ring" className="tm-ring tm-ring-needs" />}
      {state === 'failed' && (
        <span
          data-slot="failed-dot"
          className="absolute -right-[3px] -bottom-[3px] size-[30%] max-h-3 max-w-3 min-h-2 min-w-2 rounded-full bg-failed ring-2 ring-sidebar" />
      )}
    </>
  );
}

/* `computer` marks a teammate whose computer is awake with a faint ring on
   the same track the working arc turns on, so the corner stays free.
   `lead` puts a small crown on the top corner, opposite the failed dot: in
   the list the Lead chip would take the room the name needs, so the face
   carries it instead. `ring` draws a resting ring in the teammate's own
   colour while no state ring is up (Home's cards). */
export function TeammateAvatar({ teammate, size = 32, state = 'idle', computer = false, lead = false, ring = false, className }) {
  const hex = hexOf(colorOf(teammate?.color, teammate?.id || teammate?.name));
  const mark = markOf(teammate?.mark, teammate?.id || teammate?.name);
  const letters = mark === 'initials' ? initials(teammate?.name) : null;
  return (
    <span
      aria-hidden
      data-slot="teammate-avatar"
      className={cn('tm-tile relative inline-grid shrink-0 place-items-center text-white select-none', className)}
      style={{ '--s': `${size}px`, '--c': hex }}>
      {letters ? (
        <span className="leading-none font-semibold tracking-[-0.02em]" style={{ fontSize: Math.round(size * (letters.length > 1 ? 0.36 : 0.42)) }}>
          {letters}
        </span>
      ) : (
        <MarkGlyph mark={mark} className="size-[58%] drop-shadow-[0_1px_0_rgba(0,0,0,0.12)]" />
      )}
      <StateMarks state={state} computer={computer} own={ring} />
      {lead && (
        <span
          data-slot="lead-badge"
          className="absolute -top-[4px] -right-[4px] grid place-items-center rounded-full bg-sheet text-fg-2 shadow-[0_1px_2px_rgb(0_0_0/.25)] ring-2 ring-sidebar"
          style={{ width: Math.max(14, Math.round(size * 0.4)), height: Math.max(14, Math.round(size * 0.4)) }}>
          <CrownIcon className="size-[62%]" strokeWidth={2.2} />
        </span>
      )}
    </span>
  );
}

// A project chat's face: its agent's logo on a neutral tile, with the same
// state ring a teammate's tile wears.
export function ProviderTile({ provider, size = 28, state = 'idle', className }) {
  return (
    <span
      aria-hidden
      data-slot="provider-tile"
      className={cn('relative inline-grid shrink-0 place-items-center rounded-[30%] border border-line bg-raised text-fg', className)}
      style={{ '--s': `${size}px`, width: size, height: size }}>
      <ProviderLogo id={provider || 'claude'} className="size-[54%]" />
      <StateMarks state={state} />
    </span>
  );
}

/* "Lead": the teammate that plans the work and hands it out, said on its
   Profile (the list says it with the crown on the face). A role, not a rank:
   it approves nothing for anyone, so the chip is neutral rather than the
   brand's orange, which beside amber "needs you" read as an alarm. */
export function LeadChip({ className }) {
  return (
    <span
      data-slot="lead-chip"
      className={cn('inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border border-line px-1.5 text-[11px] text-fg-2', className)}>
      <CrownIcon className="size-3" />
      Lead
    </span>
  );
}
