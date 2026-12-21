import { describe, expect, it } from 'vitest';
import { buildCollisionWorld, penetrates } from './collision.ts';
import { Buttons, FALL, MOVE } from './constants.ts';
import { parseArenaMap } from './map.ts';
import fixture from './map/fixture-small.json' with { type: 'json' };
import {
  eyeHeight,
  playerBox,
  roundState,
  spawnState,
  stepPlayer,
  type MoveCmd,
  type PlayerState,
} from './movement.ts';
import { decodeServer, dequantYaw, encodeServer, quantYaw, type SnapshotMsg } from './protocol.ts';
import { box, cmd, hspeed, openWorld, rng, run, standing } from './test-util.ts';

const world = openWorld();

describe('ground movement', () => {
  it('reaches full speed from rest within 5 ticks', () => {
    let s = standing();
    let at = -1;
    for (let i = 1; i <= 5 && at < 0; i++) {
      s = stepPlayer(s, cmd({ forward: 1 }), world, []).state;
      if (hspeed(s) >= MOVE.maxSpeed - 1e-6) at = i;
    }
    expect(at).toBeGreaterThan(0);
    expect(hspeed(run(s, cmd({ forward: 1 }), 30, world))).toBeCloseTo(MOVE.maxSpeed, 6);
  });

  it('stops within 17 ticks and 1.8 m once released at full speed', () => {
    const s0 = run(standing(), cmd({ forward: 1 }), 30, world);
    let s = s0;
    let ticks = 0;
    while (hspeed(s) > 0 && ticks < 100) {
      s = stepPlayer(s, cmd(), world, []).state;
      ticks++;
    }
    expect(ticks).toBeLessThanOrEqual(17);
    expect(Math.hypot(s.x - s0.x, s.z - s0.z)).toBeLessThan(1.8);
  });

  it('moves along -Z at yaw 0 and turns left with positive yaw', () => {
    const north = run(standing(), cmd({ forward: 1 }), 10, world);
    expect(north.z).toBeLessThan(-1);
    expect(Math.abs(north.x)).toBeLessThan(1e-9);
    const left = run(standing(), cmd({ forward: 1, yaw: Math.PI / 2 }), 10, world);
    expect(left.x).toBeLessThan(-1);
    const right = run(standing(), cmd({ side: 1 }), 10, world);
    expect(right.x).toBeGreaterThan(1);
  });

  it('walks at 0.4 and crouches at 0.333 of full speed', () => {
    expect(
      hspeed(run(standing(), cmd({ forward: 1, buttons: Buttons.Walk }), 30, world)),
    ).toBeCloseTo(MOVE.maxSpeed * MOVE.walkFactor, 6);
    expect(
      hspeed(run(standing(), cmd({ forward: 1, buttons: Buttons.Crouch }), 40, world)),
    ).toBeCloseTo(MOVE.maxSpeed * MOVE.duckSpeedFactor, 6);
  });
});

describe('jumping', () => {
  it('reaches an apex of 1.14 m', () => {
    let s = standing();
    let apex = 0;
    let landed = -1;
    for (let i = 0; i < 40; i++) {
      s = stepPlayer(s, cmd({ buttons: i === 0 ? Buttons.Jump : 0 }), world, []).state;
      apex = Math.max(apex, s.y);
      if (i > 0 && s.onGround && landed < 0) landed = i;
    }
    expect(apex).toBeGreaterThan(1.12);
    expect(apex).toBeLessThan(1.16);
    expect(landed).toBeGreaterThan(18);
  });

  it('keeps jumping on every landing while jump is held (auto bunny hop)', () => {
    let jumps = 0;
    run(standing(), cmd({ buttons: Buttons.Jump }), 90, world, [], (r) => {
      if (r.state.vy > 6) jumps++;
    });
    expect(jumps).toBeGreaterThanOrEqual(3);
  });

  it('reports the landing speed', () => {
    let landing = 0;
    run(standing({ y: 10, onGround: false }), cmd(), 60, world, [], (r) => {
      if (r.landingSpeed) landing = r.landingSpeed;
    });
    expect(landing).toBeCloseTo(Math.sqrt(2 * MOVE.gravity * 10), 0);
  });

  it('keeps all its speed on a jump (no bunny-hop cap)', () => {
    const s = stepPlayer(standing({ vz: -25 }), cmd({ buttons: Buttons.Jump }), world, []).state;
    expect(hspeed(s)).toBeCloseTo(25, 6);
  });

  it('keeps a gauss boost through a long jump', () => {
    const s = stepPlayer(
      standing({ vz: -25 }),
      cmd({ buttons: Buttons.Jump | Buttons.Walk }),
      world,
      [],
    );
    expect(s.longJump).toBe(true);
    expect(hspeed(s.state)).toBeCloseTo(25, 6);
  });

  it('keeps a gauss boost going its own way when the long jump looks back', () => {
    for (const buttons of [Buttons.Jump | Buttons.Walk, Buttons.Jump | Buttons.Crouch]) {
      const s = stepPlayer(standing({ vz: -25 }), cmd({ buttons, yaw: Math.PI }), world, []);
      expect(s.longJump).toBe(true);
      expect(s.state.vz).toBeCloseTo(-25, 6);
      expect(Math.abs(s.state.vx)).toBeLessThan(1e-6);
    }
  });

  it('gains speed by strafe-jumping with a 3 degree per tick turn', () => {
    const start = run(standing(), cmd({ forward: 1 }), 30, world);
    const take = hspeed(start);
    let yaw = 0;
    const end = run(
      start,
      (i) => {
        if (i > 0) yaw -= (3 * Math.PI) / 180;
        return cmd({
          side: i === 0 ? 0 : 1,
          forward: i === 0 ? 1 : 0,
          yaw,
          buttons: i === 0 ? Buttons.Jump : 0,
        });
      },
      18,
      world,
    );
    expect(end.onGround).toBe(false);
    expect(hspeed(end)).toBeGreaterThan(take + 0.3);
  });

  it('never exceeds the take-off speed by holding forward in the air', () => {
    const start = run(standing(), cmd({ forward: 1 }), 30, world);
    const take = hspeed(start);
    run(
      start,
      (i) => cmd({ forward: 1, buttons: i === 0 ? Buttons.Jump : 0 }),
      19,
      world,
      [],
      (r) => {
        if (!r.state.onGround) expect(hspeed(r.state)).toBeLessThanOrEqual(take + 1e-9);
      },
    );
  });
});

describe('long jump', () => {
  const C = Buttons.Crouch;
  const J = Buttons.Jump;
  /** From a take-off state, flies until landing: the take-off step, the distance, and the feet apex above the start. */
  const flight = (start: PlayerState, takeoff: MoveCmd) => {
    const first = stepPlayer(start, takeoff, world, []);
    let s = first.state;
    let apex = s.y;
    let ticks = 1;
    while (!s.onGround && ticks < 120) {
      s = stepPlayer(s, cmd({ forward: 1, buttons: C, yaw: takeoff.yaw }), world, []).state;
      apex = Math.max(apex, s.y);
      ticks++;
    }
    return {
      first,
      ticks,
      distance: Math.hypot(s.x - start.x, s.z - start.z),
      apex: apex - start.y,
    };
  };
  const running = () => run(standing(), cmd({ forward: 1 }), 30, world);

  it('takes off at 560 units/s along the view and 299 units/s up', () => {
    const f = flight(running(), cmd({ forward: 1, buttons: C | J }));
    expect(f.first.longJump).toBe(true);
    expect(f.first.state.vz).toBeCloseTo(-MOVE.longJumpSpeed, 6);
    expect(f.first.state.vx).toBeCloseTo(0, 9);
    expect(MOVE.longJumpSpeed).toBeCloseTo(350 * 1.6 * 0.0254, 6);
    expect(MOVE.longJumpUp).toBeCloseTo(Math.sqrt(2 * 800 * 56) * 0.0254, 3);
  });

  it('covers about 10.6 m and rises 1.42 m from a ducked run', () => {
    // Ducked within the window of the crouch press, crawling at 2.7 m/s.
    const ducked = run(running(), cmd({ forward: 1, buttons: C }), 15, world);
    expect(ducked.ducked).toBe(true);
    const f = flight(ducked, cmd({ forward: 1, buttons: C | J }));
    expect(f.first.longJump).toBe(true);
    // Flat ground: 2 * 7.603 / 20.32 = 0.748 s aloft, 14.224 * 0.748 = 10.64 m.
    expect(f.distance).toBeGreaterThan(10.4);
    expect(f.distance).toBeLessThan(11.2);
    expect(f.apex).toBeGreaterThan(1.4);
    expect(f.apex).toBeLessThan(1.44);
  });

  it('goes where the view faces, not where the player was moving', () => {
    const strafing = run(standing(), cmd({ side: 1 }), 30, world);
    const r = stepPlayer(strafing, cmd({ side: 1, buttons: C | J, yaw: Math.PI / 2 }), world, []);
    expect(r.longJump).toBe(true);
    expect(r.state.vx).toBeCloseTo(-MOVE.longJumpSpeed, 6);
    // Only the same tick's air acceleration (capped at 0.76 m/s) is added sideways.
    expect(Math.abs(r.state.vz)).toBeLessThanOrEqual(MOVE.airWishCap + 1e-9);
  });

  it('is a plain jump when standing still', () => {
    const r = stepPlayer(standing(), cmd({ buttons: C | J }), world, []);
    expect(r.longJump).toBe(false);
    expect(r.state.vy).toBeCloseTo(MOVE.jumpSpeed - (MOVE.gravity / 30) * 0.5 * 2, 6);
    expect(hspeed(r.state)).toBe(0);
  });

  it('is a plain jump when neither crouching nor walking', () => {
    const r = stepPlayer(running(), cmd({ forward: 1, buttons: J }), world, []);
    expect(r.longJump).toBe(false);
    expect(hspeed(r.state)).toBeLessThanOrEqual(MOVE.maxSpeed + 1e-6);
  });

  it('is a plain jump once crouch has been held past 1 s', () => {
    const late = run(running(), cmd({ forward: 1, buttons: C }), MOVE.longJumpWindow, world);
    expect(late.crouchTicks).toBe(MOVE.longJumpWindow);
    const r = stepPlayer(late, cmd({ forward: 1, buttons: C | J }), world, []);
    expect(r.longJump).toBe(false);
    const fresh = run(late, cmd({ forward: 1 }), 1, world);
    expect(stepPlayer(fresh, cmd({ forward: 1, buttons: C | J }), world, []).longJump).toBe(true);
  });

  it('chains on landing while crouch and jump stay held, until the crouch window closes', () => {
    const jumps: boolean[] = [];
    let grounded = true;
    run(running(), cmd({ forward: 1, buttons: C | J }), 90, world, [], (r) => {
      if (grounded && !r.state.onGround) jumps.push(r.longJump);
      grounded = r.state.onGround;
    });
    expect(jumps.slice(0, 2)).toEqual([true, true]);
    expect(jumps.length).toBeGreaterThanOrEqual(3);
    expect(jumps[2]).toBe(false);
  });

  it('takes off on walk and jump from a run, at the same velocities', () => {
    const W = Buttons.Walk;
    const f = flight(running(), cmd({ forward: 1, buttons: W | J }));
    expect(f.first.longJump).toBe(true);
    expect(f.first.state.vz).toBeCloseTo(-MOVE.longJumpSpeed, 6);
    expect(f.first.state.vx).toBeCloseTo(0, 9);
    expect(f.first.state.vy).toBeCloseTo(MOVE.longJumpUp - MOVE.gravity / 30, 6);
    expect(f.distance).toBeGreaterThan(10.4);
  });

  it('long jumps on walk and jump from a walk, but not standing still', () => {
    const W = Buttons.Walk;
    const walking = run(standing(), cmd({ forward: 1, buttons: W }), 30, world);
    expect(hspeed(walking)).toBeGreaterThan(MOVE.longJumpMinSpeed);
    expect(stepPlayer(walking, cmd({ forward: 1, buttons: W | J }), world, []).longJump).toBe(true);
    expect(stepPlayer(standing(), cmd({ buttons: W | J }), world, []).longJump).toBe(false);
  });

  it('chains on every landing while walk and jump stay held', () => {
    const jumps: boolean[] = [];
    let grounded = true;
    run(running(), cmd({ forward: 1, buttons: Buttons.Walk | J }), 150, world, [], (r) => {
      if (grounded && !r.state.onGround) jumps.push(r.longJump);
      grounded = r.state.onGround;
    });
    expect(jumps.length).toBeGreaterThanOrEqual(5);
    expect(jumps.every(Boolean)).toBe(true);
  });

  it('still bunny hops with jump held and crouch up', () => {
    let jumps = 0;
    run(running(), cmd({ forward: 1, buttons: J }), 90, world, [], (r) => {
      expect(r.longJump).toBe(false);
      if (r.state.vy > 6) jumps++;
    });
    expect(jumps).toBeGreaterThanOrEqual(3);
  });
});

describe('ducking and stepping', () => {
  it('eases the eye down over 12 ticks on the ground', () => {
    const half = run(standing(), cmd({ buttons: Buttons.Crouch }), 6, world);
    expect(half.ducked).toBe(false);
    expect(eyeHeight(half)).toBeLessThan(MOVE.eyeStand);
    expect(eyeHeight(half)).toBeGreaterThan(MOVE.eyeDuck);
    const full = run(half, cmd({ buttons: Buttons.Crouch }), 6, world);
    expect(full.ducked).toBe(true);
    expect(eyeHeight(full)).toBe(MOVE.eyeDuck);
    expect(playerBox(full).maxY - full.y).toBeCloseTo(MOVE.hullDuck);
  });

  it('cannot stand up under a low ceiling', () => {
    const roof = openWorld([box(-2, 1.2, -2, 2, 2, 2)]);
    const s = run(standing(), cmd({ buttons: Buttons.Crouch }), 12, roof);
    expect(run(s, cmd(), 5, roof).ducked).toBe(true);
    expect(run(s, cmd(), 5, world).ducked).toBe(false);
  });

  it('crouch-jumps over a 1.55 m box that a plain jump cannot clear', () => {
    const wall = openWorld([box(-5, 0, -11, 5, 1.55, -10)]);
    const attempt = (crouch: boolean, jumpAt: number) => {
      const end = run(
        standing({ z: 0 }),
        (i, s) => {
          const jumping = s.z <= -(10 - jumpAt) || i > 200;
          const buttons =
            (jumping && s.onGround && !s.jumpHeld ? Buttons.Jump : 0) |
            (jumping && crouch ? Buttons.Crouch : 0);
          return cmd({ forward: 1, buttons: s.z < -11.5 ? 0 : buttons });
        },
        120,
        wall,
      );
      return end.z < -11;
    };
    const distances = Array.from({ length: 30 }, (_, i) => 0.5 + i * 0.15);
    expect(distances.some((d) => attempt(true, d))).toBe(true);
    expect(distances.some((d) => attempt(false, d))).toBe(false);
  });

  it('climbs a 0.15 m kerb losing under 10 % of its speed', () => {
    const kerb = openWorld([box(-50, 0, -60, 50, 0.15, -10)]);
    const s0 = run(standing(), cmd({ forward: 1 }), 30, kerb);
    expect(s0.z).toBeGreaterThan(-10);
    let minSpeed = Infinity;
    const s = run(s0, cmd({ forward: 1 }), 20, kerb, [], (r) => {
      minSpeed = Math.min(minSpeed, hspeed(r.state));
    });
    expect(s.z).toBeLessThan(-12);
    expect(s.y).toBeGreaterThan(0.15);
    expect(s.y).toBeLessThan(0.16);
    expect(minSpeed).toBeGreaterThan(0.9 * MOVE.maxSpeed);
  });

  /** A deck 6.12 m up, then 17 treads 0.36 m high and 0.36 m deep down along -Z, as the tower's flights. */
  const STAIR_TOP = 17 * 0.36;
  const stairs = openWorld([
    box(-2, 0, -2, 2, STAIR_TOP, 2),
    ...Array.from({ length: 17 }, (_, i) =>
      box(-2, 0, -2 - 0.36 * (i + 1), 2, STAIR_TOP - 0.36 * (i + 1), -2 - 0.36 * i),
    ),
  ]);

  it('runs down a steep flight on its treads, not through the air to its foot', () => {
    // Without a step down, a runner leaving the top tread at 8.1 m/s flies over the whole
    // flight (the arc stays above a 45 degree stair for 6.5 m) and lands at its foot at
    // about 15.8 m/s, past FALL.safe: a fall hurt on every flight of the tower.
    let fastest = 0;
    let airborne = 0;
    const s = run(standing({ y: STAIR_TOP + 0.001 }), cmd({ forward: 1 }), 45, stairs, [], (r) => {
      fastest = Math.max(fastest, r.landingSpeed);
      if (!r.state.onGround) airborne++;
    });
    expect(s.z).toBeLessThan(-2 - 17 * 0.36);
    expect(s.y).toBeLessThan(0.01);
    expect(fastest).toBeLessThan(FALL.safe / 2);
    expect(airborne).toBe(0);
  });

  it('still falls off a ledge taller than a step, and still jumps off a stair', () => {
    const ledge = openWorld([box(-50, 0, -10, 50, 0.6, 10)]);
    let left = false;
    run(standing({ y: 0.601 }), cmd({ forward: 1 }), 60, ledge, [], (r) => {
      if (!r.state.onGround && r.state.y > 0.1) left = true;
    });
    expect(left).toBe(true);
    const r = stepPlayer(
      standing({ y: STAIR_TOP + 0.001 }),
      cmd({ forward: 1, buttons: Buttons.Jump }),
      stairs,
      [],
    );
    expect(r.state.onGround).toBe(false);
    expect(r.state.vy).toBeGreaterThan(0);
  });

  it('does not climb a 0.5 m box', () => {
    const step = openWorld([box(-50, 0, -60, 50, 0.5, -10)]);
    const s = run(standing(), cmd({ forward: 1 }), 60, step);
    expect(s.z).toBeGreaterThan(-10);
    expect(s.y).toBeLessThan(0.01);
  });
});

describe('props and determinism', () => {
  it('reports touchedDynamic exactly when a prop box was hit', () => {
    const crate = box(-0.35, 0, -5.35, 0.35, 0.7, -4.65);
    const touched: number[] = [];
    run(standing(), cmd({ forward: 1 }), 30, world, [crate], (r, i) => {
      if (r.touchedDynamic) touched.push(i);
    });
    expect(touched.length).toBeGreaterThan(0);
    const far = box(50, 0, 50, 51, 1, 51);
    run(standing(), cmd({ forward: 1 }), 30, world, [far], (r) =>
      expect(r.touchedDynamic).toBe(false),
    );
  });

  it('stands on a crate', () => {
    const crate = box(-0.35, 0, -0.35, 0.35, 0.7, 0.35);
    const s = run(standing({ y: 2, onGround: false }), cmd(), 40, world, [crate]);
    expect(s.onGround).toBe(true);
    expect(s.y).toBeCloseTo(0.7, 2);
  });

  it('replays bit-identically from float32 snapshot data over 300 random commands', () => {
    const map = parseArenaMap(fixture);
    const w = buildCollisionWorld(map);
    const rand = rng(7);
    const cmds: MoveCmd[] = [];
    for (let i = 0; i < 300; i++) {
      const buttons =
        (rand() < 0.1 ? Buttons.Jump : 0) |
        (rand() < 0.1 ? Buttons.Crouch : 0) |
        (rand() < 0.1 ? Buttons.Walk : 0);
      cmds.push({
        forward: Math.round(rand() * 254 - 127) / 127,
        side: Math.round(rand() * 254 - 127) / 127,
        yaw: dequantYaw(quantYaw(rand() * 7)),
        buttons,
        speedFactor: 1,
      });
    }
    const sp = map.spawns[0];
    const states: PlayerState[] = [spawnState(sp.x, sp.z, 0)];
    for (const c of cmds) states.push(roundState(stepPlayer(states.at(-1)!, c, w, []).state));
    const snap = (s: PlayerState, tick: number): SnapshotMsg => ({
      type: 'snapshot',
      tick,
      ackSeq: tick,
      full: false,
      self: {
        state: s,
        alive: true,
        protected: false,
        synth: false,
        health: 100,
        armour: 0,
        weapon: 1,
        gauss: { phase: 0, charge: 0, readyIn: 0 },
        pushed: false,
        attackReadyTick: 0,
        bombs: { ammo: [3, 2, 2], hold: 0, pinned: 0 },
      },
      pickups: 0,
      players: [],
      props: [],
      bombs: [],
      events: [],
    });
    for (const k of [0, 37, 150, 299]) {
      const msg = decodeServer(encodeServer(snap(states[k], k)));
      if (msg.type !== 'snapshot') throw new Error('not a snapshot');
      let s = msg.self.state;
      expect(s).toEqual(states[k]);
      for (let i = k; i < 300; i++) s = roundState(stepPlayer(s, cmds[i], w, []).state);
      expect(s).toEqual(states[300]);
    }
  });
});

describe('players are solid to one another', () => {
  const north = cmd({ forward: 1 });
  const south = cmd({ forward: 1, yaw: Math.PI });
  const penetrating = (a: PlayerState, b: PlayerState) => penetrates(playerBox(a), playerBox(b));

  /** Steps a then b, each against the other's box where it stands at that moment, as the server does. */
  function duel(
    a0: PlayerState,
    b0: PlayerState,
    ca: MoveCmd,
    cb: MoveCmd,
    n: number,
    each?: (a: PlayerState, b: PlayerState) => void,
  ): [PlayerState, PlayerState] {
    let a = a0;
    let b = b0;
    for (let i = 0; i < n; i++) {
      // Alternate who moves first, as the server rotates its order every tick.
      if (i % 2 === 0) {
        a = roundState(stepPlayer(a, ca, world, [playerBox(b)]).state);
        b = roundState(stepPlayer(b, cb, world, [playerBox(a)]).state);
      } else {
        b = roundState(stepPlayer(b, cb, world, [playerBox(a)]).state);
        a = roundState(stepPlayer(a, ca, world, [playerBox(b)]).state);
      }
      each?.(a, b);
    }
    return [a, b];
  }

  it('stops two players walking head-on at contact, never overlapping', () => {
    const [a, b] = duel(standing({ z: 2 }), standing({ z: -2 }), north, south, 60, (a, b) =>
      expect(penetrating(a, b)).toBe(false),
    );
    expect(a.z - b.z).toBeCloseTo(2 * MOVE.hullHalf, 2);
    // Neither shoved the other back past the middle by more than the first mover's head start.
    expect(Math.abs(a.z + b.z)).toBeLessThan(0.3);
    expect(hspeed(a)).toBeLessThan(0.01);
    expect(hspeed(b)).toBeLessThan(0.01);
  });

  it('does not tunnel through a player at full speed', () => {
    let crossed = false;
    duel(standing({ z: 1 }), standing({ z: -1 }), north, south, 30, (a, b) => {
      if (a.z < b.z) crossed = true;
    });
    expect(crossed).toBe(false);
  });

  it('slides along a player it walks into at an angle', () => {
    const b = standing({ z: -2 });
    let touched = false;
    const a = run(
      standing({ x: -0.3 }),
      cmd({ forward: 1, side: 0.5 }),
      40,
      world,
      [playerBox(b)],
      (r) => {
        touched ||= r.touchedDynamic;
        expect(penetrating(r.state, b)).toBe(false);
      },
    );
    expect(touched).toBe(true);
    expect(a.x).toBeGreaterThan(b.x + 2 * MOVE.hullHalf);
    expect(a.z).toBeLessThan(b.z - 1);
  });

  it('lands and stands on a standing player, and jumps off the head', () => {
    const b = standing();
    const head = playerBox(b).maxY;
    let s = run(standing({ y: head + 0.5, onGround: false }), cmd(), 30, world, [playerBox(b)]);
    expect(s.onGround).toBe(true);
    expect(s.y).toBeGreaterThanOrEqual(head);
    expect(s.y - head).toBeLessThan(0.01);
    s = stepPlayer(s, cmd({ buttons: Buttons.Jump }), world, [playerBox(b)]).state;
    expect(s.vy).toBeGreaterThan(0);
    expect(s.y).toBeGreaterThan(head);
  });

  it('falls off a head when its owner walks away', () => {
    let a = standing({ y: MOVE.hullStand + 0.002 });
    let b = standing();
    [a, b] = duel(a, b, cmd(), cmd({ side: 1 }), 30);
    expect(b.x).toBeGreaterThan(1);
    expect(a.y).toBeLessThan(0.01);
    expect(a.onGround).toBe(true);
  });

  it('collides with a ducked hull at duck height', () => {
    const b = standing({ ducked: true, duckTicks: MOVE.duckTicks });
    const top = playerBox(b).maxY;
    expect(top - b.y).toBeCloseTo(MOVE.hullDuck, 6);
    const onTop = run(standing({ y: top + 0.3, onGround: false }), cmd(), 20, world, [
      playerBox(b),
    ]);
    expect(onTop.onGround).toBe(true);
    expect(onTop.y - top).toBeLessThan(0.01);
    // Too tall to step over: a walker is stopped at its side.
    const walker = run(standing({ z: 2 }), north, 40, world, [playerBox(b)]);
    expect(walker.z).toBeCloseTo(2 * MOVE.hullHalf, 2);
    expect(walker.y).toBeLessThan(0.01);
  });

  it('keeps a ducked player ducked under another one', () => {
    const above = standing({ y: MOVE.hullDuck + 0.1 });
    const s = run(standing({ ducked: true, duckTicks: MOVE.duckTicks }), cmd(), 5, world, [
      playerBox(above),
    ]);
    expect(s.ducked).toBe(true);
    expect(run(s, cmd(), 1, world, []).ducked).toBe(false);
  });

  it('lets two overlapping players walk apart, then blocks them again', () => {
    // A spawn on top of another player: both start in the same place.
    let [a, b] = duel(standing(), standing(), north, south, 15);
    expect(b.z - a.z).toBeGreaterThan(2 * MOVE.hullHalf);
    expect(penetrating(a, b)).toBe(false);
    [a, b] = duel(a, b, south, north, 60, (a, b) => expect(penetrating(a, b)).toBe(false));
    expect(b.z - a.z).toBeCloseTo(2 * MOVE.hullHalf, 2);
  });
});
