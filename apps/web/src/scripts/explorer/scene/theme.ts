// Scene palette per site theme: a soft daylight street for the light theme
// and a blue-hour street (lit windows, moonlight) for the dark one. Surface
// colours follow plan revision 1 (R1.2); buildings take the theme's mode and
// the site's accent colour from the live CSS.

import type { BuildingTheme } from './building-kit';

export interface Palette {
  /** The dark site theme: the street at dusk (the same word as BuildingTheme.mode and TownPalette.dusk). */
  dusk: boolean;
  /** The site's accent colour (--color-accent), for building trim and signs. */
  accent: string;
  sky: { zenith: string; horizon: string; glow: string };
  fog: { color: string; near: number; far: number };
  hemi: { sky: string; ground: string; intensity: number };
  sun: { color: string; intensity: number; direction: [number, number, number] };
  asphalt: string;
  paving: string;
  marking: string;
  markingOpacity: number;
  lawn: [string, string];
  /** Gutters along the kerbs, manhole covers and drains, and the rims round the covers. */
  roadDetail: { gutter: string; cover: string; rim: string };
  exposure: number;
}

const day: Omit<Palette, 'accent'> = {
  dusk: false,
  sky: { zenith: '#7eaee0', horizon: '#e9eef2', glow: '#fff4dc' },
  fog: { color: '#e4eaef', near: 50, far: 380 },
  hemi: { sky: '#eaf1f8', ground: '#a4ad96', intensity: 1.55 },
  sun: { color: '#fff1dc', intensity: 2.5, direction: [-0.52, 0.7, 0.49] },
  asphalt: '#4d4d55',
  paving: '#e7e5e4',
  marking: '#fafaf9',
  markingOpacity: 0.85,
  lawn: ['#7c9a6a', '#6b8a5c'],
  roadDetail: { gutter: '#3c3c43', cover: '#35353b', rim: '#6b6b72' },
  exposure: 1,
};

const dusk: Omit<Palette, 'accent'> = {
  dusk: true,
  // Blue hour rather than pitch black: the street stays legible and windows glow.
  sky: { zenith: '#0b1430', horizon: '#2a3552', glow: '#3a4670' },
  fog: { color: '#262f47', near: 45, far: 320 },
  hemi: { sky: '#b6bac8', ground: '#3e423a', intensity: 2.6 },
  sun: { color: '#d6defa', intensity: 1.7, direction: [0.45, 0.72, 0.53] },
  asphalt: '#2b2c33',
  paving: '#4b4c55',
  marking: '#c3c3ca',
  markingOpacity: 0.6,
  lawn: ['#34503c', '#2b4433'],
  roadDetail: { gutter: '#222228', cover: '#1d1d22', rim: '#45454d' },
  exposure: 1.2,
};

export function readPalette(): Palette {
  const root = document.documentElement;
  const dark = root.dataset.theme === 'dark';
  const accent = getComputedStyle(root).getPropertyValue('--color-accent').trim() || '#10b981';
  return { ...(dark ? dusk : day), accent };
}

export function buildingTheme(palette: Palette): BuildingTheme {
  return { mode: palette.dusk ? 'dusk' : 'day', accent: palette.accent };
}
