import { describe, expect, it } from 'vitest';
import { CROWBAR } from './constants.ts';
import {
  applyDamage,
  crowbarTrace,
  fallDamage,
  impactDamage,
  inCone,
  knockback,
  launchSpeed,
  pickSpawn,
  pickupGain,
  viewDir,
} from './combat.ts';
import { box, openWorld } from './test-util.ts';

describe('damage', () => {
  it('splits a hit between health and armour', () => {
    expect(applyDamage({ health: 100, armour: 50 }, 15, 'crowbar')).toEqual({
      vitals: { health: 97, armour: 44 },
      healthLost: 3,
      armourLost: 6,
    });
    expect(applyDamage({ health: 100, armour: 2 }, 15, 'crowbar')).toEqual({
      vitals: { health: 89, armour: 0 },
      healthLost: 11,
      armourLost: 2,
    });
    expect(applyDamage({ health: 100, armour: 0 }, 15, 'crowbar')).toEqual({
      vitals: { health: 85, armour: 0 },
      healthLost: 15,
      armourLost: 0,
    });
  });

  it('lets falls ignore armour and never takes health below 0', () => {
    expect(applyDamage({ health: 100, armour: 100 }, 40, 'fall').vitals).toEqual({
      health: 60,
      armour: 100,
    });
    expect(applyDamage({ health: 10, armour: 0 }, 15, 'crowbar').vitals.health).toBe(0);
  });

  it('scales fall damage from 14.7 to 26.0 m/s', () => {
    expect(fallDamage(10)).toBe(0);
    expect(fallDamage(14.7)).toBe(0);
    expect(fallDamage(20)).toBe(Math.round((5.3 * 100) / 11.3));
    expect(fallDamage(26)).toBe(100);
    expect(fallDamage(40)).toBe(100);
  });

  it('matches the impact examples', () => {
    expect(impactDamage(15, 16)).toBe(20);
    expect(impactDamage(25, 13)).toBe(21);
    expect(impactDamage(60, 9)).toBe(24);
    expect(impactDamage(15, 2)).toBe(0);
    expect(impactDamage(1, 50)).toBe(0);
    expect(impactDamage(4, 50)).toBe(5);
    expect(impactDamage(80, 100)).toBe(80);
  });

  it('computes knockback and launch speeds', () => {
    expect(knockback(15, 16)).toBeCloseTo(1.5);
    expect(knockback(60, 30)).toBe(6);
    expect(launchSpeed(15, false)).toBeCloseTo(16);
    expect(launchSpeed(25, false)).toBeCloseTo(12.39, 2);
    expect(launchSpeed(60, false)).toBeCloseTo(8);
    expect(launchSpeed(1, false)).toBe(20);
    expect(launchSpeed(15, true)).toBeCloseTo(20);
  });
});

describe('aiming', () => {
  it('points the view along -Z at yaw 0', () => {
    const d = viewDir(0, 0);
    expect(d.x).toBeCloseTo(0);
    expect(d.z).toBeCloseTo(-1);
    expect(viewDir(Math.PI / 2, 0).x).toBeCloseTo(-1);
    expect(viewDir(0, Math.PI / 2).y).toBeCloseTo(1);
  });

  it('tests cones by range and angle', () => {
    const eye = { x: 0, y: 0, z: 0 };
    const dir = { x: 0, y: 0, z: -1 };
    expect(inCone(eye, dir, { x: 0.2, y: 0, z: -2.9 }, 3, 10)).toBe(true);
    expect(inCone(eye, dir, { x: 0, y: 0, z: -3.5 }, 3, 10)).toBe(false);
    expect(inCone(eye, dir, { x: 1, y: 0, z: -2 }, 3, 10)).toBe(false);
  });

  it('traces the crowbar to the nearest target', () => {
    const world = openWorld([box(-1, 0, -3, 1, 3, -2.5)]);
    const eye = { x: 0, y: 1.6, z: 0 };
    const dir = { x: 0, y: 0, z: -1 };
    const near = { id: 4, box: box(-0.4, 0, -1.4, 0.4, 1.8, -0.9) };
    const prop = { id: 9, box: box(-0.3, 1.3, -0.7, 0.3, 1.9, -0.5) };
    expect(crowbarTrace(eye, dir, [near], [], world)).toMatchObject({ kind: 'player', id: 4 });
    expect(crowbarTrace(eye, dir, [near], [prop], world)).toMatchObject({ kind: 'prop', id: 9 });
    expect(crowbarTrace(eye, dir, [], [], world)).toBeNull();
    const wall = openWorld([box(-1, 0, -1.1, 1, 3, -1)]);
    expect(crowbarTrace(eye, dir, [], [], wall)?.kind).toBe('world');
    const far = { id: 1, box: box(-0.4, 0, -CROWBAR.reach - 1.5, 0.4, 1.8, -CROWBAR.reach - 0.7) };
    expect(crowbarTrace(eye, dir, [far], [], openWorld())).toBeNull();
  });

  it('traces the world as a thin line, so a ledge over the head or a wall beside the swing is not hit', () => {
    const eye = { x: 0, y: 1.63, z: 0 };
    const dir = { x: 0, y: 0, z: -1 };
    const ledge = box(-2, eye.y + 0.22, -2, 2, eye.y + 0.5, 2);
    const wall = box(0.1, 0, -2, 0.4, 3, 0);
    expect(crowbarTrace(eye, dir, [], [], openWorld([ledge, wall]))).toBeNull();
    // A player 0.2 m off the line is still hit through the sphere.
    const beside = { id: 2, box: box(0.2, 0, -1.2, 0.8, 1.8, -0.7) };
    expect(crowbarTrace(eye, dir, [beside], [], openWorld([ledge]))).toMatchObject({
      kind: 'player',
      id: 2,
    });
  });
});

describe('pickups and spawns', () => {
  it('refuses a pickup that adds nothing', () => {
    expect(pickupGain('health', { health: 100, armour: 0 })).toBe(0);
    expect(pickupGain('health', { health: 90, armour: 0 })).toBe(10);
    expect(pickupGain('health', { health: 40, armour: 0 })).toBe(25);
    expect(pickupGain('armour', { health: 100, armour: 100 })).toBe(0);
    expect(pickupGain('armour', { health: 100, armour: 0 })).toBe(15);
  });

  it('picks the farthest clear spawn, else the farthest one', () => {
    const spawns = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 30, z: 0 },
    ];
    expect(pickSpawn(spawns, [{ x: 0, y: 0, z: 0 }])).toBe(2);
    expect(pickSpawn(spawns, [{ x: 31, y: 0, z: 0 }])).toBe(0);
    const tight = [
      { x: 0, z: 0 },
      { x: 3, z: 0 },
    ];
    expect(
      pickSpawn(tight, [
        { x: -2, y: 0, z: 0 },
        { x: 5, y: 0, z: 0 },
      ]),
    ).toBe(0);
    expect(pickSpawn(spawns, [])).toBe(0);
  });
});
