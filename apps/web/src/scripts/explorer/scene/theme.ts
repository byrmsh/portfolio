// Scene palette per site theme: a soft daylight street for the light theme
// and a night street (glowing facades, moonlight) for the dark one. Surface
// colours follow plan revision 1 (R1.2); the page background comes from the
// live CSS so the transition starts on exactly the page's colour.

export interface Palette {
  night: boolean;
  pageBg: string;
  sky: { zenith: string; horizon: string; glow: string };
  fog: { color: string; near: number; far: number };
  hemi: { sky: string; ground: string; intensity: number };
  sun: { color: string; intensity: number; direction: [number, number, number] };
  asphalt: string;
  paving: string;
  kerb: string;
  marking: string;
  markingOpacity: number;
  lawn: [string, string];
  /** Facade walls: a few muted architectural tones, mixed with the block's own colour. */
  walls: string[];
  frame: string;
  roof: string;
  /** Upper-storey windows; at night, lit ones glow and `glassDark` ones are unlit. */
  glass: string;
  glassDark: string;
  exposure: number;
}

const day: Omit<Palette, 'pageBg'> = {
  night: false,
  sky: { zenith: '#7eaee0', horizon: '#e9eef2', glow: '#fff4dc' },
  fog: { color: '#e4eaef', near: 50, far: 380 },
  hemi: { sky: '#eaf1f8', ground: '#a4ad96', intensity: 1.55 },
  sun: { color: '#fff1dc', intensity: 2.5, direction: [-0.52, 0.7, 0.49] },
  asphalt: '#4d4d55',
  paving: '#e7e5e4',
  kerb: '#d4d4d4',
  marking: '#fafaf9',
  markingOpacity: 0.85,
  lawn: ['#7c9a6a', '#6b8a5c'],
  walls: ['#e8e1d4', '#dcd8d1', '#d7ddd2', '#e6d7cc', '#d3d9e0', '#e2dccf'],
  frame: '#3f3f46',
  roof: '#b9b4ab',
  glass: '#5b6b7c',
  glassDark: '#5b6b7c',
  exposure: 1,
};

const night: Omit<Palette, 'pageBg'> = {
  night: true,
  // Blue hour rather than pitch black: the street stays legible and the facades glow.
  sky: { zenith: '#0b1430', horizon: '#2a3552', glow: '#3a4670' },
  fog: { color: '#262f47', near: 45, far: 320 },
  hemi: { sky: '#b6bac8', ground: '#3e423a', intensity: 2.6 },
  sun: { color: '#d6defa', intensity: 1.7, direction: [0.45, 0.72, 0.53] },
  asphalt: '#2b2c33',
  paving: '#4b4c55',
  kerb: '#5a5b66',
  marking: '#c3c3ca',
  markingOpacity: 0.6,
  lawn: ['#34503c', '#2b4433'],
  walls: ['#62646d', '#6b6061', '#5c6862', '#67626e', '#5e6873', '#68645e'],
  frame: '#16161a',
  roof: '#2e2f38',
  glass: '#f3cf8e',
  glassDark: '#1d2230',
  exposure: 1.2,
};

export function readPalette(): Palette {
  const root = document.documentElement;
  const dark = root.dataset.theme === 'dark';
  const pageBg =
    getComputedStyle(root).getPropertyValue('--page-bg').trim() || (dark ? '#09090b' : '#f5f5f4');
  return { ...(dark ? night : day), pageBg };
}
