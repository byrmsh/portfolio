import { describe, expect, it } from 'vitest';
import { LookFilter } from './look';
import {
  CLIENT_BODY_MAX,
  encodeBatch,
  encodeMoves,
  FrameSampler,
  MOVES_MAX,
  TELEPORT_DEG,
  TELEPORT_GAP_MS,
  TELEPORT_PER_WINDOW,
  TeleportCapture,
  type TurnFrame,
  RECORDS_MAX,
  STACK_MAX,
  trimStack,
  viewDeltaDeg,
  type TelemetryRecord,
} from './telemetry';

const DEG = Math.PI / 180;

describe('FrameSampler', () => {
  it('is null before any played frame', () => {
    const s = new FrameSampler();
    s.frame(0, 0, 0, false);
    s.frame(16, 0, 0, false);
    expect(s.take()).toBeNull();
  });

  it('reports fps, percentiles, max and long frames, then resets', () => {
    const s = new FrameSampler();
    let t = 0;
    s.frame(t, 0, 0, true);
    // 98 frames of 10 ms, one of 60 ms, one of 120 ms.
    for (let i = 0; i < 98; i++) s.frame((t += 10), 0, 0, true);
    s.frame((t += 60), 0, 0, true);
    s.frame((t += 120), 0, 0, true);
    const w = s.take()!;
    expect(w.frames).toBe(100);
    expect(w.p50).toBe(10);
    expect(w.p95).toBe(10);
    expect(w.p99).toBe(120);
    expect(w.max).toBe(120);
    expect(w.long).toBe(2);
    expect(w.fps).toBeCloseTo((100 * 1000) / (980 + 60 + 120), 1);
    s.frame((t += 10), 0, 0, true);
    expect(s.take()!.frames).toBe(1);
  });

  it('records the largest view change per frame and big turns, yaw wrapped', () => {
    const s = new FrameSampler();
    s.frame(0, 179 * DEG, 0, true);
    s.frame(16, -179 * DEG, 0, true); // 2 degrees across the wrap
    s.frame(32, -149 * DEG, 0, true); // 30 degrees: a big turn
    s.frame(48, -149 * DEG, 5 * DEG, true);
    const w = s.take()!;
    expect(w.viewMaxDeg).toBe(30);
    expect(w.bigTurns).toBe(1);
  });

  it('starts over after a pause or a hidden tab, so the first frame back is no long frame', () => {
    const s = new FrameSampler();
    s.frame(0, 0, 0, true);
    s.frame(16, 0, 0, true);
    s.frame(5000, 0, 0, false);
    s.frame(5016, 1, 0, true);
    s.frame(5032, 1, 0, true);
    s.gap();
    s.frame(9000, 2, 0, true);
    s.frame(9016, 2, 0, true);
    const w = s.take()!;
    expect(w.frames).toBe(3);
    expect(w.max).toBe(16);
    expect(w.long).toBe(0);
    expect(w.viewMaxDeg).toBe(0);
  });
});

describe('helpers', () => {
  it('viewDeltaDeg wraps yaw and adds pitch', () => {
    expect(viewDeltaDeg(Math.PI - 0.01, 0, -Math.PI + 0.01, 0)).toBeCloseTo(0.02 / DEG, 6);
    expect(viewDeltaDeg(0, 0, 3 * DEG, 4 * DEG)).toBeCloseTo(5, 6);
  });

  it('trimStack drops the origin and caps the length', () => {
    expect(trimStack('at https://bayram.sh/_astro/a.js:1:2', 'https://bayram.sh')).toBe(
      'at /_astro/a.js:1:2',
    );
    expect(trimStack('x'.repeat(5000))!.length).toBe(STACK_MAX);
    expect(trimStack(undefined)).toBeUndefined();
  });

  it('encodeBatch caps the count and drops records until the body fits', () => {
    const small: TelemetryRecord[] = Array.from({ length: 60 }, (_, i) => ({
      t: 'gl',
      at: i,
      ev: 'lost',
    }));
    expect(JSON.parse(encodeBatch('abc', small)!).recs).toHaveLength(RECORDS_MAX);
    const big: TelemetryRecord[] = Array.from({ length: 10 }, (_, i) => ({
      t: 'err',
      at: i,
      msg: 'm',
      stack: 's'.repeat(STACK_MAX),
    }));
    const body = encodeBatch('abc', big)!;
    expect(body.length).toBeLessThanOrEqual(CLIENT_BODY_MAX);
    expect(JSON.parse(body).recs.length).toBe(7);
  });
});

describe('FrameSampler reset frames', () => {
  it('leaves a respawn view reset out of the turn stats', () => {
    const s = new FrameSampler();
    s.frame(0, 0, 0, true);
    s.frame(6, 150 * DEG, 0, true, true);
    s.frame(12, 151 * DEG, 0, true);
    const w = s.take()!;
    expect(w.frames).toBe(2);
    expect(w.viewMaxDeg).toBe(1);
    expect(w.bigTurns).toBe(0);
  });
});

describe('TeleportCapture', () => {
  const f = (now: number, yawDeg: number, o: Partial<TurnFrame> = {}): TurnFrame => ({
    now,
    yaw: yawDeg * DEG,
    pitch: 0,
    playing: true,
    reset: false,
    lockChanged: false,
    ...o,
  });

  it('captures a frame turning more than TELEPORT_DEG, with its length', () => {
    const c = new TeleportCapture();
    expect(c.frame(f(0, 0))).toBeNull();
    expect(c.frame(f(6, TELEPORT_DEG - 1))).toBeNull();
    const hit = c.frame(f(12, TELEPORT_DEG - 1 + 23))!;
    expect(hit.deg).toBeCloseTo(23);
    expect(hit.dt).toBe(6);
  });

  it('skips a respawn reset, a lock change, a paused or dead frame, and the first frame back', () => {
    const c = new TeleportCapture();
    c.frame(f(0, 0));
    expect(c.frame(f(6, 90, { reset: true }))).toBeNull();
    expect(c.frame(f(12, 180, { lockChanged: true }))).toBeNull();
    expect(c.frame(f(18, 0, { playing: false }))).toBeNull();
    expect(c.frame(f(24, 90))).toBeNull();
    expect(c.frame(f(30, 120))).not.toBeNull();
  });

  it('is rate-limited per TELEPORT_GAP_MS and per window', () => {
    const c = new TeleportCapture();
    let t = 0;
    let yaw = 0;
    c.frame(f(t, yaw));
    let n = 0;
    for (let i = 0; i < 2000; i++) if (c.frame(f((t += 6), (yaw += 30)))) n++;
    // 12 s of frames: one per second, and no more than the window allows.
    expect(n).toBe(Math.min(TELEPORT_PER_WINDOW, Math.ceil(12_000 / TELEPORT_GAP_MS)));
    c.window();
    t += TELEPORT_GAP_MS;
    expect(c.frame(f((t += 6), (yaw += 30)))).not.toBeNull();
  });
});

describe('encodeMoves', () => {
  it('lists the filter verdict of each move, oldest first', () => {
    const l = new LookFilter();
    l.take(3, 1, 0);
    l.take(4, -1, 1);
    l.take(9000, 0, 2);
    expect(encodeMoves(l.moves())).toBe('3,1,-1,k 4,-1,1,k 9000,0,1,s');
  });

  it('keeps the last 24 moves and stays within MOVES_MAX', () => {
    const l = new LookFilter();
    for (let i = 0; i < 40; i++) l.take(-12345, -12345, i * 12345.6);
    const s = encodeMoves(l.moves());
    expect(s.length).toBeLessThanOrEqual(MOVES_MAX);
    expect(s.split(' ').length).toBeGreaterThan(10);
    expect(l.moves()).toHaveLength(24);
  });
});
