// Load-time bake: every one-shot recipe is rendered once per variant with
// OfflineAudioContext into plain AudioBuffers, which play back later as single
// buffer sources. One offline context per sound holds all its variants laid
// end to end, so a sound costs one render call.

import { RECIPES, SFX_NAMES, type SfxName } from './recipes';
import { dbToGain, makeShared, rng, seedOf } from './synth';

/**
 * Bake sample rate. 32 kHz keeps everything up to 16 kHz, the top of the
 * measured band, at two thirds of the cost of 48 kHz; playback resamples to
 * the context's rate.
 */
export const BAKE_SR = 32000;

/** Baked buffers are normalised to this peak; the mix level is applied at play time. */
export const BAKE_PEAK_DB = -2;
const GAP_S = 0.05;

export type Baked = Map<SfxName, AudioBuffer[]>;

/** Renders one sound's variants; resolves to one buffer per variant. */
export async function bakeOne(
  name: SfxName,
  sampleRate: number,
  make: (len: number) => OfflineAudioContext = (len) => new OfflineAudioContext(1, len, sampleRate),
): Promise<AudioBuffer[]> {
  const rec = RECIPES[name];
  const slot = rec.len + GAP_S;
  const ctx = make(Math.ceil(slot * rec.variants * sampleRate));
  const sh = makeShared(ctx);
  for (let i = 0; i < rec.variants; i++) {
    rec.build({ ac: ctx, out: ctx.destination, t: i * slot, r: rng(seedOf(name) + i * 977), sh });
  }
  const all = await ctx.startRendering();
  const data = all.getChannelData(0);
  const n = Math.round(rec.len * sampleRate);
  const target = dbToGain(BAKE_PEAK_DB);
  const out: AudioBuffer[] = [];
  for (let i = 0; i < rec.variants; i++) {
    const a = Math.round(i * slot * sampleRate);
    const seg = data.slice(a, a + n);
    let peak = 0;
    for (let j = 0; j < seg.length; j++) peak = Math.max(peak, Math.abs(seg[j]));
    if (peak > 0) {
      const k = target / peak;
      for (let j = 0; j < seg.length; j++) seg[j] *= k;
    }
    const buf = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate });
    buf.copyToChannel(seg, 0);
    out.push(buf);
  }
  return out;
}

/**
 * Yields to the event loop with a posted message, which unlike a nested
 * setTimeout(0) is not clamped to 4 ms.
 */
const yieldTask = (): Promise<void> =>
  new Promise((res) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      res();
    };
    ch.port2.postMessage(0);
  });

/** Main-thread work allowed between yields, so building the graphs never holds a frame for long. */
const SLICE_MS = 6;

export interface BakeTiming {
  /** Wall time from start to the last buffer. */
  wallMs: number;
  /** Main-thread time spent building graphs and copying buffers. */
  mainMs: number;
}

export async function bakeAll(
  sampleRate = BAKE_SR,
  names: readonly SfxName[] = SFX_NAMES,
): Promise<{ baked: Baked; timing: BakeTiming }> {
  const start = performance.now();
  let mainMs = 0;
  const baked: Baked = new Map();
  const jobs: Promise<void>[] = [];
  let sliceStart = performance.now();
  for (const name of names) {
    if (performance.now() - sliceStart > SLICE_MS) {
      await yieldTask();
      sliceStart = performance.now();
    }
    const t0 = performance.now();
    const job = bakeOne(name, sampleRate).then((bufs) => {
      baked.set(name, bufs);
    });
    mainMs += performance.now() - t0;
    jobs.push(job);
  }
  await Promise.all(jobs);
  const wallMs = performance.now() - start;
  performance.measure('arena-sfx-bake', { start, duration: wallMs });
  return { baked, timing: { wallMs, mainMs } };
}
