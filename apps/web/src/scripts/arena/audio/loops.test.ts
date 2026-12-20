import { describe, expect, it } from 'vitest';
import { spinPitch } from './loops';

describe('spinPitch', () => {
  it('holds 1.10 through the spin-up, then steps to 1.50 and climbs to 2.50 at full charge', () => {
    expect(spinPitch(0)).toBeCloseTo(1.1);
    expect(spinPitch(14 / 45)).toBeCloseTo(1.1);
    expect(spinPitch(15 / 45)).toBeCloseTo(1.5);
    expect(spinPitch(30 / 45)).toBeCloseTo(2.0);
    expect(spinPitch(1)).toBeCloseTo(2.5);
    expect(spinPitch(2)).toBeCloseTo(2.5);
  });
});
