/* React owns the window. app.js still reaches for a few nodes directly, the
   terminal host among them, so the shell has to be on screen before boot()
   runs. render() on its own schedules that work rather than doing it, so flush
   it first. */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { boot } from '../app.js';
import Shell from './shell/Shell';
import './index.css';

const root = createRoot(document.getElementById('root'));

flushSync(() => {
  root.render(
    <TooltipProvider delayDuration={400}>
      <Shell />
    </TooltipProvider>,
  );
});

boot();

/* The boot splash (index.html) gives way once the shell has drawn its first
   frame. It stays up at least 3 s in all, its fade included, from when it
   first painted, so the bots get to greet each other even on a fast start;
   it never holds a ready app past that. It stops taking clicks the moment the fade starts. */
const splash = document.getElementById('boot');
if (splash) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    performance.mark('conn:app-painted');
    const shown = performance.getEntriesByName('first-paint')[0]?.startTime ?? 0;
    setTimeout(() => {
      splash.classList.add('bs-out');
      setTimeout(() => splash.remove(), 300);
    }, Math.max(0, shown + 2700 - performance.now()));
  }));
}
