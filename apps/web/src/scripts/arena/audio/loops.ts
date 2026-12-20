// Live loops: the grabber's idle hum and hold throb, and the two chargers.
// They stay live synthesis (not baked) so the hold pitch can follow the
// carried mass. The same builders render offline for the dev page's report.

import { amp, chain, filt, noise, osc, type Shared, type Voice } from './synth';

export type LoopName = 'idle' | 'hold' | 'chargeHealth' | 'chargeArmour';

export interface Loop {
  /** Output node; fade it in and out with its gain. */
  out: GainNode;
  /** Scales every oscillator's pitch (1 is the measured pitch). */
  setPitch(k: number, at: number): void;
  stop(at: number): void;
}

const FOREVER = 1e6;

/** Pitch scale for a carried prop: lighter props hum higher (mass in kg). */
export const holdPitch = (kg: number): number =>
  1 + 0.15 * (1 - Math.min(80, Math.max(0, kg)) / 80);

export function buildLoop(
  ac: BaseAudioContext,
  sh: Shared,
  name: LoopName,
  t: number,
  until = FOREVER,
): Loop {
  const out = ac.createGain();
  out.gain.value = 0;
  const v: Voice = { ac, out, t, r: Math.random, sh };
  const oscs: [OscillatorNode, number][] = [];
  const tone = (type: OscillatorType, f: number, gain: number, dest: AudioNode) => {
    const o = osc(v, type, f, 0, until - t);
    oscs.push([o, f]);
    o.connect(amp(v, gain)).connect(dest);
    return o;
  };
  const stops: AudioScheduledSourceNode[] = [];
  /** Amplitude modulation whose LFO is stopped with the loop. */
  const tremolo = (rate: number, depth: number) => {
    const g = ac.createGain();
    g.gain.value = 1 - depth / 2;
    const lfo = osc(v, 'sine', rate, 0, until - t);
    stops.push(lfo);
    lfo.connect(amp(v, depth / 2)).connect(g.gain);
    return g;
  };

  if (name === 'idle') {
    const trem = tremolo(5.2, 0.55);
    trem.connect(out);
    tone('sine', 111, 0.8, trem);
    tone('sine', 357, 0.13, trem);
    tone('sine', 222, 0.04, trem);
  } else if (name === 'hold') {
    const trem = tremolo(12.3, 0.85);
    trem.connect(out);
    tone('sine', 123, 0.8, trem);
    tone('sine', 223, 0.1, trem);
    tone('sine', 270, 0.06, trem);
    tone('sine', 369, 0.045, trem);
    const n = noise(v, sh.crackle, 0, until - t);
    stops.push(n);
    chain(n, filt(v, 'bandpass', 3000, 2), amp(v, 0.006), out);
  } else if (name === 'chargeHealth') {
    const trem = tremolo(4.9, 0.3);
    trem.connect(out);
    tone('sine', 275, 0.8, trem);
    tone('sine', 550, 0.16, trem);
    tone('sine', 182, 0.25, trem);
    tone('sine', 2414, 0.01, trem);
  } else {
    const trem = tremolo(7.4, 0.15);
    trem.connect(out);
    tone('sine', 480, 0.75, trem);
    tone('sine', 609, 0.26, trem);
    tone('sine', 293, 0.3, trem);
    tone('sine', 64, 0.3, trem);
    tone('sine', 996, 0.14, trem);
  }

  return {
    out,
    setPitch(k, at) {
      for (const [o, f] of oscs) o.frequency.setTargetAtTime(f * k, at, 0.03);
    },
    stop(at) {
      for (const [o] of oscs) o.stop(at);
      for (const s of stops) s.stop(at);
    },
  };
}
