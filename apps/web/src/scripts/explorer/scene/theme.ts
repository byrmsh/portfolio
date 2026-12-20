// Scene palette per site theme: a soft daylight street for the light theme
// and a blue-hour street (lit windows, moonlight) for the dark one. Surface
// colours follow plan revision 1 (R1.2); buildings take the theme's mode and
// the site's accent colour from the live CSS.

import { Color } from 'three';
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
  /** Street furniture and trees; `glow` is the lamp light at dusk. */
  props: {
    canopy: [string, string];
    conifer: string;
    trunk: string;
    metal: string;
    wood: string;
    bin: string;
    band: string;
    glass: string;
    glow: string;
  };
  exposure: number;
}

const day: Omit<Palette, 'accent'> = {
  dusk: false,
  sky: { zenith: '#7eaee0', horizon: '#e9eef2', glow: '#fff4dc' },
  fog: { color: '#e4eaef', near: 38, far: 330 },
  hemi: { sky: '#eaf1f8', ground: '#a4ad96', intensity: 1.55 },
  sun: { color: '#fff1dc', intensity: 2.5, direction: [-0.52, 0.7, 0.49] },
  asphalt: '#4d4d55',
  paving: '#e7e5e4',
  marking: '#fafaf9',
  markingOpacity: 0.85,
  lawn: ['#7c9a6a', '#6b8a5c'],
  roadDetail: { gutter: '#3c3c43', cover: '#35353b', rim: '#6b6b72' },
  props: {
    canopy: ['#5f8a5a', '#4e7a4c'],
    conifer: '#3f6b4a',
    trunk: '#78716c',
    metal: '#3f4148',
    wood: '#a47148',
    bin: '#2f4a3c',
    band: '#e7e5e4',
    glass: '#e5e7eb',
    glow: '#fde68a',
  },
  exposure: 1,
};

const dusk: Omit<Palette, 'accent'> = {
  dusk: true,
  // Blue hour rather than pitch black: the street stays legible and windows glow.
  sky: { zenith: '#0b1430', horizon: '#2a3552', glow: '#3a4670' },
  fog: { color: '#262f47', near: 36, far: 290 },
  hemi: { sky: '#b6bac8', ground: '#3e423a', intensity: 2.6 },
  sun: { color: '#d6defa', intensity: 1.7, direction: [0.45, 0.72, 0.53] },
  asphalt: '#2b2c33',
  paving: '#4b4c55',
  marking: '#c3c3ca',
  markingOpacity: 0.6,
  lawn: ['#34503c', '#2b4433'],
  roadDetail: { gutter: '#222228', cover: '#1d1d22', rim: '#45454d' },
  props: {
    canopy: ['#2f5236', '#284a30'],
    conifer: '#22412d',
    trunk: '#57524e',
    metal: '#2b2d33',
    wood: '#6b4a32',
    bin: '#22352b',
    band: '#9ca3af',
    glass: '#fef3c7',
    glow: '#fde68a',
  },
  exposure: 1.2,
};

/** Whether the site shows its dark theme (Layout.astro sets data-theme from the system scheme). */
export function siteIsDark(): boolean {
  return document.documentElement.dataset.theme === 'dark';
}

function accentOf(): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() ||
    '#10b981'
  );
}

export function readPalette(): Palette {
  return { ...(siteIsDark() ? dusk : day), accent: accentOf() };
}

/** Both palettes, for blending between them while the site's theme changes. */
export interface Themes {
  day: Palette;
  dusk: Palette;
}

export function readThemes(): Themes {
  const accent = accentOf();
  return { day: { ...day, accent }, dusk: { ...dusk, accent } };
}

const scratch = new Color();

/** `out` set to colour `a` blended `t` of the way to `b` (in linear light). */
export function mixColor(out: Color, a: string, b: string, t: number): Color {
  return out.set(a).lerp(scratch.set(b), t);
}

/**
 * A material colour that turns a texture painted in `base` into one painted
 * in the blend of `a` and `b`: the procedural textures are their base colour
 * times a pattern, so scaling by the ratio repaints them.
 */
export function retint(out: Color, base: string, a: string, b: string, t: number): Color {
  mixColor(out, a, b, t);
  const c = scratch.set(base);
  out.r /= Math.max(c.r, 1e-4);
  out.g /= Math.max(c.g, 1e-4);
  out.b /= Math.max(c.b, 1e-4);
  return out;
}

export const mixNumber = (a: number, b: number, t: number) => a + (b - a) * t;

export function buildingTheme(palette: Palette): BuildingTheme {
  return { mode: palette.dusk ? 'dusk' : 'day', accent: palette.accent };
}
