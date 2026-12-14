import { useId, useMemo } from 'react';
import { Animated, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useLoop } from '../motion';
import { alpha, mix, zinc } from '../theme/zinc';

/* A teammate as a little bot, ported from the desktop's
   src/renderer/ui/components/teammate-bot.jsx: a body in its colour shaped
   by its mark (twelve marks, twelve bodies), two eyes, a pair of feet and an
   antenna. What it is doing sets its pose: at a laptop, bobbing with its
   antenna pulsing while it works; eyes up and a hop now and then while it
   waits on you; a droop when its last run failed. Reduced motion gets the
   pose without the movement. */

function scallop(cx: number, cy: number, r: number, bump: number, n: number): string {
  const at = (a: number, rr: number) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)].map((v) => v.toFixed(2)).join(' ');
  const step = (Math.PI * 2) / n;
  let d = `M${at(-Math.PI / 2, r)}`;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * step;
    d += `Q${at(a + step / 2, r + bump)} ${at(a + step, r)}`;
  }
  return `${d}Z`;
}

type Body = { readonly d: string; readonly top: number; readonly rot?: number };

const BODIES: Readonly<Record<string, Body>> = {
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
};

export const BOT_MARKS = Object.keys(BODIES);

// The desktop's twelve colours (src/shared/teammate.js COLORS).
export const BOT_COLORS: Readonly<Record<string, string>> = {
  blue: '#4f8cff',
  olive: '#a3a03a',
  violet: '#9b7bff',
  green: '#34c779',
  pink: '#f0629c',
  red: '#f2555a',
  amber: '#f2b33d',
  teal: '#22b8b0',
  sky: '#38b2f0',
  indigo: '#6f72ff',
  lime: '#86c93a',
  graphite: '#8a8a96',
};

// A colour id from the desktop, or a hex already.
export function botHex(color: string): string {
  return BOT_COLORS[color] ?? (color.startsWith('#') ? color : BOT_COLORS.blue);
}

export type BotPose = 'idle' | 'working' | 'waiting' | 'failed';

const MOUTHS: Readonly<Record<BotPose, string>> = {
  idle: 'M28 42.5q4 3.6 8 0',
  working: 'M29 43.5h6',
  waiting: 'M30.4 42.6a1.6 1.9 0 1 0 3.2 0a1.6 1.9 0 1 0-3.2 0',
  failed: 'M28.5 44.5q3.5-3 7 0',
};

const PUPIL_DY: Readonly<Record<BotPose, number>> = { idle: 0, working: 1.7, waiting: -1.6, failed: 2 };

const INK = '#1c1c22';
const VIEW = { x: -14, y: -17, w: 92 };

export function Bot({ mark, color, size = 40, pose = 'idle', still = false }: {
  mark: string;
  color: string;
  size?: number;
  pose?: BotPose;
  still?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const hex = botHex(color);
  const body = BODIES[mark] ?? BODIES.ring;
  const working = pose === 'working';
  const waiting = pose === 'waiting';
  const bob = useLoop(900, working && !still, 'bounce');
  const pulse = useLoop(900, working && !still, 'bounce');
  const hop = useLoop(2800, waiting && !still);
  const shade = useMemo(() => ({
    light: mix(hex, '#ffffff', 0.66),
    dark: mix(hex, '#000000', 0.8),
    foot: mix(hex, '#000000', 0.72),
    bulb: mix(hex, '#ffffff', 0.8),
    hand: mix(hex, '#000000', 0.82),
    logo: mix(hex, '#ffffff', 0.55),
  }), [hex]);
  const lean = body.rot ? `rotate(${body.rot} 32 34)` : undefined;
  const droop = pose === 'failed' ? 'rotate(-6 32 66)' : undefined;
  const dy = PUPIL_DY[pose];
  const scale = size / VIEW.w;
  const lift = working
    ? bob.interpolate({ inputRange: [0, 1], outputRange: [0, -1.6 * scale * 2] })
    : hop.interpolate({ inputRange: [0, 0.8, 0.88, 1], outputRange: [0, 0, -4 * (size / 40), 0] });
  const bulbR = 3.8 * scale * 1.15;

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <Animated.View style={{ width: size, height: size, transform: [{ translateY: lift }] }}>
        <Svg width={size} height={size} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`}>
          <Defs>
            <LinearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={shade.light} />
              <Stop offset="0.55" stopColor={hex} />
              <Stop offset="1" stopColor={shade.dark} />
            </LinearGradient>
          </Defs>
          <Ellipse cx="32" cy="70" rx="18" ry="2.6" fill={alpha(zinc.fg, 0.13)} />
          <G transform={droop}>
            <Rect x="17" y="54" width="11" height="13" rx="5.5" fill={shade.foot} />
            <Rect x="36" y="54" width="11" height="13" rx="5.5" fill={shade.foot} />
            <G transform={pose === 'failed' ? 'rotate(32 32 12)' : undefined}>
              <Path d={`M32 ${body.top + 4}V-6`} stroke={shade.foot} strokeWidth={2.6} strokeLinecap="round" fill="none" />
              <Circle cx="32" cy="-8" r="3.8" fill={shade.bulb} />
            </G>
            <G transform={lean}>
              <Path d={body.d} fill={`url(#g${id})`} />
              <Path d={body.d} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={1.2} />
            </G>
            {[24, 40].map((x) => (
              <G key={x} transform={`translate(${x} 30)`}>
                <Ellipse rx="5.6" ry="6.6" fill="#fff" />
                <G transform={`translate(0 ${dy})`}>
                  <Circle r="3.3" fill={INK} />
                  <Circle cx={3.3 * 0.38} cy={-3.3 * 0.45} r={3.3 * 0.34} fill="#fff" />
                </G>
              </G>
            ))}
            {working ? (
              <G>
                <Rect x="15" y="39" width="34" height="16" rx="2.6" fill="#3a3a46" stroke="#8a8a99" strokeWidth={1.2} />
                <Circle cx="32" cy="47" r="2.6" fill={shade.logo} />
                <Path d="M10 55h44l-3 4.6H13Z" fill="#9a9aa8" />
                <Ellipse cx="20.5" cy="55.8" rx="4" ry="2.9" fill={shade.hand} />
                <Ellipse cx="43.5" cy="55.8" rx="4" ry="2.9" fill={shade.hand} />
              </G>
            ) : (
              <G>
                <Ellipse cx="15.5" cy="40" rx="3.6" ry="2.2" fill="#ff7d9b" opacity={0.4} />
                <Ellipse cx="48.5" cy="40" rx="3.6" ry="2.2" fill="#ff7d9b" opacity={0.4} />
                <Path
                  d={MOUTHS[pose]}
                  fill={waiting ? INK : 'none'}
                  stroke={INK}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </G>
            )}
          </G>
        </Svg>
        {working ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: (32 - VIEW.x) * scale - bulbR,
              top: (-8 - VIEW.y) * scale - bulbR,
              width: bulbR * 2,
              height: bulbR * 2,
              borderRadius: bulbR,
              backgroundColor: shade.bulb,
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0, 0.6] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.8] }) }],
            }}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}
