import { describe, expect, it } from 'vitest';
import { EYE_HEIGHT_M } from './constants';
import { eyeFov, eyePose, lensSplit, LENS_SHIFT_FULL, lerpAngle } from './camera';

describe('eye-level camera', () => {
  it('turns the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0.2, -0.2, 0.5)).toBeCloseTo(0);
  });

  it('stands at eye height, looking slightly up along the heading', () => {
    const pose = eyePose({ x: 2, z: 4.7 }, 1, 62);
    expect(pose).toMatchObject({ x: 2, y: EYE_HEIGHT_M, z: 4.7, yaw: 1, fov: 62 });
    expect(pose.pitch).toBeGreaterThan(0);
  });

  it('widens the eye fov on portrait screens', () => {
    expect(eyeFov(1.6, 62, 92)).toBe(62);
    expect(eyeFov(0.46, 62, 92)).toBeGreaterThan(80);
    expect(eyeFov(0.3, 62, 92)).toBe(92);
  });
});

describe('lensSplit', () => {
  it('shows a gentle look-up as lens shift, keeping the camera level', () => {
    const { tilt, shift } = lensSplit(0.2, 60);
    expect(tilt).toBe(0);
    expect(shift).toBeCloseTo(Math.tan(0.2) / Math.tan(Math.PI / 6), 9);
  });

  it('hands over to plain tilt for steep views, continuously', () => {
    const down = lensSplit(-Math.PI / 2, 30);
    expect(down.tilt).toBe(-Math.PI / 2);
    expect(down.shift).toBeCloseTo(0, 12);
    for (const pitch of [LENS_SHIFT_FULL, 1.5 * LENS_SHIFT_FULL, 2 * LENS_SHIFT_FULL]) {
      const a = lensSplit(pitch - 1e-6, 60);
      const b = lensSplit(pitch + 1e-6, 60);
      expect(Math.abs(a.tilt - b.tilt)).toBeLessThan(1e-5);
      expect(Math.abs(a.shift - b.shift)).toBeLessThan(1e-5);
    }
  });
});
