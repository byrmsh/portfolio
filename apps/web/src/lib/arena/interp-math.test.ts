import { describe, expect, it } from 'vitest';
import { bracket, lerpAngle, MAX_EXTRAP_TICKS, nlerpQuat } from './interp-math';

describe('bracket', () => {
  const ticks = [10, 11, 12, 14];
  it('finds the pair around the render tick', () => {
    expect(bracket(ticks, 11.25)).toEqual({ i: 1, j: 2, t: 0.25 });
    expect(bracket(ticks, 13)).toEqual({ i: 2, j: 3, t: 0.5 });
  });
  it('holds the first sample before the buffer', () => {
    expect(bracket(ticks, 5)).toEqual({ i: 0, j: -1, t: 0 });
  });
  it('extrapolates past the newest sample for at most 100 ms', () => {
    expect(bracket(ticks, 15)).toEqual({ i: 3, j: -1, t: 1 });
    expect(bracket(ticks, 40).t).toBe(MAX_EXTRAP_TICKS);
    expect(MAX_EXTRAP_TICKS).toBeCloseTo(3);
  });
});

describe('angles and quaternions', () => {
  it('blends yaw the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
  });
  it('nlerps to a unit quaternion and takes the near hemisphere', () => {
    const out: [number, number, number, number] = [0, 0, 0, 0];
    nlerpQuat([0, 0, 0, 1], [0, 0, 0, -1], 0.5, out);
    expect(out).toEqual([0, 0, 0, 1]);
    nlerpQuat([0, 0, 0, 1], [0, Math.SQRT1_2, 0, Math.SQRT1_2], 0.5, out);
    expect(Math.hypot(...out)).toBeCloseTo(1);
  });
});
