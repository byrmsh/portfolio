// Dev-only sound bench (pages/arena-sounds.astro): bakes every recipe with
// OfflineAudioContext, measures each variant with the same definitions as the
// reference measurements, shows ours next to the targets, and exposes the
// result as window.__sfxReport() for the browser check. Buttons play the
// sounds through the real Sfx engine.

import {
  amRate,
  bandShares,
  measure,
  relErr,
  type SoundMetrics,
} from '../../../lib/arena/audio-metrics';
import { BAKE_SR, bakeAll } from './bake';
import { Sfx } from './index';
import { buildLoop, spinPitch, type LoopName } from './loops';
import { SFX_NAMES, type SfxName } from './recipes';
import { makeShared } from './synth';
import { LOOP_TARGETS, ONE_SHOT_TARGETS, type LoopTarget, type Target } from './targets';

const SR = BAKE_SR;
const LIMITS = { duration: 0.15, centroid: 0.2, peakDb: -1 };

export interface SoundRow {
  name: SfxName;
  target: Target;
  variants: SoundMetrics[];
  mean: SoundMetrics;
  worst: { duration: number; centroid: number; peakDb: number };
  /** Power share per band (BAND_EDGES) of the first variant, percent. */
  bands: number[];
  ok: boolean;
}

export interface LoopRow {
  name: LoopName;
  target: LoopTarget;
  centroid: number;
  dominant: number;
  am: number;
  ok: boolean;
}

export interface SfxReport {
  sampleRate: number;
  bakeWallMs: number;
  bakeMainMs: number;
  sounds: SoundRow[];
  loops: LoopRow[];
  ok: boolean;
}

const meanOf = (ms: SoundMetrics[]): SoundMetrics => {
  const keys = Object.keys(ms[0]) as (keyof SoundMetrics)[];
  return Object.fromEntries(
    keys.map((k) => [k, ms.reduce((s, m) => s + m[k], 0) / ms.length]),
  ) as unknown as SoundMetrics;
};

async function loopRow(name: LoopName): Promise<LoopRow> {
  const ctx = new OfflineAudioContext(1, 3 * SR, SR);
  const target: LoopTarget = LOOP_TARGETS[name];
  const l = buildLoop(ctx, makeShared(ctx), name, 0, 3);
  if (target.pitch) l.setPitch(target.pitch, 0);
  l.out.gain.value = 0.5;
  l.out.connect(ctx.destination);
  const buf = await ctx.startRendering();
  // Skip the first half second so the LFOs and the pitch glide are settled.
  const x = buf.getChannelData(0).subarray(SR / 2);
  const m = measure(x, SR);
  const am = amRate(x, SR);
  const ok =
    relErr(m.centroid, target.centroid) <= LIMITS.centroid &&
    relErr(m.dominant, target.dominant) <= 0.05 &&
    relErr(am, target.am) <= 0.1;
  return { name, target, centroid: m.centroid, dominant: m.dominant, am, ok };
}

export async function buildReport(): Promise<{
  report: SfxReport;
  buffers: Map<SfxName, AudioBuffer[]>;
}> {
  const { baked, timing } = await bakeAll();
  const sounds: SoundRow[] = SFX_NAMES.map((name) => {
    const target: Target = ONE_SHOT_TARGETS[name];
    const variants = (baked.get(name) ?? []).map((b) => measure(b.getChannelData(0), SR));
    const worst = {
      duration: Math.max(...variants.map((m) => relErr(m.duration, target.duration))),
      centroid: Math.max(...variants.map((m) => relErr(m.centroid, target.centroid))),
      peakDb: Math.max(...variants.map((m) => m.peakDb)),
    };
    const ok =
      worst.duration <= LIMITS.duration &&
      worst.centroid <= LIMITS.centroid &&
      worst.peakDb < LIMITS.peakDb;
    const first = baked.get(name)?.[0];
    const bands = first ? bandShares(first.getChannelData(0), SR) : [];
    return { name, target, variants, mean: meanOf(variants), worst, bands, ok };
  });
  const loops = await Promise.all((Object.keys(LOOP_TARGETS) as LoopName[]).map(loopRow));
  const report: SfxReport = {
    sampleRate: SR,
    bakeWallMs: timing.wallMs,
    bakeMainMs: timing.mainMs,
    sounds,
    loops,
    ok: sounds.every((s) => s.ok) && loops.every((l) => l.ok),
  };
  return { report, buffers: baked };
}

const pct = (e: number) => `${(e * 100).toFixed(1)} %`;
const hz = (f: number) => `${Math.round(f)} Hz`;
const s3 = (t: number) => `${t.toFixed(3)} s`;

function cell(tr: HTMLTableRowElement, text: string, cls = ''): void {
  const td = document.createElement('td');
  td.textContent = text;
  if (cls) td.className = cls;
  tr.append(td);
}

function render(root: HTMLElement, r: SfxReport, onPlay: (name: string) => void): void {
  root.replaceChildren();
  const h = document.createElement('p');
  h.dataset.sfxOk = String(r.ok);
  h.textContent = `Bake: ${r.bakeWallMs.toFixed(1)} ms wall, ${r.bakeMainMs.toFixed(1)} ms building graphs, at ${r.sampleRate} Hz. ${r.ok ? 'Every sound within limits.' : 'Some sounds are outside the limits.'}`;
  root.append(h);

  const t = document.createElement('table');
  t.innerHTML =
    '<thead><tr><th></th><th>sound</th><th>target from</th><th>duration ours / target</th><th>err (worst)</th><th>centroid ours / target</th><th>err (worst)</th><th>peak</th><th>attack</th><th>decay to −20 dB</th><th>dominant</th></tr></thead>';
  const tb = document.createElement('tbody');
  for (const s of r.sounds) {
    const tr = document.createElement('tr');
    tr.dataset.sound = s.name;
    tr.dataset.ok = String(s.ok);
    const td = document.createElement('td');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'play';
    b.addEventListener('click', () => onPlay(s.name));
    td.append(b);
    tr.append(td);
    cell(tr, s.name);
    cell(tr, s.target.source, s.target.source);
    cell(tr, `${s3(s.mean.duration)} / ${s3(s.target.duration)}`);
    cell(tr, pct(s.worst.duration), s.worst.duration <= LIMITS.duration ? 'pass' : 'fail');
    cell(tr, `${hz(s.mean.centroid)} / ${hz(s.target.centroid)}`);
    cell(tr, pct(s.worst.centroid), s.worst.centroid <= LIMITS.centroid ? 'pass' : 'fail');
    cell(tr, `${s.worst.peakDb.toFixed(1)} dBFS`, s.worst.peakDb < LIMITS.peakDb ? 'pass' : 'fail');
    cell(tr, s3(s.mean.attack));
    cell(tr, s3(s.mean.decay20));
    cell(
      tr,
      s.target.dominant ? `${hz(s.mean.dominant)} / ${hz(s.target.dominant)}` : hz(s.mean.dominant),
    );
    tb.append(tr);
  }
  t.append(tb);
  root.append(t);

  const lt = document.createElement('table');
  lt.innerHTML =
    '<thead><tr><th></th><th>loop</th><th>centroid ours / target</th><th>dominant ours / target</th><th>modulation ours / target</th></tr></thead>';
  const lb = document.createElement('tbody');
  for (const l of r.loops) {
    const tr = document.createElement('tr');
    tr.dataset.loop = l.name;
    tr.dataset.ok = String(l.ok);
    const td = document.createElement('td');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'toggle';
    b.addEventListener('click', () => onPlay(`loop:${l.name}`));
    td.append(b);
    tr.append(td);
    cell(tr, l.name);
    cell(
      tr,
      `${hz(l.centroid)} / ${hz(l.target.centroid)}`,
      relErr(l.centroid, l.target.centroid) <= LIMITS.centroid ? 'pass' : 'fail',
    );
    cell(
      tr,
      `${hz(l.dominant)} / ${hz(l.target.dominant)}`,
      relErr(l.dominant, l.target.dominant) <= 0.05 ? 'pass' : 'fail',
    );
    cell(
      tr,
      `${l.am.toFixed(1)} Hz / ${l.target.am} Hz`,
      relErr(l.am, l.target.am) <= 0.1 ? 'pass' : 'fail',
    );
    lb.append(tr);
  }
  lt.append(lb);
  root.append(lt);
}

declare global {
  interface Window {
    __sfxReport?: () => Promise<SfxReport>;
  }
}

async function main(): Promise<void> {
  const root = document.getElementById('sfx-bench');
  if (!root) return;
  // Bake once the page has settled, as the game does after the play click,
  // so the timing is not inflated by the dev server still loading modules.
  const settled = new Promise<void>((res) =>
    document.readyState === 'complete'
      ? res()
      : addEventListener('load', () => res(), { once: true }),
  ).then(() => new Promise<void>((res) => setTimeout(res, 300)));
  const pending = settled.then(buildReport).then((x) => x.report);
  window.__sfxReport = () => pending;

  let sfx: Sfx | null = null;
  let loopOn: string | null = null;
  const controller = new AbortController();
  const onPlay = async (what: string) => {
    if (!sfx) {
      sfx = Sfx.create(controller.signal);
      await sfx.ready();
    }
    if (what.startsWith('loop:')) {
      const name = what.slice(5) as LoopName;
      const off = loopOn === name;
      loopOn = off ? null : name;
      sfx.gaussChargeStop();
      sfx.charger('off');
      if (off) return;
      if (name === 'gaussSpin') {
        sfx.gaussChargeStart();
        sfx.gaussChargeSet(chargeShare());
      } else sfx.charger(name === 'chargeHealth' ? 'health' : 'armour');
      return;
    }
    sfx.play(what as SfxName);
  };
  // Charge sweep for the spin-up loop, to hear the pitch follow.
  const charge = document.getElementById('sfx-charge') as HTMLInputElement | null;
  const chargeShare = () => Number(charge?.value ?? 0) / 100;
  const showCharge = () => {
    if (sfx && loopOn === 'gaussSpin') sfx.gaussChargeSet(chargeShare());
    const out = document.getElementById('sfx-charge-out');
    if (out)
      out.textContent = `${Math.round(chargeShare() * 100)} %, pitch ×${spinPitch(chargeShare()).toFixed(2)}`;
  };
  charge?.addEventListener('input', showCharge);
  showCharge();
  // Sweeps the spin-up from empty to full in 1.5 s, as a full multiplayer charge does.
  document.getElementById('sfx-charge-run')?.addEventListener('click', () => {
    void (async () => {
      if (charge) charge.value = '0';
      if (loopOn !== 'gaussSpin') await onPlay('loop:gaussSpin');
      if (!charge) return;
      const t0 = performance.now();
      const step = () => {
        if (loopOn !== 'gaussSpin') return;
        const s = Math.min(1, (performance.now() - t0) / 1500);
        charge.value = String(Math.round(s * 100));
        showCharge();
        if (s < 1) requestAnimationFrame(step);
      };
      step();
    })();
  });
  render(root, await pending, (n) => void onPlay(n));
}

void main();
