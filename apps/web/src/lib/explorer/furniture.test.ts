import { describe, expect, it } from 'vitest';
import { planCity } from './city';
import { ROAD_M } from './constants';
import { furnish, streetPaint } from './furniture';
import { cityBlocks, streetLines } from './townscape';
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
    block(6, 64, 1400, 700, 200),
  ],
  { pageWidth: 1280 },
);

const { avenues, west, east } = streetLines(plan);
const onRoad = (x: number, z: number) =>
  avenues.some(
    (a) => Math.abs(z - a) < ROAD_M / 2 && x > west - ROAD_M / 2 && x < east + ROAD_M / 2,
  ) ||
  [west, east].some((r) => Math.abs(x - r) < ROAD_M / 2 && z > avenues[0] && z < avenues.at(-1)!);
const inBuilding = (x: number, z: number) =>
  plan.buildings.some((b) => x > b.x0 && x < b.x1 && z < b.zFront && z > b.zFront - b.depth);

describe('furnish', () => {
  const f = furnish(plan);

  it('is the same on every visit', () => {
    expect(furnish(plan)).toEqual(f);
  });

  it('keeps lamps, bollards, benches and bins off the roads and out of buildings', () => {
    for (const s of [...f.lamps, ...f.bollards, ...f.benches, ...f.bins]) {
      expect(onRoad(s.x, s.z)).toBe(false);
      expect(inBuilding(s.x, s.z)).toBe(false);
    }
    expect(f.lamps.length).toBeGreaterThan(8);
  });

  it('turns every lamp arm towards the nearest road', () => {
    for (const l of f.lamps) {
      const reach = { x: l.x + Math.sin(l.rotation) * 1, z: l.z + Math.cos(l.rotation) * 1 };
      expect(onRoad(reach.x, reach.z)).toBe(true);
    }
  });

  it('lays lawns inside the paved blocks, clear of the buildings', () => {
    const slabs = cityBlocks(plan);
    expect(f.lawns.length).toBeGreaterThan(0);
    for (const l of f.lawns) {
      expect(slabs.some((s) => l.x0 >= s.x0 && l.x1 <= s.x1 && l.z0 >= s.z0 && l.z1 <= s.z1)).toBe(
        true,
      );
      for (const b of plan.buildings) {
        const overlap = l.x0 < b.x1 && l.x1 > b.x0 && l.z0 < b.zFront && l.z1 > b.zFront - b.depth;
        expect(overlap).toBe(false);
      }
    }
  });

  it('plants trees only on lawns or beyond the outskirts, never on a road', () => {
    for (const t of [...f.trees, ...f.woods, ...f.conifers]) {
      expect(onRoad(t.x, t.z)).toBe(false);
      expect(inBuilding(t.x, t.z)).toBe(false);
    }
    expect(f.trees.length + f.woods.length + f.conifers.length).toBeLessThanOrEqual(260);
  });
});

describe('streetPaint', () => {
  const p = streetPaint(plan);

  it('paints crossings and stop lines on the roads', () => {
    expect(p.paint.length).toBeGreaterThan(20);
    for (const r of p.paint) {
      expect(onRoad((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2)).toBe(true);
    }
  });

  it('puts gutters, drains and manholes on the roads', () => {
    for (const r of [...p.gutters, ...p.drains]) {
      expect(onRoad((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2)).toBe(true);
    }
    for (const m of p.manholes) expect(onRoad(m.x, m.z)).toBe(true);
  });
});

describe('furnish around the gate', () => {
  it('keeps lamps off the sidewalk in front of the gate', () => {
    const gate = plan.buildings.find((b) => b.design.archetype === 'gate');
    if (!gate) return;
    const kerb = gate.zFront + 1.6;
    const inFront = furnish(plan).lamps.filter(
      (l) => l.x > gate.x0 && l.x < gate.x1 && l.z < kerb && l.z > gate.zFront,
    );
    expect(inFront).toEqual([]);
  });
});
