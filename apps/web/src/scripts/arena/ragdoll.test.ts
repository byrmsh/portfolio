import { describe, expect, it } from 'vitest';
import { buildCollisionWorld, type GameEvent } from '@portfolio/arena-core';
import { newPosed, poseResearcher, restPose } from './models/researcher';
import {
  deathPush,
  NO_PUSH,
  P,
  PARTICLES,
  poseRagdoll,
  Ragdoll,
  RAGDOLL,
  Ragdolls,
  type DeathPush,
} from './ragdoll';

const posedAt = (x: number, y: number, z: number, yaw = 0) => {
  const pose = restPose();
  Object.assign(pose, { x, y, z, yaw });
  return poseResearcher(pose, newPosed());
};

const dist = (r: Ragdoll, a: number, b: number) =>
  Math.hypot(
    r.pos[a * 3] - r.pos[b * 3],
    r.pos[a * 3 + 1] - r.pos[b * 3 + 1],
    r.pos[a * 3 + 2] - r.pos[b * 3 + 2],
  );

const centre = (r: Ragdoll) => {
  const c = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < PARTICLES; i++) {
    c.x += r.pos[i * 3] / PARTICLES;
    c.y += r.pos[i * 3 + 1] / PARTICLES;
    c.z += r.pos[i * 3 + 2] / PARTICLES;
  }
  return c;
};

const run = (bodies: Ragdolls, seconds: number, dt = 1 / 60) => {
  for (let t = 0; t < seconds; t += dt) bodies.advance(dt);
};

const shove: DeathPush = { dir: { x: 0, y: 0, z: 1 }, speed: 4, up: 1, kind: 'shot' };

const hit = (o: Partial<Extract<GameEvent, { kind: 'hit' }>>): GameEvent => ({
  kind: 'hit',
  tick: 1,
  attacker: 1,
  victim: 2,
  amount: 60,
  fromYaw: 0,
  weapon: 'crowbar',
  ...o,
});
const kill = (weapon: Extract<GameEvent, { kind: 'kill' }>['weapon']): GameEvent => ({
  kind: 'kill',
  tick: 1,
  killer: 1,
  victim: 2,
  weapon,
  suicide: false,
  fragDelta: 1,
});

describe('ragdoll solver', () => {
  it('keeps every bone its length while it tumbles', () => {
    const bodies = new Ragdolls(null);
    const r = bodies.spawn(1).fromPose(
      posedAt(0, 0, 0),
      { x: 0, y: 0, z: 0 },
      {
        ...shove,
        speed: 9,
        up: 3,
      },
    );
    const rods: [number, number][] = [
      [P.ShoulderL, P.ElbowL],
      [P.ElbowL, P.HandL],
      [P.HipR, P.KneeR],
      [P.KneeR, P.FootR],
      [P.Chest, P.Head],
      [P.Belly, P.Chest],
      [P.ShoulderL, P.HipR],
    ];
    const rest = rods.map(([a, b]) => dist(r, a, b));
    for (let k = 0; k < 120; k++) {
      bodies.advance(1 / 60);
      rods.forEach(([a, b], i) => expect(dist(r, a, b)).toBeCloseTo(rest[i], 1));
    }
    rods.forEach(([a, b], i) =>
      expect(Math.abs(dist(r, a, b) - rest[i]) / rest[i]).toBeLessThan(0.03),
    );
  });

  it('falls over and comes to rest on the ground', () => {
    const bodies = new Ragdolls(null);
    const r = bodies.spawn(1).fromPose(posedAt(0, 0, 0), { x: 0, y: 0, z: 0 }, shove);
    run(bodies, 6);
    expect(r.asleep).toBe(true);
    let top = -Infinity;
    for (let i = 0; i < PARTICLES; i++) {
      expect(r.pos[i * 3 + 1]).toBeGreaterThan(0.03);
      top = Math.max(top, r.pos[i * 3 + 1]);
    }
    // Lying down, not standing.
    expect(top).toBeLessThan(0.6);
  });

  it('comes to rest on top of a box', () => {
    const world = buildCollisionWorld({
      statics: [{ minX: -1.5, minY: 0, minZ: -1.5, maxX: 1.5, maxY: 1, maxZ: 1.5 }],
      bounds: { minX: -20, minY: 0, minZ: -20, maxX: 20, maxY: 20, maxZ: 20 },
    });
    const bodies = new Ragdolls(world);
    const r = bodies
      .spawn(1)
      .fromPose(posedAt(0, 1.6, 0), { x: 0, y: 0, z: 0 }, { ...shove, speed: 1, up: 0 });
    run(bodies, 6);
    expect(r.asleep).toBe(true);
    const c = centre(r);
    expect(c.y).toBeGreaterThan(1.05);
    expect(c.y).toBeLessThan(1.6);
    // Nothing sinks into the box (a hand may hang over its edge).
    for (let i = 0; i < PARTICLES; i++) {
      const [x, y, z] = [r.pos[i * 3], r.pos[i * 3 + 1], r.pos[i * 3 + 2]];
      const inside = Math.abs(x) < 1.5 && Math.abs(z) < 1.5 && y < 1;
      expect(inside).toBe(false);
    }
  });

  it('falls off the box edge onto the ground when thrown sideways', () => {
    const world = buildCollisionWorld({
      statics: [{ minX: -0.5, minY: 0, minZ: -0.5, maxX: 0.5, maxY: 0.6, maxZ: 0.5 }],
      bounds: { minX: -20, minY: 0, minZ: -20, maxX: 20, maxY: 20, maxZ: 20 },
    });
    const bodies = new Ragdolls(world);
    const r = bodies.spawn(1).fromPose(
      posedAt(0, 0.6, 0),
      { x: 0, y: 0, z: 0 },
      {
        dir: { x: 1, y: 0, z: 0 },
        speed: 6,
        up: 2,
        kind: 'blast',
      },
    );
    run(bodies, 6);
    expect(centre(r).x).toBeGreaterThan(0.8);
    expect(centre(r).y).toBeLessThan(0.4);
  });

  it('moves the body the way it was pushed', () => {
    const bodies = new Ragdolls(null);
    const r = bodies.spawn(1).fromPose(
      posedAt(0, 0, 0),
      { x: 0, y: 0, z: 0 },
      {
        dir: { x: Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 },
        speed: 8,
        up: 2,
        kind: 'blast',
      },
    );
    const c0 = centre(r);
    run(bodies, 0.3);
    const c = centre(r);
    expect(c.x - c0.x).toBeGreaterThan(1);
    expect(c0.z - c.z).toBeGreaterThan(1);
    expect(Math.abs(c.x - c0.x - (c0.z - c.z))).toBeLessThan(0.3);
  });

  it('crumples a fall death where it stood', () => {
    const bodies = new Ragdolls(null);
    const r = bodies
      .spawn(1)
      .fromPose(
        posedAt(3, 0, 3),
        { x: 0, y: 0, z: 0 },
        deathPush([kill('fall')], 2, { x: 3, y: 0, z: 3 }),
      );
    run(bodies, 4);
    const c = centre(r);
    expect(Math.hypot(c.x - 3, c.z - 3)).toBeLessThan(1);
    expect(c.y).toBeLessThan(0.4);
  });

  it('poses the parts on the particles', () => {
    const r = new Ragdoll(1).fromPose(posedAt(1, 0, 2, 0.7), { x: 0, y: 0, z: 0 });
    const out = poseRagdoll(r, newPosed());
    const ref = posedAt(1, 0, 2, 0.7);
    // Standing straight, the ragdoll's parts sit where the animated model's do.
    for (const k of ['pelvis', 'head', 'upperArmL', 'thighR'] as const) {
      const a = out[k].elements;
      const b = ref[k].elements;
      for (let i = 12; i < 15; i++) expect(a[i]).toBeCloseTo(b[i], 1);
    }
  });
});

describe('deathPush', () => {
  const at = { x: 0, y: 0, z: 0 };

  it('throws the body away from the attacker', () => {
    // fromYaw points from the victim towards the attacker: yaw 0 looks along -Z.
    const p = deathPush([hit({ fromYaw: 0 }), kill('crowbar')], 2, at);
    expect(p.dir.z).toBeCloseTo(1);
    expect(p.speed).toBeGreaterThan(0);
    const q = deathPush([hit({ fromYaw: Math.PI / 2 }), kill('crowbar')], 2, at);
    expect(q.dir.x).toBeCloseTo(1);
  });

  it('scales with damage', () => {
    const weak = deathPush([hit({ amount: 10 }), kill('crowbar')], 2, at);
    const hard = deathPush([hit({ amount: 100 }), kill('crowbar')], 2, at);
    expect(hard.speed).toBeGreaterThan(weak.speed);
  });

  it('sends a point-blank shotgun kill flying, a far one barely', () => {
    const shot = (z: number): GameEvent => ({
      kind: 'shotgun',
      tick: 1,
      player: 1,
      double: false,
      seed: 0,
      x: 0,
      y: 1.6,
      z,
      yaw: 0,
      pitch: 0,
    });
    const near = deathPush([shot(-1), hit({ weapon: 'shotgun' }), kill('shotgun')], 2, at);
    const far = deathPush([shot(-12), hit({ weapon: 'shotgun' }), kill('shotgun')], 2, at);
    expect(near.dir.z).toBeCloseTo(1);
    expect(near.speed).toBeGreaterThan(10);
    expect(far.speed).toBeLessThan(4);
  });

  it('throws a grenade kill away from the blast, harder up close', () => {
    const boom = (x: number): GameEvent => ({
      kind: 'detonate',
      tick: 1,
      player: 1,
      id: 9,
      bomb: 'grenade',
      x,
      y: 0.1,
      z: 0,
    });
    const near = deathPush([boom(-1), hit({ weapon: 'grenade' }), kill('grenade')], 2, at);
    const far = deathPush([boom(-8), hit({ weapon: 'grenade' }), kill('grenade')], 2, at);
    expect(near.dir.x).toBeGreaterThan(0.5);
    expect(near.speed).toBeGreaterThan(far.speed);
    expect(near.speed).toBeGreaterThan(12);
    expect(near.up).toBeGreaterThan(far.up);
  });

  it('pushes a gauss kill along the beam, harder with more damage', () => {
    const beam = (damage: number): GameEvent => ({
      kind: 'beam',
      tick: 1,
      player: 1,
      charged: damage > 50,
      damage,
      x: 0,
      y: 1.6,
      z: 10,
      yaw: 0,
      pitch: 0,
    });
    const weak = deathPush([beam(20), hit({ weapon: 'gauss' }), kill('gauss')], 2, at);
    const hard = deathPush([beam(200), hit({ weapon: 'gauss' }), kill('gauss')], 2, at);
    expect(hard.dir.z).toBeCloseTo(-1);
    expect(hard.speed).toBeGreaterThan(weak.speed);
    expect(hard.speed).toBeGreaterThan(14);
  });

  it('crumples a fall, and does nothing without a kill', () => {
    expect(deathPush([hit({ weapon: 'fall', attacker: 2 }), kill('fall')], 2, at).kind).toBe(
      'fall',
    );
    expect(deathPush([], 2, at)).toBe(NO_PUSH);
  });
});

describe('ragdoll lifetime', () => {
  it('lies, sinks, then is gone', () => {
    const bodies = new Ragdolls(null);
    const r = bodies.spawn(1).fromPose(posedAt(0, 0, 0), { x: 0, y: 0, z: 0 });
    run(bodies, RAGDOLL.lifeS - 0.1);
    expect(bodies.get(1)).toBe(r);
    expect(Ragdolls.sink(r)).toBe(0);
    run(bodies, RAGDOLL.sinkS / 2 + 0.1);
    expect(Ragdolls.sink(r)).toBeGreaterThan(0);
    run(bodies, RAGDOLL.sinkS);
    expect(bodies.get(1)).toBeUndefined();
  });

  it('keeps a detached body as a corpse that lives out its time', () => {
    const bodies = new Ragdolls(null);
    const r = bodies.spawn(1).fromPose(posedAt(0, 0, 0), { x: 0, y: 0, z: 0 });
    run(bodies, 2);
    const key = bodies.detach(1);
    expect(key).toBeLessThan(0);
    expect(bodies.get(1)).toBeUndefined();
    expect(bodies.get(key!)).toBe(r);
    expect([...bodies.corpses()]).toEqual([r]);
    // A second body for the same player does not replace the corpse.
    bodies.spawn(1).fromPose(posedAt(5, 0, 0), { x: 0, y: 0, z: 0 });
    expect(bodies.size).toBe(2);
    expect(bodies.detach(1)).not.toBe(key);
    expect(bodies.detach(2)).toBeNull();
    run(bodies, RAGDOLL.lifeS + RAGDOLL.sinkS - 2 + 0.1);
    expect(bodies.get(key!)).toBeUndefined();
  });

  it('keeps at most the cap, dropping the oldest', () => {
    const bodies = new Ragdolls(null);
    for (let id = 0; id < RAGDOLL.cap + 4; id++) {
      bodies.spawn(id).fromPose(posedAt(id, 0, 0), { x: 0, y: 0, z: 0 });
      bodies.advance(0.1);
    }
    expect(bodies.size).toBe(RAGDOLL.cap);
    for (let id = 0; id < 4; id++) expect(bodies.get(id)).toBeUndefined();
    expect(bodies.get(RAGDOLL.cap + 3)).toBeDefined();
  });

  it('pushes a lying body with a blast and a beam', () => {
    const bodies = new Ragdolls(null);
    const r = bodies.spawn(1).fromPose(posedAt(0, 0, 0), { x: 0, y: 0, z: 0 }, shove);
    run(bodies, 5);
    expect(r.asleep).toBe(true);
    const c0 = centre(r);
    bodies.blast({ x: c0.x - 1, y: 0, z: c0.z }, 5, 10);
    expect(r.asleep).toBe(false);
    run(bodies, 0.3);
    expect(centre(r).x).toBeGreaterThan(c0.x + 0.5);
    const c1 = centre(r);
    bodies.beam({ x: c1.x, y: 0.2, z: c1.z + 5 }, { x: c1.x, y: 0.2, z: c1.z - 5 }, 8);
    run(bodies, 0.2);
    expect(centre(r).z).toBeLessThan(c1.z - 0.3);
  });
});
