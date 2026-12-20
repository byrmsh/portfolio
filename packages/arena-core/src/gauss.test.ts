import { describe, expect, it } from 'vitest';
import { buildCollisionWorld } from './collision.ts';
import { Buttons, GAUSS, MOVE } from './constants.ts';
import {
  applyRecoil,
  chargedDamage,
  GAUSS_IDLE,
  gaussInput,
  traceGauss,
  victimPush,
  type GaussFire,
  type GaussState,
} from './gauss.ts';
import { spawnState } from './movement.ts';

/** Feeds a list of button masks through the gun; returns each input's shot. */
function run(buttons: number[], weapon: 1 | 2 = 2, g0: GaussState = GAUSS_IDLE) {
  let g = g0;
  const shots: (GaussFire | null)[] = [];
  let overcharge = -1;
  buttons.forEach((b, i) => {
    const r = gaussInput(g, b, weapon);
    g = r.next;
    shots.push(r.fire);
    if (r.overcharge) overcharge = i;
  });
  return { g, shots, overcharge };
}

const hold = (n: number, b: number) => new Array<number>(n).fill(b);

describe('gauss charge', () => {
  it('follows the HL1 multiplayer damage curve', () => {
    expect(chargedDamage(15)).toBeCloseTo(66.67, 2);
    expect(chargedDamage(30)).toBeCloseTo(133.33, 2);
    expect(chargedDamage(45)).toBe(200);
    expect(chargedDamage(200)).toBe(200);
  });

  it('fires primary every 6 inputs while Fire is held', () => {
    const { shots } = run(hold(30, Buttons.Fire));
    const at = shots.flatMap((s, i) => (s ? [i] : []));
    expect(at).toEqual([0, 6, 12, 18, 24]);
    expect(shots[0]).toEqual({ damage: 20, charged: false });
  });

  it('fires the charged shot on release with the charge counted in inputs', () => {
    const { shots } = run([...hold(31, Buttons.Alt), 0]);
    expect(shots.slice(0, 31).every((s) => s === null)).toBe(true);
    expect(shots[31]?.charged).toBe(true);
    expect(shots[31]?.damage).toBeCloseTo(chargedDamage(31), 5);
  });

  it('holds an early release until the spin-up ends', () => {
    const { shots } = run([...hold(5, Buttons.Alt), ...hold(20, 0)]);
    const at = shots.flatMap((s, i) => (s ? [i] : []));
    expect(at).toEqual([15]);
    expect(shots[15]?.damage).toBeCloseTo(66.67, 2);
  });

  it('lets Alt win over Fire', () => {
    const { shots, g } = run(hold(3, Buttons.Alt | Buttons.Fire));
    expect(shots.every((s) => s === null)).toBe(true);
    expect(g.phase).toBe(1);
  });

  it('overcharges at 10 s with no shot and locks for 1 s', () => {
    const { shots, overcharge, g } = run(hold(GAUSS.overcharge + 1, Buttons.Alt));
    expect(overcharge).toBe(GAUSS.overcharge);
    expect(shots.every((s) => s === null)).toBe(true);
    expect(g.phase).toBe(0);
    expect(g.readyIn).toBe(GAUSS.overchargeLockout);
  });

  it('cancels on a weapon switch, and a neutral input freezes it', () => {
    let g = run(hold(20, Buttons.Alt)).g;
    expect(gaussInput(g, 0, 2, true).next).toBe(g);
    g = gaussInput(g, 0, 1).next;
    expect(g).toEqual({
      phase: 0,
      charge: 0,
      readyIn: GAUSS.holsterLockout,
      ammo: 97,
      regenIn: GAUSS.regenDelay,
    });
  });
});

describe('gauss uranium', () => {
  const withAmmo = (ammo: number): GaussState => ({ ...GAUSS_IDLE, ammo });

  it('spawns full', () => {
    expect(GAUSS_IDLE.ammo).toBe(GAUSS.ammoMax);
  });

  it('takes 2 per primary shot and clicks below 2', () => {
    const r = run(hold(1, Buttons.Fire), 2, withAmmo(3));
    expect(r.g.ammo).toBe(1);
    let g = { ...r.g, readyIn: 0 };
    const dry = gaussInput(g, Buttons.Fire, 2);
    expect(dry.fire).toBeNull();
    expect(dry.dry).toBe(true);
    expect(dry.next.ammo).toBe(1);
    expect(dry.next.readyIn).toBe(GAUSS.dryLockout);
    g = { ...withAmmo(0) };
    expect(gaussInput(g, Buttons.Alt, 2).dry).toBe(true);
    expect(gaussInput(g, Buttons.Alt, 2).next.phase).toBe(0);
  });

  it('takes 1 to start and 11 more over the charge, nothing after full', () => {
    const at = (n: number) => run(hold(n, Buttons.Alt)).g.ammo;
    // Input 0 starts (charge 0); input k is charge k.
    expect(at(1)).toBe(99);
    expect(at(15)).toBe(99);
    expect(at(16)).toBe(98);
    expect(at(18)).toBe(98);
    expect(at(19)).toBe(97);
    expect(at(46)).toBe(88);
    expect(at(200)).toBe(88);
  });

  it('fires what it has when the reserve runs dry mid-charge, then locks for 1 s', () => {
    // 3 uranium: 1 to start, burns at charge 15 and 18; empty at 18.
    const { shots, g } = run(hold(25, Buttons.Alt), 2, withAmmo(3));
    const fired = shots.flatMap((s, i) => (s ? [i] : []));
    expect(fired).toEqual([18]);
    expect(shots[18]).toEqual({ damage: chargedDamage(18), charged: true });
    expect(g.ammo).toBe(0);
    expect(g.phase).toBe(0);
    expect(g.readyIn).toBe(GAUSS.emptyLockout - (25 - 19));
  });

  it('fires at the end of the spin-up on a single unit', () => {
    const { shots } = run(hold(20, Buttons.Alt), 2, withAmmo(1));
    expect(shots.flatMap((s, i) => (s ? [i] : []))).toEqual([15]);
    expect(shots[15]?.damage).toBeCloseTo(66.67, 2);
  });

  it('regenerates after 1 s idle and refills an empty reserve in about 25 s', () => {
    let g: GaussState = { ...withAmmo(0), regenIn: GAUSS.regenDelay };
    let first = -1;
    let full = -1;
    for (let i = 1; i <= 40 * 30 && full < 0; i++) {
      g = gaussInput(g, 0, 2).next;
      if (first < 0 && g.ammo > 0) first = i;
      if (g.ammo === GAUSS.ammoMax) full = i;
    }
    expect(first).toBe(GAUSS.regenDelay);
    expect(full).toBe(GAUSS.regenDelay + (GAUSS.ammoMax - 1) * GAUSS.regenEvery);
    expect(full / 30).toBeGreaterThan(20);
    expect(full / 30).toBeLessThan(28);
    expect(g.regenIn).toBe(0);
  });

  it('pauses regeneration while charging and restarts the delay after a shot', () => {
    const r = run([...hold(20, Buttons.Alt), 0], 2, { ...withAmmo(50), regenIn: 1 });
    expect(r.shots[20]?.charged).toBe(true);
    expect(r.g.ammo).toBe(50 - 1 - 2);
    expect(r.g.regenIn).toBe(GAUSS.regenDelay);
  });

  it('regenerates with the gun holstered', () => {
    const g = run(hold(GAUSS.regenDelay, 0), 1, { ...withAmmo(10), regenIn: GAUSS.regenDelay }).g;
    expect(g.ammo).toBe(11);
  });
});

describe('gauss knockback', () => {
  it('launches the shooter straight up from a full charge aimed down', () => {
    const s = spawnState(0, 0, 0);
    const r = applyRecoil(s, 0, -Math.PI / 2, 200);
    expect(r.vy).toBeCloseTo(25.4, 3);
    expect(r.onGround).toBe(false);
    // The apex of that boost: v^2 / 2g, about 15.9 m.
    expect((r.vy * r.vy) / (2 * MOVE.gravity)).toBeCloseTo(15.87, 1);
  });

  it('stacks on the current velocity, uncapped by the bunny-hop cap', () => {
    const s = { ...spawnState(0, 0, 0), vx: 13, onGround: false };
    // Yaw π/2 looks along -X; the push is along +X.
    const r = applyRecoil(s, Math.PI / 2, 0, 200);
    expect(r.vx).toBeCloseTo(38.4, 3);
  });

  it('keeps a level push on the ground', () => {
    const r = applyRecoil(spawnState(0, 0, 0), 0, 0, 200);
    expect(r.onGround).toBe(true);
    expect(r.vz).toBeCloseTo(25.4, 3);
  });

  it('pushes a victim 0.127 m/s per point away from under the shooter, capped at 25.4', () => {
    const p = victimPush({ x: 10, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, 40);
    expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(5.08, 3);
    expect(p.y).toBeGreaterThan(0);
    const q = victimPush({ x: 10, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, 500);
    expect(Math.hypot(q.x, q.y, q.z)).toBeCloseTo(25.4, 3);
  });
});

describe('gauss beam', () => {
  const bounds = { minX: -50, minY: 0, minZ: -50, maxX: 50, maxY: 30, maxZ: 50 };
  // A 0.3 m wall across +X at x = 10.
  const world = buildCollisionWorld({
    bounds,
    statics: [{ minX: 10, minY: 0, minZ: -20, maxX: 10.3, maxY: 10, maxZ: 20 }],
  });
  const origin = { x: 0, y: 1.6, z: 0 };
  const east = { x: 1, y: 0, z: 0 };
  const victim = {
    id: 3,
    box: { minX: 14.6, minY: 0, minZ: -0.4, maxX: 15.4, maxY: 1.8, maxZ: 0.4 },
  };

  it('stops a primary beam at a wall it meets head on', () => {
    const t = traceGauss({
      world,
      props: [],
      players: [victim],
      shooter: null,
      origin,
      dir: east,
      damage: 20,
      charged: false,
    });
    expect(t.hits).toEqual([]);
    expect(t.segments).toHaveLength(1);
    expect(t.segments[0].to.x).toBeCloseTo(10, 5);
  });

  it('punches a charged beam through the wall, losing 39.37 per metre', () => {
    const t = traceGauss({
      world,
      props: [],
      players: [victim],
      shooter: null,
      origin,
      dir: east,
      damage: 200,
      charged: true,
    });
    expect(t.hits).toHaveLength(1);
    expect(t.hits[0].damage).toBeCloseTo(200 - 0.3 * GAUSS.punchPerMetre, 1);
    expect(t.blasts.length).toBeGreaterThan(0);
  });

  it('reflects off a wall met at a grazing angle', () => {
    const a = (20 * Math.PI) / 180;
    const dir = { x: Math.sin(a), y: 0, z: Math.cos(a) };
    const t = traceGauss({
      world,
      props: [],
      players: [],
      shooter: null,
      origin: { x: 5, y: 1.6, z: 0 },
      dir,
      damage: 200,
      charged: true,
    });
    const m = t.marks[0];
    expect(m.kind).toBe('reflect');
    expect(t.segments[1].from.x).toBeLessThan(10);
    expect(t.segments[1].damage).toBeCloseTo(200 * (1 - Math.sin(a)), 3);
  });
});
