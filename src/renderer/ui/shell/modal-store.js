/* A page that opens as a modal over whatever is on screen: Settings,
   Pipelines and Schedule. Its value is null while it is shut, else what it
   was opened on (Settings' section, or true). */
import { useSyncExternalStore } from 'react';

export function modalStore() {
  let value = null;
  const listeners = new Set();
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const get = () => value;
  const set = (next) => {
    if (next === value) return;
    value = next;
    listeners.forEach((fn) => fn());
  };
  return {
    get,
    open: (at = true) => set(at),
    close: () => set(null),
    // What a command or a chord asks: true opens it, false shuts it, anything
    // else toggles it.
    show: (show) => (show === true || (show !== false && value === null) ? set(true) : set(null)),
    use: () => useSyncExternalStore(subscribe, get, get),
  };
}

/* Focus goes to the dialog itself on open. Radix's default, its first
   button, wore a focus ring that read as selected: Run pipeline, or
   Appearance while Settings was open at another section. */
export function focusDialog(e) {
  e.preventDefault();
  e.currentTarget.focus();
}
