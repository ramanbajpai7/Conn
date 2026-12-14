import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

// What this phone keeps for itself: the You screen's switches. The theme
// lives in theme/zinc.ts beside the palette it picks.
export type Prefs = {
  readonly haptics: boolean;
  readonly notifyNeeds: boolean;
  readonly notifyDone: boolean;
};

const KEY = 'conn.prefs';
const DEFAULTS: Prefs = { haptics: true, notifyNeeds: true, notifyDone: false };

let prefs: Prefs = DEFAULTS;
const listeners = new Set<() => void>();

void AsyncStorage.getItem(KEY).then((raw) => {
  if (!raw) return;
  try {
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return;
    const next = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as (keyof Prefs)[]) {
      const value = (saved as Record<string, unknown>)[key];
      if (typeof value === 'boolean') next[key] = value;
    }
    prefs = next;
    for (const cb of listeners) cb();
  } catch {
    return;
  }
});

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  prefs = { ...prefs, [key]: value };
  void AsyncStorage.setItem(KEY, JSON.stringify(prefs));
  for (const cb of listeners) cb();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => prefs,
    () => prefs,
  );
}

// A tap that commits something (an answer, a send), and the settle after it.
export const haptic = {
  tap(): void {
    if (prefs.haptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  },
  settle(): void {
    if (prefs.haptics) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  pick(): void {
    if (prefs.haptics) void Haptics.selectionAsync().catch(() => undefined);
  },
};
