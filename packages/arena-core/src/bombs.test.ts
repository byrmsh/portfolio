import { describe, expect, it } from 'vitest';
import {
  bombInput,
  flashOpacity,
  flashStrength,
  fullBombs,
  nextKind,
  selectSlot,
  stepBomb,
  throwBomb,
  type BombBody,
  type BombHand,
  type BombKind,
} from './bombs.ts';
import { BOMBS, Buttons, TICK_DT, type WeaponSlot } from './constants.ts';
import { blastTargets } from './gauss.ts';
import { box, openWorld } from './test-util.ts';

const still = (o: Partial<BombBody> = {}): BombBody => ({
  x: 0,
  y: 1,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  resting: false,
  ...o,
});

function fly(
  b: BombBody,
  n: number,
  world = openWorld(),
  each?: (b: BombBody, impact: number) => void,
) {
  let s = b;
  for (let i = 0; i < n; i++) {
    const r = stepBomb(s, world, [], TICK_DT);
    s = r.body;
    each?.(s, r.impact);
  }
  return s;
}

describe('bomb flight', () => {
  it('falls, bounces lower each time and comes to rest on the floor', () => {
    const peaks: number[] = [];
    let rising = false;
    let top = 0;
    let impacts = 0;
    const end = fly(still({ y: 3 }), 300, openWorld(), (b, impact) => {
      if (impact > 0) impacts++;
      if (b.vy > 0) {
        rising = true;
        top = Math.max(top, b.y);
      } else if (rising) {
        peaks.push(top);
        rising = false;
        top = 0;
      }
    });
    expect(impacts).toBeGreaterThanOrEqual(2);
    expect(peaks.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeLessThan(peaks[i - 1]);
    expect(peaks[0]).toBeLessThan(3);
    expect(end.resting).toBe(true);
    expect(end.y).toBeCloseTo(BOMBS.half, 2);
    expect(end.vx).toBe(0);
  });

  it('rolls along the floor, slows, and settles', () => {
    const end = fly(still({ y: BOMBS.half + 0.001, vx: 4 }), 120);
    expect(end.resting).toBe(true);
    expect(end.x).toBeGreaterThan(0.5);
    // Rolling friction of 6 m/s² stops 4 m/s within 16/12 m.
    expect(end.x).toBeLessThan(1.5);
  });

  it('bounces back off a wall and never passes through it', () => {
    const world = openWorld([box(2, 0, -5, 3, 5, 5)]);
    let maxX = -Infinity;
    const end = fly(still({ y: 1, vx: 15 }), 200, world, (b) => (maxX = Math.max(maxX, b.x)));
    expect(maxX).toBeLessThanOrEqual(2 - BOMBS.half + 1e-6);
    expect(end.x).toBeLessThan(2);
    expect(end.resting).toBe(true);
  });

  it('stays at rest while supported, and falls when the support goes', () => {
    const world = openWorld();
    const ledge = box(-1, 0, -1, 1, 1, 1);
    const resting = still({ y: 1 + BOMBS.half + 0.0005, resting: true });
    expect(stepBomb(resting, world, [ledge], TICK_DT).body).toBe(resting);
    const freed = stepBomb(resting, world, [], TICK_DT).body;
    expect(freed.resting).toBe(false);
    expect(freed.y).toBeLessThan(resting.y);
  });

  it('throws 10 degrees above the view, faster with a longer hold, plus the thrower velocity', () => {
    const eye = { x: 0, y: 1.6, z: 0 };
    const zero = { x: 0, y: 0, z: 0 };
    const tap = throwBomb(eye, 0, 0, { kind: 0, power: 0, lob: false }, zero);
    const full = throwBomb(eye, 0, 0, { kind: 0, power: 1, lob: false }, zero);
    const lob = throwBomb(eye, 0, 0, { kind: 0, power: 0, lob: true }, zero);
    expect(Math.hypot(tap.vx, tap.vy, tap.vz)).toBeCloseTo(BOMBS.throwMin, 5);
    expect(Math.hypot(full.vx, full.vy, full.vz)).toBeCloseTo(BOMBS.throwMax, 5);
    expect(Math.hypot(lob.vx, lob.vy, lob.vz)).toBeCloseTo(BOMBS.lobSpeed, 5);
    expect(Math.atan2(tap.vy, -tap.vz)).toBeCloseTo((10 * Math.PI) / 180, 5);
    expect(tap.vx).toBeCloseTo(0, 9);
    const moving = throwBomb(eye, 0, 0, { kind: 0, power: 0, lob: false }, { x: 3, y: 0, z: 0 });
    expect(moving.vx).toBeCloseTo(3, 9);
    // Straight up stays straight up.
    const up = throwBomb(eye, 0, Math.PI / 2, { kind: 0, power: 0, lob: false }, zero);
    expect(up.vy).toBeCloseTo(BOMBS.throwMin, 5);
    // A longer hold lands farther.
    const land = (b: BombBody) => {
      let s = b;
      for (let i = 0; i < 200 && s.y > 0.2 && !s.resting; i++)
        s = stepBomb(s, openWorld(), [], TICK_DT).body;
      return -s.z;
    };
    expect(land(full)).toBeGreaterThan(land(tap) * 1.5);
  });
});

describe('the hand', () => {
  const run = (
    inputs: { buttons: number; weapon?: WeaponSlot; kind?: BombKind }[],
    h: BombHand = fullBombs(),
  ) => {
    let prev = 0;
    const throws: { at: number; kind: BombKind; power: number; lob: boolean }[] = [];
    let pins = 0;
    inputs.forEach((i, at) => {
      const r = bombInput(h, i.buttons, prev, i.weapon ?? 4, i.kind ?? 0);
      prev = i.buttons;
      h = r.next;
      if (r.pinned) pins++;
      if (r.throw) throws.push({ at, ...r.throw });
    });
    return { h, throws, pins };
  };
  const hold = (n: number, kind: BombKind = 0) =>
    Array.from({ length: n }, () => ({ buttons: Buttons.Fire, kind }));

  it('pulls the pin on Fire and throws on release, harder the longer it was held', () => {
    const tap = run([...hold(1), { buttons: 0 }]);
    expect(tap.pins).toBe(1);
    expect(tap.throws).toEqual([{ at: 1, kind: 0, power: 0, lob: false }]);
    expect(tap.h.ammo).toEqual([4, 3, 3]);
    const long = run([...hold(BOMBS.holdFull + 20), { buttons: 0 }]);
    expect(long.throws[0].power).toBe(1);
    const half = run([...hold(BOMBS.holdFull / 2 + 1), { buttons: 0 }]);
    expect(half.throws[0].power).toBeCloseTo(0.5, 5);
  });

  it('lobs at once on an Alt press, and waits out the refire between throws', () => {
    const r = run([
      { buttons: Buttons.Alt, kind: 2 },
      { buttons: 0 },
      ...Array.from({ length: BOMBS.refire - 2 }, () => ({
        buttons: Buttons.Alt,
        kind: 2 as BombKind,
      })),
      { buttons: 0 },
      { buttons: Buttons.Alt, kind: 2 },
    ]);
    expect(r.throws.map((t) => [t.at, t.kind, t.lob])).toEqual([
      [0, 2, true],
      [BOMBS.refire + 1, 2, true],
    ]);
    expect(r.h.ammo).toEqual([5, 3, 1]);
  });

  it('keeps the pinned kind even if the selection changes mid-hold', () => {
    const r = run([
      { buttons: Buttons.Fire, kind: 1 },
      { buttons: Buttons.Fire, kind: 2 },
      { buttons: 0, kind: 2 },
    ]);
    expect(r.throws[0].kind).toBe(1);
    expect(r.h.ammo).toEqual([5, 2, 3]);
  });

  it('throws nothing without ammo, and puts the pin back on a switch', () => {
    const empty: BombHand = { ...fullBombs(), ammo: [0, 2, 2] };
    expect(run([...hold(3), { buttons: 0 }], empty).throws).toEqual([]);
    const sw = run([...hold(5), { buttons: Buttons.Fire, weapon: 1 }, { buttons: 0, weapon: 1 }]);
    expect(sw.throws).toEqual([]);
    expect(sw.h.hold).toBe(0);
    expect(sw.h.ammo).toEqual([5, 3, 3]);
  });

  it('freezes on a neutral input', () => {
    const h = { ...fullBombs(), hold: 10 };
    const r = bombInput(h, 0, Buttons.Fire, 4, 0, true);
    expect(r.next).toBe(h);
    expect(r.throw).toBeNull();
  });
});

describe('slot 4', () => {
  it('cycles grenade, smoke, flash on repeated presses of 4', () => {
    const ammo = [3, 2, 2] as const;
    let cur = { weapon: 1 as WeaponSlot, kind: 0 as BombKind };
    const seen: [WeaponSlot, BombKind][] = [];
    for (let i = 0; i < 5; i++) {
      cur = selectSlot(cur, 4, ammo);
      seen.push([cur.weapon, cur.kind]);
    }
    expect(seen).toEqual([
      [4, 0],
      [4, 1],
      [4, 2],
      [4, 0],
      [4, 1],
    ]);
    // Away and back keeps the kind.
    cur = selectSlot(cur, 2, ammo);
    expect(cur).toEqual({ weapon: 2, kind: 1 });
    expect(selectSlot(cur, 4, ammo)).toEqual({ weapon: 4, kind: 1 });
  });

  it('skips spent kinds while any is left', () => {
    expect(nextKind(0, [3, 0, 2])).toBe(2);
    expect(nextKind(2, [3, 0, 0])).toBe(0);
    expect(nextKind(0, [0, 0, 0])).toBe(1);
    expect(selectSlot({ weapon: 1, kind: 1 }, 4, [3, 0, 2])).toEqual({ weapon: 4, kind: 2 });
  });
});

describe('grenade blast', () => {
  const target = (id: number, x: number) => ({
    id,
    box: box(x - 0.405, 0, -0.405, x + 0.405, 1.83, 0.405),
  });
  const at = { x: 0, y: BOMBS.half, z: 0 };
  const G = BOMBS.grenade;

  it('falls off linearly with distance to the box and stops at the radius', () => {
    const hits = blastTargets(
      openWorld(),
      [],
      [target(1, 0.405), target(2, 2), target(3, 4), target(4, G.radius + 0.5 + 0.405)],
      at,
      G.damage,
      G.radius,
    );
    const by = new Map(hits.map((h) => [h.id, h.damage]));
    expect(by.get(1)).toBeCloseTo(G.damage, 0);
    expect(by.get(2)!).toBeLessThan(by.get(1)!);
    expect(by.get(3)!).toBeLessThan(by.get(2)!);
    expect(by.get(3)!).toBeGreaterThan(0);
    expect(by.has(4)).toBe(false);
    // The ray to the 2 m box's centre rises 0.83 m over 2 m and enters its near face at x = 1.595.
    const enter = (1.595 / 2) * Math.hypot(2, 0.915 - (BOMBS.half + 0.0254));
    expect(by.get(2)).toBeCloseTo(G.damage * (1 - enter / G.radius), 3);
  });

  it('is stopped by a wall between the blast and the target', () => {
    const world = openWorld([box(1, 0, -3, 1.2, 3, 3)]);
    const hits = blastTargets(world, [], [target(1, 3), target(2, -3)], at, G.damage, G.radius);
    expect(hits.map((h) => h.id)).toEqual([2]);
  });
});

describe('flash', () => {
  const world = openWorld();
  const eye = { x: 0, y: 1.6, z: 0 };
  const north = { x: 0, y: 0, z: -1 };
  const at = (z: number, x = 0) => ({ x, y: 1.6, z });

  it('is full close up and looked at, and weakens with distance to nothing past the range', () => {
    expect(flashStrength(world, [], eye, north, at(-2))).toBeCloseTo(1, 6);
    const F = BOMBS.flash;
    expect(flashStrength(world, [], eye, north, at(-F.near))).toBeCloseTo(1, 6);
    const half = (F.near + F.range) / 2;
    const mid = flashStrength(world, [], eye, north, at(-half));
    expect(mid).toBeCloseTo(0.5, 6);
    expect(flashStrength(world, [], eye, north, at(-(F.range - 1)))).toBeLessThan(mid);
    expect(flashStrength(world, [], eye, north, at(-(F.range + 1)))).toBe(0);
  });

  it('is strong side-on and dimmer, but still there, with the back to it', () => {
    const ahead = flashStrength(world, [], eye, north, at(-5));
    const side = flashStrength(world, [], eye, north, at(0, 5));
    const behind = flashStrength(world, [], eye, north, at(5));
    expect(side).toBeCloseTo(ahead * BOMBS.flash.sideOn, 6);
    expect(behind).toBeCloseTo(ahead * BOMBS.flash.away, 6);
    expect(behind).toBeGreaterThan(0);
    expect(behind).toBeLessThan(side);
    // Away from it, the whiteout is fainter and over sooner.
    expect(flashOpacity(behind, 0)).toBeLessThan(1);
    expect(flashOpacity(behind, 3)).toBeLessThan(flashOpacity(ahead, 3));
    expect(flashOpacity(behind, 6)).toBe(0);
    const diag = flashStrength(world, [], eye, north, at(-5, 5));
    expect(diag).toBeGreaterThan(side);
    expect(diag).toBeLessThan(ahead);
  });

  it('is blocked by walls and props', () => {
    const walled = openWorld([box(-2, 0, -3, 2, 3, -2.8)]);
    expect(flashStrength(walled, [], eye, north, at(-5))).toBe(0);
    expect(flashStrength(world, [box(-0.5, 0, -3, 0.5, 3, -2.5)], eye, north, at(-5))).toBe(0);
  });

  it('blinds over a hedge or a curb beside a bomb on the floor, not through a wall', () => {
    const floor = { x: 0, y: BOMBS.half, z: -6 };
    // A knee-high hedge just in front of the bomb, as along the town's front gardens.
    const hedge = openWorld([box(-3, 0, -5.3, 3, 0.8, -4.8)]);
    expect(flashStrength(hedge, [], eye, north, floor)).toBeGreaterThan(0.5);
    // A raised pavement 0.15 m high that the bomb rolled up against, the viewer on it.
    const kerb = openWorld([box(-3, 0, -5.9, 3, 0.15, 3)]);
    expect(flashStrength(kerb, [], { x: 0, y: 1.78, z: 20 }, north, floor)).toBeGreaterThan(0);
    const wall = openWorld([box(-3, 0, -5.3, 3, 3, -4.8)]);
    expect(flashStrength(wall, [], eye, north, floor)).toBe(0);
  });

  it('holds white about 5 s, then fades over 5 to 8 s at full strength', () => {
    expect(flashOpacity(1, 0)).toBe(1);
    expect(flashOpacity(1, BOMBS.flash.holdS)).toBe(1);
    expect(BOMBS.flash.holdS).toBeGreaterThanOrEqual(4.5);
    expect(BOMBS.flash.fadeS).toBeGreaterThanOrEqual(5);
    expect(BOMBS.flash.fadeS).toBeLessThanOrEqual(8);
    const end = BOMBS.flash.holdS + BOMBS.flash.fadeS;
    expect(flashOpacity(1, end - 0.5)).toBeGreaterThan(0);
    expect(flashOpacity(1, end + 0.01)).toBe(0);
    expect(flashOpacity(0.3, 0.5)).toBeLessThan(flashOpacity(1, 0.5));
    expect(flashOpacity(0, 0)).toBe(0);
  });
});
