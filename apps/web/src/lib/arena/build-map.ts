// The arena map, baked from the home page's blocks (plan section 5, lane L2,
// slice 3). Deterministic: it runs the explorer's own planCity, furnish,
// cityBlocks and outskirtLots, and models every building and outskirts lot
// with the town's own builder (buildBuilding, three.js in node, no DOM),
// taking its colliders from the solids each archetype records beside the
// parts they stand for, so the colliders the server uses line up with the
// town the client draws from `plan`. scripts/bake-arena-map.ts writes the
// result to packages/arena-core/src/map/town.json, and town-sync.test.ts
// fails when the explorer changes underneath it.
//
// World frame: metres, y up, the ground an implicit floor at y = 0. Buildings,
// lamps, benches, bins and lawn trees stand on the paved slabs (top at
// SLAB_H); bollards and the woods stand on the ground.

import { createHash } from 'node:crypto';
import type { Mesh, Object3D } from 'three';
import {
  MATCH,
  MOVE,
  PICKUPS,
  PROPS,
  canonicalJson,
  type Aabb,
  type ArenaMap,
  type MapPickup,
  type MapProp,
  type MapSpawn,
} from '@portfolio/arena-core';
import { planCity } from '../explorer/city';
import { ROAD_M, SIDEWALK_M, SLAB_H } from '../explorer/constants';
import { furnish, type Furniture, type Spot } from '../explorer/furniture';
import { seededRandom } from '../explorer/math';
import {
  buildBuilding,
  buildingSpecOf,
  disposeBuildingCache,
  lotSpecOf,
  type BuildingSpec,
} from '../../scripts/explorer/scene/building-kit';
import {
  cityBlocks,
  OUTSKIRTS_M,
  outskirtLots,
  outskirtsStrip,
  streetLines,
} from '../explorer/townscape';
import type { BlockSpec, CityPlan } from '../explorer/types';
import { arenaClimbs } from './climbs';
import { roofSolids } from './roof-solids';

/** The page the town is read from: the home page at a 1440 px wide window. */
export const ARENA_PAGE = { pageWidth: 1440, pageKey: '/' } as const;

/** The world-edge walls' height (m), under the world ceiling (WORLD.ceiling). */
const BUILDING_TOP = 30;
/** Collision widths and heights of the street furniture, from the models in scene/environment/props.ts. */
const LAMP = { w: 0.32, h: 4.5 };
const BOLLARD = { w: 0.19, h: 0.82 };
const TRUNK = { w: 0.28, h: 2.4 };
/** The woods band beyond the outskirts (furnish) and the wall thickness at its outer edge. */
const WOODS_BAND = 26;
const WALL = 1;

const MAX_SPOT_PROPS = 24;
const MAX_PROPS: number = PROPS.maxDynamic;
const PICKUP_COUNT = { health: 6, armour: 6 };
/** Fixed seeds, so two bakes of the same blocks give the same map. */
const PICKUP_SEED = 0x41524e41;
const CRATE_SEED = 0x43524154;

const box = (
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): Aabb => ({ minX, minY, minZ, maxX, maxY, maxZ });

/** A w by w column standing at (x, z) from y0, h tall. */
const column = (x: number, z: number, w: number, y0: number, h: number): Aabb =>
  box(x - w / 2, y0, z - w / 2, x + w / 2, y0 + h, z + w / 2);

/** Strict overlap: boxes that only touch (a prop resting on a slab) do not count. */
export function overlaps(a: Aabb, b: Aabb, eps = 1e-6): boolean {
  return (
    a.minX < b.maxX - eps &&
    a.maxX > b.minX + eps &&
    a.minY < b.maxY - eps &&
    a.maxY > b.minY + eps &&
    a.minZ < b.maxZ - eps &&
    a.maxZ > b.minZ + eps
  );
}

/** A prop's box at rest; a yaw of a quarter turn swaps its x and z extents. */
export function propBox(p: Pick<MapProp, 'kind' | 'x' | 'y' | 'z' | 'yaw'>): Aabb {
  const [hx, hy, hz] = PROPS[p.kind].half;
  const quarter = Math.round(p.yaw / (Math.PI / 2)) % 2 !== 0;
  const ex = quarter ? hz : hx;
  const ez = quarter ? hx : hz;
  return box(p.x - ex, p.y - hy, p.z - ez, p.x + ex, p.y + hy, p.z + ez);
}

export function pickupBox(p: Pick<MapPickup, 'x' | 'y' | 'z'>): Aabb {
  const h = PICKUPS.half;
  return box(p.x - h, p.y - h, p.z - h, p.x + h, p.y + h, p.z + h);
}

/** The player's standing hull at a spawn. */
export function spawnBox(s: Pick<MapSpawn, 'x' | 'z'>): Aabb {
  const h = MOVE.hullHalf;
  return box(s.x - h, 0, s.z - h, s.x + h, MOVE.hullStand, s.z + h);
}

/**
 * The colliders of one building modelled from `spec` and placed the way
 * city-mesh.ts places it: its local origin at (x, SLAB_H, z), turned by
 * `rotation` about y (quarter turns in the town). Each solid the model
 * records becomes its world-space bounds, what stands on its main masses
 * (roof, parapets, domes, roof units) comes from the model's own triangles
 * (roofSolids), and a box that another of the building's boxes contains is
 * dropped. Nothing is raised past the model: players can land on roofs.
 */
export function buildingColliders(
  spec: BuildingSpec,
  x: number,
  z: number,
  rotation: number,
): Aabb[] {
  const built = buildBuilding(spec, { mode: 'day', accent: '#10b981' });
  const meshes: Mesh[] = [];
  built.object.traverse((o: Object3D) => {
    // The body and its moving parts; signs and tickers hang on the facades.
    if ((o as Mesh).isMesh && (o.name === 'body' || o.name === 'moving')) meshes.push(o as Mesh);
  });
  const solids = [...built.solids, ...roofSolids(meshes, built.solids)];
  built.dispose();
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const boxes = solids.map((b) => {
    // Three's rotation.y: local (lx, lz) lands at (x + lx c + lz s, z - lx s + lz c).
    const xs = [b.minX, b.maxX].flatMap((lx) => [b.minZ, b.maxZ].map((lz) => x + lx * c + lz * s));
    const zs = [b.minX, b.maxX].flatMap((lx) => [b.minZ, b.maxZ].map((lz) => z - lx * s + lz * c));
    return box(
      Math.min(...xs),
      SLAB_H + b.minY,
      Math.min(...zs),
      Math.max(...xs),
      SLAB_H + b.maxY,
      Math.max(...zs),
    );
  });
  const eps = 1e-6;
  const inside = (a: Aabb, b: Aabb) =>
    a.minX >= b.minX - eps &&
    a.minY >= b.minY - eps &&
    a.minZ >= b.minZ - eps &&
    a.maxX <= b.maxX + eps &&
    a.maxY <= b.maxY + eps &&
    a.maxZ <= b.maxZ + eps;
  // Of two equal boxes the first stays.
  return boxes.filter(
    (a, i) => !boxes.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)),
  );
}

/** The playable rectangle: the outer edge of the woods band around the town. */
function edge(plan: CityPlan) {
  const { avenues, west, east } = streetLines(plan);
  const out = ROAD_M / 2 + OUTSKIRTS_M + 1.5 + WOODS_BAND;
  return {
    x0: west - out,
    x1: east + out,
    z0: avenues[0] - out,
    z1: avenues[avenues.length - 1] + out,
  };
}

function staticsOf(plan: CityPlan, f: Furniture): Aabb[] {
  const statics: Aabb[] = [];
  for (const b of plan.buildings)
    statics.push(
      ...buildingColliders(buildingSpecOf(b), (b.x0 + b.x1) / 2, b.zFront - b.depth / 2, 0),
    );
  for (const lot of outskirtLots(plan))
    statics.push(...buildingColliders(lotSpecOf(lot), lot.x, lot.z, lot.rotation));
  disposeBuildingCache();
  for (const r of [...cityBlocks(plan), ...outskirtsStrip(plan)]) {
    statics.push(box(r.x0, 0, r.z0, r.x1, SLAB_H, r.z1));
  }
  for (const s of f.lamps) statics.push(column(s.x, s.z, LAMP.w, SLAB_H, LAMP.h * s.scale));
  for (const s of f.bollards) statics.push(column(s.x, s.z, BOLLARD.w, 0, BOLLARD.h * s.scale));
  for (const s of f.trees) statics.push(column(s.x, s.z, TRUNK.w, SLAB_H, TRUNK.h * s.scale));
  for (const s of [...f.woods, ...f.conifers])
    statics.push(column(s.x, s.z, TRUNK.w, 0, TRUNK.h * s.scale));
  const e = edge(plan);
  statics.push(
    box(e.x0 - WALL, 0, e.z0 - WALL, e.x0, BUILDING_TOP, e.z1 + WALL),
    box(e.x1, 0, e.z0 - WALL, e.x1 + WALL, BUILDING_TOP, e.z1 + WALL),
    box(e.x0, 0, e.z0 - WALL, e.x1, BUILDING_TOP, e.z0),
    box(e.x0, 0, e.z1, e.x1, BUILDING_TOP, e.z1 + WALL),
  );
  // The stairs and scaffolds onto the roofs, last: they are placed from the statics so far.
  for (const c of arenaClimbs(plan, statics).boxes)
    statics.push(box(c.minX, c.minY, c.minZ, c.maxX, c.maxY, c.maxZ));
  return statics;
}

/** Slabs are what props and pickups stand on, so they are left out of the "inside a static" checks. */
const solid = (statics: Aabb[]) => statics.filter((s) => s.maxY > SLAB_H + 1e-6 || s.minY > 0);

const clear = (b: Aabb, statics: Aabb[]) => !statics.some((s) => overlaps(b, s));

function spawnsOf(plan: CityPlan, solids: Aabb[]): MapSpawn[] {
  const e = edge(plan);
  const cx = (e.x0 + e.x1) / 2;
  const cz = (e.z0 + e.z1) / 2;
  const spawns: MapSpawn[] = [];
  for (const n of plan.graph.nodes) {
    if (!clear(spawnBox(n), solids)) continue;
    if (spawns.some((s) => Math.hypot(s.x - n.x, s.z - n.z) < MATCH.spawnClear)) continue;
    // Facing the middle of the town: yaw 0 looks along -z, positive yaw turns left.
    spawns.push({ x: n.x, z: n.z, yaw: Math.atan2(-(cx - n.x), -(cz - n.z)) });
  }
  if (spawns.length < MATCH.minSpawns) {
    throw new Error(
      `buildArenaMap: ${spawns.length} spawns at least ${MATCH.spawnClear} m apart, need ${MATCH.minSpawns}`,
    );
  }
  return spawns;
}

/** Benches and bins from furnish, in pairs, each moving its own instance of the explorer's layer. */
function spotProps(f: Furniture, solids: Aabb[]): MapProp[] {
  const props: MapProp[] = [];
  const add = (kind: 'bench' | 'bin', spot: Spot, index: number) => {
    const p: MapProp = {
      id: props.length,
      kind,
      x: spot.x,
      y: SLAB_H + PROPS[kind].half[1],
      z: spot.z,
      yaw: spot.rotation,
      spot: { layer: kind, index },
    };
    if (clear(propBox(p), solids)) props.push(p);
  };
  const pairs = Math.max(f.benches.length, f.bins.length);
  for (let i = 0; i < pairs && props.length < MAX_SPOT_PROPS; i++) {
    if (f.benches[i]) add('bench', f.benches[i], i);
    if (f.bins[i] && props.length < MAX_SPOT_PROPS) add('bin', f.bins[i], i);
  }
  return props;
}

/** Points on a grid over every lawn, at least `margin` inside it. */
function lawnPoints(f: Furniture, step: number, margin: number): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (const l of f.lawns) {
    for (let x = l.x0 + margin; x <= l.x1 - margin + 1e-9; x += step)
      for (let z = l.z0 + margin; z <= l.z1 - margin + 1e-9; z += step) out.push({ x, z });
  }
  return out;
}

/** Points along the middle of each city block's sidewalk band. */
function sidewalkPoints(plan: CityPlan, step: number): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  const inset = SIDEWALK_M / 2;
  for (const r of cityBlocks(plan)) {
    for (let x = r.x0 + inset; x <= r.x1 - inset + 1e-9; x += step) {
      out.push({ x, z: r.z0 + inset }, { x, z: r.z1 - inset });
    }
    for (let z = r.z0 + inset + step; z <= r.z1 - inset - step + 1e-9; z += step) {
      out.push({ x: r.x0 + inset, z }, { x: r.x1 - inset, z });
    }
  }
  return out;
}

/** Farthest-point sampling: a seeded first pick, then each next pick farthest from all before it. */
function farthest<T extends { x: number; z: number }>(
  candidates: T[],
  count: number,
  random: () => number,
  taken: { x: number; z: number }[] = [],
): T[] {
  const picked: T[] = [];
  if (!candidates.length) return picked;
  const dist = candidates.map((c) =>
    taken.reduce((m, t) => Math.min(m, Math.hypot(c.x - t.x, c.z - t.z)), Infinity),
  );
  let next = taken.length
    ? dist.indexOf(Math.max(...dist))
    : Math.floor(random() * candidates.length);
  while (picked.length < count && dist[next] > 0) {
    const c = candidates[next];
    picked.push(c);
    let best = -1;
    for (let i = 0; i < candidates.length; i++) {
      dist[i] = Math.min(dist[i], Math.hypot(candidates[i].x - c.x, candidates[i].z - c.z));
      if (best < 0 || dist[i] > dist[best]) best = i;
    }
    next = best;
  }
  return picked;
}

function pickupsOf(plan: CityPlan, f: Furniture, solids: Aabb[], props: MapProp[]): MapPickup[] {
  const y = SLAB_H + PICKUPS.half;
  const propBoxes = props.map(propBox);
  const candidates = [...lawnPoints(f, 1, 0.5), ...sidewalkPoints(plan, 1)].filter((c) => {
    // A pickup needs its own box clear, plus room to walk up to it.
    const b = pickupBox({ ...c, y });
    const room = {
      ...b,
      minX: b.minX - 0.3,
      maxX: b.maxX + 0.3,
      minZ: b.minZ - 0.3,
      maxZ: b.maxZ + 0.3,
    };
    return clear(room, solids) && clear(room, propBoxes);
  });
  const total = PICKUP_COUNT.health + PICKUP_COUNT.armour;
  const picked = farthest(candidates, total, seededRandom(PICKUP_SEED));
  if (picked.length < total) {
    throw new Error(`buildArenaMap: room for ${picked.length} pickups, need ${total}`);
  }
  // Alternate the kinds along the sampling order, so both spread over the whole town.
  const out: MapPickup[] = picked.map((p, id) => ({
    id,
    kind: id % 2 ? 'armour' : 'health',
    x: p.x,
    y,
    z: p.z,
  }));
  return [...out, powerPickup(plan, solids, propBoxes, out.length)];
}

/**
 * The one power battery: on the road, on an avenue's centre line at the point
 * nearest the middle of the town, where it is open to every sight line along
 * the avenue and from both sidewalks, so taking it is a risk.
 */
function powerPickup(plan: CityPlan, solids: Aabb[], propBoxes: Aabb[], id: number): MapPickup {
  const e = edge(plan);
  const cx = (e.x0 + e.x1) / 2;
  const cz = (e.z0 + e.z1) / 2;
  const y = PICKUPS.half;
  let best: { x: number; z: number; d: number } | undefined;
  for (const s of plan.segments) {
    if (s.kind !== 'avenue') continue;
    const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
    for (let k = 0; k <= len; k += 0.5) {
      const x = s.ax + ((s.bx - s.ax) * k) / len;
      const z = s.az + ((s.bz - s.az) * k) / len;
      const d = Math.hypot(x - cx, z - cz);
      if (best && d >= best.d) continue;
      const b = pickupBox({ x, y, z });
      const room = { ...b, minX: b.minX - 1, maxX: b.maxX + 1, minZ: b.minZ - 1, maxZ: b.maxZ + 1 };
      if (clear(room, solids) && clear(room, propBoxes)) best = { x, z, d };
    }
  }
  if (!best) throw new Error('buildArenaMap: no clear avenue spot for the power battery');
  return { id, kind: 'power', x: best.x, y, z: best.z };
}

/** Stacks of two or three crates on 6 to 10 lawn spots, until the props reach the dynamic limit. */
function crateProps(f: Furniture, solids: Aabb[], props: MapProp[]): MapProp[] {
  const random = seededRandom(CRATE_SEED);
  const half = PROPS.crate.half[1];
  const others = props.map(propBox);
  // Clear of the lawn trees' crowns as well as their trunks.
  const candidates = lawnPoints(f, 0.5, 0.6).filter((c) => {
    if (f.trees.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < 1.8)) return false;
    const column3 = propBox({ kind: 'crate', x: c.x, y: SLAB_H + 3 * half, z: c.z, yaw: 0 });
    const tall = { ...column3, minY: SLAB_H, minX: column3.minX - 0.4, maxX: column3.maxX + 0.4 };
    const room = { ...tall, minZ: tall.minZ - 0.4, maxZ: tall.maxZ + 0.4 };
    return clear(room, solids) && clear(room, others);
  });
  const stacks = 6 + Math.floor(random() * 5);
  const spots = farthest(candidates, stacks, random, props);
  const out: MapProp[] = [];
  for (const s of spots) {
    const height = random() < 0.5 ? 2 : 3;
    for (let k = 0; k < height && props.length + out.length < MAX_PROPS; k++) {
      out.push({
        id: props.length + out.length,
        kind: 'crate',
        x: s.x,
        y: SLAB_H + half * (2 * k + 1),
        z: s.z,
        yaw: 0,
      });
    }
  }
  return out;
}

/** Everything but `version`, which is a hash of the rest (see buildArenaMap). */
export function buildArenaMapBody(blocks: BlockSpec[]): Omit<ArenaMap, 'version'> {
  const plan = planCity(blocks, ARENA_PAGE);
  const f = furnish(plan);
  const statics = staticsOf(plan, f);
  const solids = solid(statics);
  const spawns = spawnsOf(plan, solids);
  const spot = spotProps(f, solids);
  const props = [...spot, ...crateProps(f, solids, spot)];
  const pickups = pickupsOf(plan, f, solids, props);
  const e = edge(plan);
  return {
    format: 1,
    plan,
    bounds: box(e.x0, 0, e.z0, e.x1, BUILDING_TOP, e.z1),
    statics,
    spawns,
    pickups,
    props,
  };
}

/** First 8 hex digits of SHA-256 of the canonical JSON of the map without `version`. */
export function mapVersion(body: Omit<ArenaMap, 'version'>): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex').slice(0, 8);
}

export function buildArenaMap(blocks: BlockSpec[]): ArenaMap {
  const body = buildArenaMapBody(blocks);
  return { ...body, version: mapVersion(body) };
}
