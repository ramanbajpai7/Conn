'use strict';
// Laid over a preview while an agent drives it. Everything the person does to
// the page lands here instead, so a scroll or a click cannot move the page out
// from under the agent; Take control is how they get the page back on purpose.
//
// Once the page is theirs the view shrinks to the pill at the bottom of the
// page, so the page takes every click again and Watching hands it back.
//
// Each thing the agent does to the page is named at the top of it for a
// moment: the page it is happening to is where you are looking.
const bar = document.getElementById('bar');
const who = document.getElementById('who');
const take = document.getElementById('take');
const give = document.getElementById('give');
const act = document.getElementById('act');
const step = document.getElementById('step');

const human = () => document.body.dataset.mode === 'human';
take.addEventListener('click', () => { if (!human()) window.connOverlay.take(); });
give.addEventListener('click', () => { if (human()) window.connOverlay.handBack(); });

window.connOverlay.onState(({ caption, mode, theme, brand }) => {
  const root = document.documentElement;
  root.dataset.theme = theme === 'light' ? 'light' : 'dark';
  if (brand) root.style.setProperty('--brand', brand);
  else root.style.removeProperty('--brand');
  const yours = mode === 'human';
  document.body.dataset.mode = yours ? 'human' : 'agent';
  // Yours, the filled Take control says it, and the pill stays narrow.
  who.textContent = yours ? '' : caption;
  who.hidden = yours;
  take.setAttribute('aria-pressed', String(yours));
  give.setAttribute('aria-pressed', String(!yours));
  give.title = yours ? 'Hand back to the agent' : 'You are watching';
  give.setAttribute('aria-label', yours ? 'Hand back to the agent' : 'Watching');
});

// A scroll or click that went nowhere shows the pill and points at it.
let hideAt = 0;
const nudge = () => {
  if (document.body.dataset.mode !== 'agent') return;
  bar.classList.add('shown');
  clearTimeout(hideAt);
  hideAt = setTimeout(() => bar.classList.remove('shown'), 2500);
  bar.classList.remove('nudge');
  void bar.offsetWidth;
  bar.classList.add('nudge');
};
document.addEventListener('wheel', (e) => { e.preventDefault(); nudge(); }, { passive: false });
document.addEventListener('mousedown', (e) => { if (!e.target.closest('button')) { e.preventDefault(); nudge(); } });

let stepAt = 0;
window.connOverlay.onAct(({ text }) => {
  if (!text) return;
  step.textContent = text;
  act.classList.add('shown');
  clearTimeout(stepAt);
  stepAt = setTimeout(() => act.classList.remove('shown'), 2600);
});
