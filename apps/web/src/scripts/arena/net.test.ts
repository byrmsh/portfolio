import { Close } from '@portfolio/arena-core';
import { describe, expect, it } from 'vitest';
import { OFFLINE, RenderClock, shouldRetry } from './net';

describe('shouldRetry', () => {
  it('retries 1006 and 1012 with backoff until 60 s', () => {
    for (const code of [1006, 1012]) {
      expect(shouldRetry(code, 0)).toBe(500);
      expect(shouldRetry(code, 600)).toBe(1000);
      expect(shouldRetry(code, 2000)).toBe(2000);
      expect(shouldRetry(code, 4000)).toBe(4000);
      expect(shouldRetry(code, 8000)).toBe(8000);
      expect(shouldRetry(code, 59_000)).toBe(8000);
      expect(shouldRetry(code, 60_000)).toBeNull();
    }
  });

  it('retries offline and a 4003 the caller found to be a rollout', () => {
    expect(shouldRetry(OFFLINE, 0)).toBe(500);
    expect(shouldRetry(Close.Mismatch, 0)).toBe(500);
  });

  it('never retries a ban or the other application closes', () => {
    for (const code of [4000, 4001, 4002, 4004, 4005, 4006, 4007, 4008, 4009, 1000])
      expect(shouldRetry(code, 0)).toBeNull();
  });
});

describe('RenderClock', () => {
  const T = 1000 / 30;
  const feed = (c: RenderClock, from: number, to: number, delay: (k: number) => number) => {
    for (let k = from; k < to; k++) c.arrival(k, k * T + delay(k));
  };

  it('slews instead of jumping when the least-delayed arrival leaves the window', () => {
    const c = new RenderClock();
    // One quick arrival, then steady ones 20 ms slower: the best arrival ages out after 60.
    feed(c, 0, 1, () => 0);
    feed(c, 1, 120, () => 20);
    let last = c.serverTick(120 * T);
    let maxStep = 0;
    for (let k = 120; k < 300; k++) {
      c.arrival(k, k * T + 20);
      const now = (k + 1) * T;
      const st = c.serverTick(now);
      maxStep = Math.max(maxStep, Math.abs((st - last) * T - T));
      last = st;
    }
    // Every snapshot advances the clock by one tick to within the slew (1 ms), never 20 ms at once.
    expect(maxStep).toBeLessThanOrEqual(1.0001);
    // And it settles on the new best offset.
    expect(c.serverTick(300 * T + 20)).toBeCloseTo(300, 2);
  });

  it('snaps on a large error, as after a reconnect', () => {
    const c = new RenderClock();
    feed(c, 0, 10, () => 0);
    c.arrival(10_000, 10 * T);
    expect(c.serverTick(10 * T)).toBeCloseTo(10_000, 3);
  });

  it('adds render delay when arrivals jitter', () => {
    const calm = new RenderClock();
    const rough = new RenderClock();
    feed(calm, 0, 60, () => 30);
    feed(rough, 0, 60, (k) => 20 + ((k * 37) % 81));
    for (let i = 0; i < 60; i++) {
      calm.arrival(60 + i, (60 + i) * T + 30);
      rough.arrival(60 + i, (60 + i) * T + 20 + (((60 + i) * 37) % 81));
    }
    const now = 120 * T + 30;
    const lagCalm = calm.serverTick(now) - calm.renderTick(now);
    const lagRough = rough.serverTick(now) - rough.renderTick(now);
    expect(lagCalm).toBeCloseTo(100 / T, 1);
    expect(lagRough).toBeGreaterThan(lagCalm + 1);
  });
});
