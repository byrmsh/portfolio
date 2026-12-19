// Pure layout helpers for the building archetypes: dividing a facade into
// bays, fitting sign text, packing sign rectangles into an atlas, and seeded
// choices. No three.js and no DOM, so they run under vitest in node.

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Seeded uniform random numbers in [0, 1) (mulberry32). Same algorithm as lib/explorer/math. */
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length) % items.length];

export const range = (random: () => number, lo: number, hi: number) => lo + (hi - lo) * random();

/**
 * Splits a run of `length` metres into equal bays as close to `target` wide
 * as possible, never narrower than `min` (a run shorter than `min` is one
 * bay). Returns the bay centres relative to the run's centre and the bay width.
 */
export function divideBays(
  length: number,
  target: number,
  min = target * 0.7,
): { count: number; width: number; centres: number[] } {
  if (length <= 0) return { count: 0, width: 0, centres: [] };
  let count = Math.max(1, Math.round(length / target));
  while (count > 1 && length / count < min) count--;
  const width = length / count;
  const centres = Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * width);
  return { count, width, centres };
}

/**
 * Splits `length` into consecutive units whose widths lie in [min, max],
 * with seeded variety (terraced houses, shop units). Widths sum to `length`.
 */
export function splitUnits(
  length: number,
  min: number,
  max: number,
  random: () => number,
): number[] {
  if (length <= max) return [length];
  const count = clamp(
    Math.round(length / ((min + max) / 2)),
    Math.ceil(length / max),
    Math.floor(length / min),
  );
  const weights = Array.from({ length: count }, () => 0.8 + random() * 0.4);
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * length);
  // Weights can push a unit just past the bounds; even them out towards the mean.
  return widths
    .map((w) => clamp(w, min, max))
    .map((w, _, all) => {
      const sum = all.reduce((a, b) => a + b, 0);
      return (w * length) / sum;
    });
}

/** Storey count from the hint, clamped to what the archetype allows. */
export const storeysOf = (hint: number | undefined, lo: number, hi: number, fallback: number) =>
  clamp(Math.round(hint ?? fallback), lo, hi);

export interface FittedText {
  text: string;
  /** Font size in the caller's units. */
  size: number;
  truncated: boolean;
}

/**
 * Splits text into two lines at the word gap closest to its middle, for
 * signs too narrow for one line. Returns null when there is no gap.
 */
export function splitTwoLines(text: string): [string, string] | null {
  const words = text.trim().split(/\s+/);
  if (words.length < 2) return null;
  let best: [string, string] | null = null;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const score = Math.max(a.length, b.length);
    if (score < bestScore) {
      bestScore = score;
      best = [a, b];
    }
  }
  return best;
}

/**
 * Fits `text` into `maxWidth`: tries `maxSize`, shrinks down to `minSize`,
 * then truncates with an ellipsis at `minSize`. `measure(text, size)` returns
 * the rendered width (canvas measureText in the browser).
 */
export function fitText(
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  measure: (text: string, size: number) => number,
): FittedText {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return { text: '', size: maxSize, truncated: false };
  const width = measure(clean, maxSize);
  if (width <= maxWidth) return { text: clean, size: maxSize, truncated: false };
  // A hair under the exact ratio: text width is not perfectly linear in font size (hinting, rounding).
  const size = Math.max(minSize, ((maxSize * maxWidth) / width) * 0.97);
  if (measure(clean, size) <= maxWidth) return { text: clean, size, truncated: false };
  // Binary search the longest prefix that fits with an ellipsis.
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(clean.slice(0, mid).trimEnd() + '…', size) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return { text: lo > 0 ? clean.slice(0, lo).trimEnd() + '…' : '…', size, truncated: true };
}

export interface PackedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Shelf-packs rectangles (tallest first) into rows no wider than `maxWidth`,
 * with `pad` between them. Returns positions in input order and the used size.
 */
export function packShelves(
  sizes: { w: number; h: number }[],
  maxWidth: number,
  pad = 2,
): { rects: PackedRect[]; width: number; height: number } {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].h - sizes[a].h);
  const rects: PackedRect[] = new Array(sizes.length);
  let x = pad;
  let y = pad;
  let shelf = 0;
  let width = 0;
  for (const i of order) {
    const { w, h } = sizes[i];
    if (x + w + pad > maxWidth && x > pad) {
      y += shelf + pad;
      x = pad;
      shelf = 0;
    }
    rects[i] = { x, y, w, h };
    x += w + pad;
    shelf = Math.max(shelf, h);
    width = Math.max(width, x);
  }
  return { rects, width, height: y + shelf + pad };
}

/** Smallest power of two >= n (WebGL1-safe texture sizes and good mipmaps). */
export const pow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/** Exactly `count` labels: the first non-blank `signs` (at most 8), padded with ''. */
export function labelsFor(signs: readonly string[] | undefined, count: number): string[] {
  const list = (signs ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  return Array.from({ length: count }, (_, i) => (list.length ? (list[i] ?? '') : ''));
}
