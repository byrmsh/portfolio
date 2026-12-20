// Numbers that describe a rendered sound, so a synthesis recipe can be tuned
// against measured targets by value rather than by ear. The definitions match
// the measuring script used for the targets (docs/arena-research-client.md,
// section 9, "Measured targets"):
//
// - envelope: RMS over 5 ms windows every 1 ms;
// - duration: first to last envelope window within 30 dB of the loudest one;
// - attack: from that first window to the loudest one;
// - decay20: from the loudest window to the last one within 20 dB of it;
// - peak: the largest absolute sample, in dBFS;
// - centroid: the power-weighted mean frequency (|X|² weights) of the
//   Hann-windowed 2048-point spectra averaged over the event, 20 Hz to 16 kHz;
// - dominant: the strongest spectral peak in that averaged spectrum.

export interface SoundMetrics {
  duration: number;
  attack: number;
  decay20: number;
  peakDb: number;
  centroid: number;
  dominant: number;
}

const WIN_S = 0.005;
const HOP_S = 0.001;
const FFT_N = 2048;

export const toDb = (v: number): number => 20 * Math.log10(Math.max(v, 1e-12));

/** RMS envelope over 5 ms windows every 1 ms. */
export function envelope(x: Float32Array, sampleRate: number): Float64Array {
  const w = Math.round(WIN_S * sampleRate);
  const h = Math.round(HOP_S * sampleRate);
  const n = Math.max(1, Math.floor((x.length - w) / h) + 1);
  const sq = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sq[i + 1] = sq[i] + x[i] * x[i];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = i * h;
    const b = Math.min(a + w, x.length);
    out[i] = Math.sqrt(Math.max(0, (sq[b] - sq[a]) / w));
  }
  return out;
}

/** In-place iterative radix-2 FFT; `re` and `im` have a power-of-two length. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Magnitude spectrum averaged over Hann frames with 75 % overlap. */
export function averageSpectrum(seg: Float32Array, n = FFT_N): Float64Array {
  const padded =
    seg.length >= n
      ? seg
      : (() => {
          const p = new Float32Array(n);
          p.set(seg);
          return p;
        })();
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const mag = new Float64Array(n / 2 + 1);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let frames = 0;
  for (let s = 0; s + n <= padded.length; s += n / 4) {
    for (let i = 0; i < n; i++) {
      re[i] = padded[s + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= n / 2; k++) mag[k] += Math.hypot(re[k], im[k]);
    frames++;
  }
  for (let k = 0; k <= n / 2; k++) mag[k] /= frames;
  return mag;
}

export function measure(x: Float32Array, sampleRate: number): SoundMetrics {
  const env = envelope(x, sampleRate);
  let pk = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[pk]) pk = i;
  const pdb = toDb(env[pk]);
  let t0 = pk;
  let t1 = pk;
  let d20 = pk;
  for (let i = 0; i < env.length; i++) {
    const d = toDb(env[i]);
    if (d >= pdb - 30) {
      if (i < t0) t0 = i;
      if (i > t1) t1 = i;
    }
    if (i >= pk && d >= pdb - 20) d20 = i;
  }
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));

  const a = Math.round(t0 * HOP_S * sampleRate);
  const b = Math.min(x.length, Math.round((t1 * HOP_S + WIN_S) * sampleRate));
  const mag = averageSpectrum(x.subarray(a, b));
  const binHz = sampleRate / FFT_N;
  let num = 0;
  let den = 0;
  let best = -1;
  for (let k = 0; k < mag.length; k++) {
    const f = k * binHz;
    if (f < 20 || f > 16000) continue;
    const p = mag[k] * mag[k];
    num += f * p;
    den += p;
    if (best < 0 || mag[k] > mag[best]) best = k;
  }
  let dominant = best * binHz;
  if (best > 0 && best < mag.length - 1) {
    const [l, c, r] = [mag[best - 1], mag[best], mag[best + 1]];
    const q = l - 2 * c + r;
    if (q !== 0) dominant = (best + (0.5 * (l - r)) / q) * binHz;
  }
  return {
    duration: (t1 - t0) * HOP_S,
    attack: (pk - t0) * HOP_S,
    decay20: (d20 - pk) * HOP_S,
    peakDb: toDb(peak),
    centroid: den > 0 ? num / den : 0,
    dominant,
  };
}

/** Relative error of `ours` against `target`, as a fraction (0.1 is 10 %). */
export const relErr = (ours: number, target: number): number =>
  Math.abs(ours - target) / Math.max(1e-9, Math.abs(target));

/**
 * The strongest amplitude-modulation rate between 3 and 60 Hz: the peak of
 * the spectrum of the RMS envelope (mean removed, Hann window). Use on a
 * steady stretch of a loop.
 */
export function amRate(x: Float32Array, sampleRate: number): number {
  const e = envelope(x, sampleRate);
  let n = 1;
  while (n * 2 <= e.length) n *= 2;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += e[i];
  mean /= n;
  for (let i = 0; i < n; i++)
    re[i] = (e[i] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  const binHz = 1 / (n * HOP_S);
  let best = -1;
  let bestMag = 0;
  for (let k = 1; k < n / 2; k++) {
    const f = k * binHz;
    if (f < 3 || f > 60) continue;
    const m = Math.hypot(re[k], im[k]);
    if (m > bestMag) {
      bestMag = m;
      best = k;
    }
  }
  return best * binHz;
}

/** Band edges in Hz for `bandShares`, matching the reference measurements. */
export const BAND_EDGES = [20, 200, 500, 1000, 2000, 4000, 8000, 16000] as const;

/** Share of the event's power in each band of BAND_EDGES, in percent. */
export function bandShares(x: Float32Array, sampleRate: number): number[] {
  const env = envelope(x, sampleRate);
  let pk = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[pk]) pk = i;
  const floor = toDb(env[pk]) - 30;
  let t0 = pk;
  let t1 = pk;
  for (let i = 0; i < env.length; i++) {
    if (toDb(env[i]) >= floor) {
      t0 = Math.min(t0, i);
      t1 = Math.max(t1, i);
    }
  }
  const a = Math.round(t0 * HOP_S * sampleRate);
  const b = Math.min(x.length, Math.round((t1 * HOP_S + WIN_S) * sampleRate));
  const mag = averageSpectrum(x.subarray(a, b));
  const binHz = sampleRate / FFT_N;
  const out = new Array<number>(BAND_EDGES.length - 1).fill(0);
  let total = 0;
  for (let k = 0; k < mag.length; k++) {
    const f = k * binHz;
    if (f < 20 || f > 16000) continue;
    const p = mag[k] * mag[k];
    total += p;
    for (let j = 0; j < out.length; j++)
      if (f >= BAND_EDGES[j] && f < BAND_EDGES[j + 1]) out[j] += p;
  }
  return out.map((p) => (total > 0 ? (p / total) * 100 : 0));
}
