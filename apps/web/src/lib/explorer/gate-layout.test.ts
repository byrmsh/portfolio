import { describe, expect, it } from 'vitest';
import { gateDimensions, gateLayout } from './gate-layout';

describe('gateLayout', () => {
  it('stands two piers either side of the opening, carrying the lintel', () => {
    const { piers, lintel } = gateLayout(11.5, 8.6, 4.5, 3);
    expect(piers).toHaveLength(2);
    const [left, right] = piers;
    expect(left.x).toBeCloseTo(-right.x);
    expect(left.w).toBeCloseTo(0.805);
    expect(left.d).toBeCloseTo(1.3);
    // One row of signs: the lintel's underside at 2.5 + 0.62 + 0.55, a 1 m beam.
    expect(lintel.y).toBeCloseTo(3.67);
    expect(lintel.h).toBe(1);
    for (const p of piers) {
      expect(p.z).toBe(lintel.z);
      expect(p.h).toBeCloseTo(lintel.y + lintel.h);
    }
    // The lintel spans both piers with 0.1 m to spare on each side.
    expect(lintel.w / 2).toBeCloseTo(right.x + right.w / 2 + 0.1);
    // The gate sits behind the facade, inside the plot.
    expect(lintel.z + lintel.d / 2).toBeLessThan(4.5);
  });

  it('opens wide enough for the signs, up to the plot width', () => {
    const one = gateDimensions(30, 8, 4, 1);
    const eight = gateDimensions(30, 8, 4, 8);
    expect(one.centre).toBeCloseTo(4.2);
    expect(eight.rows).toBe(2);
    expect(eight.cols).toBe(4);
    expect(eight.centre).toBeCloseTo(4 * 1.9 + 0.5);
    const narrow = gateDimensions(5, 8, 4, 8);
    expect(narrow.centre).toBeCloseTo(5 - 2 * 0.7 - 0.2);
  });

  it('raises the lintel for a second row of signs', () => {
    expect(gateLayout(12, 8, 4, 4).lintel.y - gateLayout(12, 8, 4, 3).lintel.y).toBeCloseTo(0.62);
  });

  it('thins the piers on a shallow plot', () => {
    const { piers, lintel } = gateLayout(10, 1.5, 0.95, 2);
    expect(lintel.d).toBeCloseTo(1.1);
    expect(piers[0].d).toBeCloseTo(1.1);
  });
});
