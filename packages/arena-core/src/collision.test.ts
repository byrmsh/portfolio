import { describe, expect, it } from 'vitest';
import { buildCollisionWorld, orientedBounds, penetrates, rayBox, sweepAabb } from './collision.ts';
import { Buttons, WORLD } from './constants.ts';
import { parseArenaMap } from './map.ts';
import fixture from './map/fixture-small.json' with { type: 'json' };
import { playerBox, roundState, spawnState, stepPlayer } from './movement.ts';
import { dequantYaw, quantYaw } from './protocol.ts';
import { BIG, box, cmd, openWorld, rng, run, standing } from './test-util.ts';

describe('sweeps and queries', () => {
  it('finds the first contact and its normal', () => {
    const w = openWorld([box(4, 0, -1, 5, 2, 1)]);
    const hit = sweepAabb(w, [], box(0, 0.5, -0.5, 1, 1.5, 0.5), 10, 0, 0);
    expect(hit).toMatchObject({ nx: -1, ny: 0, nz: 0, index: 0 });
    expect(hit!.t).toBeCloseTo(0.3);
    expect(sweepAabb(w, [], box(0, 0.5, -0.5, 1, 1.5, 0.5), -10, 0, 0)).toBeNull();
  });

  it('reports dynamic boxes as -1 - i and lets a box out of one it starts inside', () => {
    const w = openWorld();
    const hit = sweepAabb(
      w,
      [box(9, 9, 9, 9.5, 9.5, 9.5), box(0, 0, 3, 1, 1, 4)],
      box(0, 0.1, 0, 1, 0.9, 1),
      0,
      0,
      5,
    );
    expect(hit?.index).toBe(-2);
    expect(sweepAabb(w, [box(-1, 0, -1, 2, 2, 2)], box(0, 0.5, 0, 1, 1.5, 1), 0, 0, 5)).toBeNull();
  });

  it('treats the ground as an implicit floor at y = 0', () => {
    const w = openWorld();
    const hit = sweepAabb(w, [], box(0, 1, 0, 1, 2, 1), 0, -3, 0);
    expect(hit?.ny).toBe(1);
    expect(hit!.t).toBeCloseTo(1 / 3);
  });

  it('queries only statics near the region', () => {
    const w = openWorld([box(0, 0, 0, 1, 1, 1), box(100, 0, 100, 101, 1, 101)]);
    expect(w.query(box(-1, 1, -1, 2, 2, 2), [])).toEqual([0]);
  });

  it('casts rays against inflated boxes', () => {
    const b = box(2, 0, -0.5, 3, 1, 0.5);
    expect(rayBox({ x: 0, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 5, b, 0)).toBeCloseTo(2);
    expect(rayBox({ x: 0, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 5, b, 0.25)).toBeCloseTo(1.75);
    expect(rayBox({ x: 0, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 1.5, b, 0.25)).toBe(-1);
    expect(rayBox({ x: 0, y: 0.5, z: 0 }, { x: -1, y: 0, z: 0 }, 5, b, 0)).toBe(-1);
    expect(rayBox({ x: 2.5, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 5, b, 0)).toBe(0);
  });

  it('bounds an oriented box', () => {
    const half = [0.8, 0.4, 0.25] as const;
    expect(orientedBounds(0, 1, 0, half, [0, 0, 0, 1])).toEqual(
      box(-0.8, 0.6, -0.25, 0.8, 1.4, 0.25),
    );
    const s = Math.SQRT1_2;
    const yawed = orientedBounds(0, 1, 0, half, [0, s, 0, s]);
    expect(yawed.maxX).toBeCloseTo(0.25);
    expect(yawed.maxZ).toBeCloseTo(0.8);
  });
});

describe('player against the world', () => {
  const map = parseArenaMap(fixture);
  const world = buildCollisionWorld(map);

  it('never leaves the player box inside a static over 10 000 random steps', () => {
    const rand = rng(42);
    const sp = map.spawns[3];
    let s = spawnState(sp.x, sp.z, 0);
    let held = { forward: 1, side: 0, yaw: 0, buttons: 0 };
    for (let i = 0; i < 10_000; i++) {
      if (i % 10 === 0) {
        held = {
          forward: Math.round(rand() * 254 - 127) / 127,
          side: Math.round(rand() * 254 - 127) / 127,
          yaw: dequantYaw(quantYaw(rand() * 7)),
          buttons: (rand() < 0.3 ? Buttons.Jump : 0) | (rand() < 0.2 ? Buttons.Crouch : 0),
        };
      }
      s = roundState(stepPlayer(s, cmd(held), world, []).state);
      const pb = playerBox(s);
      for (const st of world.statics)
        if (penetrates(pb, st)) throw new Error(`step ${i}: inside ${JSON.stringify(st)}`);
    }
    expect(Number.isFinite(s.x)).toBe(true);
  });

  it('keeps the tangential speed when sliding along a wall', () => {
    const w = openWorld([box(-50, 0, -5, 50, 30, -4)]);
    const s = run(standing({ y: 1, onGround: false, vx: 5, vz: -5, z: -3.5 }), cmd(), 1, w);
    expect(s.vz).toBe(0);
    expect(s.vx).toBe(5);
    expect(s.z).toBeGreaterThan(-4 + 0.405 - 1e-9);
  });

  it('holds the world-edge walls', () => {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const sp = map.spawns[0];
      const s = run(
        spawnState(sp.x, sp.z, 0),
        (i) => cmd({ forward: 1, yaw, buttons: i % 20 === 0 ? Buttons.Jump : 0 }),
        600,
        world,
      );
      expect(s.x).toBeGreaterThan(map.bounds.minX);
      expect(s.x).toBeLessThan(map.bounds.maxX);
      expect(s.z).toBeGreaterThan(map.bounds.minZ);
      expect(s.z).toBeLessThan(map.bounds.maxZ);
    }
  });

  it('builds a world from a map without statics: the floor, the ceiling and four edge walls', () => {
    expect(buildCollisionWorld({ statics: [], bounds: BIG }).statics).toHaveLength(6);
  });

  it('closes the map with a ceiling at WORLD.ceiling and walls along the bounds', () => {
    const world = buildCollisionWorld({ statics: [], bounds: BIG });
    const up = sweepAabb(world, [], box(-0.4, 30, -0.4, 0.4, 31.8, 0.4), 0, 20, 0);
    expect(up && 30 + 1.8 + 20 * up.t).toBeCloseTo(WORLD.ceiling, 2);
    const out = sweepAabb(
      world,
      [],
      box(BIG.maxX - 2.4, 35, -0.4, BIG.maxX - 1.6, 36.8, 0.4),
      10,
      0,
      0,
    );
    expect(out && BIG.maxX - 1.6 + 10 * out.t).toBeCloseTo(BIG.maxX, 2);
  });
});
