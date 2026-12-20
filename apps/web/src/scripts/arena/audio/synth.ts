// Small WebAudio building blocks shared by the baked recipes and the live
// loops. Everything is generated from code: oscillators, seeded noise and
// filters. No recorded audio is loaded anywhere in the arena.

export type Rand = () => number;

/** Seeded PRNG (mulberry32), so a variant renders the same every time. */
export function rng(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A string hashed to a seed. */
export function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface Shared {
  white: AudioBuffer;
  pink: AudioBuffer;
  /** White noise switched on and off at random 12 to 25 Hz: the electric crackle. */
  crackle: AudioBuffer;
  /** A 0.35 s decaying-noise room tail for impacts. */
  room: AudioBuffer;
}

const sharedBySr = new Map<number, Shared>();

/**
 * The shared noise buffers for a sample rate. AudioBuffers are not tied to a
 * context, so one set serves every offline and live context at that rate.
 */
export function makeShared(ac: BaseAudioContext): Shared {
  const sr = ac.sampleRate;
  const cached = sharedBySr.get(sr);
  if (cached) return cached;
  const r = rng(7);
  const white = ac.createBuffer(1, sr, sr);
  const w = white.getChannelData(0);
  for (let i = 0; i < w.length; i++) w[i] = r() * 2 - 1;

  // Pink noise by Paul Kellet's economy filter (−3 dB per octave).
  const pink = ac.createBuffer(1, sr, sr);
  const p = pink.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < p.length; i++) {
    const x = r() * 2 - 1;
    b0 = 0.99765 * b0 + x * 0.099046;
    b1 = 0.963 * b1 + x * 0.2965164;
    b2 = 0.57 * b2 + x * 1.0526913;
    p[i] = (b0 + b1 + b2 + x * 0.1848) * 0.2;
  }

  const crackle = ac.createBuffer(1, sr, sr);
  const c = crackle.getChannelData(0);
  let on = true;
  let next = 0;
  for (let i = 0; i < c.length; i++) {
    if (i >= next) {
      on = r() < 0.55;
      next = i + Math.round(sr / (12 + r() * 13));
    }
    c[i] = on ? (r() * 2 - 1) * (0.6 + 0.4 * r()) : 0;
  }

  const roomLen = Math.round(0.35 * sr);
  const room = ac.createBuffer(1, roomLen, sr);
  const d = room.getChannelData(0);
  for (let i = 0; i < roomLen; i++) d[i] = (r() * 2 - 1) * Math.exp((-i / sr) * 14) * 0.5;
  const out = { white, pink, crackle, room };
  sharedBySr.set(sr, out);
  return out;
}

/** One recipe's drawing context: where to build, when, and the variant's randomness. */
export interface Voice {
  ac: BaseAudioContext;
  out: AudioNode;
  t: number;
  r: Rand;
  sh: Shared;
}

/** r() mapped to [a, b]. */
export const span = (r: Rand, a: number, b: number): number => a + (b - a) * r();

/**
 * A gain node with an envelope given as [time, value] points relative to the
 * voice start, joined by linear ramps; `exp: true` uses exponential ramps
 * (values are floored at 1e-4 for that).
 */
export function env(v: Voice, points: [number, number][], exp = false): GainNode {
  const g = v.ac.createGain();
  const p = g.gain;
  p.setValueAtTime(exp ? Math.max(points[0][1], 1e-4) : points[0][1], v.t + points[0][0]);
  for (let i = 1; i < points.length; i++) {
    const [t, val] = points[i];
    if (exp) p.exponentialRampToValueAtTime(Math.max(val, 1e-4), v.t + t);
    else p.linearRampToValueAtTime(val, v.t + t);
  }
  return g;
}

export function osc(
  v: Voice,
  type: OscillatorType,
  freq: number,
  t0: number,
  t1: number,
): OscillatorNode {
  const o = v.ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, v.t + t0);
  o.start(v.t + t0);
  o.stop(v.t + t1);
  return o;
}

/** A noise source playing from a random offset of a shared buffer. */
export function noise(
  v: Voice,
  buf: AudioBuffer,
  t0: number,
  t1: number,
  loop = true,
): AudioBufferSourceNode {
  const s = v.ac.createBufferSource();
  s.buffer = buf;
  s.loop = loop;
  s.start(v.t + t0, v.r() * buf.duration * 0.5);
  s.stop(v.t + t1);
  return s;
}

export function filt(v: Voice, type: BiquadFilterType, freq: number, q = 0.707): BiquadFilterNode {
  const f = v.ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

/** Connects a chain of nodes left to right and returns the last. */
export function chain(...nodes: AudioNode[]): AudioNode {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return nodes[nodes.length - 1];
}

/** A tanh soft clipper. */
export function shaper(v: Voice, drive: number): WaveShaperNode {
  const w = v.ac.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  w.curve = curve;
  return w;
}

/** A gain stage with a fixed value. */
export function amp(v: Voice, value: number): GainNode {
  const g = v.ac.createGain();
  g.gain.value = value;
  return g;
}

/**
 * Amplitude modulation: returns a gain node whose gain swings
 * `1 − depth/2 ± depth/2` at `rate` Hz (sine LFO), running from t0 to t1.
 */
export function tremolo(
  v: Voice,
  rate: number,
  depth: number,
  t0: number,
  t1: number,
  type: OscillatorType = 'sine',
): GainNode {
  const g = v.ac.createGain();
  g.gain.value = 1 - depth / 2;
  const lfo = osc(v, type, rate, t0, t1);
  const d = amp(v, depth / 2);
  lfo.connect(d).connect(g.gain);
  return g;
}

/** A bank of sine partials [freq, gain] summed into `dest`. */
export function partials(
  v: Voice,
  list: [number, number][],
  t0: number,
  t1: number,
  dest: AudioNode,
): void {
  for (const [f, gain] of list) osc(v, 'sine', f, t0, t1).connect(amp(v, gain)).connect(dest);
}

export const dbToGain = (db: number): number => 10 ** (db / 20);
