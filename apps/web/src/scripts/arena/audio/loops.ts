// Live loops: the gauss gun's spin-up and the two chargers. They stay live
// synthesis (not baked) so the spin-up's pitch can follow the charge. The same
// builders render offline for the dev page's report.

import { amp, osc, type Shared, type Voice } from './synth';

export type LoopName = 'gaussSpin' | 'chargeHealth' | 'chargeArmour';

export interface Loop {
  /** Output node; fade it in and out with its gain. */
  out: GainNode;
  /** Scales every oscillator's pitch (1 is the measured pitch). */
  setPitch(k: number, at: number): void;
  stop(at: number): void;
}

const FOREVER = 1e6;

/**
 * The spin-up's pitch scale for a charge as a share of a full one, after HL1
 * multiplayer (HLSDK dlls/gauss.cpp SecondaryAttack): the press plays the loop
 * at pitch 110 and nothing changes it during the 0.5 s spin-up, then each frame
 * sets 100 + 100 per second charged, so it steps to 1.50 when the spin-up ends
 * (a third of a full charge) and climbs to 2.50 at full charge, where it stays.
 */
export function spinPitch(share: number): number {
  const s = Math.min(1, Math.max(0, share));
  return s < 1 / 3 ? 1.1 : 1.5 + 1.5 * (s - 1 / 3);
}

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
  /**
   * Amplitude modulation whose LFO is stopped with the loop; with `pitched`
   * its rate follows setPitch too, as a resampled loop's pulse would.
   */
  const tremolo = (rate: number, depth: number, pitched = false) => {
    const g = ac.createGain();
    g.gain.value = 1 - depth / 2;
    const lfo = osc(v, 'sine', rate, 0, until - t);
    if (pitched) oscs.push([lfo, rate]);
    else stops.push(lfo);
    lfo.connect(amp(v, depth / 2)).connect(g.gain);
    return g;
  };

  if (name === 'gaussSpin') {
    // Measured at full charge (pitch 2.5): 1160 Hz pulsing at 18.2 Hz, with
    // weaker partials near 674, 510, 258 and 205 Hz. Built here at pitch 1.
    const trem = tremolo(7.3, 0.75, true);
    trem.connect(out);
    tone('sine', 464, 0.8, trem);
    tone('sine', 270, 0.3, trem);
    tone('sine', 204, 0.3, trem);
    tone('sine', 103, 0.35, trem);
    tone('sine', 928, 0.05, trem);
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
