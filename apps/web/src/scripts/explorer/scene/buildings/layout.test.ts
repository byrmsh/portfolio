import { describe, expect, it } from 'vitest';
import {
  divideBays,
  fitText,
  labelsFor,
  packShelves,
  pow2,
  rng,
  splitTwoLines,
  splitUnits,
  storeysOf,
} from './layout';

// A fake monospace measure: every character is 0.6 of the font size wide.
const mono = (text: string, size: number) => text.length * size * 0.6;

describe('rng', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = rng(42);
    const b = rng(42);
    const values = Array.from({ length: 200 }, () => a());
    expect(values).toEqual(Array.from({ length: 200 }, () => b()));
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(rng(43)()).not.toBe(values[0]);
  });
});

describe('divideBays', () => {
  it('splits a run into equal bays near the target width', () => {
    const bays = divideBays(12, 4);
    expect(bays.count).toBe(3);
    expect(bays.width).toBeCloseTo(4);
    expect(bays.centres).toEqual([-4, 0, 4]);
  });
  it('never makes bays narrower than min', () => {
    const bays = divideBays(7, 4, 3.8);
    expect(bays.count).toBe(1);
    expect(bays.width).toBe(7);
  });
  it('returns no bays for an empty run', () => {
    expect(divideBays(0, 4).count).toBe(0);
  });
});

describe('splitUnits', () => {
  it('keeps a short run whole', () => {
    expect(splitUnits(6, 5, 9, rng(1))).toEqual([6]);
  });
  it('fills the length with units roughly inside the range', () => {
    for (const length of [10, 17, 23, 40]) {
      const units = splitUnits(length, 5, 9, rng(length));
      expect(units.reduce((a, b) => a + b, 0)).toBeCloseTo(length);
      for (const u of units) {
        expect(u).toBeGreaterThan(5 * 0.9);
        expect(u).toBeLessThan(9 * 1.1);
      }
    }
  });
});

describe('storeysOf', () => {
  it('clamps the hint and falls back when absent', () => {
    expect(storeysOf(9, 1, 4, 2)).toBe(4);
    expect(storeysOf(0, 1, 4, 2)).toBe(1);
    expect(storeysOf(undefined, 1, 4, 2)).toBe(2);
  });
});

describe('fitText', () => {
  it('keeps text that fits at the full size', () => {
    expect(fitText('Shop', 100, 20, 8, mono)).toEqual({ text: 'Shop', size: 20, truncated: false });
  });
  it('shrinks before it truncates', () => {
    const fit = fitText('Corner Shop', 100, 20, 8, mono);
    expect(fit.truncated).toBe(false);
    expect(fit.size).toBeLessThan(20);
    expect(mono(fit.text, fit.size)).toBeLessThanOrEqual(100);
  });
  it('ellipsizes at the minimum size when shrinking is not enough', () => {
    const fit = fitText('A very long chapter title indeed', 60, 20, 10, mono);
    expect(fit.truncated).toBe(true);
    expect(fit.size).toBe(10);
    expect(fit.text.endsWith('…')).toBe(true);
    expect(mono(fit.text, fit.size)).toBeLessThanOrEqual(60);
  });
  it('collapses whitespace and handles empty text', () => {
    expect(fitText('  a   b ', 100, 10, 5, mono).text).toBe('a b');
    expect(fitText('   ', 100, 10, 5, mono).text).toBe('');
  });
});

describe('splitTwoLines', () => {
  it('breaks at the most balanced word gap', () => {
    expect(splitTwoLines('Corner Shop')).toEqual(['Corner', 'Shop']);
    expect(splitTwoLines('The Old Corner Shop')).toEqual(['The Old', 'Corner Shop']);
  });
  it('returns null for one word', () => {
    expect(splitTwoLines('Records')).toBeNull();
  });
});

describe('packShelves', () => {
  it('places rectangles without overlap inside the width', () => {
    const sizes = [
      { w: 50, h: 10 },
      { w: 30, h: 30 },
      { w: 60, h: 20 },
      { w: 20, h: 5 },
    ];
    const { rects, width, height } = packShelves(sizes, 100, 2);
    expect(width).toBeLessThanOrEqual(100);
    rects.forEach((a, i) => {
      expect(a.w).toBe(sizes[i].w);
      expect(a.x + a.w).toBeLessThanOrEqual(100);
      expect(a.y + a.h).toBeLessThanOrEqual(height);
      rects.forEach((b, j) => {
        if (i >= j) return;
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap).toBe(false);
      });
    });
  });
});

describe('pow2 and labelsFor', () => {
  it('rounds up to a power of two', () => {
    expect([1, 3, 64, 65].map(pow2)).toEqual([1, 4, 64, 128]);
  });
  it('trims, drops blanks, caps at eight and pads', () => {
    expect(labelsFor([' a ', '', 'b'], 3)).toEqual(['a', 'b', '']);
    expect(labelsFor(undefined, 2)).toEqual(['', '']);
    expect(
      labelsFor(
        Array.from({ length: 12 }, (_, i) => `s${i}`),
        10,
      ).filter(Boolean),
    ).toHaveLength(8);
  });
});
