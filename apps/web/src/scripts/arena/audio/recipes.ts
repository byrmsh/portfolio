// The one-shot recipes. Each builds a node graph into `v.out` starting at
// `v.t`; the bake renders it once per variant with OfflineAudioContext.
// Shapes and numbers follow the measured targets in ./targets.ts.

import {
  amp,
  chain,
  dbToGain,
  env,
  filt,
  noise,
  osc,
  partials,
  shaper,
  span,
  tremolo,
  type Voice,
} from './synth';

export interface Recipe {
  /** Render length in seconds (a little past the sound's end). */
  len: number;
  variants: number;
  /** Mix level applied at play time; the baked buffer is peak-normalised. */
  level: number;
  build(v: Voice): void;
}

/** One room convolver per output: every variant in a bake shares it, which keeps the render cheap. */
const rooms = new WeakMap<AudioNode, ConvolverNode>();

/** Sends a node through the shared room tail at `wet`, plus dry. */
function withRoom(v: Voice, node: AudioNode, wet: number): void {
  node.connect(v.out);
  let c = rooms.get(v.out);
  if (!c) {
    c = v.ac.createConvolver();
    c.buffer = v.sh.room;
    c.connect(v.out);
    rooms.set(v.out, c);
  }
  node.connect(amp(v, wet)).connect(c);
}

const swing: Recipe = {
  len: 0.42,
  variants: 4,
  level: 0.5,
  build(v) {
    const k = span(v.r, 0.94, 1.06);
    const e = () =>
      env(v, [
        [0, 0],
        [0.06, 0.25],
        [0.2, 1],
        [0.24, 0.6],
        [0.335, 0.02],
        [0.36, 0],
      ]);
    // The low band that falls through the swing.
    const lo = filt(v, 'bandpass', 600 * k, 3.2);
    lo.frequency.setValueAtTime(600 * k, v.t);
    lo.frequency.exponentialRampToValueAtTime(165 * k, v.t + 0.22);
    chain(noise(v, v.sh.pink, 0, 0.37), lo, amp(v, 3.2), e(), v.out);
    // The air band around 1.2 kHz.
    chain(
      noise(v, v.sh.white, 0, 0.37),
      filt(v, 'bandpass', 1230 * k, 2.5),
      amp(v, 1.4),
      e(),
      v.out,
    );
    chain(noise(v, v.sh.white, 0, 0.37), filt(v, 'bandpass', 780 * k, 2), amp(v, 0.6), e(), v.out);
  },
};

const hitFlesh: Recipe = {
  len: 0.36,
  variants: 4,
  level: 0.8,
  build(v) {
    const f0 = span(v.r, 57, 61);
    // Contact click.
    chain(
      noise(v, v.sh.white, 0, 0.03),
      filt(v, 'bandpass', span(v.r, 1550, 1650), 1),
      env(v, [
        [0, 0],
        [0.002, 2.5],
        [0.022, 0],
      ]),
      v.out,
    );
    // The thump, held, then let go.
    const th = osc(v, 'triangle', f0 * 1.15, 0, 0.3);
    th.frequency.exponentialRampToValueAtTime(f0, v.t + 0.06);
    chain(
      th,
      filt(v, 'lowpass', 220),
      env(v, [
        [0, 0],
        [0.006, 1],
        [0.13, 0.85],
        [0.17, 0.05],
        [0.24, 0],
      ]),
      v.out,
    );
    // Wet tail with a falling formant.
    const bp = filt(v, 'bandpass', span(v.r, 3350, 3450), 2);
    bp.frequency.setValueAtTime(bp.frequency.value, v.t + 0.12);
    bp.frequency.exponentialRampToValueAtTime(1500, v.t + 0.3);
    chain(
      noise(v, v.sh.white, 0.12, 0.33),
      bp,
      env(v, [
        [0.12, 0],
        [0.16, 1.35],
        [0.3, 0.16],
        [0.32, 0],
      ]),
      v.out,
    );
  },
};

const clangMetal: Recipe = {
  len: 0.85,
  variants: 3,
  level: 0.55,
  build(v) {
    const f = span(v.r, 1070, 1145);
    const ring = env(
      v,
      [
        [0, 0.0001],
        [0.035, 1],
        [0.8, dbToGain(-46)],
      ],
      true,
    );
    // A pair 25 Hz apart gives the measured beat; upper partials decay faster.
    partials(
      v,
      [
        [f, 0.55],
        [f + 25, 0.45],
      ],
      0,
      0.82,
      ring,
    );
    const upper = env(
      v,
      [
        [0, 0.0001],
        [0.03, 1],
        [0.4, 0.0001],
      ],
      true,
    );
    partials(
      v,
      [
        [f * 1.371, 0.3],
        [f * 2.77, 0.25],
        [f * 0.44, 0.1],
      ],
      0,
      0.45,
      upper,
    );
    upper.connect(v.out);
    // The knock under the ring.
    chain(
      osc(v, 'sine', 176, 0, 0.2),
      env(v, [
        [0, 0],
        [0.004, 0.3],
        [0.12, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.white, 0, 0.02),
      filt(v, 'highpass', 4000),
      env(v, [
        [0, 0],
        [0.001, 0.25],
        [0.01, 0],
      ]),
      v.out,
    );
    withRoom(v, ring, 0.15);
  },
};

const thudWorld: Recipe = {
  len: 0.3,
  variants: 4,
  level: 0.7,
  build(v) {
    const s = osc(v, 'sine', 140, 0, 0.2);
    s.frequency.exponentialRampToValueAtTime(80, v.t + 0.06);
    chain(
      s,
      env(v, [
        [0, 0],
        [0.003, 1],
        [0.15, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.pink, 0, 0.25),
      filt(v, 'lowpass', span(v.r, 950, 1050)),
      env(v, [
        [0, 0],
        [0.003, 3],
        [0.24, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.white, 0, 0.04),
      filt(v, 'bandpass', 2000, 1.5),
      env(v, [
        [0, 0],
        [0.002, 13],
        [0.04, 0],
      ]),
      v.out,
    );
  },
};

/**
 * The gauss shot, measured: a 27 ms crack around 3 kHz, then a buzz on a
 * 58.7 Hz harmonic series with broadband noise and hiss for 0.4 s, a 662 and
 * 715 Hz ring with hiss bursts to 0.9 s, and the buzz's low tail to 1.4 s.
 * `heavy` adds the charged shot's falling boom under it.
 */
function gaussShot(v: Voice, heavy: boolean): void {
  const k = span(v.r, 0.98, 1.02);
  // The crack.
  chain(
    noise(v, v.sh.white, 0, 0.045),
    filt(v, 'bandpass', 3100 * k, 1.3),
    filt(v, 'highpass', 1600),
    env(v, [
      [0, 0],
      [0.002, 1.6],
      [0.026, 1.1],
      [0.04, 0],
    ]),
    v.out,
  );
  // The buzz: a sawtooth's harmonic series on 58.7 Hz, alive to the end.
  const buzz = env(v, [
    [0.02, 0],
    [0.034, 1],
    [0.4, 0.8],
    [0.46, 0.4],
    [0.9, 0.24],
    [1.0, 0.2],
    [1.25, 0.08],
    [1.38, 0.035],
    [1.42, 0],
  ]);
  chain(
    osc(v, 'sawtooth', 58.7 * k, 0.02, 1.43),
    filt(v, 'lowpass', 600, 0.9),
    amp(v, 0.45),
    buzz,
    v.out,
  );
  // Broadband body and the hiss above 4 kHz.
  chain(
    noise(v, v.sh.pink, 0.02, 0.92),
    filt(v, 'bandpass', 750 * k, 0.5),
    amp(v, 1.9),
    env(v, [
      [0.02, 0],
      [0.034, 1],
      [0.4, 0.75],
      [0.46, 0.28],
      [0.85, 0.14],
      [0.92, 0],
    ]),
    v.out,
  );
  chain(
    noise(v, v.sh.white, 0.02, 0.9),
    filt(v, 'highpass', 4500),
    filt(v, 'lowpass', 9000),
    amp(v, 0.3),
    env(v, [
      [0.02, 0],
      [0.04, 1],
      [0.44, 0.6],
      [0.5, 0.15],
      [0.6, 0.8],
      [0.72, 0.12],
      [0.88, 0],
    ]),
    v.out,
  );
  // The ring that takes over at 0.45 s, throbbing at 4.5 Hz.
  const ring = env(v, [
    [0.42, 0],
    [0.46, 0.5],
    [0.8, 0.22],
    [0.95, 0],
  ]);
  partials(
    v,
    [
      [662 * k, 0.55],
      [715 * k, 0.3],
      [1324 * k, 0.06],
    ],
    0.42,
    0.96,
    ring,
  );
  chain(ring, tremolo(v, 4.5, 0.5, 0.42, 0.96), v.out);
  if (heavy) {
    // The charged shot's boom: a sine falling from 120 to 38 Hz through a soft clipper.
    const s = osc(v, 'sine', 120, 0, 0.75);
    s.frequency.exponentialRampToValueAtTime(38, v.t + 0.4);
    chain(
      s,
      shaper(v, 2),
      env(v, [
        [0, 0],
        [0.004, 0.7],
        [0.18, 0.45],
        [0.7, 0],
      ]),
      v.out,
    );
    withRoom(v, buzz, 0.25);
  }
}

const gaussFire: Recipe = {
  len: 1.5,
  variants: 3,
  level: 0.55,
  build(v) {
    gaussShot(v, false);
  },
};

const gaussCharged: Recipe = {
  len: 1.5,
  variants: 2,
  level: 0.8,
  build(v) {
    gaussShot(v, true);
  },
};

/**
 * An electric arc, measured from the overcharge shock: a buzz whose pitch
 * jumps between `lo` and `hi` every few tens of milliseconds, under crackle
 * bursts near 6 kHz, flat for its length and cut off at the end.
 */
function arc(v: Voice, len: number, lo: number, hi: number): void {
  const e = env(v, [
    [0, 0],
    [0.006, 0.7],
    [0.07, 1],
    [len * 0.6, 0.8],
    [len - 0.05, 0.7],
    [len, 0],
  ]);
  e.connect(v.out);
  const buzz = osc(v, 'sawtooth', span(v.r, lo, hi), 0, len + 0.01);
  for (let t = 0.03; t < len; t += span(v.r, 0.025, 0.055))
    buzz.frequency.setValueAtTime(span(v.r, lo, hi), v.t + t);
  chain(buzz, filt(v, 'highpass', 250), filt(v, 'lowpass', 2400, 0.8), amp(v, 1), e);
  chain(noise(v, v.sh.crackle, 0, len + 0.01), filt(v, 'bandpass', 5500, 1.4), amp(v, 0.5), e);
  chain(noise(v, v.sh.white, 0, len + 0.01), filt(v, 'bandpass', 5500, 1.4), amp(v, 0.6), e);
  chain(noise(v, v.sh.white, 0, len + 0.01), filt(v, 'bandpass', 1800, 0.8), amp(v, 0.3), e);
}

const gaussOvercharge: Recipe = {
  len: 0.9,
  variants: 3,
  level: 0.7,
  build(v) {
    arc(v, 0.84, 350, 650);
  },
};

/** A short arc where a beam glances off a wall. */
const gaussZing: Recipe = {
  len: 0.3,
  variants: 3,
  level: 0.35,
  build(v) {
    arc(v, 0.25, 500, 900);
  },
};

const pickupHealth: Recipe = {
  len: 0.85,
  variants: 2,
  level: 0.45,
  build(v) {
    // The tone, flat for 0.3 s with a touch of its third harmonic.
    const tone = env(v, [
      [0, 0],
      [0.01, 1],
      [0.29, 1],
      [0.32, 0],
    ]);
    tone.connect(v.out);
    partials(
      v,
      [
        [604, 0.7],
        [1812, 0.012],
      ],
      0,
      0.33,
      tone,
    );
    // A quiet hiss in the gap, then the bright burst.
    chain(
      noise(v, v.sh.white, 0.32, 0.56),
      filt(v, 'bandpass', 2600, 1.2),
      env(v, [
        [0.32, 0],
        [0.34, 0.1],
        [0.54, 0.06],
        [0.56, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.white, 0.55, 0.78),
      filt(v, 'bandpass', 6100, 2.2),
      env(v, [
        [0.55, 0],
        [0.565, 1.6],
        [0.75, 1.35],
        [0.77, 0],
      ]),
      v.out,
    );
  },
};

const pickupArmour: Recipe = {
  len: 0.65,
  variants: 2,
  level: 0.5,
  build(v) {
    const cluster: [number, number][] = [
      [691, 0.3],
      [762, 0.34],
      [803, 0.3],
      [850, 0.34],
    ];
    const blip = (t0: number, dur: number, k: number) => {
      const e = env(v, [
        [t0, 0],
        [t0 + 0.004, 1],
        [t0 + dur, 0.35],
        [t0 + dur + 0.02, 0.12],
        [0.56, 0.03],
        [0.58, 0],
      ]);
      e.connect(v.out);
      partials(
        v,
        cluster.map(([f, g]) => [f * k, g]),
        t0,
        0.6,
        e,
      );
      partials(
        v,
        cluster.map(([f, g]) => [f * k * 2.02, g * 0.8]),
        t0,
        0.6,
        e,
      );
      chain(
        noise(v, v.sh.white, t0, t0 + dur + 0.04),
        filt(v, 'bandpass', 2800, 1.6),
        env(v, [
          [t0, 0],
          [t0 + 0.003, 2.6],
          [t0 + dur + 0.04, 0],
        ]),
        v.out,
      );
    };
    blip(0, 0.05, 1);
    blip(0.12, 0.09, 1.12);
  },
};

// The power battery: a rising 180 to 720 Hz charge sweep under three blips
// of the battery's cluster, each a step higher, ending on a bright ring.
const pickupPower: Recipe = {
  len: 1.0,
  variants: 1,
  level: 0.5,
  build(v) {
    const sweep = osc(v, 'triangle', 180, 0, 0.62);
    sweep.frequency.exponentialRampToValueAtTime(720, v.t + 0.55);
    chain(
      sweep,
      env(v, [
        [0, 0],
        [0.04, 0.5],
        [0.5, 0.4],
        [0.6, 0],
      ]),
      v.out,
    );
    const cluster: [number, number][] = [
      [691, 0.3],
      [762, 0.34],
      [850, 0.34],
    ];
    const blip = (t0: number, k: number, tail: number) => {
      const e = env(v, [
        [t0, 0],
        [t0 + 0.004, 1],
        [t0 + 0.07, 0.35],
        [t0 + tail, 0],
      ]);
      e.connect(v.out);
      partials(
        v,
        cluster.flatMap(
          ([f, g]) =>
            [
              [f * k, g],
              [f * k * 2.02, g * 0.6],
            ] as [number, number][],
        ),
        t0,
        t0 + tail,
        e,
      );
    };
    blip(0.1, 1, 0.12);
    blip(0.25, 1.26, 0.12);
    blip(0.4, 1.5, 0.5);
  },
};

const spawn: Recipe = {
  len: 1.08,
  variants: 1,
  level: 0.45,
  build(v) {
    const f = 111;
    const bp = filt(v, 'bandpass', 773, 5);
    bp.frequency.setValueAtTime(773, v.t);
    bp.frequency.setValueAtTime(445, v.t + 0.25);
    const e = env(v, [
      [0, 0],
      [0.025, 1],
      [0.24, 0.9],
      [0.27, 0.75],
      [0.85, 0.9],
      [0.99, 0],
    ]);
    const trem = tremolo(v, 3.2, 0.3, 0, 1.0);
    const saw = osc(v, 'sawtooth', f, 0, 1.0);
    chain(saw, bp, amp(v, 2.4), e, trem, v.out);
    chain(saw, filt(v, 'highpass', 2000), amp(v, 0.45), e);
    const hum = env(v, [
      [0.24, 0],
      [0.3, 0.1],
      [0.9, 0.09],
      [0.99, 0],
    ]);
    hum.connect(v.out);
    partials(
      v,
      [
        [f, 1],
        [f * 3, 0.35],
      ],
      0.24,
      1.0,
      hum,
    );
  },
};

const step: Recipe = {
  len: 0.22,
  variants: 4,
  level: 0.35,
  build(v) {
    const k = span(v.r, 0.95, 1.05);
    chain(
      noise(v, v.sh.white, 0, 0.012),
      filt(v, 'bandpass', 3500 * k, 1.4),
      env(v, [
        [0, 0],
        [0.001, 4],
        [0.008, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.pink, 0, 0.18),
      filt(v, 'highpass', 70),
      filt(v, 'lowpass', 1500 * k, 0.8),
      env(
        v,
        [
          [0, 0.0001],
          [0.004, 4],
          [0.15, 0.2],
          [0.17, 0.0001],
        ],
        true,
      ),
      v.out,
    );
    chain(
      noise(v, v.sh.white, 0, 0.1),
      filt(v, 'highpass', 4500),
      filt(v, 'lowpass', 9000),
      env(v, [
        [0, 0],
        [0.003, 0.8],
        [0.05, 0.3],
        [0.11, 0],
      ]),
      v.out,
    );
    const s = osc(v, 'sine', 95 * k, 0, 0.1);
    s.frequency.exponentialRampToValueAtTime(70 * k, v.t + 0.06);
    chain(
      s,
      env(v, [
        [0, 0],
        [0.004, 0.4],
        [0.09, 0],
      ]),
      v.out,
    );
  },
};

const stepGrass: Recipe = {
  len: 0.2,
  variants: 4,
  level: 0.18,
  build(v) {
    const k = span(v.r, 0.9, 1.1);
    chain(
      noise(v, v.sh.pink, 0, 0.17),
      filt(v, 'highpass', 1200 * k),
      filt(v, 'lowpass', 3000),
      env(v, [
        [0, 0],
        [0.012, 1],
        [0.16, 0],
      ]),
      v.out,
    );
    chain(
      osc(v, 'sine', 80, 0, 0.06),
      env(v, [
        [0, 0],
        [0.006, 0.2],
        [0.05, 0],
      ]),
      v.out,
    );
  },
};

/** A voiced grunt: a buzzing source through vowel formants. */
function grunt(v: Voice, f0: number, len: number, formants: [number, number, number][]): void {
  const src = osc(v, 'sawtooth', f0 * 1.06, 0, len + 0.02);
  src.frequency.linearRampToValueAtTime(f0, v.t + 0.12);
  src.frequency.linearRampToValueAtTime(f0 * 0.78, v.t + len);
  // Vocal jitter: a 10 Hz wobble of a few hertz.
  const jit = osc(v, 'triangle', 10, 0, len + 0.02);
  jit.connect(amp(v, 4)).connect(src.frequency);
  const e = env(v, [
    [0, 0],
    [0.13, 1],
    [len * 0.6, 0.7],
    [len, 0],
  ]);
  const hp = filt(v, 'highpass', 220);
  src.connect(hp);
  for (const [f, q, g] of formants) chain(hp, filt(v, 'bandpass', f, q), amp(v, g), e);
  e.connect(v.out);
  // Breath under the voice.
  chain(
    noise(v, v.sh.pink, 0, len),
    filt(v, 'bandpass', 1400, 1),
    env(v, [
      [0, 0],
      [0.05, 0.06],
      [len, 0],
    ]),
    v.out,
  );
}

const pain: Recipe = {
  len: 0.7,
  variants: 4,
  level: 0.5,
  build(v) {
    const s = span(v.r, 0.9, 1.1);
    grunt(v, span(v.r, 140, 165), 0.6, [
      [310 * s, 4, 0.9],
      [650 * s, 6, 2.4],
      [1100 * s, 8, 2.6],
      [2500 * s, 8, 1.9],
    ]);
  },
};

const painHeavy: Recipe = {
  len: 0.9,
  variants: 3,
  level: 0.55,
  build(v) {
    const s = span(v.r, 0.92, 1.08);
    grunt(v, span(v.r, 115, 135), 0.8, [
      [290 * s, 4, 1],
      [520 * s, 6, 2],
      [880 * s, 8, 1.3],
      [2300 * s, 8, 1.8],
    ]);
  },
};

const lowHealth: Recipe = {
  len: 0.36,
  variants: 1,
  level: 0.3,
  build(v) {
    for (const t0 of [0, 0.23]) {
      const e = env(v, [
        [t0, 0],
        [t0 + 0.004, 1],
        [t0 + 0.086, 1],
        [t0 + 0.09, 0],
      ]);
      e.connect(v.out);
      partials(
        v,
        [
          [1050, 0.6],
          [2100, 0.03],
        ],
        t0,
        t0 + 0.1,
        e,
      );
    }
  },
};

const flatline: Recipe = {
  len: 6.45,
  variants: 1,
  level: 0.32,
  build(v) {
    // Beeps measured at 0, 0.778, 1.460 and 1.925 s, then the 4 s tone that
    // fades by 12 dB and stops dead. The pitch never moves.
    const beeps: [number, number][] = [
      [0, 0.531],
      [0.778, 0.434],
      [1.46, 0.217],
      [1.925, 0.217],
    ];
    const g = v.ac.createGain();
    const p = g.gain;
    p.setValueAtTime(0, v.t);
    for (const [t0, d] of beeps) {
      p.setValueAtTime(0, v.t + t0);
      p.linearRampToValueAtTime(1, v.t + t0 + 0.004);
      p.setValueAtTime(1, v.t + t0 + d - 0.004);
      p.linearRampToValueAtTime(0, v.t + t0 + d);
    }
    p.setValueAtTime(0, v.t + 2.39);
    p.linearRampToValueAtTime(1, v.t + 2.394);
    p.exponentialRampToValueAtTime(dbToGain(-12), v.t + 6.37);
    p.linearRampToValueAtTime(0, v.t + 6.376);
    g.connect(v.out);
    partials(
      v,
      [
        [1020, 0.55],
        [2040, 0.14],
        [3060, 0.41],
        [4080, 0.13],
      ],
      0,
      6.4,
      g,
    );
  },
};

const killConfirm: Recipe = {
  len: 0.2,
  variants: 1,
  level: 0.35,
  build(v) {
    const e = env(
      v,
      [
        [0, 0.0001],
        [0.002, 1],
        [0.135, dbToGain(-32)],
        [0.14, 0],
      ],
      true,
    );
    e.connect(v.out);
    partials(
      v,
      [
        [1300, 0.7],
        [2600, 0.08],
      ],
      0,
      0.16,
      e,
    );
  },
};

const land: Recipe = {
  len: 0.2,
  variants: 3,
  level: 0.5,
  build(v) {
    const s = osc(v, 'sine', span(v.r, 100, 115), 0, 0.15);
    s.frequency.exponentialRampToValueAtTime(60, v.t + 0.08);
    chain(
      s,
      env(v, [
        [0, 0],
        [0.003, 0.5],
        [0.12, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.pink, 0, 0.15),
      filt(v, 'highpass', 70),
      filt(v, 'lowpass', 1000),
      env(v, [
        [0, 0],
        [0.003, 3.8],
        [0.14, 0],
      ]),
      v.out,
    );
  },
};

/** The long jump module firing: a pneumatic hiss under a rising, then falling, air band. */
const longJump: Recipe = {
  len: 0.5,
  variants: 2,
  level: 0.55,
  build(v) {
    const k = span(v.r, 0.95, 1.05);
    const band = filt(v, 'bandpass', 380 * k, 1.6);
    band.frequency.setValueAtTime(380 * k, v.t);
    band.frequency.exponentialRampToValueAtTime(1500 * k, v.t + 0.12);
    band.frequency.exponentialRampToValueAtTime(420 * k, v.t + 0.42);
    chain(
      noise(v, v.sh.pink, 0, 0.45),
      band,
      amp(v, 3),
      env(v, [
        [0, 0],
        [0.03, 1],
        [0.14, 0.75],
        [0.42, 0],
      ]),
      v.out,
    );
    // The release: a short bright hiss at take-off.
    chain(
      noise(v, v.sh.white, 0, 0.1),
      filt(v, 'highpass', 2600),
      env(v, [
        [0, 0],
        [0.004, 0.6],
        [0.08, 0],
      ]),
      v.out,
    );
  },
};

/** The pin pulled: a bright snap as the ring frees, then the pin sliding clear. */
const bombPin: Recipe = {
  len: 0.16,
  variants: 3,
  level: 0.4,
  build(v) {
    const k = span(v.r, 0.95, 1.05);
    for (const [t0, g] of [
      [0, 1],
      [span(v.r, 0.05, 0.065), 0.45],
    ] as const) {
      chain(
        noise(v, v.sh.white, t0, t0 + 0.02),
        filt(v, 'bandpass', 3600 * k, 1.4),
        env(v, [
          [t0, 0],
          [t0 + 0.001, 2.2 * g],
          [t0 + 0.012, 0],
        ]),
        v.out,
      );
      const ring = env(
        v,
        [
          [t0, 0.0001],
          [t0 + 0.001, 0.5 * g],
          [t0 + 0.07, 0.0001],
        ],
        true,
      );
      ring.connect(v.out);
      partials(
        v,
        [
          [2870 * k, 0.6],
          [4410 * k, 0.35],
          [6150 * k, 0.15],
        ],
        t0,
        t0 + 0.08,
        ring,
      );
    }
  },
};

/** The throw: a short air band swelling and falling past the ear. */
const bombThrow: Recipe = {
  len: 0.3,
  variants: 3,
  level: 0.38,
  build(v) {
    const k = span(v.r, 0.92, 1.08);
    const band = filt(v, 'bandpass', 500 * k, 2.2);
    band.frequency.setValueAtTime(500 * k, v.t);
    band.frequency.exponentialRampToValueAtTime(1400 * k, v.t + 0.1);
    band.frequency.exponentialRampToValueAtTime(420 * k, v.t + 0.26);
    chain(
      noise(v, v.sh.pink, 0, 0.28),
      band,
      amp(v, 3),
      env(v, [
        [0, 0],
        [0.09, 1],
        [0.14, 0.6],
        [0.27, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.white, 0, 0.28),
      filt(v, 'bandpass', 2200 * k, 2),
      amp(v, 0.5),
      env(v, [
        [0, 0],
        [0.08, 1],
        [0.2, 0],
      ]),
      v.out,
    );
  },
};

/** A bomb hitting the ground: a hollow metal tick over a dull knock, short because it repeats. */
const bombBounce: Recipe = {
  len: 0.16,
  variants: 4,
  level: 0.42,
  build(v) {
    const k = span(v.r, 0.9, 1.12);
    chain(
      noise(v, v.sh.white, 0, 0.015),
      filt(v, 'bandpass', 2400 * k, 1.2),
      env(v, [
        [0, 0],
        [0.0008, 1.6],
        [0.008, 0],
      ]),
      v.out,
    );
    // The can's ring: inharmonic partials, the higher ones dying first.
    const ring = env(
      v,
      [
        [0, 0.0001],
        [0.001, 0.7],
        [0.12, 0.0001],
      ],
      true,
    );
    ring.connect(v.out);
    partials(
      v,
      [
        [1720 * k, 0.5],
        [2930 * k, 0.4],
        [4610 * k, 0.22],
      ],
      0,
      0.13,
      ring,
    );
    const knock = osc(v, 'sine', 210 * k, 0, 0.06);
    knock.frequency.exponentialRampToValueAtTime(120 * k, v.t + 0.04);
    chain(
      knock,
      env(v, [
        [0, 0],
        [0.002, 0.6],
        [0.05, 0],
      ]),
      v.out,
    );
  },
};

/**
 * The frag going off: a hard crack, a saturated low boom that drops from
 * 70 to 32 Hz over a second, a mid roar of noise, and a crackling debris
 * tail of falling bits out to about 1.8 s.
 */
const grenadeExplode: Recipe = {
  len: 2.1,
  variants: 2,
  level: 1,
  build(v) {
    const k = span(v.r, 0.93, 1.07);
    // The crack: a few milliseconds of full-band noise.
    chain(
      noise(v, v.sh.white, 0, 0.04),
      filt(v, 'lowpass', 7000),
      env(v, [
        [0, 0],
        [0.001, 3],
        [0.025, 0.4],
        [0.04, 0],
      ]),
      v.out,
    );
    // The boom: a falling sine and low noise, driven into the clipper.
    const drive = shaper(v, 3);
    drive.connect(v.out);
    const boom = osc(v, 'sine', 70 * k, 0, 1.3);
    boom.frequency.exponentialRampToValueAtTime(32 * k, v.t + 1.1);
    chain(
      boom,
      env(
        v,
        [
          [0, 0.0001],
          [0.006, 1.4],
          [0.25, 0.6],
          [1.25, 0.0001],
        ],
        true,
      ),
      drive,
    );
    const lowNoise = filt(v, 'lowpass', 900 * k);
    lowNoise.frequency.setValueAtTime(900 * k, v.t);
    lowNoise.frequency.exponentialRampToValueAtTime(160, v.t + 1.2);
    chain(
      noise(v, v.sh.pink, 0, 1.4),
      lowNoise,
      env(
        v,
        [
          [0, 0.0001],
          [0.004, 3.2],
          [0.3, 1],
          [1.4, 0.0001],
        ],
        true,
      ),
      drive,
    );
    // The roar: mid noise that rolls off fast.
    const roar = chain(
      noise(v, v.sh.white, 0, 0.8),
      filt(v, 'bandpass', 1300 * k, 0.8),
      env(
        v,
        [
          [0, 0.0001],
          [0.005, 1.1],
          [0.7, 0.0001],
        ],
        true,
      ),
    );
    withRoom(v, roar, 0.7);
    // The debris: crackle through a bright band, rising then fading as bits land.
    const bits = chain(
      noise(v, v.sh.crackle, 0.12, 1.95),
      filt(v, 'bandpass', 2600 * k, 1.1),
      env(v, [
        [0.12, 0],
        [0.3, 0.55],
        [0.8, 0.35],
        [1.9, 0],
      ]),
    );
    withRoom(v, bits, 0.5);
  },
};

/** The smoke canister venting: a steady bright hiss with a little flutter, about 3 s. */
const smokeHiss: Recipe = {
  len: 3.1,
  variants: 1,
  level: 0.3,
  build(v) {
    const flutter = tremolo(v, 9, 0.25, 0, 3.05, 'triangle');
    flutter.connect(v.out);
    const e = () =>
      env(v, [
        [0, 0],
        [0.06, 1],
        [0.3, 0.85],
        [2.4, 0.75],
        [3.05, 0],
      ]);
    chain(noise(v, v.sh.white, 0, 3.05), filt(v, 'highpass', 1800), amp(v, 0.7), e(), flutter);
    chain(noise(v, v.sh.white, 0, 3.05), filt(v, 'bandpass', 4200, 1.2), amp(v, 1.2), e(), flutter);
    chain(noise(v, v.sh.pink, 0, 3.05), filt(v, 'bandpass', 700, 1.5), amp(v, 0.6), e(), flutter);
  },
};

/** The flash going off: a sharp dry crack with a short pop under it. */
const flashBang: Recipe = {
  len: 0.6,
  variants: 2,
  level: 0.95,
  build(v) {
    const crack = chain(
      noise(v, v.sh.white, 0, 0.12),
      filt(v, 'highpass', 900),
      shaper(v, 4),
      env(
        v,
        [
          [0, 0.0001],
          [0.0008, 2.5],
          [0.11, 0.0001],
        ],
        true,
      ),
    );
    withRoom(v, crack, 0.6);
    const pop = osc(v, 'sine', span(v.r, 140, 160), 0, 0.1);
    pop.frequency.exponentialRampToValueAtTime(60, v.t + 0.08);
    chain(
      pop,
      env(v, [
        [0, 0],
        [0.002, 1.2],
        [0.09, 0],
      ]),
      v.out,
    );
  },
};

/** The ringing in a flashed player's ears: a high tone with a slow beat, fading over 3 s. */
const flashRing: Recipe = {
  len: 3.1,
  variants: 1,
  level: 0.22,
  build(v) {
    const e = env(
      v,
      [
        [0, 0.0001],
        [0.08, 1],
        [0.6, 0.7],
        [3.05, 0.0001],
      ],
      true,
    );
    e.connect(v.out);
    partials(
      v,
      [
        [3520, 0.6],
        [3526, 0.4],
        [7040, 0.05],
      ],
      0,
      3.05,
      e,
    );
  },
};

/**
 * One shotgun blast at `t0`, measured from the single shot: a 5 ms attack
 * into a low-mid body (most power from 200 to 700 Hz, peaks near 270 and
 * 630 Hz) loud for 0.18 s, a bright 1.5 kHz flash in its first 0.15 s, then a
 * 12 dB lower plateau that swells once near 0.38 s and dies by 0.56 s.
 * `tail` stretches the plateau and its fade.
 */
function blast(v: Voice, t0: number, gain: number, tail: number): void {
  const k = span(v.r, 0.96, 1.04);
  const at = (t: number) => t0 + t;
  const end = at(0.62 * tail);
  // The crack: a hard broadband transient.
  chain(
    noise(v, v.sh.white, at(0), at(0.05)),
    filt(v, 'bandpass', 1500 * k, 0.6),
    shaper(v, 3),
    env(v, [
      [at(0), 0],
      [at(0.001), 1.1 * gain],
      [at(0.012), 0.5 * gain],
      [at(0.045), 0],
    ]),
    v.out,
  );
  // The boom: a sine falling from 140 to 48 Hz, clipped for punch.
  const s = osc(v, 'sine', 140 * k, at(0), at(0.3));
  s.frequency.exponentialRampToValueAtTime(48 * k, at(0.14));
  chain(
    s,
    shaper(v, 2.5),
    env(v, [
      [at(0), 0],
      [at(0.003), 0.3 * gain],
      [at(0.09), 0.15 * gain],
      [at(0.28), 0],
    ]),
    v.out,
  );
  // The body: pink noise in the low mids, with a plateau and one swell.
  const body = env(v, [
    [at(0), 0],
    [at(0.005), gain],
    [at(0.1), 0.75 * gain],
    [at(0.18), 0.42 * gain],
    [at(0.22), 0.26 * gain],
    [at(0.33 * tail), 0.24 * gain],
    [at(0.38 * tail), 0.36 * gain],
    [at(0.44 * tail), 0.18 * gain],
    [end - 0.07, 0.05 * gain],
    [end, 0],
  ]);
  body.connect(v.out);
  chain(noise(v, v.sh.pink, at(0), end), filt(v, 'bandpass', 290 * k, 1.1), amp(v, 3), body);
  chain(noise(v, v.sh.pink, at(0), end), filt(v, 'bandpass', 630 * k, 1.6), amp(v, 3.2), body);
  chain(
    noise(v, v.sh.pink, at(0), end),
    filt(v, 'highpass', 900),
    filt(v, 'lowpass', 3500),
    amp(v, 0.6),
    body,
  );
  // The flash: the bright part of the first 0.15 s.
  chain(
    noise(v, v.sh.white, at(0.02), at(0.2)),
    filt(v, 'bandpass', 1500 * k, 0.9),
    env(v, [
      [at(0.02), 0],
      [at(0.06), 0.55 * gain],
      [at(0.15), 0.35 * gain],
      [at(0.19), 0],
    ]),
    v.out,
  );
  withRoom(v, body, 0.12);
}

const shotgunFire: Recipe = {
  len: 0.7,
  variants: 3,
  level: 0.7,
  build(v) {
    blast(v, 0, 1, 1);
  },
};

/**
 * Both barrels, measured (inferred) from the double shot: the first blast,
 * a second 0.15 s behind it a little quieter, and a longer tail to 0.9 s.
 */
const shotgunDouble: Recipe = {
  len: 1.05,
  variants: 2,
  level: 0.85,
  build(v) {
    blast(v, 0, 1, 1.25);
    blast(v, 0.15, 0.7, 1.35);
  },
};

/** One mechanical click at `t0`: a noise burst at `f` over a short thunk at `thunk` Hz. */
function click(v: Voice, t0: number, f: number, q: number, thunk: number, gain: number): void {
  chain(
    noise(v, v.sh.white, t0, t0 + 0.04),
    filt(v, 'bandpass', f, q),
    env(v, [
      [t0, 0],
      [t0 + 0.001, gain],
      [t0 + 0.01, 0.35 * gain],
      [t0 + 0.035, 0],
    ]),
    v.out,
  );
  chain(
    osc(v, 'triangle', thunk, t0, t0 + 0.05),
    env(v, [
      [t0, 0],
      [t0 + 0.002, 0.15 * gain],
      [t0 + 0.04, 0],
    ]),
    v.out,
  );
}

/**
 * The pump, measured: the slide back (a 2.4 kHz clack over a 375 Hz thunk,
 * and a 1.57 kHz click 0.1 s on), then the slide home 0.3 s in (a broad
 * 4.4 kHz clack and a 773 Hz ring that dies by 0.46 s).
 */
const shotgunPump: Recipe = {
  len: 0.55,
  variants: 3,
  level: 0.5,
  build(v) {
    const k = span(v.r, 0.96, 1.04);
    click(v, 0, 2400 * k, 1.2, 375 * k, 1);
    click(v, 0.1, 1570 * k, 3, 280 * k, 0.8);
    click(v, 0.3, 4400 * k, 1.4, 330 * k, 0.75);
    const ring = env(v, [
      [0.3, 0],
      [0.305, 1],
      [0.36, 0.5],
      [0.46, 0],
    ]);
    ring.connect(v.out);
    partials(
      v,
      [
        [773 * k, 0.1],
        [1570 * k, 0.06],
      ],
      0.3,
      0.47,
      ring,
    );
  },
};

/** The gauss gun's dry fire (design): one dry 3.2 kHz click over a 420 Hz thunk, no ring. */
const gaussEmpty: Recipe = {
  len: 0.08,
  variants: 2,
  level: 0.45,
  build(v) {
    const k = span(v.r, 0.97, 1.03);
    click(v, 0, 3200 * k, 2, 420 * k, 1);
  },
};

export const RECIPES = {
  swing,
  hitFlesh,
  clangMetal,
  thudWorld,
  gaussFire,
  gaussCharged,
  gaussOvercharge,
  gaussZing,
  gaussEmpty,
  shotgunFire,
  shotgunDouble,
  shotgunPump,
  pickupHealth,
  pickupArmour,
  pickupPower,
  spawn,
  step,
  stepGrass,
  pain,
  painHeavy,
  lowHealth,
  flatline,
  killConfirm,
  land,
  longJump,
  bombPin,
  bombThrow,
  bombBounce,
  grenadeExplode,
  smokeHiss,
  flashBang,
  flashRing,
} satisfies Record<string, Recipe>;

export type SfxName = keyof typeof RECIPES;
export const SFX_NAMES = Object.keys(RECIPES) as SfxName[];
