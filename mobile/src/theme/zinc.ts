import { useSyncExternalStore } from 'react';
import { Appearance, Platform, type TextStyle } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

type Palette = {
  // The prototype's names (docs/plans/phone/prototype).
  ground: string;
  sheet: string;
  raisedFill: string;
  hover: string;
  line: string;
  line2: string;
  fg: string;
  fg2: string;
  fg3: string;
  brand: string;
  needs: string;
  failed: string;
  info: string;
  bar: string;
  code: string;
  shadow: string;
  // Older names, still read by the transcript, markdown and question card.
  text: string;
  muted: string;
  faint: string;
  border: string;
  secondary: string;
  input: string;
  chrome: string;
  raised: string;
  accent: string;
  accentText: string;
  send: string;
  sendGlyph: string;
  working: string;
  workingFill: string;
  waiting: string;
  waitingBorder: string;
  waitingFill: string;
  finished: string;
  danger: string;
  dangerFill: string;
  scrim: string;
};

const dark: Palette = {
  ground: '#0B0B0C',
  sheet: '#141415',
  raisedFill: '#1C1C1E',
  hover: '#232326',
  line: '#262629',
  line2: '#323236',
  fg: '#EDEDED',
  fg2: '#A1A1A6',
  fg3: '#6E6E73',
  brand: '#FF5A1F',
  needs: '#F6B04A',
  failed: '#F2555A',
  info: '#5B9DFF',
  bar: 'rgba(28, 28, 30, 0.92)',
  code: '#0F0F10',
  shadow: '0 12px 32px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.05)',
  text: '#EDEDED',
  muted: '#A1A1A6',
  faint: '#6E6E73',
  border: '#262629',
  secondary: '#1C1C1E',
  input: '#141415',
  chrome: '#141415',
  raised: '#141415',
  accent: '#FF5A1F',
  accentText: '#FFFFFF',
  send: '#EDEDED',
  sendGlyph: '#0B0B0C',
  working: '#4CC38A',
  workingFill: 'rgba(76, 195, 138, 0.14)',
  waiting: '#F6B04A',
  waitingBorder: 'rgba(246, 176, 74, 0.38)',
  waitingFill: 'rgba(246, 176, 74, 0.16)',
  finished: '#4CC38A',
  danger: '#F2555A',
  dangerFill: 'rgba(242, 85, 90, 0.12)',
  scrim: 'rgba(0, 0, 0, 0.55)',
};

const light: Palette = {
  ground: '#EFEFED',
  sheet: '#FFFFFF',
  raisedFill: '#F3F3F2',
  hover: '#ECECEA',
  line: '#E6E6E3',
  line2: '#D9D9D5',
  fg: '#18181A',
  fg2: '#5F5F64',
  fg3: '#8E8E93',
  brand: '#F04D12',
  needs: '#D97706',
  failed: '#DC2626',
  info: '#2563EB',
  bar: 'rgba(255, 255, 255, 0.94)',
  code: '#F7F7F6',
  shadow: '0 12px 32px rgba(20, 20, 20, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.06)',
  text: '#18181A',
  muted: '#5F5F64',
  faint: '#8E8E93',
  border: '#E6E6E3',
  secondary: '#F3F3F2',
  input: '#FFFFFF',
  chrome: '#FFFFFF',
  raised: '#FFFFFF',
  accent: '#F04D12',
  accentText: '#FFFFFF',
  send: '#18181A',
  sendGlyph: '#FFFFFF',
  working: '#16A34A',
  workingFill: 'rgba(22, 163, 74, 0.12)',
  waiting: '#D97706',
  waitingBorder: 'rgba(217, 119, 6, 0.38)',
  waitingFill: 'rgba(217, 119, 6, 0.14)',
  finished: '#16A34A',
  danger: '#DC2626',
  dangerFill: 'rgba(220, 38, 38, 0.08)',
  scrim: 'rgba(24, 24, 26, 0.28)',
};

export type Appearance = 'system' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';

const KEY = 'conn.appearance';
let choice: Appearance = 'system';
let scheme: Scheme = resolve();
let version = 0;
const listeners = new Set<() => void>();

function resolve(): Scheme {
  if (choice !== 'system') return choice;
  return Appearance.getColorScheme() === 'light' ? 'light' : 'dark';
}

function apply(): void {
  const next = resolve();
  if (next === scheme) return;
  scheme = next;
  version += 1;
  for (const cb of listeners) cb();
}

Appearance.addChangeListener(apply);
void AsyncStorage.getItem(KEY).then((saved) => {
  if (saved === 'light' || saved === 'dark' || saved === 'system') {
    choice = saved;
    apply();
    for (const cb of listeners) cb();
  }
});

export function setAppearance(next: Appearance): void {
  choice = next;
  void AsyncStorage.setItem(KEY, next);
  apply();
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function currentScheme(): Scheme {
  return scheme;
}

export function useScheme(): Scheme {
  return useSyncExternalStore(subscribe, () => scheme, () => scheme);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, () => choice, () => choice);
}

// Reads the palette in force right now. Style sheets are built through
// themed(), so they rebuild after the scheme changes and the tree re-renders.
export const zinc: Readonly<Palette> = new Proxy({} as Palette, {
  get: (_t, key: string) => (scheme === 'light' ? light : dark)[key as keyof Palette],
});

export function themed<T extends object>(build: () => T): T {
  let made: T | null = null;
  let at = -1;
  return new Proxy({} as T, {
    get: (_t, key) => {
      if (!made || at !== version) {
        made = build();
        at = version;
      }
      return made[key as keyof T];
    },
    ownKeys: () => {
      if (!made || at !== version) {
        made = build();
        at = version;
      }
      return Reflect.ownKeys(made);
    },
    getOwnPropertyDescriptor: (_t, key) => {
      if (!made || at !== version) {
        made = build();
        at = version;
      }
      const d = Reflect.getOwnPropertyDescriptor(made, key);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}

// 4-point grid. Name by size, not by use.
export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  full: 999,
} as const;

// Phone-sized ramp: body text is 16, nothing a person must read is under 12.
export const type = themed(
  () =>
    ({
      h1: { fontSize: 28, lineHeight: 34, fontWeight: '700', color: zinc.fg, letterSpacing: -0.56 },
      title: { fontSize: 30, lineHeight: 36, fontWeight: '700', color: zinc.text, letterSpacing: -0.6 },
      headline: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: zinc.text, letterSpacing: -0.2 },
      body: { fontSize: 16, lineHeight: 23, fontWeight: '400', color: zinc.text },
      row: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: zinc.text, letterSpacing: -0.1 },
      subhead: { fontSize: 14, lineHeight: 19, fontWeight: '400', color: zinc.muted },
      label: { fontSize: 12.5, lineHeight: 16, fontWeight: '600', color: zinc.faint, letterSpacing: 0.4 },
      caption: { fontSize: 12.5, lineHeight: 16, fontWeight: '400', color: zinc.faint },
    }) as const satisfies Record<string, TextStyle>,
);

export const layout = {
  screen: space.lg,
  gap: space.sm,
  bubbleX: 14,
  bubbleY: 10,
  bubble: radius.lg,
  composer: 24,
  composerPad: space.md,
  send: 36,
  touch: 44,
} as const;

// One hue per provider, so a chat is recognisable before its title is read.
const PROVIDER_HUES: Record<string, string> = {
  claude: '#D97757',
  codex: '#8A8A96',
  cursor: '#6E6EF7',
  grok: '#8B8B93',
  opencode: '#5B9DFF',
  copilot: '#A855F7',
};

export function providerHue(id: string): string {
  return PROVIDER_HUES[id] ?? '#8B8B93';
}

const PROVIDER_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  grok: 'Grok',
  opencode: 'OpenCode',
  copilot: 'Copilot',
};

export function providerName(id: string): string {
  if (id === '') return '';
  return PROVIDER_NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

function channels(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// A hex colour at some opacity, for tints of a teammate's or a state's hue.
export function alpha(hex: string, a: number): string {
  const [r, g, b] = channels(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// color-mix(in srgb, a t, b): t of the first colour, the rest the second.
export function mix(a: string, b: string, t: number): string {
  const x = channels(a);
  const y = channels(b);
  const out = x.map((v, i) => Math.round(v * t + y[i] * (1 - t)));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
