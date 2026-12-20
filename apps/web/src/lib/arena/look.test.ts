import { describe, expect, it } from 'vitest';
import {
  applyKeyLook,
  applyLook,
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

describe('LookFilter', () => {
  it('drops a lone huge move between small ones', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 20; i++) expect(f.accept(4, -2, (t += 8))).toBe(true);
    expect(f.accept(-1200, 3, (t += 8))).toBe(false);
    expect(f.accept(0, 900, (t += 8))).toBe(false);
    expect(f.accept(5, 1, (t += 8))).toBe(true);
  });

  it('drops a huge first move after the mouse rested', () => {
    const f = new LookFilter();
    expect(f.accept(3, 0, 0)).toBe(true);
    expect(f.accept(SPIKE_MIN + 300, 0, 2000)).toBe(false);
  });

  it('keeps a real fast flick that builds up over several events', () => {
    const f = new LookFilter();
    let t = 0;
    for (const dx of [20, 60, 140, 300, 600, 900, 700, 400, 150, 30])
      expect(f.accept(dx, 5, (t += 8))).toBe(true);
  });

  it('keeps moves up to SPIKE_MIN even from rest', () => {
    const f = new LookFilter();
    expect(f.accept(SPIKE_MIN, 0, 1000)).toBe(true);
    expect(f.accept(0, -SPIKE_MIN, 5000)).toBe(true);
  });

  it('drops every move just after the lock changes', () => {
    const f = new LookFilter();
    f.lockChanged(100);
    expect(f.accept(2, 2, 110)).toBe(false);
    expect(f.accept(2, 2, 100 + LOCK_SETTLE_MS + 1)).toBe(true);
  });

  it('drops a non-finite move', () => {
    expect(new LookFilter().accept(Number.NaN, 0, 0)).toBe(false);
  });
});
