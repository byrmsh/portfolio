// The arena's sound: one AudioContext created on the play click, a master
// compressor and gain, baked one-shots played as buffer sources (spatial ones
// through an HRTF panner), and live loops for the gauss spin-up and the chargers.

import type { Vec3 } from '@portfolio/arena-core';
import { bakeAll, type Baked, type BakeTiming } from './bake';
import { buildLoop, spinPitch, type Loop, type LoopName } from './loops';
import { RECIPES, type SfxName } from './recipes';
import { makeShared, type Shared } from './synth';

export type { SfxName } from './recipes';
export { spinPitch } from './loops';

const MAX_VOICES = 24;
const LOOP_FADE_S = 0.08;
const LOOP_LEVEL: Record<LoopName, number> = {
  gaussSpin: 0.14,
  chargeHealth: 0.12,
  chargeArmour: 0.12,
};

/** A playback rate in [a, b], the way the original pitches each shot at random. */
const rateIn = (a: number, b: number): number => a + (b - a) * Math.random();

interface Playing {
  src: AudioBufferSourceNode;
  started: number;
}

export class Sfx {
  private readonly master: GainNode;
  private readonly bus: DynamicsCompressorNode;
  private baked: Baked = new Map();
  private readonly last = new Map<SfxName, number>();
  private readonly voices: Playing[] = [];
  private shared: Shared | null = null;
  private spin: Loop | null = null;
  private chargerLoop: Loop | null = null;
  /** Bake timing of the last ready(), for the stats hook. */
  timing: BakeTiming | null = null;

  private constructor(
    readonly ctx: AudioContext,
    signal: AbortSignal,
  ) {
    this.bus = new DynamicsCompressorNode(ctx, {
      threshold: -18,
      ratio: 4,
      attack: 0.003,
      release: 0.15,
    });
    this.master = new GainNode(ctx, { gain: 0.7 });
    this.bus.connect(this.master).connect(ctx.destination);
    signal.addEventListener('abort', () => void ctx.close().catch(() => undefined), { once: true });
  }

  /** Call from the user gesture that starts play, so the context may run. */
  static create(signal: AbortSignal): Sfx {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    void ctx.resume().catch(() => undefined);
    return new Sfx(ctx, signal);
  }

  /** Bakes every one-shot (OfflineAudioContext, a few variants each). */
  async ready(): Promise<void> {
    const { baked, timing } = await bakeAll();
    this.baked = baked;
    this.timing = timing;
  }

  play(name: SfxName, at?: Vec3, o: { gain?: number; rate?: number } = {}): void {
    const bufs = this.baked.get(name);
    if (!bufs || this.ctx.state === 'closed') return;
    // A different variant from last time when there is a choice.
    let i = Math.floor(Math.random() * bufs.length);
    if (bufs.length > 1 && i === this.last.get(name)) i = (i + 1) % bufs.length;
    this.last.set(name, i);

    if (this.voices.length >= MAX_VOICES) this.voices.shift()?.src.stop();
    const src = new AudioBufferSourceNode(this.ctx, {
      buffer: bufs[i],
      playbackRate: (o.rate ?? 1) * (0.98 + Math.random() * 0.04),
    });
    const gain = new GainNode(this.ctx, { gain: RECIPES[name].level * (o.gain ?? 1) });
    src.connect(gain);
    if (at) {
      const p = new PannerNode(this.ctx, {
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 2,
        rolloffFactor: 1,
        maxDistance: 60,
        positionX: at.x,
        positionY: at.y,
        positionZ: at.z,
      });
      gain.connect(p).connect(this.bus);
    } else {
      gain.connect(this.bus);
    }
    const v: Playing = { src, started: this.ctx.currentTime };
    this.voices.push(v);
    src.onended = () => {
      const k = this.voices.indexOf(v);
      if (k >= 0) this.voices.splice(k, 1);
      gain.disconnect();
    };
    src.start();
  }

  private loop(name: LoopName): Loop {
    this.shared ??= makeShared(this.ctx);
    const l = buildLoop(this.ctx, this.shared, name, this.ctx.currentTime);
    l.out.connect(this.bus);
    return l;
  }

  private fade(l: Loop, to: number): void {
    const t = this.ctx.currentTime;
    l.out.gain.cancelScheduledValues(t);
    l.out.gain.setValueAtTime(l.out.gain.value, t);
    l.out.gain.linearRampToValueAtTime(to, t + LOOP_FADE_S);
  }

  private release(l: Loop | undefined | null): void {
    if (!l) return;
    this.fade(l, 0);
    l.stop(this.ctx.currentTime + LOOP_FADE_S + 0.02);
  }

  /** A gauss shot, at `at` for another player's gun (none for our own); `charged` adds the boom. */
  gaussFire(at?: Vec3, charged = false): void {
    this.play(charged ? 'gaussCharged' : 'gaussFire', at, { rate: rateIn(0.92, 1.08) });
  }

  /** The shock of holding a charge too long. */
  gaussOvercharge(at?: Vec3): void {
    this.play('gaussOvercharge', at, { rate: rateIn(0.85, 1.2) });
  }

  /** Our own gauss gun's dry-fire click: the trigger pulled with too little uranium. */
  gaussEmpty(): void {
    this.play('gaussEmpty', undefined, { rate: rateIn(0.96, 1.04) });
  }

  /** The zing where a beam glances off a wall. */
  gaussZing(at: Vec3): void {
    this.play('gaussZing', at, { rate: rateIn(0.9, 1.15) });
  }

  /** A bomb's pin pulled, at `at` for another player (none for our own hand). */
  bombPin(at?: Vec3): void {
    this.play('bombPin', at, { rate: rateIn(0.95, 1.05) });
  }

  /** A bomb leaving the hand. */
  bombThrow(at?: Vec3): void {
    this.play('bombThrow', at, { rate: rateIn(0.9, 1.1) });
  }

  /** A bomb hitting the ground or a wall; `speed` (m/s) sets how loud, quieter as it settles. */
  bombBounce(at: Vec3, speed = 6): void {
    const gain = Math.max(0.15, Math.min(1, speed / 8));
    this.play('bombBounce', at, { gain, rate: rateIn(0.9, 1.12) });
  }

  /** The frag's blast. */
  grenadeExplode(at: Vec3): void {
    this.play('grenadeExplode', at, { rate: rateIn(0.92, 1.05) });
  }

  /** The smoke canister's 3 s vent. */
  smokeHiss(at: Vec3): void {
    this.play('smokeHiss', at, { rate: rateIn(0.96, 1.04) });
  }

  /** The flash going off. */
  flashBang(at: Vec3): void {
    this.play('flashBang', at, { rate: rateIn(0.95, 1.05) });
  }

  /** The ringing in our own ears after a flash; `strength` (0 to 1) scales it with how hard we were flashed. */
  flashRing(strength = 1): void {
    this.play('flashRing', undefined, { gain: Math.max(0, Math.min(1, strength)), rate: 1 });
  }

  /** A shotgun blast, at `at` for another player's gun (none for our own); `double` fires both barrels. */
  shotgunFire(at?: Vec3, double = false): void {
    this.play(double ? 'shotgunDouble' : 'shotgunFire', at, { rate: rateIn(0.95, 1.05) });
  }

  /** The pump racked after a shot. */
  shotgunPump(at?: Vec3): void {
    this.play('shotgunPump', at, { rate: rateIn(0.97, 1.03) });
  }

  /** Starts our own gun's spin-up loop at its starting pitch; a no-op while it runs. */
  gaussChargeStart(): void {
    if (this.ctx.state === 'closed' || this.spin) return;
    this.spin = this.loop('gaussSpin');
    this.spin.setPitch(spinPitch(0), this.ctx.currentTime);
    this.fade(this.spin, LOOP_LEVEL.gaussSpin);
  }

  /** The spin-up's pitch for a charge as a share (0 to 1) of a full one. */
  gaussChargeSet(share: number): void {
    this.spin?.setPitch(spinPitch(share), this.ctx.currentTime);
  }

  /** Fades the spin-up out: on a shot, an overcharge, a weapon switch or death. */
  gaussChargeStop(): void {
    this.release(this.spin);
    this.spin = null;
  }

  /** A wall charger's loop while it charges. */
  charger(kind: 'off' | 'health' | 'armour'): void {
    if (this.ctx.state === 'closed') return;
    this.release(this.chargerLoop);
    this.chargerLoop = null;
    if (kind === 'off') return;
    const name = kind === 'health' ? 'chargeHealth' : 'chargeArmour';
    this.chargerLoop = this.loop(name);
    this.fade(this.chargerLoop, LOOP_LEVEL[name]);
  }

  /** Follows the camera: yaw 0 looks along −Z, positive yaw turns left, positive pitch looks up. */
  listener(pos: Vec3, yaw: number, pitch: number): void {
    const l = this.ctx.listener;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const fx = -Math.sin(yaw) * cp;
    const fz = -Math.cos(yaw) * cp;
    const ux = Math.sin(yaw) * sp;
    const uz = Math.cos(yaw) * sp;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(pos.x, t);
      l.positionY.setValueAtTime(pos.y, t);
      l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(sp, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(ux, t);
      l.upY.setValueAtTime(cp, t);
      l.upZ.setValueAtTime(uz, t);
    } else {
      // Older Safari: the deprecated setters.
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(fx, sp, fz, ux, cp, uz);
    }
  }

  volume(v: number, muted: boolean): void {
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(muted ? 0 : Math.max(0, Math.min(1, v)), t, 0.02);
  }
}
