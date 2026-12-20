// The stairs onto the roofs, against the committed map: the client computes
// the same boxes from the baked statics as the bake did, no box cuts into the
// town, and a player walking forward up each one ends up on its roof.

import { describe, expect, it } from 'vitest';
import {
  MOVE,
  buildCollisionWorld,
  dequantYaw,
  parseArenaMap,
  quantYaw,
  spawnState,
  stepPlayer,
  type PlayerState,
} from '@portfolio/arena-core';
import town from '@portfolio/arena-core/map/town.json' with { type: 'json' };
import type { CityPlan } from '../explorer/types';
import { overlaps } from './build-map';
import { MAX_RISE, arenaClimbs, type ClimbRoute } from './climbs';

const map = parseArenaMap(town);
const climbs = arenaClimbs(map.plan as CityPlan, map.statics);
const n = climbs.boxes.length;
const others = map.statics.slice(0, map.statics.length - n);
const world = buildCollisionWorld(map);

/** Walks a route: full forward, yaw turned towards the next waypoint each tick. */
function walk(route: ClimbRoute, ticks = 1200): PlayerState {
  let s = spawnState(route.start.x, route.start.z, 0.15);
  let next = 0;
  for (let i = 0; i < ticks && next < route.waypoints.length; i++) {
    const w = route.waypoints[next];
    const dx = w.x - s.x;
    const dz = w.z - s.z;
    if (Math.hypot(dx, dz) < 0.2) {
      next++;
      continue;
    }
    const yaw = dequantYaw(quantYaw(Math.atan2(-dx, -dz)));
    s = stepPlayer(s, { forward: 1, side: 0, yaw, buttons: 0, speedFactor: 1 }, world, []).state;
  }
  // Settle.
  for (let i = 0; i < 15; i++)
    s = stepPlayer(s, { forward: 0, side: 0, yaw: 0, buttons: 0, speedFactor: 1 }, world, []).state;
  expect(next, `${route.name}: reached waypoint ${next} of ${route.waypoints.length}`).toBe(
    route.waypoints.length,
  );
  return s;
}

describe('arenaClimbs', () => {
  it('builds the tower, office and record shop routes', () => {
    expect(climbs.routes.map((r) => r.name)).toEqual(['tower', 'office', 'record-shop']);
  });

  it('gives the client, from the baked statics, the boxes the bake appended', () => {
    // The bake probes unrounded statics and the file holds them to 1 mm, so allow 2 mm.
    const baked = map.statics.slice(-n);
    const keys = ['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'] as const;
    baked.forEach((s, i) => {
      for (const k of keys) expect(Math.abs(s[k] - climbs.boxes[i][k])).toBeLessThan(0.002);
    });
  });

  it('cuts into nothing in the town', () => {
    for (const c of climbs.boxes) {
      const hit = others.find((s) => overlaps(c, s, 1e-4));
      expect(hit, `${c.part} ${JSON.stringify(c)} overlaps ${JSON.stringify(hit)}`).toBeUndefined();
    }
  });

  it('keeps every step under the step-up height', () => {
    for (const c of climbs.boxes.filter((c) => c.part === 'tread')) {
      expect(c.maxY - c.minY).toBeLessThanOrEqual(MAX_RISE + 1e-9);
    }
    expect(MAX_RISE).toBeLessThan(MOVE.stepHeight);
  });

  for (const route of climbs.routes) {
    it(`walks a player up the ${route.name} onto its roof at ${route.top.toFixed(2)} m`, () => {
      const s = walk(route);
      expect(s.onGround).toBe(true);
      expect(s.y).toBeCloseTo(route.top, 1);
      const last = route.waypoints[route.waypoints.length - 1];
      expect(Math.hypot(s.x - last.x, s.z - last.z)).toBeLessThan(1.5);
    });
  }

  it('reaches the tower top above 30 m', () => {
    expect(climbs.routes[0].top).toBeGreaterThan(30);
  });
});
