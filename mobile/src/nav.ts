import { useSyncExternalStore } from 'react';

/* Where the person is, outside a chat: which tab, whether You, a project
   or the pairing screen is over it, and which sheet is up. The chat store
   still owns which chat is open (activeId); this never duplicates it. */

export type Tab = 'home' | 'team' | 'schedule';

export type Nav = {
  readonly tab: Tab;
  readonly you: boolean;
  readonly project: string | null;
  readonly pairing: boolean;
  readonly sheet: 'new' | null;
};

let nav: Nav = { tab: 'home', you: false, project: null, pairing: false, sheet: null };
const listeners = new Set<() => void>();

function set(next: Partial<Nav>): void {
  nav = { ...nav, ...next };
  for (const cb of listeners) cb();
}

export function useNav(): Nav {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => nav,
    () => nav,
  );
}

export function peekNav(): Nav {
  return nav;
}

export const go = {
  tab(tab: Tab): void {
    set({ tab, you: false, project: null, sheet: null });
  },
  you(open: boolean): void {
    set({ you: open });
  },
  project(dir: string | null): void {
    set({ project: dir, sheet: null });
  },
  pairing(open: boolean): void {
    set({ pairing: open });
  },
  sheet(sheet: Nav['sheet']): void {
    set({ sheet });
  },
};
