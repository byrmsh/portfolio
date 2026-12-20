import { describe, expect, it } from 'vitest';
import { applyKeyLook, applyLook, MIN_HFOV, PITCH_LIMIT, RAD_PER_COUNT, viewFov } from './look';

describe('viewFov', () => {
  const across = (vfov: number, aspect: number) =>
    (2 * Math.atan(Math.tan((vfov * Math.PI) / 360) * aspect) * 180) / Math.PI;

  it('keeps the setting across on 4:3 and wider screens', () => {
    for (const aspect of [4 / 3, 16 / 9, 21 / 9]) {
      expect(across(viewFov(90, aspect), aspect)).toBeCloseTo(90);
    }
  });

  it('holds the 4:3 vertical view on a window narrower than 4:3', () => {
    expect(viewFov(90, 0.9)).toBeCloseTo(viewFov(90, 4 / 3));
    expect(viewFov(90, 1)).toBeLessThan(80);
  });

  it('keeps at least MIN_HFOV across on a portrait phone', () => {
    const aspect = 9 / 19.5;
    expect(across(viewFov(90, aspect), aspect)).toBeCloseTo(MIN_HFOV);
  });
});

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
