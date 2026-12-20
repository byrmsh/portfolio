import { describe, expect, it } from 'vitest';
import { PressLatch } from './press';

const FIRE = 1;
const ALT = 2;

describe('PressLatch', () => {
  it('reports a held button on every sample until it is let go', () => {
    const p = new PressLatch();
    p.down(FIRE);
    expect(p.take().buttons).toBe(FIRE);
    expect(p.take().buttons).toBe(FIRE);
    p.up(FIRE);
    expect(p.take().buttons).toBe(0);
  });

  it('keeps a tap pressed and let go between two samples for the next one', () => {
    const p = new PressLatch();
    p.down(ALT);
    p.up(ALT);
    expect(p.take().buttons).toBe(ALT);
    expect(p.take().buttons).toBe(0);
  });

  it('forgets everything on clear', () => {
    const p = new PressLatch();
    p.down(FIRE);
    p.down(ALT);
    p.up(ALT);
    p.clear();
    expect(p.take().buttons).toBe(0);
  });

  it('gives the view at the first press since the last sample, once', () => {
    const p = new PressLatch();
    const v = { yaw: 0.1, pitch: -0.2 };
    p.down(FIRE, v);
    v.yaw = 0.5;
    p.down(ALT, { yaw: 0.9, pitch: 0 });
    expect(p.take()).toEqual({ buttons: FIRE | ALT, aim: { yaw: 0.1, pitch: -0.2 } });
    // Still held: no new press, so no aim.
    expect(p.take()).toEqual({ buttons: FIRE | ALT, aim: null });
  });

  it('gives no aim for a button that is not Fire or Alt', () => {
    const p = new PressLatch();
    p.down(0, { yaw: 1, pitch: 0 });
    expect(p.take().aim).toBeNull();
  });
});
