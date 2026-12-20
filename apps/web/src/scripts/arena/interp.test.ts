import type { BombView, PlayerView, SnapshotMsg } from '@portfolio/arena-core';
import { describe, expect, it } from 'vitest';
import { SnapshotBuffer } from './interp';

const view = (id: number, x: number, o: Partial<PlayerView> = {}): PlayerView => ({
  id,
  x,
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

const snap = (tick: number, players: PlayerView[], bombs: BombView[] = []): SnapshotMsg =>
  ({
    type: 'snapshot',
    tick,
    ackSeq: 0,
    full: false,
    pickups: 0,
    players,
    props: [],
    bombs,
    events: [],
  }) as unknown as SnapshotMsg;

const bomb = (id: number, x: number, o: Partial<BombView> = {}): BombView => ({
  id,
  kind: 0,
  smoking: false,
  x,
  y: 1,
  z: 0,
  age: 0,
  ...o,
});

const out = () => ({ players: [] as PlayerView[], props: [] });

describe('SnapshotBuffer', () => {
  it('interpolates bombs and drops one that popped', () => {
    const b = new SnapshotBuffer();
    b.push(snap(10, [], [bomb(7, 0), bomb(8, 5, { kind: 1, smoking: true, age: 40 })]));
    b.push(snap(11, [], [bomb(7, 1), bomb(8, 5, { kind: 1, smoking: true, age: 44 })]));
    const o = { ...out(), bombs: [] as BombView[] };
    b.sample(10.5, o);
    expect(o.bombs.find((v) => v.id === 7)?.x).toBeCloseTo(0.5);
    expect(o.bombs.find((v) => v.id === 8)).toMatchObject({ smoking: true, x: 5 });
    b.push(snap(12, [], [bomb(8, 5, { kind: 1, smoking: true, age: 48 })]));
    b.sample(11.5, o);
    expect(o.bombs.map((v) => v.id)).toEqual([8]);
  });

  it('samples between ticks', () => {
    const b = new SnapshotBuffer();
    b.push(snap(10, [view(1, 0)]));
    b.push(snap(11, [view(1, 0.3)]));
    const o = out();
    b.sample(10.5, o);
    expect(o.players[0].x).toBeCloseTo(0.15);
  });

  it('extrapolates past the newest sample and stops after 100 ms', () => {
    const b = new SnapshotBuffer();
    b.push(snap(10, [view(1, 0)]));
    b.push(snap(11, [view(1, 0.3)]));
    const o = out();
    b.sample(12, o);
    expect(o.players[0].x).toBeCloseTo(0.6);
    b.sample(14, o);
    expect(o.players[0].x).toBeCloseTo(1.2);
    b.sample(30, o);
    expect(o.players[0].x).toBeCloseTo(1.2);
  });

  it('never blends across a respawn and drops players that left', () => {
    const b = new SnapshotBuffer();
    b.push(snap(10, [view(1, 0), view(2, 5)]));
    b.push(snap(11, [view(1, 40)]));
    const o = out();
    b.sample(10.5, o);
    expect(o.players.map((p) => p.id)).toEqual([1]);
    expect([0, 40]).toContain(o.players[0].x);
  });

  it('takes a restarted server, whose ticks start over, after reset', () => {
    const b = new SnapshotBuffer();
    b.push(snap(5000, [view(1, 0)]));
    b.reset();
    b.push(snap(4, [view(1, 7)]));
    const o = out();
    b.sample(4, o);
    expect(o.players[0].x).toBe(7);
  });

  it('leaves out its own id', () => {
    const b = new SnapshotBuffer();
    b.self = 3;
    b.push(snap(10, [view(3, 0), view(1, 1)]));
    const o = out();
    b.sample(10, o);
    expect(o.players.map((p) => p.id)).toEqual([1]);
  });

  it('counts interpolated, extrapolated and held samples', () => {
    const b = new SnapshotBuffer();
    b.push(snap(10, [view(1, 0)]));
    b.push(snap(11, [view(1, 0.3)]));
    const o = out();
    b.sample(10.5, o);
    b.sample(12, o);
    b.sample(30, o);
    expect(b.stats).toEqual({ interp: 1, extrap: 1, hold: 1 });
  });
});
