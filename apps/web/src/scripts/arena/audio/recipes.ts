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

const grab: Recipe = {
  len: 1.0,
  variants: 3,
  level: 0.6,
  build(v) {
    const f = span(v.r, 120, 130);
    const body = env(v, [
      [0, 0],
      [0.22, 1],
      [0.86, 0.85],
      [0.93, 0],
    ]);
    const trem = tremolo(v, 4.4, 0.2, 0, 0.95);
    chain(body, trem, v.out);
    chain(osc(v, 'sawtooth', f, 0, 0.95), filt(v, 'lowpass', 260, 0.9), body);
    partials(
      v,
      [
        [f / 2, 0.2],
        [f * 1.41, 0.08],
      ],
      0,
      0.95,
      body,
    );
    // The opening hiss, then the crackle riding on top.
    chain(
      noise(v, v.sh.white, 0, 0.08),
      filt(v, 'highpass', 4000),
      env(v, [
        [0, 0],
        [0.005, 0.16],
        [0.07, 0],
      ]),
      v.out,
    );
    chain(
      noise(v, v.sh.crackle, 0.02, 0.93),
      filt(v, 'highpass', 5000),
      env(v, [
        [0.02, 0],
        [0.1, 0.3],
        [0.88, 0.26],
        [0.93, 0],
      ]),
      v.out,
    );
  },
};

const drop: Recipe = {
  len: 0.95,
  variants: 3,
  level: 0.6,
  build(v) {
    const k = span(v.r, 0.96, 1.04);
    // Hiss lead-in.
    chain(
      noise(v, v.sh.white, 0, 0.3),
      filt(v, 'highpass', 3500),
      filt(v, 'lowpass', 9000),
      env(v, [
        [0, 0],
        [0.02, 0.43],
        [0.24, 0.6],
        [0.3, 0],
      ]),
      v.out,
    );
    // The tonal middle.
    const mid = env(v, [
      [0.2, 0],
      [0.26, 1],
      [0.5, 0.6],
      [0.6, 0],
    ]);
    mid.connect(v.out);
    partials(
      v,
      [
        [557 * k, 0.4],
        [240 * k, 0.38],
        [158 * k, 0.25],
        [70 * k, 0.3],
      ],
      0.2,
      0.62,
      mid,
    );
    // Crackle tail.
    chain(
      noise(v, v.sh.white, 0.5, 0.88),
      filt(v, 'highpass', 3000),
      filt(v, 'lowpass', 9000),
      env(v, [
        [0.5, 0],
        [0.55, 0.7],
        [0.8, 0.52],
        [0.86, 0],
      ]),
      tremolo(v, 17, 0.8, 0.5, 0.88, 'square'),
      v.out,
    );
  },
};

const punt: Recipe = {
  len: 1.8,
  variants: 3,
  level: 1,
  build(v) {
    const f = span(v.r, 66, 76);
    // The crack: driven noise and two bright partials for 120 ms.
    const crack = env(v, [
      [0, 0],
      [0.002, 1],
      [0.16, 0.05],
      [0.18, 0],
    ]);
    chain(
      noise(v, v.sh.white, 0, 0.19),
      filt(v, 'bandpass', 1500, 0.7),
      amp(v, 2),
      shaper(v, 3),
      crack,
    );
    partials(
      v,
      [
        [586, 0.25],
        [820, 0.2],
      ],
      0,
      0.15,
      crack,
    );
    // The body: held, fluttering, then a long decay.
    const body = env(v, [
      [0, 0],
      [0.04, 0.6],
      [0.18, 1],
      [0.6, 0.85],
      [1.0, 0.22],
      [1.45, 0.02],
      [1.55, 0],
    ]);
    const flutter = tremolo(v, span(v.r, 20, 36), 0.28, 0, 1.6);
    chain(osc(v, 'sawtooth', f, 0, 1.6), filt(v, 'lowpass', 1500, 1), body);
    partials(
      v,
      [
        [f, 0.3],
        [f / 2, 0.2],
      ],
      0,
      1.6,
      body,
    );
    chain(body, flutter);
    withRoom(v, flutter, 0.3);
    withRoom(v, crack, 0.3);
    // Electric hiss tail.
    chain(
      noise(v, v.sh.crackle, 0.8, 1.55),
      filt(v, 'highpass', 2200),
      env(v, [
        [0.8, 0],
        [0.95, 0.42],
        [1.4, 0.35],
        [1.55, 0],
      ]),
      v.out,
    );
  },
};

const dry: Recipe = {
  len: 0.22,
  variants: 4,
  level: 0.35,
  build(v) {
    const k = span(v.r, 0.97, 1.03);
    const e = env(v, [
      [0, 0],
      [0.026, 1],
      [0.05, 0.6],
      [0.14, 0.1],
      [0.16, 0],
    ]);
    e.connect(v.out);
    partials(
      v,
      [
        [375 * k, 0.75],
        [117 * k, 0.5],
        [586 * k, 0.05],
        [1055 * k, 0.04],
      ],
      0,
      0.17,
      e,
    );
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

export const RECIPES = {
  swing,
  hitFlesh,
  clangMetal,
  thudWorld,
  grab,
  drop,
  punt,
  dry,
  pickupHealth,
  pickupArmour,
  spawn,
  step,
  stepGrass,
  pain,
  painHeavy,
  lowHealth,
  flatline,
  killConfirm,
  land,
} satisfies Record<string, Recipe>;

export type SfxName = keyof typeof RECIPES;
export const SFX_NAMES = Object.keys(RECIPES) as SfxName[];
