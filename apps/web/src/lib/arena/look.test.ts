import { describe, expect, it } from 'vitest';
import {
  applyKeyLook,
  applyLook,
  GAP_MAX_MS,
  HOLD_MS,
  LOCK_SETTLE_MS,
  LookFilter,
  PITCH_LIMIT,
  RAD_PER_COUNT,
  SPIKE_SPEED,
} from './look';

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

/** Feeds moves 6 ms apart (165 Hz) and returns the total turned, in counts. */
function feed(f: LookFilter, moves: [number, number][], t0 = 0, step = 6): [number, number] {
  let x = 0;
  let y = 0;
  let t = t0;
  for (const [dx, dy] of moves) {
    const d = f.take(dx, dy, (t += step));
    if (d) {
      x += d[0];
      y += d[1];
    }
  }
  return [x, y];
}

describe('LookFilter', () => {
  it('drops a lone huge move between small ones', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 20; i++) expect(f.take(4, -2, (t += 8))).toEqual([4, -2]);
    expect(f.take(-4000, 3, (t += 8))).toBeNull();
    expect(f.take(0, 3600, (t += 8))).toBeNull();
    expect(f.take(5, 1, (t += 8))).toEqual([5, 1]);
    expect(f.dropped.spikes).toBe(2);
    expect(f.dropped.max).toBe(4000);
    // Both point against the last move (4, -2).
    expect(f.dropped.opp).toBe(2);
  });

  it('drops a lone 390-count move 1 ms after small ones, as Firefox on X11 leaks', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 50; i++) f.take(20, 2, (t += 1));
    expect(f.take(390, 4, (t += 1))).toBeNull();
    expect(f.take(21, 2, (t += 1))).toEqual([21, 2]);
    expect(f.dropped.spikes).toBe(1);
    expect(f.dropped.opp).toBe(0);
    expect([f.dropped.max, f.dropped.maxDx, f.dropped.maxDy, f.dropped.maxGap]).toEqual([
      390, 390, 4, 1,
    ]);
  });

  it('keeps a 400-count move coalesced over a 60 Hz frame', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 10; i++) f.take(3, 0, (t += 16));
    expect(f.take(400, 0, (t += 16))).toEqual([400, 0]);
    expect(f.dropped.spikes).toBe(0);
  });

  it('keeps a hard 1 kHz flick, which builds up a little each millisecond', () => {
    const f = new LookFilter();
    let t = 0;
    let sum = 0;
    for (let i = 0; i < 120; i++) {
      // Up to 200 counts per ms, faster than SPIKE_SPEED, ramped over 40 ms.
      const dx = Math.round(200 * Math.sin((Math.PI * i) / 120) ** 2) + 1;
      sum += dx;
      const d = f.take(dx, 0, (t += 1));
      expect(d).not.toBeNull();
    }
    expect(f.dropped.spikes).toBe(0);
    expect(sum).toBeGreaterThan(SPIKE_SPEED * 120);
  });

  it('keeps a real fast flick that builds up over several events', () => {
    const f = new LookFilter();
    const flick = [20, 60, 140, 300, 600, 900, 700, 400, 150, 30];
    expect(
      feed(
        f,
        flick.map((dx) => [dx, 5]),
      ),
    ).toEqual([3300, 50]);
    expect(f.dropped.spikes).toBe(0);
  });

  it('keeps a flick that starts abruptly, holding its first move one event', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    // 1500 counts over moves of 100: held, not turned yet.
    expect(f.take(1500, 10, (t += 6))).toBeNull();
    // The next move goes the same way: both turn the view.
    expect(f.take(1400, 8, (t += 6))).toEqual([2900, 18]);
    expect(
      feed(
        f,
        [
          [900, 0],
          [600, 0],
          [120, 0],
        ],
        t,
      ),
    ).toEqual([1620, 0]);
    expect(f.dropped.spikes).toBe(0);
    expect(f.dropped.kept).toBe(1);
  });

  it('drops a held move the next one does not carry on', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    // Out and back, as a recentred cursor leaking through would look.
    expect(f.take(-1500, 0, (t += 6))).toBeNull();
    expect(f.take(5, 0, (t += 6))).toEqual([5, 0]);
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    expect(f.take(1600, 0, (t += 6))).toBeNull();
    expect(f.take(-6, 0, (t += 6))).toEqual([-6, 0]);
    expect(f.dropped.spikes).toBe(2);
    expect(f.dropped.opp).toBe(1);
    expect(f.dropped.kept).toBe(0);
  });

  it('drops a held move whose confirmation comes too late', () => {
    const f = new LookFilter();
    for (let i = 0; i < 10; i++) f.take(100, 0, i * 6);
    expect(f.take(1500, 0, 60)).toBeNull();
    expect(f.take(1600, 0, 60 + HOLD_MS + 1)).toBeNull();
    expect(f.dropped.spikes).toBe(1);
  });

  it('does not let a run of huge moves confirm each other', () => {
    const f = new LookFilter();
    f.take(3, 0, 0);
    expect(
      feed(
        f,
        Array.from({ length: 15 }, () => [3000, 0] as [number, number]),
      ),
    ).toEqual([0, 0]);
    expect(f.dropped.spikes).toBe(15);
    expect(f.dropped.max).toBe(3000);
  });

  it('keeps a first move from rest up to SPIKE_SPEED over one dispatch interval', () => {
    const f = new LookFilter();
    const m = SPIKE_SPEED * GAP_MAX_MS;
    expect(f.take(m, 0, 1000)).toEqual([m, 0]);
    expect(f.take(0, -m, 5000)).toEqual([0, -m]);
  });

  it('keeps an abrupt start from rest when the next move carries on', () => {
    const f = new LookFilter();
    f.take(1, 0, 0);
    expect(f.take(1500, 0, 3000)).toBeNull();
    expect(f.take(1200, 0, 3016)).toEqual([2700, 0]);
    expect(f.dropped.kept).toBe(1);
  });

  it('drops every move just after the lock changes, and a move held across it', () => {
    const f = new LookFilter();
    for (let i = 0; i < 10; i++) f.take(100, 0, i * 6);
    expect(f.take(1500, 0, 60)).toBeNull();
    f.lockChanged(100);
    expect(f.take(2, 2, 110)).toBeNull();
    expect(f.take(2, 2, 100 + LOCK_SETTLE_MS + 1)).toEqual([2, 2]);
    expect(f.dropped.settle).toBe(1);
    expect(f.dropped.spikes).toBe(1);
  });

  it('times the largest spike from the last lock change', () => {
    const f = new LookFilter();
    f.lockChanged(1000);
    f.take(3, 0, 1100);
    f.take(2000, 0, 1106);
    expect(f.dropped.maxLock).toBe(106);
  });

  it('drops a non-finite move', () => {
    expect(new LookFilter().take(Number.NaN, 0, 0)).toBeNull();
  });
});

describe('LookFilter move log', () => {
  it('marks a held move confirmed or dropped once the next move decides it', () => {
    const f = new LookFilter();
    let t = 0;
    for (let i = 0; i < 10; i++) f.take(100, 0, (t += 6));
    f.take(1500, 0, (t += 6));
    expect(f.moves().at(-1)!.v).toBe('h');
    f.take(1400, 0, (t += 6));
    expect(
      f
        .moves()
        .slice(-2)
        .map((m) => m.v),
    ).toEqual(['c', 'k']);
    for (let i = 0; i < 40; i++) f.take(100, 0, (t += 6));
    f.take(-1500, 0, (t += 6));
    f.take(5, 0, (t += 6));
    expect(
      f
        .moves()
        .slice(-2)
        .map((m) => m.v),
    ).toEqual(['x', 'k']);
    f.lockChanged(t);
    f.take(1, 1, t + 1);
    expect(f.moves().at(-1)!.v).toBe('l');
    expect(f.lockChanges).toBe(1);
  });
});

describe('LookFilter and Firefox warp junk', () => {
  /** Serhan's window: 1411x1626 CSS px outer at devicePixelRatio 0.8, so the warp distance is 353 by 406. */
  const serhan = () => {
    const f = new LookFilter();
    f.setWindow(1411, 1626, 0.8);
    return f;
  };
  /** A 1 ms Firefox stream of `n` moves of (dx, dy), so the filter learns the dispatch interval. */
  const stream = (f: LookFilter, n: number, dx: number, dy: number, t: number) => {
    for (let i = 0; i < n; i++) f.take(dx, dy, ++t);
    return t;
  };

  it('drops a 300-count junk move 10 ms after the move before it', () => {
    // The leak: 300 counts over a 10 ms gap is 30 per ms, under SPIKE_SPEED, so
    // it was kept: 20 degrees in one event at sensitivity 1.
    for (const f of [new LookFilter(), serhan()]) {
      let t = stream(f, 40, 5, 0, 0);
      f.take(1, 0, (t += 10));
      expect(f.take(300, 4, (t += 10))).toBeNull();
      expect(f.take(1, 0, (t += 10))).toEqual([1, 0]);
    }
  });

  it('drops a quarter-window junk move inside a fast 1 ms stream', () => {
    // At 60 per ms, a 350-count junk is under SPIKE_RATIO times the recent speed.
    const f = serhan();
    let t = stream(f, 300, 60, 0, 0);
    // A fresh offset, so the residual cannot match: plain drop.
    expect(f.take(-350, 10, ++t)).toBeNull();
    expect(f.moves().at(-1)!.v).toBe('w');
    expect(f.take(60, 0, ++t)).toEqual([60, 0]);
  });

  it('turns by the hand motion folded into a junk move: the offset at the warp plus a residual', () => {
    const f = serhan();
    let t = stream(f, 40, 5, 0, 0);
    // Rest, then from the centre (a warp just took the cursor there) 30 moves of 12: 360 > 353, a warp.
    f.lockChanged((t += 1000));
    t += 200;
    t = stream(f, 30, 12, 0, t);
    // The stale move reports the offset at the warp (360) plus the next 12.
    expect(f.take(372, 0, ++t)).toEqual([12, 0]);
    expect(f.moves().at(-1)!.v).toBe('r');
    expect(f.dropped.spikes).toBe(1);
  });

  it('does not confirm a held junk move with the next real one', () => {
    // At 25 per ms with 2 ms gaps, 350 over 2 ms is 175 per ms: under 8 times
    // the recent speed once, and held; the next real move went the same way.
    const f = serhan();
    let t = 0;
    for (let i = 0; i < 300; i++) f.take(25, 0, (t += 1));
    for (let i = 0; i < 20; i++) f.take(50, 0, (t += 2));
    expect(f.take(350, 0, (t += 2))).toBeNull();
    expect(f.take(50, 0, (t += 2))).toEqual([50, 0]);
    expect(f.dropped.kept).toBe(0);
  });

  it('keeps a Chrome-coalesced 400-count move over 16 ms with the window known', () => {
    const f = serhan();
    let t = 0;
    for (let i = 0; i < 40; i++) f.take(3, 0, (t += 16));
    expect(f.take(400, 0, (t += 16))).toEqual([400, 0]);
    expect(f.take(420, 0, (t += 16))).toEqual([420, 0]);
    expect(f.dropped.spikes).toBe(0);
  });

  it('keeps a hard Firefox 1 ms flick ramped to 200 counts per ms with the window known', () => {
    const f = serhan();
    let t = stream(f, 40, 5, 0, 0);
    for (let i = 0; i < 120; i++) {
      const dx = Math.round(200 * Math.sin((Math.PI * i) / 120) ** 2) + 1;
      expect(f.take(dx, 0, (t += 1))).not.toBeNull();
    }
    expect(f.dropped.spikes).toBe(0);
  });
});
