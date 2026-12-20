import { describe, expect, it } from 'vitest';
import { buildCollisionWorld } from '@portfolio/arena-core';
import { DEATH_CAM, deathCamera } from './death-cam';

const eye = { x: 0, y: 1.6, z: 0 };
const body = { x: 0, y: 0.2, z: -1 };
const dist = (a: { x: number; y: number; z: number }, b: typeof a) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('deathCamera', () => {
  it('starts at the eye and ends on the orbit behind the view, aimed above the body', () => {
    const start = deathCamera(eye, body, 0, 0, 0, null);
    expect(start.k).toBe(0);
    expect(start.pos).toEqual(eye);
    const end = deathCamera(eye, body, 0, 0, DEATH_CAM.easeS, null);
    expect(end.k).toBe(1);
    expect(dist(end.pos, body)).toBeCloseTo(DEATH_CAM.distance, 5);
    // Yaw 0 looks along -Z: the camera sits behind the body (+Z) and above it.
    expect(end.pos.z).toBeGreaterThan(body.z + 2);
    expect(end.pos.y).toBeGreaterThan(body.y + 0.5);
    expect(end.look.y).toBeGreaterThan(body.y);
    // Turned a quarter left (looking along -X), the orbit swings round to +X.
    const turned = deathCamera(eye, body, Math.PI / 2, 0, 1, null);
    expect(turned.pos.x).toBeGreaterThan(body.x + 2);
  });

  it('pulls in to the first static between the body and the orbit', () => {
    const world = buildCollisionWorld({
      bounds: { minX: -50, minY: 0, minZ: -50, maxX: 50, maxY: 50, maxZ: 50 },
      statics: [{ minX: -5, minY: 0, minZ: 0, maxX: 5, maxY: 10, maxZ: 0.5 }],
    });
    const c = deathCamera(eye, body, 0, 0, 1, world);
    expect(c.pos.z).toBeLessThan(0 - DEATH_CAM.clearance + 0.01);
    expect(dist(c.pos, body)).toBeLessThan(DEATH_CAM.distance);
  });
});
