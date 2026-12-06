import { useEffect, useState } from 'react';

/* Setup is drawn for a window about 1180 by 740. A bigger window scales the
   whole column (text, cards, the bot, buttons and the gaps between them)
   rather than leaving a small island in the middle, up to 1.3 times; a
   smaller one keeps it at 1, and scrolls. CSS zoom, so layout and hit
   testing scale with it. */
const BASE = { width: 1180, height: 740 };
// For a step's menu, which renders outside the column: the same scale.
export const SETUP_POPUP = { zoom: 'var(--setup-scale, 1)' };
const MAX_SCALE = 1.3;
function setupScale() {
  const fit = Math.min(window.innerWidth / BASE.width, window.innerHeight / BASE.height);
  return Math.round(Math.min(MAX_SCALE, Math.max(1, fit)) * 100) / 100;
}
export function useSetupScale() {
  const [scale, setScale] = useState(setupScale);
  useEffect(() => {
    const on = () => setScale(setupScale());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  // Menus portal out of the column; SETUP_POPUP takes the same scale.
  useEffect(() => {
    document.documentElement.style.setProperty('--setup-scale', String(scale));
    return () => document.documentElement.style.removeProperty('--setup-scale');
  }, [scale]);
  return scale;
}
