// The town palette: one cohesive set of soft architectural colours for the
// day theme, and its blue-hour counterpart for dusk. Dusk colours are derived
// from the day ones (darker, a little desaturated, pulled towards the blue of
// the evening sky) so the two themes always agree; lit windows, lamps and
// signs then glow through the material's per-vertex emission.

import { Color, SRGBColorSpace } from 'three';
import type { BuildingTheme } from './index';

const DAY = {
  // Plaster and render: warm stone, sand, sage, mist blue, blush, pale ochre.
  plaster: ['#ece5d8', '#e6d6c3', '#d6dfd2', '#d5dde4', '#ead8cf', '#ece0bf'],
  brick: ['#b8735c', '#a8644f', '#c28a6c'],
  stone: '#cfc8bc',
  stoneDark: '#9c958b',
  plinth: '#a29b91',
  trim: '#f6f3ec',
  timber: '#8b6b55',
  timberDark: '#5e4838',
  frame: '#3f3f46',
  metal: '#a1a1aa',
  metalDark: '#52525b',
  iron: '#2e2e34',
  concrete: '#c9c6c0',
  concreteDark: '#a8a59f',
  roofSlate: '#5d6672',
  roofTile: '#b4644c',
  roofZinc: '#7b7f87',
  roofCopper: '#7fae99',
  roofTar: '#6e6c69',
  glass: '#8ea4b8',
  glassDeep: '#5e7487',
  white: '#f8f7f3',
  door: ['#3f6b5c', '#7a4b3a', '#3f4f6b', '#5b5b63', '#8a6a3e'],
  awning: ['#10b981', '#c25b4a', '#5b7a99', '#d4a24c', '#6f8f6a', '#8c6d9c'],
  leaf: ['#7f9f63', '#6b8f56', '#8fae6c', '#5f8250'],
  trunk: '#7a5a44',
  lawn: '#88a56f',
  path: '#ddd5c6',
  water: '#7fb2c4',
  pot: '#b9775e',
  mail: '#d9a441',
  red: '#c8483c',
  vinyl: '#1f1f24',
  warn: '#e0b341',
};

export type PaletteKey = keyof typeof DAY;

/** Resolved palette: every entry a linear-space Color, theme applied. */
export interface TownPalette {
  mode: 'day' | 'dusk';
  dusk: boolean;
  accent: Color;
  accentDark: Color;
  c: { [K in keyof typeof DAY]: (typeof DAY)[K] extends string[] ? Color[] : Color };
  /** Window light colours at dusk (warm, warmer, cool screen light). */
  lit: Color[];
  lamp: Color;
  /** Status LEDs. */
  ok: Color;
  alert: Color;
  /** Sign text and board colours in canvas CSS form (sRGB), theme applied. */
  css: { board: string; boardInk: string; paper: string; ink: string; accent: string };
}

const DUSK_TINT = new Color().setStyle('#46507a', SRGBColorSpace);

/** Blue-hour version of a day colour. */
function duskify(day: Color): Color {
  const hsl = { h: 0, s: 0, l: 0 };
  day.getHSL(hsl, SRGBColorSpace);
  const c = new Color().setHSL(hsl.h, hsl.s * 0.55, hsl.l * 0.6, SRGBColorSpace);
  return c.lerp(DUSK_TINT, 0.22);
}

const toCss = (c: Color) => `#${c.getHexString(SRGBColorSpace)}`;

const cache = new Map<string, TownPalette>();

export function townPalette(theme: BuildingTheme): TownPalette {
  const key = `${theme.mode}|${theme.accent}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dusk = theme.mode === 'dusk';
  const resolve = (hex: string) => {
    const c = new Color().setStyle(hex, SRGBColorSpace);
    return dusk ? duskify(c) : c;
  };
  const c = {} as TownPalette['c'];
  for (const [name, value] of Object.entries(DAY)) {
    (c as Record<string, Color | Color[]>)[name] = Array.isArray(value)
      ? value.map(resolve)
      : resolve(value);
  }
  // Glass reads dark-blue at dusk (unlit panes), bright windows come from emission.
  if (dusk) {
    c.glass = new Color().setStyle('#2a3148', SRGBColorSpace);
    c.glassDeep = new Color().setStyle('#1e2436', SRGBColorSpace);
  }
  const accentDay = new Color().setStyle(theme.accent || '#10b981', SRGBColorSpace);
  const accent = dusk ? accentDay.clone().multiplyScalar(0.8) : accentDay;
  const accentDark = accentDay.clone().multiplyScalar(0.55);
  const palette: TownPalette = {
    mode: theme.mode,
    dusk,
    accent,
    accentDark,
    c,
    lit: ['#ffd9a0', '#ffc77a', '#fbe7c4', '#cfe0ff'].map((h) =>
      new Color().setStyle(h, SRGBColorSpace),
    ),
    lamp: new Color().setStyle('#ffd59a', SRGBColorSpace),
    ok: accentDay.clone(),
    alert: new Color().setStyle('#ff5a4a', SRGBColorSpace),
    css: dusk
      ? {
          board: '#22252f',
          boardInk: '#f5efe2',
          paper: '#d9d2c3',
          ink: '#1c1c22',
          accent: toCss(accentDay),
        }
      : {
          board: '#2f3036',
          boardInk: '#f7f3ea',
          paper: '#f6f2e8',
          ink: '#27272a',
          accent: toCss(accentDay),
        },
  };
  cache.set(key, palette);
  return palette;
}
