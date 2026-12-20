// The baked arena map (plan section 3.5). The server never runs planCity or
// reads a DOM: statics, spawns, pickups and props are all it needs. The
// client also renders `plan` with the explorer's CityMesh.

import type { Aabb } from './collision.ts';
import { todo } from './stub.ts';

export type PropKind = 'bin' | 'bench' | 'crate';
export type PickupKind = 'health' | 'armour';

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
  return todo('parseArenaMap', json);
}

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
