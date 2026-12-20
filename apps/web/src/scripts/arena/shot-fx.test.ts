import { describe, expect, it } from 'vitest';
import { boxNormal, muzzleWorld, TRACER, tracerSpan } from './shot-fx';

const box = { minX: 0, minY: 0, minZ: 0, maxX: 4, maxY: 3, maxZ: 2 };

describe('boxNormal', () => {
  it('picks the face a point lies on', () => {
    expect(boxNormal(box, { x: 4, y: 1, z: 1 })).toEqual({ x: 1, y: 0, z: 0 });
    expect(boxNormal(box, { x: 0, y: 1, z: 1 })).toEqual({ x: -1, y: 0, z: 0 });
    expect(boxNormal(box, { x: 2, y: 3, z: 1 })).toEqual({ x: 0, y: 1, z: 0 });
    expect(boxNormal(box, { x: 2, y: 1.5, z: 0 })).toEqual({ x: 0, y: 0, z: -1 });
  });

  it('takes the nearest face for a point just inside', () => {
    expect(boxNormal(box, { x: 2, y: 2.99, z: 1 })).toEqual({ x: 0, y: 1, z: 0 });
    expect(boxNormal(box, { x: 3.98, y: 1, z: 1 })).toEqual({ x: 1, y: 0, z: 0 });
  });
});

describe('muzzleWorld', () => {
  const eye = { x: 0, y: 1.6, z: 0 };

  it('puts our muzzle ahead, right and below the eye', () => {
    // Yaw 0 looks along -Z with +X on the right.
    const m = muzzleWorld(eye, 0, 0, true);
    expect(m.x).toBeCloseTo(0.12);
    expect(m.y).toBeCloseTo(1.5);
    expect(m.z).toBeCloseTo(-0.5);
  });

  it('turns with the yaw', () => {
    // A quarter turn left looks along -X, with -Z on the right.
    const m = muzzleWorld(eye, Math.PI / 2, 0, true);
    expect(m.x).toBeCloseTo(-0.5);
    expect(m.z).toBeCloseTo(-0.12);
  });

  it("puts another player's muzzle at their gun, centred", () => {
    const m = muzzleWorld(eye, 0, 0, false);
    expect(m.x).toBeCloseTo(0);
    expect(m.y).toBeCloseTo(1.35);
    expect(m.z).toBeCloseTo(-0.7);
  });
});

describe('tracerSpan', () => {
  it('grows from the muzzle, runs at full length, and ends at the hit', () => {
    const len = 20;
    const early = tracerSpan(0.005, len)!;
    expect(early.tail).toBe(0);
    expect(early.head).toBeCloseTo(TRACER.speed * 0.005);
    const mid = tracerSpan(0.05, len)!;
    expect(mid.head - mid.tail).toBeCloseTo(TRACER.length);
    const end = tracerSpan((len + 1) / TRACER.speed, len)!;
    expect(end.head).toBe(len);
    expect(end.tail).toBeLessThan(len);
    expect(tracerSpan((len + TRACER.length) / TRACER.speed + 0.001, len)).toBeNull();
  });

  it('clips a point-blank pellet to its length', () => {
    const s = tracerSpan(0.01, 1)!;
    expect(s.head).toBe(1);
  });
});
