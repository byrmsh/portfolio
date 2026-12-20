// Ways up onto the roofs for the arena: a scaffold stair wrapped round the
// clock tower's shaft up to a railed deck at its belfry top, and a steel
// fire escape up the back wall of the office and of the record shop. Each is
// a list of axis-aligned boxes that are both the arena's colliders (build-map
// appends them to `statics`) and the model the client draws (scripts/arena/
// climbs-view.ts draws every box as it is and nothing else), so what a
// player sees is exactly what they stand on.
//
// Steps rise at most MAX_RISE, under MOVE.stepHeight, so walking forward
// climbs them with the movement code's own step-up; there is no ladder.
// Every box is placed from the plan alone, and each top from the static
// under a probe point inside the roof, which no climb box covers, so the
// bake (statics before the climbs) and the client (statics after them)
// compute the same boxes.

import { MOVE, type Aabb } from '@portfolio/arena-core';
import { SLAB_H } from '../explorer/constants';
import type { Building, CityPlan } from '../explorer/types';

/** What a box is drawn as. */
export type ClimbPart = 'tread' | 'deck' | 'post' | 'rail';

export interface ClimbBox extends Aabb {
  part: ClimbPart;
}

/** A walk from the street onto a roof, for tests: head for each waypoint in turn. */
export interface ClimbRoute {
  name: string;
  start: { x: number; z: number };
  waypoints: { x: number; z: number }[];
  /** The roof's walking height (m) at the last waypoint. */
  top: number;
}

export interface Climbs {
  boxes: ClimbBox[];
  routes: ClimbRoute[];
}

/** The tallest step (m), with room under MOVE.stepHeight. */
export const MAX_RISE = 0.38;
/** The shortest tread (m). */
const MIN_TREAD = 0.35;
/** Lane width of the tower scaffold (m): the hull is 0.81 wide. */
const TOWER_LANE = 1;
/** Lane width of a fire escape (m). */
const ESCAPE_LANE = 1.1;
/** Clearance between a lane and the building's colliders (m). */
const GAP = 0.05;
const DECK = 0.2;
const POST = 0.08;
const RAIL = 0.05;
/** Rail bars above a deck (m): neither a walking hull (1.83) nor a ducked one (0.91) passes under. */
const RAILS: [number, number][] = [[0.85, 1]];

if (MAX_RISE >= MOVE.stepHeight) throw new Error('climbs: MAX_RISE must be under MOVE.stepHeight');

const b = (
  part: ClimbPart,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): ClimbBox => ({ part, minX, minY, minZ, maxX, maxY, maxZ });

/** The top of the highest static whose footprint holds (x, z). */
function topAt(statics: readonly Aabb[], x: number, z: number): number {
  let top = -Infinity;
  for (const s of statics)
    if (s.minX < x && x < s.maxX && s.minZ < z && z < s.maxZ) top = Math.max(top, s.maxY);
  if (!Number.isFinite(top)) throw new Error(`climbs: nothing under the probe at (${x}, ${z})`);
  return top;
}

type Axis = 'x' | 'z';

/**
 * A straight flight of n steps on a lane, from along-run coordinate s0 in
 * direction dir (+1 or -1), the first step rising from y0. Each step is a
 * block rise tall, so the flight's profile is solid while the space under
 * it stays open.
 */
function flight(
  axis: Axis,
  s0: number,
  dir: 1 | -1,
  lane: [number, number],
  y0: number,
  n: number,
  rise: number,
  tread: number,
): ClimbBox[] {
  const out: ClimbBox[] = [];
  for (let i = 0; i < n; i++) {
    const a = s0 + dir * i * tread;
    const c = s0 + dir * (i + 1) * tread;
    const lo = Math.min(a, c);
    const hi = Math.max(a, c);
    const y = y0 + i * rise;
    out.push(
      axis === 'x'
        ? b('tread', lo, y, lane[0], hi, y + rise, lane[1])
        : b('tread', lane[0], y, lo, lane[1], y + rise, hi),
    );
  }
  return out;
}

const deck = (x0: number, z0: number, x1: number, z1: number, top: number) =>
  b('deck', x0, top - DECK, z0, x1, top, z1);

const post = (x0: number, z0: number, y0: number, y1: number) =>
  b('post', x0, y0, z0, x0 + POST, y1, z0 + POST);

/** Rail bars along one edge of a deck, just outside it: side is the edge ('-x' is the deck's minX edge). */
function rails(
  side: '-x' | '+x' | '-z' | '+z',
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  top: number,
): ClimbBox[] {
  return RAILS.map(([lo, hi]) => {
    if (side === '-x') return b('rail', x0 - RAIL, top + lo, z0, x0, top + hi, z1);
    if (side === '+x') return b('rail', x1, top + lo, z0, x1 + RAIL, top + hi, z1);
    if (side === '-z') return b('rail', x0, top + lo, z0 - RAIL, x1, top + hi, z0);
    return b('rail', x0, top + lo, z1, x1, top + hi, z1 + RAIL);
  });
}

/**
 * The tower's square shaft as tower.ts models it (T and its centre), grown
 * by the widest trim (T + 0.7) and one roof heightfield cell, which bounds
 * every collider the tower's main mass has.
 */
function towerCore(t: Building) {
  const w = Math.max(3, t.x1 - t.x0) - 0.5;
  const d = Math.max(3, t.depth) - 0.4;
  const T = Math.min(w, d, 6.4) - 0.7;
  const cx = (t.x0 + t.x1) / 2;
  const cz = t.zFront - t.depth / 2 + (d + 0.4) / 2 - T / 2 - 0.1;
  const half = T / 2 + 0.35 + 0.25;
  return { x0: cx - half, x1: cx + half, z0: cz - half, z1: cz + half };
}

/**
 * A scaffold stair wrapped round the tower: from the pavement behind it,
 * flights run along the back, the west face, the front and the east face,
 * turning on square landings at the corners, lap after lap until the
 * belfry top, where a railed deck runs round the spire's foot.
 */
function towerClimb(t: Building, statics: readonly Aabb[]): Climbs {
  const c = towerCore(t);
  const W = TOWER_LANE;
  // Lanes and corner squares.
  const xw: [number, number] = [c.x0 - GAP - W, c.x0 - GAP];
  const xe: [number, number] = [c.x1 + GAP, c.x1 + GAP + W];
  const zn: [number, number] = [c.z0 - GAP - W, c.z0 - GAP];
  const zs: [number, number] = [c.z1 + GAP, c.z1 + GAP + W];
  const top = topAt(statics, c.x0 + 0.25, c.z0 + 0.5);
  const H = top - SLAB_H;
  const lx = xe[0] - xw[1];
  const lz = zs[0] - zn[1];
  const nx = Math.floor(lx / MIN_TREAD);
  const nz = Math.floor(lz / MIN_TREAD);
  // Sides in walking order, back first: whole sides until the steps reach the top.
  const order = ['back', 'west', 'front', 'east'] as const;
  const counts = order.map((s) => (s === 'back' || s === 'front' ? nx : nz));
  let sides = 0;
  let steps = 0;
  while (steps * MAX_RISE < H) steps += counts[sides++ % 4];
  const rise = H / steps;
  const corners = {
    ne: [xe, zn],
    nw: [xw, zn],
    sw: [xw, zs],
    se: [xe, zs],
  } as const;
  const outer = {
    ne: ['+x', '-z'],
    nw: ['-x', '-z'],
    sw: ['-x', '+z'],
    se: ['+x', '+z'],
  } as const;
  // The corner each side ends at.
  const ends = { back: 'nw', west: 'sw', front: 'se', east: 'ne' } as const;
  const boxes: ClimbBox[] = [];
  let y = SLAB_H;
  const lastSide = order[(sides - 1) % 4];
  for (let k = 0; k < sides; k++) {
    const side = order[k % 4];
    const n = counts[k % 4];
    if (side === 'back') boxes.push(...flight('x', xe[0], -1, zn, y, n, rise, lx / n));
    if (side === 'west') boxes.push(...flight('z', zn[1], 1, xw, y, n, rise, lz / n));
    if (side === 'front') boxes.push(...flight('x', xw[1], 1, zs, y, n, rise, lx / n));
    if (side === 'east') boxes.push(...flight('z', zs[0], -1, xe, y, n, rise, lz / n));
    y += n * rise;
    // The landing at its end; the last one is part of the top deck.
    const [cxr, czr] = corners[ends[side]];
    if (k < sides - 1) {
      boxes.push(deck(cxr[0], czr[0], cxr[1], czr[1], y));
      // Rails on its two outer edges, so a runner turning the corner is not thrown off.
      for (const edge of outer[ends[side]])
        boxes.push(...rails(edge, cxr[0], czr[0], cxr[1], czr[1], y));
    }
  }
  // The top deck: every corner and every side but the one the last flight climbs.
  for (const [cxr, czr] of Object.values(corners))
    boxes.push(deck(cxr[0], czr[0], cxr[1], czr[1], top));
  const sideDecks = {
    back: [xw[1], zn[0], xe[0], zn[1]],
    west: [xw[0], zn[1], xw[1], zs[0]],
    front: [xw[1], zs[0], xe[0], zs[1]],
    east: [xe[0], zn[1], xe[1], zs[0]],
  } as const;
  for (const side of order) {
    if (side === lastSide) continue;
    const [x0, z0, x1, z1] = sideDecks[side];
    boxes.push(deck(x0, z0, x1, z1, top));
  }
  // Rails round the deck's outer edge (over the last flight too: it runs along the inside of the rail).
  boxes.push(
    ...rails('-z', xw[0], zn[0], xe[1], zn[1], top),
    ...rails('+z', xw[0], zs[0], xe[1], zs[1], top),
    ...rails('-x', xw[0], zn[0], xw[1], zs[1], top),
    ...rails('+x', xe[0], zn[0], xe[1], zs[1], top),
  );
  // Standards at the outer corners, from the pavement to the top rail.
  const railTop = top + RAILS[RAILS.length - 1][1];
  boxes.push(
    post(xw[0], zn[0], SLAB_H, railTop),
    post(xe[1] - POST, zn[0], SLAB_H, railTop),
    post(xw[0], zs[1] - POST, SLAB_H, railTop),
    post(xe[1] - POST, zs[1] - POST, SLAB_H, railTop),
  );
  const mid = (r: readonly [number, number]) => (r[0] + r[1]) / 2;
  const at = (k: keyof typeof corners) => ({ x: mid(corners[k][0]), z: mid(corners[k][1]) });
  const waypoints = [at('ne')];
  for (let k = 0; k < sides; k++) waypoints.push(at(ends[order[k % 4]]));
  // Then round the deck to the next corner.
  waypoints.push(at(ends[order[sides % 4]]));
  return {
    boxes,
    routes: [{ name: 'tower', start: { x: xe[1] + 0.8, z: mid(zn) }, waypoints, top }],
  };
}

/**
 * A fire escape up a building's back wall: one straight flight along the
 * pavement behind it, from the street end at x = from towards dir, to a
 * landing at the roof's back edge, with rails round the landing and posts
 * under the flight's outer edge.
 */
function backEscape(
  name: string,
  bd: Building,
  statics: readonly Aabb[],
  from: number,
  dir: 1 | -1,
  probeX: number,
): Climbs {
  const zBack = bd.zFront - bd.depth;
  const lane: [number, number] = [zBack + 0.1 - ESCAPE_LANE, zBack + 0.1];
  const top = topAt(statics, probeX, zBack + 0.6);
  const H = top - SLAB_H;
  const n = Math.ceil(H / MAX_RISE);
  const rise = H / n;
  const tread = Math.max(MIN_TREAD, rise);
  const boxes = flight('x', from, dir, lane, SLAB_H, n, rise, tread);
  const end = from + dir * n * tread;
  const far = end + dir * 1.2;
  const lx0 = Math.min(end, far);
  const lx1 = Math.max(end, far);
  // The landing reaches back to the wall line, so it meets the roof's edge.
  const lz1 = zBack + 0.35;
  boxes.push(deck(lx0, lane[0], lx1, lz1, top));
  boxes.push(...rails('-z', lx0, lane[0], lx1, lz1, top));
  boxes.push(...rails(dir > 0 ? '+x' : '-x', lx0, lane[0], lx1, lz1, top));
  const railTop = top + RAILS[RAILS.length - 1][1];
  const farX = dir > 0 ? lx1 - POST : lx0;
  boxes.push(post(farX, lane[0], SLAB_H, railTop));
  boxes.push(post(dir > 0 ? lx0 : lx1 - POST, lane[0], SLAB_H, top - DECK));
  // Posts under every sixth step, to its underside.
  for (let i = 3; i < n - 1; i += 6) {
    const s = boxes[i];
    boxes.push(post((s.minX + s.maxX - POST) / 2, lane[0], SLAB_H, s.minY));
  }
  const zMid = (lane[0] + lane[1]) / 2;
  const lMid = (lx0 + lx1) / 2;
  return {
    boxes,
    routes: [
      {
        name,
        start: { x: from - dir * 0.8, z: zMid },
        waypoints: [
          { x: lMid, z: zMid },
          { x: lMid, z: zBack + 0.7 },
          { x: lMid - dir, z: zBack + 2.6 },
        ],
        top: topAt(statics, lMid - dir, zBack + 2.6),
      },
    ],
  };
}

/** Every climb in the town: the first tower, office and record shop the plan has. */
export function arenaClimbs(plan: CityPlan, statics: readonly Aabb[]): Climbs {
  const first = (a: string) => plan.buildings.find((x) => x.design.archetype === a);
  const parts: Climbs[] = [];
  const tower = first('tower');
  if (tower) parts.push(towerClimb(tower, statics));
  const office = first('office');
  // Up the back from the east end, to the roof behind its front parapet.
  if (office)
    parts.push(
      backEscape('office', office, statics, office.x1 - 0.3, -1, (office.x0 + office.x1) / 2),
    );
  const shop = first('record-shop');
  // Up the back from the west end, onto the back parapet.
  if (shop) parts.push(backEscape('record-shop', shop, statics, shop.x0 + 0.6, 1, shop.x1 - 1));
  return {
    boxes: parts.flatMap((p) => p.boxes),
    routes: parts.flatMap((p) => p.routes),
  };
}
