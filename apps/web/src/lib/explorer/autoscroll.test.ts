import { describe, expect, it } from 'vitest';
import { edgeSpeed, edgeZone } from './autoscroll';

describe('edge auto-scroll', () => {
  const vh = 800;
  const zone = edgeZone(vh);

  it('is zero outside the zones and full speed at the edges', () => {
    expect(edgeSpeed(vh / 2, vh)).toBe(0);
    expect(edgeSpeed(zone + 1, vh)).toBe(0);
    expect(edgeSpeed(0, vh)).toBe(-1800);
    expect(edgeSpeed(vh, vh)).toBe(1800);
    expect(edgeSpeed(0, vh, { coarse: true })).toBe(-1400);
  });

  it('speeds up monotonically towards the edge', () => {
    let last = 0;
    for (let y = zone; y >= 0; y -= 4) {
      const s = Math.abs(edgeSpeed(y, vh));
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
  });
});
