import { describe, expect, it } from 'vitest';
import { planCity } from './city';
import { cityBlocks, outskirtLots, outskirtsStrip } from './townscape';
import type { BlockSpec } from './types';

const block = (id: number, x: number, y: number, w: number, h: number): BlockSpec => ({
  id: `b${id}`,
  kind: 'content',
  nodeId: id,
  rect: { x, y, w, h },
  label: '',
});

const plan = planCity(
  [
    block(1, 0, 0, 1280, 64),
    block(2, 64, 120, 1152, 300),
    block(3, 64, 460, 360, 900),
    block(4, 460, 460, 360, 240),
    block(5, 856, 460, 360, 240),
    block(6, 64, 1400, 1152, 200),
  ],
  { pageWidth: 1280 },
);

const inside = (
  p: { x: number; z: number },
  r: { x0: number; x1: number; z0: number; z1: number },
) => p.x >= r.x0 - 1e-6 && p.x <= r.x1 + 1e-6 && p.z >= r.z0 - 1e-6 && p.z <= r.z1 + 1e-6;

describe('cityBlocks', () => {
  const slabs = cityBlocks(plan);

  it('paves under every building, so no lawn shows inside the town', () => {
    for (const b of plan.buildings) {
      const corners = [
        { x: b.x0, z: b.zFront },
        { x: b.x1, z: b.zFront - b.depth },
      ];
      expect(slabs.some((s) => corners.every((c) => inside(c, s)))).toBe(true);
    }
  });

  it('leaves every street node on the road, outside the slabs', () => {
    for (const n of plan.graph.nodes)
      expect(slabs.some((s) => n.x > s.x0 && n.x < s.x1 && n.z > s.z0 && n.z < s.z1)).toBe(false);
  });
});

describe('outskirts', () => {
  const strip = outskirtsStrip(plan);
  const lots = outskirtLots(plan, 30);

  it('lines the ring roads with at most the given number of buildings, on the strip', () => {
    expect(lots.length).toBeGreaterThan(8);
    expect(lots.length).toBeLessThanOrEqual(30);
    for (const lot of lots) expect(strip.some((s) => inside(lot, s))).toBe(true);
  });

  it('keeps outskirts buildings off the town and off each other', () => {
    const { minX, maxX, minZ, maxZ } = plan.bounds;
    const box = (l: (typeof lots)[number]) => {
      const side = Math.abs(Math.sin(l.rotation)) > 0.5;
      const hx = (side ? l.depth : l.width) / 2;
      const hz = (side ? l.width : l.depth) / 2;
      return { x0: l.x - hx, x1: l.x + hx, z0: l.z - hz, z1: l.z + hz };
    };
    const boxes = lots.map(box);
    for (const b of boxes) {
      const overlapsTown = b.x0 < maxX && b.x1 > minX && b.z0 < maxZ && b.z1 > minZ;
      expect(overlapsTown).toBe(false);
    }
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        expect(a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1).toBe(false);
      }
  });
});
