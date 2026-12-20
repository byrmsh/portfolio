// The ground between the streets (plan R3.2, R3.7): every city block is one
// paved slab, so no lawn shows between a sidewalk and a road, and a ring of
// plain houses and shops lines the outer side of the ring roads, so the town
// does not end in an empty field. Pure; scene/city-mesh.ts builds from it.

import { LANE_GAP_M, ROAD_M, SIDEWALK_M } from './constants';
import { seededRandom } from './math';
import type { Archetype, CityPlan } from './types';

export interface GroundRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Lot {
  /** Footprint centre. */
  x: number;
  z: number;
  width: number;
  depth: number;
  /** Rotation about Y that turns the building's front (+z) towards the road. */
  rotation: number;
  archetype: Archetype;
  seed: number;
}

/** Depth of the outskirts strip beyond the ring roads (m). */
export const OUTSKIRTS_M = 13;
const LANE_W = LANE_GAP_M - 2 * SIDEWALK_M;

/** The avenue rows (z, north to south) and the two ring roads (x). */
export function streetLines(plan: CityPlan) {
  const horizontal = plan.segments.filter((s) => s.kind === 'avenue' && s.az === s.bz);
  const avenues = [...new Set(horizontal.map((s) => s.az))].sort((a, b) => a - b);
  const rings = plan.segments.filter((s) => s.kind === 'avenue' && s.ax === s.bx).map((s) => s.ax);
  return { avenues, west: Math.min(...rings), east: Math.max(...rings) };
}

/** Paved city blocks: between consecutive avenues, split by the lanes and closed by the ring roads. */
export function cityBlocks(plan: CityPlan): GroundRect[] {
  const { avenues, west, east } = streetLines(plan);
  const out: GroundRect[] = [];
  for (let r = 0; r + 1 < avenues.length; r++) {
    const z0 = avenues[r] + ROAD_M / 2;
    const z1 = avenues[r + 1] - ROAD_M / 2;
    const lanes = plan.segments
      .filter((s) => s.kind === 'lane' && Math.abs(s.az - avenues[r]) < 1e-6)
      .map((s) => s.ax)
      .sort((a, b) => a - b);
    let x0 = west + ROAD_M / 2;
    for (const lane of lanes) {
      out.push({ x0, x1: lane - LANE_W / 2, z0, z1 });
      x0 = lane + LANE_W / 2;
    }
    out.push({ x0, x1: east - ROAD_M / 2, z0, z1 });
  }
  return out.filter((r) => r.x1 - r.x0 > 0.2 && r.z1 - r.z0 > 0.2);
}

/** The paved strip around the outside of the ring roads, as four rects (north, south, west, east). */
export function outskirtsStrip(plan: CityPlan): GroundRect[] {
  const { avenues, west, east } = streetLines(plan);
  const north = avenues[0] - ROAD_M / 2;
  const south = avenues[avenues.length - 1] + ROAD_M / 2;
  const w = west - ROAD_M / 2;
  const e = east + ROAD_M / 2;
  const d = OUTSKIRTS_M;
  return [
    { x0: w - d, x1: e + d, z0: north - d, z1: north },
    { x0: w - d, x1: e + d, z0: south, z1: south + d },
    { x0: w - d, x1: w, z0: north, z1: south },
    { x0: e, x1: e + d, z0: north, z1: south },
  ];
}

/**
 * Plain buildings facing the ring roads from outside, at most `max` of them,
 * spread evenly along each side so a long town is lined end to end.
 */
export function outskirtLots(plan: CityPlan, max = 44): Lot[] {
  const { avenues, west, east } = streetLines(plan);
  const north = avenues[0] - ROAD_M / 2 - SIDEWALK_M;
  const south = avenues[avenues.length - 1] + ROAD_M / 2 + SIDEWALK_M;
  const w = west - ROAD_M / 2 - SIDEWALK_M;
  const e = east + ROAD_M / 2 + SIDEWALK_M;
  // Each side: start and end along it, and how a point along it maps to a lot centre.
  const sides = [
    { from: w - 8, to: e + 8, place: (t: number, d: number) => [t, north - d / 2], rotation: 0 },
    {
      from: w - 8,
      to: e + 8,
      place: (t: number, d: number) => [t, south + d / 2],
      rotation: Math.PI,
    },
    {
      from: north,
      to: south,
      place: (t: number, d: number) => [w - d / 2, t],
      rotation: Math.PI / 2,
    },
    {
      from: north,
      to: south,
      place: (t: number, d: number) => [e + d / 2, t],
      rotation: -Math.PI / 2,
    },
  ];
  const lengths = sides.map((s) => s.to - s.from);
  const total = lengths.reduce((a, b) => a + b, 0);
  const random = seededRandom(Math.round(total * 100));
  const lots: Lot[] = [];
  sides.forEach((side, i) => {
    const n = Math.min(Math.floor(lengths[i] / 10), Math.round((max * lengths[i]) / total));
    if (n < 1) return;
    const slot = lengths[i] / n;
    for (let k = 0; k < n; k++) {
      const width = Math.min(slot - 1.2, 6.5 + random() * 4.5);
      const depth = 7.5 + random() * 3.5;
      const [x, z] = side.place(side.from + slot * (k + 0.5), depth);
      lots.push({
        x,
        z,
        width,
        depth,
        rotation: side.rotation,
        archetype: random() < 0.35 ? 'shop' : 'house',
        seed: Math.floor(random() * 2 ** 31),
      });
    }
  });
  return lots;
}
