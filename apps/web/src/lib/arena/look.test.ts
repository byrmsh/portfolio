import { describe, expect, it } from 'vitest';
import { applyKeyLook, applyLook, PITCH_LIMIT, RAD_PER_COUNT } from './look';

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
