// What furnishes the town's streets (plan R1.2, slice 3), as positions only:
// painted crossings and stop lines, manhole covers, drains and kerb gutters
// on the roads; lamps along the kerbs, bollards at lane mouths, and lawns
// with trees, benches and bins in the open lots between buildings; a band of
// trees beyond the outskirts. Pure and seeded, so every visit to a page
// looks the same; scene/environment builds the meshes.

import { ROAD_M, SIDEWALK_M } from './constants';
import { seededRandom } from './math';
import { cityBlocks, OUTSKIRTS_M, streetLines, type GroundRect } from './townscape';
import type { CityPlan, StreetSegment } from './types';

/** A prop on the ground: position, rotation about Y (local +z turned to face), scale and a 0..1 variant. */
export interface Spot {
  x: number;
  z: number;
  rotation: number;
  scale: number;
  variant: number;
}

export interface StreetPaint {
  /** Zebra stripes and stop lines, white paint. */
  paint: GroundRect[];
  /** Darker asphalt along each kerb. */
  gutters: GroundRect[];
  /** Drain grates at the kerb. */
  drains: GroundRect[];
  /** Manhole covers (centres). */
  manholes: { x: number; z: number }[];
}

export interface Furniture {
  lamps: Spot[];
  bollards: Spot[];
  benches: Spot[];
  bins: Spot[];
  /** Broadleaf trees on the lots' lawns (standing on the paved blocks). */
  trees: Spot[];
  /** Broadleaf trees and conifers in the band beyond the outskirts (on the open ground). */
  woods: Spot[];
  conifers: Spot[];
  /** Lawn patches on top of the paved blocks (the open lots). */
  lawns: GroundRect[];
}

const HALF = ROAD_M / 2;
/** Lamps along a kerb are this far apart, staggered between the two sides (m). */
const LAMP_STEP = 16;
/** Zebra stripes: width, gap, length along the road, and the gap to the junction (m). */
const STRIPE = { w: 0.5, gap: 0.5, len: 2.6, out: 1.2 };
const STOP_W = 0.3;
const STOP_GAP = 0.9;
/** How far from a ring junction's centre its crossing and stop line reach (m); the centre line stops short of it. */
export const JUNCTION_CLEAR_M = HALF + STRIPE.out + STRIPE.len + STOP_GAP + STOP_W + 0.4;
const GUTTER_W = 0.24;

const horizontal = (s: StreetSegment) => s.az === s.bz;
const rect = (x0: number, x1: number, z0: number, z1: number): GroundRect => ({
  x0: Math.min(x0, x1),
  x1: Math.max(x0, x1),
  z0: Math.min(z0, z1),
  z1: Math.max(z0, z1),
});

/** Lane mouths on an avenue at z: x of each lane that meets it, and on which side (-1 north, +1 south). */
function laneMouths(plan: CityPlan, z: number): { x: number; side: -1 | 1 }[] {
  const out: { x: number; side: -1 | 1 }[] = [];
  for (const s of plan.segments) {
    if (s.kind !== 'lane' || horizontal(s)) continue;
    if (Math.abs(s.az - z) < 1e-6) out.push({ x: s.ax, side: 1 });
    if (Math.abs(s.bz - z) < 1e-6) out.push({ x: s.ax, side: -1 });
  }
  return out;
}

/** Zebra stripes across a horizontal road at z, between x = a and b (a < b). */
function zebraAcrossX(a: number, b: number, z: number): GroundRect[] {
  const out: GroundRect[] = [];
  const n = Math.floor((ROAD_M - 0.6 + STRIPE.gap) / (STRIPE.w + STRIPE.gap));
  const span = n * STRIPE.w + (n - 1) * STRIPE.gap;
  for (let i = 0; i < n; i++) {
    const z0 = z - span / 2 + i * (STRIPE.w + STRIPE.gap);
    out.push(rect(a, b, z0, z0 + STRIPE.w));
  }
  return out;
}

/** Zebra stripes across a vertical road at x, between z = a and b. */
function zebraAcrossZ(a: number, b: number, x: number): GroundRect[] {
  return zebraAcrossX(a, b, 0).map((r) => rect(x + r.z0, x + r.z1, r.x0, r.x1));
}

export function streetPaint(plan: CityPlan): StreetPaint {
  const { avenues, west, east } = streetLines(plan);
  const paint: GroundRect[] = [];
  const gutters: GroundRect[] = [];
  const drains: GroundRect[] = [];
  const manholes: { x: number; z: number }[] = [];
  const random = seededRandom(avenues.length * 131 + Math.round((east - west) * 10));
  const top = avenues[0];
  const bottom = avenues[avenues.length - 1];

  for (const z of avenues) {
    // Crossings beside both ring junctions, each with a stop line on the side traffic comes from.
    const wA = west + HALF + STRIPE.out;
    paint.push(...zebraAcrossX(wA, wA + STRIPE.len, z));
    const wStop = wA + STRIPE.len + STOP_GAP;
    paint.push(rect(wStop, wStop + STOP_W, z - HALF + 0.2, z - 0.08));
    const eB = east - HALF - STRIPE.out;
    paint.push(...zebraAcrossX(eB - STRIPE.len, eB, z));
    const eStop = eB - STRIPE.len - STOP_GAP;
    paint.push(rect(eStop - STOP_W, eStop, z + 0.08, z + HALF - 0.2));
    // Where a lane meets the avenue, a crossing over it, with stop lines both ways.
    const mouths = laneMouths(plan, z);
    for (const x of [...new Set(mouths.map((m) => m.x))]) {
      const a = x - STRIPE.len / 2;
      const b = x + STRIPE.len / 2;
      paint.push(...zebraAcrossX(a, b, z));
      paint.push(rect(b + STOP_GAP, b + STOP_GAP + STOP_W, z - HALF + 0.2, z - 0.08));
      paint.push(rect(a - STOP_GAP - STOP_W, a - STOP_GAP, z + 0.08, z + HALF - 0.2));
    }
    // Gutters along both kerbs, open where a lane leaves; drains and manholes along the way.
    for (const side of [-1, 1] as const) {
      const kerb = z + side * HALF;
      const gaps = mouths.filter((m) => m.side === side).map((m) => m.x);
      let from = west + HALF;
      for (const g of [...gaps.sort((p, q) => p - q), east - HALF + 1.1]) {
        const to = g - 1.1;
        if (to - from > 0.5) gutters.push(rect(from, to, kerb, kerb - side * GUTTER_W));
        from = g + 1.1;
      }
      for (let x = west + HALF + 6 + (side > 0 ? 9 : 0); x < east - HALF - 4; x += 18) {
        if (gaps.some((g) => Math.abs(g - x) < 2)) continue;
        drains.push(rect(x - 0.3, x + 0.3, kerb, kerb - side * 0.32));
      }
    }
    for (let x = west + HALF + 10 + random() * 6; x < east - HALF - 8; x += 22 + random() * 8) {
      if (mouths.some((m) => Math.abs(m.x - x) < 3)) continue;
      manholes.push({ x, z: z + (random() < 0.5 ? -1.4 : 1.4) });
    }
  }

  // The ring roads: a crossing on each side of every junction they pass.
  for (const x of [west, east]) {
    for (const z of avenues) {
      if (z > top) {
        const b = z - HALF - STRIPE.out;
        paint.push(...zebraAcrossZ(b - STRIPE.len, b, x));
        const s = b - STRIPE.len - STOP_GAP;
        paint.push(rect(x - HALF + 0.2, x - 0.08, s - STOP_W, s));
      }
      if (z < bottom) {
        const a = z + HALF + STRIPE.out;
        paint.push(...zebraAcrossZ(a, a + STRIPE.len, x));
        const s = a + STRIPE.len + STOP_GAP;
        paint.push(rect(x + 0.08, x + HALF - 0.2, s, s + STOP_W));
      }
    }
    for (const side of [-1, 1] as const) {
      const kerb = x + side * HALF;
      for (let r = 0; r + 1 < avenues.length; r++) {
        const from = avenues[r] + HALF;
        const to = avenues[r + 1] - HALF;
        if (to - from > 0.5) gutters.push(rect(kerb, kerb - side * GUTTER_W, from, to));
      }
    }
  }
  return { paint, gutters, drains, manholes };
}

/** The x-ranges of a block that no building stands on, at least `min` wide. */
function openRuns(plan: CityPlan, block: GroundRect, min: number): [number, number][] {
  const taken = plan.buildings
    .filter((b) => b.zFront > block.z0 && b.zFront - b.depth < block.z1)
    .filter((b) => b.x1 > block.x0 && b.x0 < block.x1)
    .map((b) => [b.x0 - 0.3, b.x1 + 0.3] as const)
    .sort((p, q) => p[0] - q[0]);
  const runs: [number, number][] = [];
  let x = block.x0;
  for (const [a, b] of taken) {
    if (a - x >= min) runs.push([x, a]);
    x = Math.max(x, b);
  }
  if (block.x1 - x >= min) runs.push([x, block.x1]);
  return runs;
}

/**
 * Lamps along both kerbs of a straight road, staggered, skipping lane mouths
 * and junctions (`skip`) and the stretches of a kerb in `clear` (by side).
 */
function kerbLamps(
  along: [number, number],
  across: number,
  vertical: boolean,
  skip: number[],
  out: Spot[],
  clear: Record<-1 | 1, [number, number][]> = { [-1]: [], 1: [] },
) {
  for (const side of [-1, 1] as const) {
    const start = along[0] + HALF + 3 + (side > 0 ? LAMP_STEP / 2 : 0);
    for (let t = start; t <= along[1] - HALF - 3; t += LAMP_STEP) {
      if (skip.some((s) => Math.abs(s - t) < 2.4)) continue;
      if (clear[side].some(([a, b]) => t > a && t < b)) continue;
      const off = across + side * (HALF + 0.35);
      // The lamp's arm (local +z) reaches out over the road.
      const rotation = vertical ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : side > 0 ? Math.PI : 0;
      out.push({
        x: vertical ? off : t,
        z: vertical ? t : off,
        rotation,
        scale: 1,
        variant: 0,
      });
    }
  }
}

export function furnish(plan: CityPlan): Furniture {
  const { avenues, west, east } = streetLines(plan);
  const random = seededRandom(plan.buildings.length * 977 + avenues.length * 31);
  const out: Furniture = {
    lamps: [],
    bollards: [],
    benches: [],
    bins: [],
    trees: [],
    woods: [],
    conifers: [],
    lawns: [],
  };
  const top = avenues[0];
  const bottom = avenues[avenues.length - 1];

  // The gate's signs hang over its sidewalk, so no lamp stands in front of it.
  const gates = plan.buildings.filter((b) => b.design.archetype === 'gate');
  for (const z of avenues) {
    const mouths = laneMouths(plan, z).map((m) => m.x);
    const fronting = gates
      .filter((b) => Math.abs(b.zFront - (z - HALF - SIDEWALK_M)) < 1)
      .map((b) => [b.x0 - 1, b.x1 + 1] as [number, number]);
    kerbLamps([west, east], z, false, mouths, out.lamps, { [-1]: fronting, 1: [] });
  }
  for (const x of [west, east]) kerbLamps([top, bottom], x, true, avenues, out.lamps);

  // Two bollards at each end of a lane, where it meets the avenue.
  for (const s of plan.segments) {
    if (s.kind !== 'lane' || horizontal(s)) continue;
    for (const z of [s.az + HALF + 0.35, s.bz - HALF - 0.35]) {
      for (const dx of [-0.75, 0.75]) {
        out.bollards.push({ x: s.ax + dx, z, rotation: 0, scale: 1, variant: 0 });
      }
    }
  }

  // Open lots: a lawn inside a sidewalk margin, trees on it, a bench and a bin facing the street.
  for (const block of cityBlocks(plan)) {
    for (const [a, b] of openRuns(plan, block, 3.2)) {
      const lawn = rect(
        a + (a <= block.x0 + 1e-6 ? SIDEWALK_M : 0.2),
        b - (b >= block.x1 - 1e-6 ? SIDEWALK_M : 0.2),
        block.z0 + SIDEWALK_M,
        block.z1 - SIDEWALK_M,
      );
      const w = lawn.x1 - lawn.x0;
      const d = lawn.z1 - lawn.z0;
      if (w < 1.4 || d < 1.4) continue;
      out.lawns.push(lawn);
      const cols = Math.max(1, Math.round(w / 4.2));
      const rows = d >= 7 ? 2 : 1;
      for (let i = 0; i < cols && w * d >= 5; i++) {
        for (let j = 0; j < rows; j++) {
          out.trees.push({
            x: lawn.x0 + (w * (i + 0.5)) / cols + (random() - 0.5) * Math.min(1.2, w / cols - 1.6),
            z: lawn.z0 + (d * (j + 0.5)) / rows + (random() - 0.5) * 0.6,
            rotation: random() * Math.PI * 2,
            scale: Math.min(1, 0.55 + Math.min(w, d) / 8) * (0.85 + random() * 0.3),
            variant: random(),
          });
        }
      }
      if (w >= 3) {
        // On the sidewalk between the lawn and the south kerb, facing the street.
        const bz = block.z1 - 0.75;
        const bx = (lawn.x0 + lawn.x1) / 2;
        out.benches.push({ x: bx, z: bz, rotation: 0, scale: 1, variant: random() });
        out.bins.push({ x: bx + 1.35, z: bz + 0.05, rotation: 0, scale: 1, variant: random() });
      }
    }
  }

  // A band of trees beyond the outskirts, so the town does not end in an empty field.
  const inner = {
    x0: west - HALF - OUTSKIRTS_M - 1.5,
    x1: east + HALF + OUTSKIRTS_M + 1.5,
    z0: top - HALF - OUTSKIRTS_M - 1.5,
    z1: bottom + HALF + OUTSKIRTS_M + 1.5,
  };
  const band = 26;
  const perimeter = 2 * (inner.x1 - inner.x0 + inner.z1 - inner.z0);
  const target = Math.min(220, Math.round(perimeter / 4.2));
  const placed: { x: number; z: number }[] = [];
  for (let tries = 0; placed.length < target && tries < target * 12; tries++) {
    const x = inner.x0 - band + random() * (inner.x1 - inner.x0 + 2 * band);
    const z = inner.z0 - band + random() * (inner.z1 - inner.z0 + 2 * band);
    if (x > inner.x0 && x < inner.x1 && z > inner.z0 && z < inner.z1) continue;
    // Denser near the town, thinning out into the fog.
    const beyond = Math.max(inner.x0 - x, x - inner.x1, inner.z0 - z, z - inner.z1, 0);
    if (random() < beyond / band) continue;
    if (placed.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 3.6 ** 2)) continue;
    placed.push({ x, z });
    const spot = {
      x,
      z,
      rotation: random() * Math.PI * 2,
      scale: 0.9 + random() * 0.6,
      variant: random(),
    };
    (random() < 0.3 ? out.conifers : out.woods).push(spot);
  }
  return out;
}
