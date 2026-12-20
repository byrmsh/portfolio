import { describe, expect, it } from 'vitest';
import {
  applyKeyLook,
  applyLook,
  HOLD_MS,
  LOCK_SETTLE_MS,
  LookFilter,
  PITCH_LIMIT,
  RAD_PER_COUNT,
  SPIKE_MIN,
} from './look';

const s = { sensitivity: 1, invertY: false };

describe('applyLook', () => {
  it('turns right (lower yaw) for a mouse move right, scaled by sensitivity', () => {
    expect(applyLook({ yaw: 0, pitch: 0 }, 100, 0, s).yaw).toBeCloseTo(-100 * RAD_PER_COUNT);
    expect(applyLook({ yaw: 0, pitch: 0 }, 100, 0, { ...s, sensitivity: 2 }).yaw).toBeCloseTo(
      -200 * RAD_PER_COUNT,
    );
  });

  it('looks up for a mouse move up, and down when inverted', () => {
    expect(applyLook({ yaw: 0, pitch: 0 }, 0, -10, s).pitch).toBeGreaterThan(0);
    expect(applyLook({ yaw: 0, pitch: 0 }, 0, -10, { ...s, invertY: true }).pitch).toBeLessThan(0);
  });

  it('clamps pitch to 89 degrees each way', () => {
    expect(applyLook({ yaw: 0, pitch: 0 }, 0, -1e6, s).pitch).toBe(PITCH_LIMIT);
    expect(applyLook({ yaw: 0, pitch: 0 }, 0, 1e6, s).pitch).toBe(-PITCH_LIMIT);
    expect(PITCH_LIMIT).toBeCloseTo((89 * Math.PI) / 180);
  });

  it('wraps yaw into [-pi, pi)', () => {
    const v = applyLook({ yaw: 3, pitch: 0 }, -1e4, 0, s);
    expect(v.yaw).toBeGreaterThanOrEqual(-Math.PI);
    expect(v.yaw).toBeLessThan(Math.PI);
  });

  it('turns with keys at a rate per second', () => {
    const a = applyKeyLook({ yaw: 0, pitch: 0 }, 1, 0, 0.5, s);
    const b = applyKeyLook(applyKeyLook({ yaw: 0, pitch: 0 }, 1, 0, 0.25, s), 1, 0, 0.25, s);
    expect(a.yaw).toBeCloseTo(b.yaw);
    expect(a.yaw).toBeLessThan(0);
  });
});

/** Feeds moves 6 ms apart (165 Hz) and returns the total turned, in counts. */
function feed(f: LookFilter, moves: [number, number][], t0 = 0, step = 6): [number, number] {
  let x = 0;
  let y = 0;
  let t = t0;
  for (const [dx, dy] of moves) {
    const d = f.take(dx, dy, (t += step));
    if (d) {
      x += d[0];
      y += d[1];
    }
  }
  return [x, y];
}

describe('LookFilter', () => {
  it('drops a lone huge move between small ones', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 20; i++) expect(f.take(4, -2, (t += 8))).toEqual([4, -2]);
    expect(f.take(-4000, 3, (t += 8))).toBeNull();
    expect(f.take(0, 3600, (t += 8))).toBeNull();
    expect(f.take(5, 1, (t += 8))).toEqual([5, 1]);
    expect(f.dropped.spikes).toBe(2);
    expect(f.dropped.max).toBe(4000);
    // Both point against the last move (4, -2).
    expect(f.dropped.opp).toBe(2);
  });

  it('keeps an abrupt real flick under SPIKE_MIN at once', () => {
    const f = new LookFilter();
    f.take(3, 0, 0);
    expect(f.take(390, 0, 1)).toEqual([390, 0]);
    expect(f.dropped.spikes).toBe(0);
  });

  it('drops a huge first move after the mouse rested', () => {
    const f = new LookFilter();
    expect(f.take(3, 0, 0)).toEqual([3, 0]);
    expect(f.take(SPIKE_MIN + 500, 0, 2000)).toBeNull();
    expect(f.take(SPIKE_MIN + 500, 0, 2006)).toBeNull();
    expect(f.dropped.spikes).toBe(2);
    expect(f.dropped.maxGap).toBe(2000);
  });

  it('keeps a real fast flick that builds up over several events', () => {
    const f = new LookFilter();
    const flick = [20, 60, 140, 300, 600, 900, 700, 400, 150, 30];
    expect(
      feed(
        f,
        flick.map((dx) => [dx, 5]),
      ),
    ).toEqual([3300, 50]);
    expect(f.dropped.spikes).toBe(0);
  });

  it('keeps a flick that starts abruptly, holding its first move one event', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    // 1500 counts over moves of 100: held, not turned yet.
    expect(f.take(1500, 10, (t += 6))).toBeNull();
    // The next move goes the same way: both turn the view.
    expect(f.take(1400, 8, (t += 6))).toEqual([2900, 18]);
    expect(
      feed(
        f,
        [
          [900, 0],
          [600, 0],
          [120, 0],
        ],
        t,
      ),
    ).toEqual([1620, 0]);
    expect(f.dropped.spikes).toBe(0);
    expect(f.dropped.kept).toBe(1);
  });

  it('drops a held move the next one does not carry on', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    // Out and back, as a recentred cursor leaking through would look.
    expect(f.take(-1500, 0, (t += 6))).toBeNull();
    expect(f.take(5, 0, (t += 6))).toEqual([5, 0]);
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    expect(f.take(1600, 0, (t += 6))).toBeNull();
    expect(f.take(-6, 0, (t += 6))).toEqual([-6, 0]);
    expect(f.dropped.spikes).toBe(2);
    expect(f.dropped.opp).toBe(1);
    expect(f.dropped.kept).toBe(0);
  });

  it('drops a held move whose confirmation comes too late', () => {
    const f = new LookFilter();
    for (let i = 0; i < 10; i++) f.take(100, 0, i * 6);
    expect(f.take(1500, 0, 60)).toBeNull();
    expect(f.take(1500, 0, 60 + HOLD_MS + 1)).toBeNull();
    expect(f.dropped.spikes).toBe(1);
  });

  it('does not let a run of huge moves confirm each other', () => {
    const f = new LookFilter();
    f.take(3, 0, 0);
    expect(
      feed(
        f,
        Array.from({ length: 15 }, () => [3000, 0] as [number, number]),
      ),
    ).toEqual([0, 0]);
    expect(f.dropped.spikes).toBe(15);
    expect(f.dropped.max).toBe(3000);
  });

  it('keeps moves up to SPIKE_MIN even from rest', () => {
    const f = new LookFilter();
    expect(f.take(SPIKE_MIN, 0, 1000)).toEqual([SPIKE_MIN, 0]);
    expect(f.take(0, -SPIKE_MIN, 5000)).toEqual([0, -SPIKE_MIN]);
  });

  it('drops every move just after the lock changes, and a move held across it', () => {
    const f = new LookFilter();
    for (let i = 0; i < 10; i++) f.take(100, 0, i * 6);
    expect(f.take(1500, 0, 60)).toBeNull();
    f.lockChanged(100);
    expect(f.take(2, 2, 110)).toBeNull();
    expect(f.take(2, 2, 100 + LOCK_SETTLE_MS + 1)).toEqual([2, 2]);
    expect(f.dropped.settle).toBe(1);
    expect(f.dropped.spikes).toBe(1);
  });

  it('times the largest spike from the last lock change', () => {
    const f = new LookFilter();
    f.lockChanged(1000);
    f.take(3, 0, 1100);
    f.take(2000, 0, 1106);
    expect(f.dropped.maxLock).toBe(106);
  });

  it('drops a non-finite move', () => {
    expect(new LookFilter().take(Number.NaN, 0, 0)).toBeNull();
  });
});
