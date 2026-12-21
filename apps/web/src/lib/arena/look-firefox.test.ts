// LookFilter against simulated Firefox X11 pointer-lock warp junk and Chrome
// coalescing (look-sim.ts), at Serhan's setup: 165 Hz, sensitivity 1, an
// outer window of 1411x1626 CSS px at devicePixelRatio 0.8.

import { describe, expect, it } from 'vitest';
import { LookFilter, RAD_PER_COUNT } from './look';
import { frameError, SERHAN, simChrome, simFirefox, sweeps, type FirefoxOpts } from './look-sim';

const DEG_PER_COUNT = (RAD_PER_COUNT * 180) / Math.PI;
const MS = 60_000;
const OW = 1411;
const OH = 1626;

/** Hand speeds (peak device px per ms) and how often it rests between strokes. */
const HANDS = {
  slow: [0.4, 0.3],
  track: [6, 0.3],
  medium: [25, 0.3],
  fast: [80, 0.5],
  flicks: [200, 0.6],
} as const;

function run(
  hand: keyof typeof HANDS,
  o: Partial<FirefoxOpts> = {},
  win: [number, number] | null = [OW, OH],
) {
  const [peak, restP] = HANDS[hand];
  const sim = simFirefox(sweeps(7, peak, restP, MS), {
    ...SERHAN,
    ms: MS,
    junkP: 0.3,
    seed: 3,
    ...o,
  });
  const f = new LookFilter();
  if (win) f.setWindow(win[0], win[1], SERHAN.dpr);
  return { sim, e: frameError(sim, (dx, dy, at) => f.take(dx, dy, at), 6, DEG_PER_COUNT) };
}

describe('LookFilter against Firefox X11 warp junk', () => {
  for (const hand of Object.keys(HANDS) as (keyof typeof HANDS)[]) {
    for (const kind of ['stale', 'device', 'pair'] as const) {
      it(`never turns a frame 10 degrees past the hand: ${hand}, ${kind} junk`, () => {
        const { sim, e } = run(hand, { kind });
        expect(sim.junk).toBeGreaterThan(0);
        expect(e.teleports).toBe(0);
        expect(e.maxDeg).toBeLessThan(10);
        expect(e.realLost).toBe(0);
      });
    }

    it(`keeps every real move with no junk: ${hand}`, () => {
      const { sim, e } = run(hand, { junkP: 0 });
      expect(sim.warps).toBeGreaterThan(0);
      expect(e.realLost).toBe(0);
      expect(e.teleports).toBe(0);
      expect(e.lags).toBe(0);
    });

    for (const scale of [0.9, 1.1]) {
      it(`holds with the window off by ${Math.round((scale - 1) * 100)}%: ${hand}`, () => {
        const { e } = run(hand, {}, [OW * scale, OH * scale]);
        expect(e.teleports).toBe(0);
      });
    }
  }

  it('recovers the hand motion folded into the junk while aiming', () => {
    for (const hand of ['track', 'medium', 'fast'] as const) {
      const { e } = run(hand);
      expect(e.lags).toBeLessThanOrEqual(1);
    }
  });
});

describe('LookFilter against Chrome coalescing', () => {
  for (const peak of [30, 45]) {
    it(`keeps every coalesced move at ${peak} px per ms, window known`, () => {
      const sim = simChrome(sweeps(9, peak, 0.3, MS), MS, 16);
      const f = new LookFilter();
      f.setWindow(OW, OH, 1);
      const e = frameError(sim, (dx, dy, at) => f.take(dx, dy, at), 16, DEG_PER_COUNT);
      expect(sim.moves.some((m) => Math.abs(m.dx) >= 400)).toBe(true);
      expect(e.realLost).toBe(0);
      expect(e.teleports).toBe(0);
    });
  }
});
