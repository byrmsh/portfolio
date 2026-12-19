// Small procedural surface textures (asphalt, paving, lawn), drawn once per
// session into canvases and tiled in world space. Seeded, so every visit
// looks the same.

import { CanvasTexture, Color, RepeatWrapping, SRGBColorSpace } from 'three';

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise: a coarse random grid sampled with wrap-around and smooth interpolation. */
function valueNoise(size: number, cells: number, random: () => number): Float32Array {
  const grid = Array.from({ length: cells * cells }, random);
  const out = new Float32Array(size * size);
  const at = (x: number, y: number) => grid[((y + cells) % cells) * cells + ((x + cells) % cells)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
      const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
      out[y * size + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

function toTexture(canvas: HTMLCanvasElement, anisotropy: number): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

function paint(
  size: number,
  shade: (x: number, y: number) => [number, number, number],
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = shade(x, y);
      const i = (y * size + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** sRGB bytes of a CSS colour (canvas pixels are sRGB; Color stores linear values). */
const rgb = (hex: string): [number, number, number] => {
  const c = new Color(hex).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
  return [c.r * 255, c.g * 255, c.b * 255];
};
const scale = ([r, g, b]: [number, number, number], k: number): [number, number, number] => [
  r * k,
  g * k,
  b * k,
];
const mix = (
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Asphalt: fine aggregate grain over broad patch tones. Tiles every 4 m. */
export function asphaltTexture(base: string, anisotropy: number): CanvasTexture {
  const size = 256;
  const random = mulberry32(11);
  const patches = valueNoise(size, 4, random);
  const mottle = valueNoise(size, 16, random);
  const c = rgb(base);
  return toTexture(
    paint(size, (x, y) => {
      const i = y * size + x;
      const grain = (random() - 0.5) * 0.16;
      const k = 0.92 + patches[i] * 0.12 + mottle[i] * 0.06 + grain;
      return scale(c, k);
    }),
    anisotropy,
  );
}

/** Concrete pavers on a 0.6 m grid with grout lines. The texture spans 2.4 m (4 x 4 pavers). */
export function pavingTexture(base: string, anisotropy: number): CanvasTexture {
  const size = 256;
  const random = mulberry32(23);
  const stone = valueNoise(size, 8, random);
  const tints = Array.from({ length: 16 }, () => 0.96 + random() * 0.07);
  const c = rgb(base);
  const cell = size / 4;
  return toTexture(
    paint(size, (x, y) => {
      const gx = x % cell;
      const gy = y % cell;
      const grout = gx < 1.5 || gy < 1.5;
      const tint = tints[Math.floor(y / cell) * 4 + Math.floor(x / cell)];
      const k = grout ? 0.88 : tint * (0.97 + stone[y * size + x] * 0.05 + (random() - 0.5) * 0.04);
      return scale(c, k);
    }),
    anisotropy,
  );
}

/** Lawn: two-tone mottled green with a pair of mower stripes. Spans 8 m. */
export function lawnTexture([light, dark]: [string, string], anisotropy: number): CanvasTexture {
  const size = 256;
  const random = mulberry32(37);
  const blotch = valueNoise(size, 6, random);
  const fine = valueNoise(size, 32, random);
  const a = rgb(light);
  const b = rgb(dark);
  return toTexture(
    paint(size, (x, y) => {
      const i = y * size + x;
      const stripe = x < size / 2 ? 1.03 : 0.97;
      const base = mix(a, b, blotch[i] * 0.8 + fine[i] * 0.2);
      return scale(base, stripe * (0.95 + (random() - 0.5) * 0.12 + fine[i] * 0.05));
    }),
    anisotropy,
  );
}
