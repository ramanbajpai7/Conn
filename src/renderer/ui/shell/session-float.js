/* Whether Session details float over the chat's right corner. One flag for
   the window: the header's `…` item, the palette and `conn` commands flip it,
   and the panel itself closes on Escape or a click outside. */
let open = false;
const subs = new Set();

export const sessionFloatOpen = () => open;
export function subscribeSessionFloat(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
export function setSessionFloat(next) {
  const v = next === undefined ? !open : !!next;
  if (v === open) return;
  open = v;
  for (const fn of subs) fn();
}
