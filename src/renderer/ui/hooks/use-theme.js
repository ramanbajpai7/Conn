import { useEffect, useState } from 'react';

import { themeState } from '../../app.js';

const read = () => themeState();

// What the window is painted in right now: the preference ('system' included)
// and the light or dark it currently means. Following the system
// means following it while the window is open, not only at launch, so this
// watches the media query as well as the settings file.
export function useTheme() {
  const [theme, setTheme] = useState(read);

  useEffect(() => {
    const sync = () => setTheme(read());
    const offSettings = window.conn.settings.onChanged(sync);
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', sync);
    return () => { offSettings?.(); media.removeEventListener('change', sync); };
  }, []);

  return theme;
}
