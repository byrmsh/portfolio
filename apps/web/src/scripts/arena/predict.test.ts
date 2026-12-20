import {
  buildCollisionWorld,
  moveCmdOf,
  roundState,
  spawnState,
  stepPlayer,
  type Aabb,
  type MoveCmd,
  type PlayerState,
  type SelfState,
} from '@portfolio/arena-core';
import { describe, expect, it } from 'vitest';
import { Predictor, SNAP_M } from './predict';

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
  held: null,
  attackReadyTick: 0,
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
