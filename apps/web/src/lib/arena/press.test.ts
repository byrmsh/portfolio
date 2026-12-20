import { describe, expect, it } from 'vitest';
import { PressLatch } from './press';

const FIRE = 1;
const ALT = 2;

describe('PressLatch', () => {
  it('reports a held button on every sample until it is let go', () => {
    const p = new PressLatch();
    p.down(FIRE);
    expect(p.take()).toBe(FIRE);
    expect(p.take()).toBe(FIRE);
    p.up(FIRE);
    expect(p.take()).toBe(0);
  });

  it('keeps a tap pressed and let go between two samples for the next one', () => {
    const p = new PressLatch();
    p.down(ALT);
    p.up(ALT);
    expect(p.take()).toBe(ALT);
    expect(p.take()).toBe(0);
  });

  it('forgets everything on clear', () => {
    const p = new PressLatch();
    p.down(FIRE);
    p.down(ALT);
    p.up(ALT);
    p.clear();
    expect(p.take()).toBe(0);
  });
});
