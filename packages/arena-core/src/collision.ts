// Axis-aligned player box against axis-aligned world boxes (plan section 3.3).
// Pure and deterministic, so the browser predicts with the same code the
// server uses for authority. The ground is an implicit floor at y = 0 over
// the map bounds, and a ceiling at WORLD.ceiling with four walls along the
// bounds closes the box, so a prop flyer cannot leave the town; statics need
// not include them (buildCollisionWorld appends them).

import { WORLD } from './constants.ts';
import type { ArenaMap } from './map.ts';
import type { Vec3 } from './math.ts';

export type { Vec3 };

/** Axis-aligned box; y up, metres. */
export interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface CollisionWorld {
  readonly statics: readonly Aabb[];
  readonly bounds: Aabb;
  /** Indices of statics whose cell overlaps `region` (uniform 4 m grid), written into `out`. */
  query(region: Aabb, out: number[]): number[];
}

/** Overlap below this (m) counts as touching, which absorbs float32 rounding of stored state. */
export const TOUCH_TOL = 1e-4;
/** Moves stop this far (m) short of a contact, so the next move starts clear. */
export const SKIN = 1e-3;

const FLOOR_DEPTH = 1;

export function buildCollisionWorld(
  map: Pick<ArenaMap, 'statics' | 'bounds'>,
  cell = 4,
): CollisionWorld {
  const b = map.bounds;
  const floor: Aabb = {
    minX: b.minX,
    minY: -FLOOR_DEPTH,
    minZ: b.minZ,
    maxX: b.maxX,
    maxY: 0,
    maxZ: b.maxZ,
  };
  const top = WORLD.ceiling;
  const t = WORLD.shell;
  const ceiling: Aabb = {
    minX: b.minX - t,
    minY: top,
    minZ: b.minZ - t,
    maxX: b.maxX + t,
    maxY: top + t,
    maxZ: b.maxZ + t,
  };
  const walls: Aabb[] = [
    {
      minX: b.minX - t,
      minY: -FLOOR_DEPTH,
      minZ: b.minZ - t,
      maxX: b.minX,
      maxY: top,
      maxZ: b.maxZ + t,
    },
    {
      minX: b.maxX,
      minY: -FLOOR_DEPTH,
      minZ: b.minZ - t,
      maxX: b.maxX + t,
      maxY: top,
      maxZ: b.maxZ + t,
    },
    { minX: b.minX, minY: -FLOOR_DEPTH, minZ: b.minZ - t, maxX: b.maxX, maxY: top, maxZ: b.minZ },
    { minX: b.minX, minY: -FLOOR_DEPTH, minZ: b.maxZ, maxX: b.maxX, maxY: top, maxZ: b.maxZ + t },
  ];
  // The floor and the ceiling come last: they span every cell, so they stay out of the grid.
  const statics: Aabb[] = [...map.statics, ...walls, ceiling, floor];
  const x0 = Math.min(b.minX, ...statics.map((s) => s.minX));
  const z0 = Math.min(b.minZ, ...statics.map((s) => s.minZ));
  const x1 = Math.max(b.maxX, ...statics.map((s) => s.maxX));
  const z1 = Math.max(b.maxZ, ...statics.map((s) => s.maxZ));
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell));
  const nz = Math.max(1, Math.ceil((z1 - z0) / cell));
  const cellX = (x: number) => Math.min(nx - 1, Math.max(0, Math.floor((x - x0) / cell)));
  const cellZ = (z: number) => Math.min(nz - 1, Math.max(0, Math.floor((z - z0) / cell)));
  const floorIndex = statics.length - 1;
  const ceilingIndex = statics.length - 2;
  const cells: number[][] = Array.from({ length: nx * nz }, () => []);
  for (let i = 0; i < ceilingIndex; i++) {
    const s = statics[i];
    for (let cz = cellZ(s.minZ); cz <= cellZ(s.maxZ); cz++)
      for (let cx = cellX(s.minX); cx <= cellX(s.maxX); cx++) cells[cz * nx + cx].push(i);
  }
  const stamp = new Uint32Array(statics.length);
  let epoch = 0;
  return {
    statics,
    bounds: b,
    query(region, out) {
      out.length = 0;
      epoch = (epoch + 1) >>> 0;
      if (epoch === 0) {
        stamp.fill(0);
        epoch = 1;
      }
      for (let cz = cellZ(region.minZ); cz <= cellZ(region.maxZ); cz++)
        for (let cx = cellX(region.minX); cx <= cellX(region.maxX); cx++)
          for (const i of cells[cz * nx + cx])
            if (stamp[i] !== epoch) {
              stamp[i] = epoch;
              out.push(i);
            }
      if (region.minY < 0) out.push(floorIndex);
      if (region.maxY > top) out.push(ceilingIndex);
      return out;
    },
  };
}

export interface SweepHit {
  /** Fraction of the move before contact, 0 to 1. */
  t: number;
  nx: number;
  ny: number;
  nz: number;
  /** Index into statics, or -1 - i for dynamic[i]. */
  index: number;
}

const axisOverlap = (aMin: number, aMax: number, bMin: number, bMax: number) =>
  Math.min(aMax, bMax) - Math.max(aMin, bMin) > TOUCH_TOL;

/** Time of first contact of `a` moving by d against `b`, written into hit; false when none in [0, 1). A box already overlapping `b` passes through it, so a stuck player can always move out. */
function sweepOne(a: Aabb, d: readonly [number, number, number], b: Aabb, hit: SweepHit): boolean {
  const aMin = [a.minX, a.minY, a.minZ];
  const aMax = [a.maxX, a.maxY, a.maxZ];
  const bMin = [b.minX, b.minY, b.minZ];
  const bMax = [b.maxX, b.maxY, b.maxZ];
  let enter = -Infinity;
  let exit = Infinity;
  let axis = -1;
  for (let k = 0; k < 3; k++) {
    const dk = d[k];
    if (dk === 0) {
      if (!axisOverlap(aMin[k], aMax[k], bMin[k], bMax[k])) return false;
      continue;
    }
    const gap = dk > 0 ? bMin[k] - aMax[k] : aMin[k] - bMax[k];
    const span = aMax[k] - aMin[k] + bMax[k] - bMin[k];
    const speed = Math.abs(dk);
    let e: number;
    if (gap >= -TOUCH_TOL) e = Math.max(gap, 0) / speed;
    else if (gap + span > TOUCH_TOL)
      e = -Infinity; // overlapping on this axis already
    else return false; // already past it
    const x = (gap + span) / speed;
    if (e > enter) {
      enter = e;
      axis = k;
    }
    if (x < exit) exit = x;
  }
  if (axis < 0 || enter === -Infinity) return false; // starts inside: let it out
  if (enter >= 1 || enter >= exit) return false;
  hit.t = enter;
  hit.nx = axis === 0 ? -Math.sign(d[0]) : 0;
  hit.ny = axis === 1 ? -Math.sign(d[1]) : 0;
  hit.nz = axis === 2 ? -Math.sign(d[2]) : 0;
  return true;
}

const scratch: number[] = [];
const one: SweepHit = { t: 0, nx: 0, ny: 0, nz: 0, index: 0 };

/** First contact of `box` moving by (dx, dy, dz) against statics and `dynamic`; null when clear. */
export function sweepAabb(
  world: CollisionWorld,
  dynamic: readonly Aabb[],
  box: Aabb,
  dx: number,
  dy: number,
  dz: number,
): SweepHit | null {
  if (dx === 0 && dy === 0 && dz === 0) return null;
  const region: Aabb = {
    minX: Math.min(box.minX, box.minX + dx),
    minY: Math.min(box.minY, box.minY + dy),
    minZ: Math.min(box.minZ, box.minZ + dz),
    maxX: Math.max(box.maxX, box.maxX + dx),
    maxY: Math.max(box.maxY, box.maxY + dy),
    maxZ: Math.max(box.maxZ, box.maxZ + dz),
  };
  const d = [dx, dy, dz] as const;
  let best: SweepHit | null = null;
  for (const i of world.query(region, scratch)) {
    if (sweepOne(box, d, world.statics[i], one) && (!best || one.t < best.t))
      best = { ...one, index: i };
  }
  for (let i = 0; i < dynamic.length; i++) {
    if (sweepOne(box, d, dynamic[i], one) && (!best || one.t < best.t))
      best = { ...one, index: -1 - i };
  }
  return best;
}

/** Strict overlap (touching faces do not overlap). */
export function overlaps(a: Aabb, b: Aabb): boolean {
  return (
    a.minX < b.maxX &&
    b.minX < a.maxX &&
    a.minY < b.maxY &&
    b.minY < a.maxY &&
    a.minZ < b.maxZ &&
    b.minZ < a.maxZ
  );
}

/** Overlap by more than TOUCH_TOL on every axis. */
export function penetrates(a: Aabb, b: Aabb): boolean {
  return (
    axisOverlap(a.minX, a.maxX, b.minX, b.maxX) &&
    axisOverlap(a.minY, a.maxY, b.minY, b.maxY) &&
    axisOverlap(a.minZ, a.maxZ, b.minZ, b.maxZ)
  );
}

/** True when `box` penetrates no static and no dynamic box. */
export function boxFree(world: CollisionWorld, dynamic: readonly Aabb[], box: Aabb): boolean {
  for (const i of world.query(box, scratch)) if (penetrates(box, world.statics[i])) return false;
  for (const d of dynamic) if (penetrates(box, d)) return false;
  return true;
}

/** Ray (origin, unit dir, length) against a box inflated by `radius`; distance or -1. 0 when the origin is inside. */
export function rayBox(o: Vec3, d: Vec3, len: number, b: Aabb, radius: number): number {
  let tmin = 0;
  let tmax = len;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  const mins = [b.minX - radius, b.minY - radius, b.minZ - radius];
  const maxs = [b.maxX + radius, b.maxY + radius, b.maxZ + radius];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ds[k]) < 1e-12) {
      if (os[k] < mins[k] || os[k] > maxs[k]) return -1;
      continue;
    }
    let t1 = (mins[k] - os[k]) / ds[k];
    let t2 = (maxs[k] - os[k]) / ds[k];
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  return tmin;
}

/** The world-space AABB of an oriented box (used for props on both sides). q is [x, y, z, w]. */
export function orientedBounds(
  cx: number,
  cy: number,
  cz: number,
  half: readonly [number, number, number],
  q: readonly [number, number, number, number],
): Aabb {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  const [hx, hy, hz] = half;
  const ex = Math.abs(r00) * hx + Math.abs(r01) * hy + Math.abs(r02) * hz;
  const ey = Math.abs(r10) * hx + Math.abs(r11) * hy + Math.abs(r12) * hz;
  const ez = Math.abs(r20) * hx + Math.abs(r21) * hy + Math.abs(r22) * hz;
  return {
    minX: cx - ex,
    minY: cy - ey,
    minZ: cz - ez,
    maxX: cx + ex,
    maxY: cy + ey,
    maxZ: cz + ez,
  };
}
