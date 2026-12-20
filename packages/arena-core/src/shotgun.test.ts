import { describe, expect, it } from 'vitest';
import { Buttons, SHOTGUN, type WeaponSlot } from './constants.ts';
import {
  SHOTGUN_IDLE,
  shotgunInput,
  shotgunPellets,
  traceShotgun,
  type ShotgunFire,
} from './shotgun.ts';
import { box, openWorld } from './test-util.ts';

function run(buttons: number[], weapon: WeaponSlot = 3) {
  let g = SHOTGUN_IDLE;
  const shots: (ShotgunFire | null)[] = [];
  for (const b of buttons) {
    const r = shotgunInput(g, b, weapon);
    g = r.next;
    shots.push(r.fire);
  }
  return shots;
}

const hold = (n: number, b: number) => new Array<number>(n).fill(b);
const at = (shots: (ShotgunFire | null)[]) => shots.flatMap((s, i) => (s ? [i] : []));

describe('shotgun cycle', () => {
  it('pumps a primary every 23 inputs (0.75 s) while Fire is held', () => {
    const shots = run(hold(60, Buttons.Fire));
    expect(at(shots)).toEqual([0, 23, 46]);
    expect(shots[0]).toBe('single');
  });

  it('fires the double blast on Alt every 45 inputs (1.5 s), ahead of Fire', () => {
    const shots = run(hold(100, Buttons.Alt | Buttons.Fire));
    expect(at(shots)).toEqual([0, 45, 90]);
    expect(shots[0]).toBe('double');
  });

  it('waits out the double cycle before a primary', () => {
    const shots = run([Buttons.Alt, ...hold(60, Buttons.Fire)]);
    expect(at(shots)).toEqual([0, 45]);
    expect(shots[45]).toBe('single');
  });

  it('fires only in slot 3, runs its cycle down holstered, and freezes on a neutral input', () => {
    expect(at(run(hold(30, Buttons.Fire), 2))).toEqual([]);
    let g = shotgunInput(SHOTGUN_IDLE, Buttons.Fire, 3).next;
    for (let i = 0; i < 22; i++) g = shotgunInput(g, 0, 1).next;
    expect(shotgunInput(g, Buttons.Fire, 3).fire).toBe('single');
    expect(shotgunInput(g, Buttons.Fire, 3, true)).toEqual({ next: g, fire: null });
    expect(shotgunInput(SHOTGUN_IDLE, Buttons.Fire | Buttons.Paused, 3).fire).toBeNull();
  });
});

describe('shotgun pellets', () => {
  it('fires 6 pellets, or 12 on the double, inside the cone', () => {
    for (const fire of ['single', 'double'] as const) {
      const dirs = shotgunPellets(0, 0, fire, 7);
      expect(dirs).toHaveLength(fire === 'double' ? 12 : 6);
      const spread = fire === 'double' ? SHOTGUN.doubleSpread : SHOTGUN.spread;
      for (const d of dirs) {
        expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1, 9);
        // Yaw 0 looks along -Z: x is the right offset, y the up offset.
        expect(d.z).toBeLessThan(0);
        expect(Math.abs(d.x / -d.z)).toBeLessThanOrEqual(spread.x + 1e-9);
        expect(Math.abs(d.y / -d.z)).toBeLessThanOrEqual(spread.y + 1e-9);
      }
      // A real spread, not one line.
      const xs = dirs.map((d) => d.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(spread.x * 0.3);
    }
  });

  it('draws the same pellets from the same seed and different ones from another', () => {
    expect(shotgunPellets(1, 0.2, 'single', 42)).toEqual(shotgunPellets(1, 0.2, 'single', 42));
    expect(shotgunPellets(1, 0.2, 'single', 42)).not.toEqual(shotgunPellets(1, 0.2, 'single', 43));
  });

  it('spreads about the aim when looking up and to the side', () => {
    const yaw = 2;
    const pitch = 0.5;
    const f = {
      x: -Math.sin(yaw) * Math.cos(pitch),
      y: Math.sin(pitch),
      z: -Math.cos(yaw) * Math.cos(pitch),
    };
    for (const d of shotgunPellets(yaw, pitch, 'double', 3))
      expect(d.x * f.x + d.y * f.y + d.z * f.z).toBeGreaterThan(Math.cos(0.2));
  });
});

describe('shotgun damage', () => {
  const world = openWorld();
  const eye = { x: 0, y: 1.63, z: 0 };
  /** A standing player's box with its centre `dist` m ahead (along -Z). */
  const target = (dist: number) => ({
    id: 5,
    box: box(-0.405, 0, -dist - 0.405, 0.405, 1.83, -dist + 0.405),
  });
  const shot = (dist: number, fire: ShotgunFire, seed: number) =>
    traceShotgun({ eye, yaw: 0, pitch: 0, fire, seed, players: [target(dist)], props: [], world });
  const mean = (dist: number, fire: ShotgunFire) => {
    let sum = 0;
    for (let seed = 0; seed < 256; seed++) sum += shot(dist, fire, seed).hits[0]?.damage ?? 0;
    return sum / 256;
  };

  it('lands every pellet point blank, summed into one hit', () => {
    const t = shot(1.5, 'single', 9);
    expect(t.hits).toEqual([{ id: 5, damage: 6 * SHOTGUN.pelletDamage }]);
    expect(shot(1.5, 'double', 9).hits).toEqual([{ id: 5, damage: 12 * SHOTGUN.pelletDamage }]);
  });

  it('falls off with range as the spread outgrows the target', () => {
    const near = mean(3, 'single');
    const mid = mean(10, 'single');
    const far = mean(30, 'single');
    expect(near).toBe(120);
    expect(mid).toBeLessThan(near);
    expect(mid).toBeGreaterThan(20);
    expect(far).toBeLessThan(mid / 2);
    // The double's wider cone loses more of its pellets at range.
    expect(mean(30, 'double') / 240).toBeLessThan(far / 120 + 0.05);
  });

  it('stops pellets at walls and props, and pushes props along the shot', () => {
    const wall = openWorld([box(-5, 0, -2.2, 5, 4, -2)]);
    const t = traceShotgun({
      eye,
      yaw: 0,
      pitch: 0,
      fire: 'single',
      seed: 1,
      players: [target(5)],
      props: [],
      world: wall,
    });
    expect(t.hits).toEqual([]);
    expect(t.pellets.every((p) => p.hit?.kind === 'world' && Math.abs(p.end.z + 2) < 1e-6)).toBe(
      true,
    );
    const p = traceShotgun({
      eye,
      yaw: 0,
      pitch: 0,
      fire: 'single',
      seed: 1,
      players: [],
      props: [{ id: 3, box: box(-1, 0, -2.5, 1, 3, -1.5) }],
      world,
    });
    expect(p.propHits).toHaveLength(1);
    expect(p.propHits[0].damage).toBe(120);
    expect(p.propHits[0].dir.z).toBeLessThan(-0.99);
  });
});
