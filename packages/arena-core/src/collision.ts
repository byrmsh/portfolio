// Axis-aligned player box against axis-aligned world boxes (plan section 3.3).
// Pure and deterministic, so the browser predicts with the same code the
// server uses for authority. The ground is an implicit floor at y = 0 over
// the map bounds; statics need not include it.

import type { ArenaMap } from './map.ts';
import type { Vec3 } from './math.ts';
import { todo } from './stub.ts';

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

export function buildCollisionWorld(
  map: Pick<ArenaMap, 'statics' | 'bounds'>,
  cell = 4,
): CollisionWorld {
  return todo('buildCollisionWorld', map, cell);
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

/** First contact of `box` moving by (dx, dy, dz) against statics and `dynamic`; null when clear. */
export function sweepAabb(
  world: CollisionWorld,
  dynamic: readonly Aabb[],
  box: Aabb,
  dx: number,
  dy: number,
  dz: number,
): SweepHit | null {
  return todo('sweepAabb', world, dynamic, box, dx, dy, dz);
}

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

/** Ray (origin, unit dir, length) against a box inflated by `radius`; distance or -1. */
export function rayBox(o: Vec3, d: Vec3, len: number, b: Aabb, radius: number): number {
  return todo('rayBox', o, d, len, b, radius);
}

/** The world-space AABB of an oriented box (used for props on both sides). q is [x, y, z, w]. */
export function orientedBounds(
  cx: number,
  cy: number,
  cz: number,
  half: readonly [number, number, number],
  q: readonly [number, number, number, number],
): Aabb {
  return todo('orientedBounds', cx, cy, cz, half, q);
}
