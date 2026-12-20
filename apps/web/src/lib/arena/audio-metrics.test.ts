import { describe, expect, it } from 'vitest';
import { amRate, envelope, fft, measure, relErr } from './audio-metrics';

const SR = 48000;

function tone(
  f: number,
  seconds: number,
  amp: number,
  env: (t: number) => number = () => 1,
): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < x.length; i++)
    x[i] = amp * env(i / SR) * Math.sin((2 * Math.PI * f * i) / SR);
  return x;
}

describe('audio metrics', () => {
  it('transforms a sine into one bin', () => {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
    fft(re, im);
    expect(Math.hypot(re[5], im[5])).toBeCloseTo(n / 2, 6);
    expect(Math.hypot(re[6], im[6])).toBeCloseTo(0, 6);
  });

  it('reads the envelope of a constant sine as its RMS', () => {
    const e = envelope(tone(1000, 0.1, 1), SR);
    expect(e[20]).toBeCloseTo(Math.SQRT1_2, 2);
  });

  it('measures a sine burst: duration, peak, centroid and pitch', () => {
    const x = new Float32Array(SR);
    x.set(tone(1020, 0.5, 0.5), 4800);
    const m = measure(x, SR);
    expect(Math.abs(m.duration - 0.5)).toBeLessThan(0.006);
    expect(m.peakDb).toBeCloseTo(-6.02, 1);
    expect(relErr(m.centroid, 1020)).toBeLessThan(0.02);
    expect(Math.abs(m.dominant - 1020)).toBeLessThan(5);
  });

  it('measures attack and the decay to -20 dB of an exponential hit', () => {
    // 10 ms linear rise, then exp decay with a 100 ms time constant:
    // -20 dB is reached after 100 ms * ln(10) = 230 ms.
    const x = tone(440, 1.2, 0.8, (t) => (t < 0.01 ? t / 0.01 : Math.exp(-(t - 0.01) / 0.1)));
    const m = measure(x, SR);
    expect(m.attack).toBeGreaterThan(0.004);
    expect(m.attack).toBeLessThan(0.016);
    expect(m.decay20).toBeCloseTo(0.23, 1);
    expect(m.duration).toBeGreaterThan(0.33);
    expect(m.duration).toBeLessThan(0.37);
  });

  it('weights the centroid by power', () => {
    const x = tone(200, 0.4, 0.5);
    const y = tone(2000, 0.4, 0.05);
    for (let i = 0; i < x.length; i++) x[i] += y[i];
    // Powers 0.25 and 0.0025: (200 * 0.25 + 2000 * 0.0025) / 0.2525 ≈ 218 Hz.
    expect(measure(x, SR).centroid).toBeCloseTo(218, -1);
  });

  it('finds the tremolo rate of a modulated tone', () => {
    const x = tone(123, 4, 0.5, (t) => 1 - 0.4 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 12.3 * t)));
    expect(amRate(x, SR)).toBeCloseTo(12.3, 0);
  });
});
