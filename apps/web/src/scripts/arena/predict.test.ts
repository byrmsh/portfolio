import {
  buildCollisionWorld,
  FALL,
  dequantPos,
  GAUSS,
  GAUSS_IDLE,
  hullBox,
  MOVE,
  moveCmdOf,
  penetrates,
  quantPos,
  roundState,
  spawnState,
  stepPlayer,
  type Aabb,
  type MoveCmd,
  type PlayerState,
  type PlayerView,
  type SelfState,
} from '@portfolio/arena-core';
import { describe, expect, it } from 'vitest';
import { NEAR_M, Predictor, PROP_SNAP_M, remoteHulls, SNAP_M } from './predict';

const world = buildCollisionWorld({
  statics: [{ minX: 5, minY: 0, minZ: -50, maxX: 6, maxY: 3, maxZ: 50 }],
  bounds: { minX: -100, minY: 0, minZ: -100, maxX: 100, maxY: 30, maxZ: 100 },
});
const f32 = (s: PlayerState): PlayerState => roundState(s);
const self = (state: PlayerState, synth = false): SelfState => ({
  state: f32(state),
  alive: true,
  protected: false,
  synth,
  health: 100,
  armour: 0,
  weapon: 1,
  gauss: GAUSS_IDLE,
  pushed: false,
  attackReadyTick: 0,
  bombs: { ammo: [3, 2, 2], hold: 0, pinned: 0 },
});

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A server that consumes each input `lag` ticks after the client predicted it. */
function run(o: {
  ticks: number;
  lag: number;
  cmds: (i: number) => MoveCmd;
  tweak?: (i: number, s: PlayerState) => PlayerState;
  dynamic?: Aabb[];
  synthAt?: number;
}) {
  let t = 0;
  const pred = new Predictor(world, () => t);
  let server = spawnState(0, 0, 0);
  pred.reset(server);
  const sent: MoveCmd[] = [];
  for (let i = 1; i <= o.ticks; i++) {
    t += 1000 / 30;
    const cmd = o.cmds(i);
    sent.push(cmd);
    pred.apply(i, cmd, o.dynamic ?? []);
    const ack = i - o.lag;
    if (ack >= 1) {
      server = roundState(stepPlayer(server, sent[ack - 1], world, o.dynamic ?? []).state);
      if (o.tweak) server = o.tweak(ack, server);
      pred.reconcile(self(server, ack === o.synthAt), ack, o.dynamic ?? []);
    }
  }
  return pred;
}

const random = (seed: number) => {
  const r = rng(seed);
  return () =>
    moveCmdOf({
      buttons: r() < 0.1 ? 4 : r() < 0.05 ? 8 : 0,
      forward: Math.round((r() * 2 - 1) * 127),
      side: Math.round((r() * 2 - 1) * 127),
      yaw: (Math.round(r() * 65535) * 2 * Math.PI) / 65536,
    });
};

describe('Predictor', () => {
  it('replays to the exact server state with no corrections', () => {
    const pred = run({ ticks: 300, lag: 6, cmds: random(1) });
    expect(pred.stats.corrections).toBe(0);
    expect(pred.stats.maxErr).toBe(0);
  });

  it('smooths a small correction out over 100 ms and converges', () => {
    let t = 0;
    const pred = new Predictor(world, () => t);
    pred.reset(spawnState(0, 0, 0));
    const cmd = moveCmdOf({ buttons: 0, forward: 127, side: 0, yaw: 0 });
    pred.apply(1, cmd, []);
    const server = roundState(stepPlayer(spawnState(0, 0, 0), cmd, world, []).state);
    const nudged = { ...server, x: server.x + 0.1 };
    pred.reconcile(self(nudged), 1, []);
    expect(pred.stats.corrections).toBe(1);
    expect(pred.stats.snaps).toBe(0);
    expect(pred.render(1).x).toBeCloseTo(server.x, 5);
    t += 50;
    expect(pred.render(1).x).toBeCloseTo(server.x + 0.05, 5);
    t += 60;
    expect(pred.render(1).x).toBeCloseTo(nudged.x, 5);
  });

  it('snaps a correction over 0.25 m', () => {
    const pred = run({
      ticks: 40,
      lag: 4,
      cmds: () => moveCmdOf({ buttons: 0, forward: 127, side: 0, yaw: 0 }),
      tweak: (i, s) => (i === 20 ? { ...s, z: s.z + SNAP_M * 2 } : s),
    });
    expect(pred.stats.snaps).toBe(1);
    expect(pred.stats.corrections).toBe(1);
  });

  it('smooths a 0.5 m correction while standing on a prop (prop flying)', () => {
    let t = 0;
    const pred = new Predictor(world, () => t);
    const prop: Aabb = { minX: -1, minY: 0, minZ: -1, maxX: 1, maxY: 0.5, maxZ: 1 };
    const start = { ...spawnState(0, 0, 0), y: 0.5 };
    pred.reset(start);
    const cmd = moveCmdOf({ buttons: 0, forward: 0, side: 0, yaw: 0 });
    pred.apply(1, cmd, [prop]);
    pred.apply(2, cmd, [prop]);
    const server = roundState(stepPlayer(start, cmd, world, [prop]).state);
    const lifted = { ...server, y: server.y + 0.5 };
    pred.reconcile(self(lifted), 1, [prop]);
    expect(pred.stats.snaps).toBe(0);
    expect(pred.render(1).y).toBeCloseTo(0.5, 2);
    t += 110;
    expect(pred.render(1).y).toBeGreaterThan(0.9);
  });

  it('leaves synth and prop-contact corrections out of the stats', () => {
    const synth = run({
      ticks: 40,
      lag: 4,
      cmds: () => moveCmdOf({ buttons: 0, forward: 127, side: 0, yaw: 0 }),
      tweak: (i, s) => (i === 20 ? { ...s, z: s.z + 1 } : s),
      synthAt: 20,
    });
    expect(synth.stats.corrections).toBe(0);
    expect(synth.stats.snaps).toBe(0);
    expect(synth.stats.skippedPropTicks).toBe(1);

    const prop: Aabb = { minX: -1, minY: 0, minZ: -3, maxX: 1, maxY: 1, maxZ: -2.5 };
    const touching = run({
      ticks: 40,
      lag: 4,
      cmds: () => moveCmdOf({ buttons: 0, forward: 127, side: 0, yaw: 0 }),
      dynamic: [prop],
      tweak: (i, s) => (i === 30 ? { ...s, x: s.x + 0.1 } : s),
    });
    expect(touching.stats.corrections).toBe(0);
    expect(touching.stats.skippedPropTicks).toBe(1);
  });
});

describe('other players in prediction', () => {
  const q = (m: number) => dequantPos(quantPos(m));
  const view = (o: Partial<PlayerView> & { id: number }): PlayerView => ({
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    duck: 0,
    alive: true,
    protected: false,
    onGround: true,
    weapon: 1,
    charging: false,
    ...o,
  });

  it('collides with every other living player, standing or ducked, not with itself or the dead', () => {
    const hulls = remoteHulls(
      [
        view({ id: 0 }),
        view({ id: 1, x: 3 }),
        view({ id: 2, x: 6, duck: 1 }),
        view({ id: 3, alive: false }),
      ],
      0,
    );
    expect(hulls).toHaveLength(2);
    expect(hulls[0].maxY).toBeCloseTo(MOVE.hullStand, 1);
    expect(hulls[1].maxY).toBeCloseTo(MOVE.hullDuck, 1);
    // Shrunk inside the server hull by more than the snapshot rounds a position off.
    const full = hullBox(3, 0, 0, false);
    expect(hulls[0].minX).toBeGreaterThan(full.minX);
    expect(hulls[0].maxY).toBeLessThan(full.maxY);
  });

  /** The local player runs `cmd` for `ticks`; the server steps it against the exact remote hull, the client against the snapshot's quantised one. */
  function against(other: PlayerState, start: PlayerState, cmd: MoveCmd, ticks: number) {
    let t = 0;
    const pred = new Predictor(world, () => t);
    const exact = [hullBox(other.x, other.y, other.z, other.ducked)];
    const seen = remoteHulls([view({ id: 1, x: q(other.x), y: q(other.y), z: q(other.z) })], 0);
    let server = f32(start);
    pred.reset(server);
    const lag = 4;
    const sent: MoveCmd[] = [];
    for (let i = 1; i <= ticks; i++) {
      t += 1000 / 30;
      sent.push(cmd);
      pred.apply(i, cmd, seen);
      // Never inside the hull it predicts against, so it cannot pass through it.
      expect(
        penetrates(hullBox(pred.current!.x, pred.current!.y, pred.current!.z, false), seen[0]),
      ).toBe(false);
      const ack = i - lag;
      if (ack < 1) continue;
      server = f32(stepPlayer(server, sent[ack - 1], world, exact).state);
      pred.reconcile(self(server), ack, seen);
    }
    return { pred, server };
  }

  it('stops a run into another player at contact without snapping', () => {
    const other = f32(spawnState(0.1234, -3.0101, 0));
    const { pred, server } = against(
      other,
      spawnState(0, 0, 0),
      moveCmdOf({ buttons: 0, forward: 127, side: 0, yaw: 0 }),
      60,
    );
    expect(server.z - other.z).toBeCloseTo(2 * MOVE.hullHalf, 2);
    expect(Math.abs(pred.current!.z - server.z)).toBeLessThan(0.02);
    expect(pred.stats.snaps).toBe(0);
  });

  it('keeps standing on a head the snapshot rounds a little off', () => {
    const other = f32(spawnState(0.2, 0.1, 0.0037));
    const head = hullBox(other.x, other.y, other.z, false).maxY;
    const { pred, server } = against(
      other,
      { ...spawnState(0.2, 0.1, 0), y: head + 0.3, onGround: false },
      moveCmdOf({ buttons: 0, forward: 0, side: 0, yaw: 0 }),
      40,
    );
    expect(server.onGround).toBe(true);
    expect(server.y - head).toBeLessThan(0.01);
    expect(pred.current!.onGround).toBe(true);
    expect(Math.abs(pred.current!.y - server.y)).toBeLessThan(0.02);
    expect(pred.stats.snaps).toBe(0);
  });
  it('smooths a correction beside a moving player instead of snapping it', () => {
    // The server stepped our input against where the other player had moved to by then, and
    // stopped us 1.2 m short of where prediction, seeing the older hull, ran on to.
    let t = 0;
    const pred = new Predictor(world, () => t);
    const start = spawnState(0, 0, 0);
    pred.reset(start);
    const hulls = remoteHulls([view({ id: 1, x: 0, z: -2 + NEAR_M / 2 })], 0);
    pred.apply(1, moveCmdOf({ buttons: 0, forward: 0, side: 0, yaw: 0 }), hulls);
    t += 10;
    pred.reconcile(self({ ...start, z: 1.2 }), 1, hulls);
    expect(1.2).toBeLessThan(PROP_SNAP_M);
    expect(pred.stats.snaps).toBe(0);
    expect(pred.stats.corrections).toBe(0);
    expect(pred.stats.skippedPropTicks).toBe(1);
    // Still drawn where it was, the error left to fade over SMOOTH_MS.
    expect(pred.current!.z).toBeCloseTo(1.2, 5);
    expect(pred.render(1).z).toBeCloseTo(0, 5);
  });

  it('still snaps a correction of SNAP_M or more far from anything', () => {
    let t = 0;
    const pred = new Predictor(world, () => t);
    const start = spawnState(0, 0, 0);
    pred.reset(start);
    const hulls = remoteHulls([view({ id: 1, x: 20, z: 20 })], 0);
    pred.apply(1, moveCmdOf({ buttons: 0, forward: 0, side: 0, yaw: 0 }), hulls);
    t += 10;
    pred.reconcile(self({ ...start, z: SNAP_M + 0.1 }), 1, hulls);
    expect(pred.stats.snaps).toBe(1);
  });
});

describe('gauss brake prediction', () => {
  it('draws a full charge fired on the landing tick as a bounce back up', () => {
    // 0.3 m up at 27 m/s down: this tick's move lands, then the charged shot straight down
    // throws the player up. The server must not count that landing as a hard one.
    const pred = new Predictor(world, () => 0);
    const start = f32({ ...spawnState(-20, 0, 0), y: 0.3, vy: -27, onGround: false });
    pred.reset(start);
    pred.reconcile(
      { ...self(start), gauss: { phase: 1, charge: GAUSS.chargeFull, readyIn: 0 } },
      0,
      [],
    );
    const cmd = moveCmdOf({ buttons: 0, forward: 0, side: 0, yaw: 0 });
    const landing = stepPlayer(start, cmd, world, []);
    expect(landing.landingSpeed).toBeGreaterThan(26);
    const shot = pred.apply(1, cmd, [], { buttons: 0, weapon: 2, yaw: 0, pitch: -1.5 });
    expect(shot?.fire?.charged).toBe(true);
    expect(pred.current!.onGround).toBe(false);
    expect(pred.current!.vy).toBeGreaterThan(20);
  });
});

describe('landing prediction', () => {
  it('reports the landing on the input that lands, so the thud plays without a round trip', () => {
    // The server's land event reaches its own player a round trip late (206 ms on a slow
    // link), and later still for a hard landing that waits out the gauss brake's grace.
    const pred = new Predictor(world, () => 0);
    pred.reset(f32({ ...spawnState(-20, 0, 0), y: 0.3, vy: -10, onGround: false }));
    const cmd = moveCmdOf({ buttons: 0, forward: 0, side: 0, yaw: 0 });
    pred.apply(1, cmd, []);
    expect(pred.landingSpeed).toBeGreaterThan(FALL.landSound);
    pred.apply(2, cmd, []);
    expect(pred.landingSpeed).toBe(0);
  });
});
