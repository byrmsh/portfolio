// The baked arena map (plan section 3.5). The server never runs planCity or
// reads a DOM: statics, spawns, pickups and props are all it needs. The
// client also renders `plan` with the explorer's CityMesh.

import { orientedBounds, type Aabb } from './collision.ts';
import { PROPS } from './constants.ts';

export type PropKind = 'bin' | 'bench' | 'crate';
export type PickupKind = 'health' | 'armour' | 'power';

export interface MapSpawn {
  x: number;
  z: number;
  yaw: number;
}

/** Position is the item's centre, PICKUPS.half above the ground it stands on. */
export interface MapPickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  z: number;
}

/** Position is the centre of the prop's box (PROPS[kind].half) at rest. */
export interface MapProp {
  id: number;
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Which furnish(plan) spot this is (benches and bins), so the client moves that instance. */
  spot?: { layer: 'bench' | 'bin'; index: number };
}

export interface ArenaMap {
  format: 1;
  /** First 8 hex digits of SHA-256 of the canonical JSON without this field; mapHash() turns it into a u32. */
  version: string;
  /** The CityPlan from apps/web/src/lib/explorer/types.ts, opaque here; the client renders it with CityMesh. */
  plan: unknown;
  /** The playable volume; the ground is an implicit floor at y = 0 inside it. The world-edge walls are part of statics. */
  bounds: Aabb;
  /** Buildings to 30 m, slabs, gate piers and lintel, lamp, bollard and tree bases, world edge. */
  statics: Aabb[];
  /** At least MATCH.minSpawns (16), at least 6 m apart (enforced by the bake, not here). */
  spawns: MapSpawn[];
  /** 6 + 6 in the baked town; ids 0 to 15 (the snapshot mask is 16 bits). */
  pickups: MapPickup[];
  /** Ids 0 to 254. */
  props: MapProp[];
}

/** Structural checks only; throws on bad input; rejects bounds beyond ±500 m. */
export function parseArenaMap(json: unknown): ArenaMap {
  const fail = (what: string): never => {
    throw new Error(`parseArenaMap: ${what}`);
  };
  const obj = (v: unknown, what: string): Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : fail(`${what} is not an object`);
  const num = (v: unknown, what: string): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fail(`${what} is not a finite number`);
  const coord = (v: unknown, what: string): number => {
    const n = num(v, what);
    return Math.abs(n) <= LIMIT_M ? n : fail(`${what} is beyond ±${LIMIT_M} m`);
  };
  const arr = (v: unknown, what: string): unknown[] =>
    Array.isArray(v) ? v : fail(`${what} is not an array`);
  const box = (v: unknown, what: string): Aabb => {
    const o = obj(v, what);
    const b = {
      minX: coord(o.minX, `${what}.minX`),
      minY: coord(o.minY, `${what}.minY`),
      minZ: coord(o.minZ, `${what}.minZ`),
      maxX: coord(o.maxX, `${what}.maxX`),
      maxY: coord(o.maxY, `${what}.maxY`),
      maxZ: coord(o.maxZ, `${what}.maxZ`),
    };
    if (b.minX > b.maxX || b.minY > b.maxY || b.minZ > b.maxZ) fail(`${what} is inverted`);
    return b;
  };
  const id = (v: unknown, what: string, max: number): number => {
    const n = num(v, what);
    return Number.isInteger(n) && n >= 0 && n <= max
      ? n
      : fail(`${what} is not an id from 0 to ${max}`);
  };
  const m = obj(json, 'map');
  if (m.format !== 1) fail('format is not 1');
  if (typeof m.version !== 'string' || !/^[0-9a-f]{8}$/.test(m.version))
    fail('version is not 8 hex digits');
  if (!('plan' in m)) fail('plan is missing');
  const bounds = box(m.bounds, 'bounds');
  const statics = arr(m.statics, 'statics').map((s, i) => box(s, `statics[${i}]`));
  const spawns = arr(m.spawns, 'spawns').map((s, i) => {
    const o = obj(s, `spawns[${i}]`);
    return {
      x: coord(o.x, `spawns[${i}].x`),
      z: coord(o.z, `spawns[${i}].z`),
      yaw: num(o.yaw, `spawns[${i}].yaw`),
    };
  });
  if (!spawns.length) fail('no spawns');
  const pickups = arr(m.pickups, 'pickups').map((p, i) => {
    const o = obj(p, `pickups[${i}]`);
    if (o.kind !== 'health' && o.kind !== 'armour' && o.kind !== 'power')
      fail(`pickups[${i}].kind`);
    return {
      id: id(o.id, `pickups[${i}].id`, 15),
      kind: o.kind as PickupKind,
      x: coord(o.x, `pickups[${i}].x`),
      y: coord(o.y, `pickups[${i}].y`),
      z: coord(o.z, `pickups[${i}].z`),
    };
  });
  const props = arr(m.props, 'props').map((p, i) => {
    const o = obj(p, `props[${i}]`);
    if (o.kind !== 'bin' && o.kind !== 'bench' && o.kind !== 'crate') fail(`props[${i}].kind`);
    const prop: MapProp = {
      id: id(o.id, `props[${i}].id`, 254),
      kind: o.kind as PropKind,
      x: coord(o.x, `props[${i}].x`),
      y: coord(o.y, `props[${i}].y`),
      z: coord(o.z, `props[${i}].z`),
      yaw: num(o.yaw, `props[${i}].yaw`),
    };
    if (o.spot !== undefined) {
      const sp = obj(o.spot, `props[${i}].spot`);
      if (sp.layer !== 'bench' && sp.layer !== 'bin') fail(`props[${i}].spot.layer`);
      prop.spot = {
        layer: sp.layer as 'bench' | 'bin',
        index: id(sp.index, `props[${i}].spot.index`, 1e6),
      };
    }
    return prop;
  });
  const unique = (ids: number[], what: string) => {
    if (new Set(ids).size !== ids.length) fail(`${what} ids are not unique`);
  };
  unique(
    pickups.map((p) => p.id),
    'pickup',
  );
  unique(
    props.map((p) => p.id),
    'prop',
  );
  return {
    format: 1,
    version: m.version as string,
    plan: m.plan,
    bounds,
    statics,
    spawns,
    pickups,
    props,
  };
}

const LIMIT_M = 500;

/** parseInt(version, 16) >>> 0 */
export function mapHash(map: Pick<ArenaMap, 'version'>): number {
  return parseInt(map.version, 16) >>> 0;
}

const round3 = (v: number): number => {
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? 0 : r;
};

/**
 * Canonical JSON: object keys sorted, numbers rounded to 1 mm, no whitespace.
 * The bake writes the map in this form, and `version` is the first 8 hex
 * digits of SHA-256 of canonicalJson(map without version).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('canonicalJson: non-finite number');
    return JSON.stringify(round3(value));
  }
  if (Array.isArray(value))
    return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  throw new Error(`canonicalJson: unsupported ${typeof value}`);
}

/** A prop's resting orientation: its yaw about +Y, as an [x, y, z, w] quaternion. */
export function restQuat(yaw: number): [number, number, number, number] {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

/** The collision box of a prop of this kind centred at (x, y, z) with orientation q; the server and the predictor both use it. */
export function propBounds(
  kind: PropKind,
  x: number,
  y: number,
  z: number,
  q: readonly [number, number, number, number],
): Aabb {
  return orientedBounds(x, y, z, PROPS[kind].half, q);
}
