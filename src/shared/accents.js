'use strict';
// The Accent setting: which colour stands in for Conn's orange as the brand.
// The renderer paints the window with it and main hands it to the overlay
// laid over a driven page, so both read this one table. Orange is the default
// and has no override: the stylesheet carries a light and a dark orange.

const ACCENTS = [
  { id: 'orange', label: 'Orange', hex: '#ff5a1f', light: '#f04d12' },
  { id: 'blue', label: 'Blue', hex: '#4f8cff' },
  { id: 'violet', label: 'Violet', hex: '#8b6cff' },
  { id: 'green', label: 'Green', hex: '#2fbf71' },
  { id: 'pink', label: 'Pink', hex: '#ec5c9a' },
  { id: 'teal', label: 'Teal', hex: '#1fb5ad' },
  { id: 'amber', label: 'Amber', hex: '#e8a33d' },
  { id: 'grey', label: 'Grey', hex: '#8e8e99' },
];

const DEFAULT_ACCENT = 'orange';

const accentOf = (id) => ACCENTS.find((a) => a.id === id) || ACCENTS[0];

// The hex for a theme, for anything that is not reading the stylesheet.
const accentHex = (id, theme) => {
  const a = accentOf(id);
  return (theme === 'light' && a.light) || a.hex;
};

// The stylesheet's convention: an HSL triple, "h s% l%".
function hslTriple(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  const pct = (v) => `${Math.round(v * 1000) / 10}%`;
  return `${Math.round(h)} ${pct(s)} ${pct(l)}`;
}

module.exports = { ACCENTS, DEFAULT_ACCENT, accentOf, accentHex, hslTriple };
