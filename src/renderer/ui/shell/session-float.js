/* Whether Session details show. In the chat's main view they are a column
   docked on the chat's right, open by default and remembered, the way the
   conversation list is on the left. Where there is no room for a column (a
   narrow pane, the Board's chat sheet) they float over the chat's right
   corner instead, shut until asked for and put away by Escape or a click
   outside. The header's button, the `…` item, the palette and `conn`
   commands flip whichever of the two applies. */
const KEY = 'conn.session.closed';
let docked = localStorage.getItem(KEY) !== '1';
let fits = false;
let peek = false;
const subs = new Set();
const tell = () => { for (const fn of subs) fn(); };

export const sessionFits = () => fits;
export const sessionFloatOpen = () => (fits ? docked : peek);
export function subscribeSessionFloat(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
export function setSessionFloat(next) {
  const v = next === undefined ? !sessionFloatOpen() : !!next;
  if (v === sessionFloatOpen()) return;
  if (fits) {
    docked = v;
    if (v) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, '1');
  } else peek = v;
  tell();
}
/* The panel says whether a docked column fits where it is drawn. */
export function setSessionFits(next) {
  if (!!next === fits) return;
  fits = !!next;
  peek = false;
  tell();
}
/* After a row in the panel took the person somewhere: the floating panel
   gets out of the way, the docked column stays. */
export function dismissSessionFloat() {
  if (!fits && peek) { peek = false; tell(); }
}
