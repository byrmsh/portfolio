// Remote players and props drawn INTERP_DELAY_MS behind the newest snapshot
// (plan sections 2.2 and 3.11): each entity keeps a short track of samples by
// tick, sampled at the render tick with a blend, or extrapolated for at most
// 100 ms past the newest sample. A teleport (a respawn) is never blended.

import type { BombView, PlayerView, PropView, SnapshotMsg } from '@portfolio/arena-core';
import {
  bracket,
  lerp,
  lerpAngle,
  MAX_EXTRAP_TICKS,
  nlerpQuat,
  TELEPORT_M,
} from '../../lib/arena/interp-math';

const TRACK = 12;

interface Track<T> {
  ticks: number[];
  views: T[];
}

function push<T>(tracks: Map<number, Track<T>>, id: number, tick: number, view: T): void {
  let t = tracks.get(id);
  if (!t) tracks.set(id, (t = { ticks: [], views: [] }));
  if (t.ticks.length && t.ticks[t.ticks.length - 1] >= tick) return;
  t.ticks.push(tick);
  t.views.push(view);
  if (t.ticks.length > TRACK) {
    t.ticks.shift();
    t.views.shift();
  }
}

const far = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > TELEPORT_M;

export class SnapshotBuffer {
  private readonly players = new Map<number, Track<PlayerView>>();
  private readonly props = new Map<number, Track<PropView>>();
  /** Bombs by id; one missing from the newest snapshot has popped (or its smoke has cleared). */
  private readonly bombs = new Map<number, Track<BombView>>();
  /** Ids in the newest snapshot; a player missing from it has left. */
  private present = new Set<number>();
  private newest = -1;
  /** This client's id, left out of the remote players. */
  self = -1;
  /** Remote player samples by kind since the last reset, for the debug hook. */
  readonly stats = { interp: 0, extrap: 0, hold: 0 };

  /** Forgets every track: a new connection may come from a restarted server whose ticks start over. */
  reset(): void {
    this.players.clear();
    this.props.clear();
    this.bombs.clear();
    this.present = new Set();
    this.newest = -1;
  }

  push(m: SnapshotMsg): void {
    if (m.tick <= this.newest) return;
    this.newest = m.tick;
    this.present = new Set();
    for (const p of m.players) {
      if (p.id === this.self) continue;
      this.present.add(p.id);
      push(this.players, p.id, m.tick, p);
    }
    for (const id of this.players.keys()) if (!this.present.has(id)) this.players.delete(id);
    // A prop missing from a snapshot is asleep where its last sample left it.
    for (const p of m.props) push(this.props, p.id, m.tick, p);
    const live = new Set<number>();
    for (const b of m.bombs) {
      live.add(b.id);
      const t = this.bombs.get(b.id);
      // A reused id (another kind, or a fresh throw) starts a new track.
      if (t && t.views[t.views.length - 1].kind !== b.kind) this.bombs.delete(b.id);
      push(this.bombs, b.id, m.tick, b);
    }
    for (const id of this.bombs.keys()) if (!live.has(id)) this.bombs.delete(id);
  }

  get newestTick(): number {
    return this.newest;
  }

  sample(
    renderTick: number,
    out: { players: PlayerView[]; props: PropView[]; bombs?: BombView[] },
  ): void {
    out.players.length = 0;
    out.props.length = 0;
    if (out.bombs) {
      out.bombs.length = 0;
      for (const t of this.bombs.values()) {
        const b = bracket(t.ticks, renderTick);
        // A bomb newer than the render tick is drawn at its first sample.
        const a = t.views[Math.max(0, b.i)];
        if (b.i < 0 || b.j < 0) out.bombs.push(a);
        else {
          const c = t.views[b.j];
          out.bombs.push({
            ...c,
            x: lerp(a.x, c.x, b.t),
            y: lerp(a.y, c.y, b.t),
            z: lerp(a.z, c.z, b.t),
          });
        }
      }
    }
    for (const [id, t] of this.players) {
      if (!this.present.has(id)) continue;
      const v = this.samplePlayer(t, renderTick);
      if (v) out.players.push(v);
    }
    for (const t of this.props.values()) {
      const v = this.sampleProp(t, renderTick);
      if (v) out.props.push(v);
    }
  }

  private samplePlayer(t: Track<PlayerView>, rt: number): PlayerView | null {
    const b = bracket(t.ticks, rt);
    if (b.i < 0) return null;
    const a = t.views[b.i];
    if (b.j >= 0) {
      this.stats.interp++;
      const c = t.views[b.j];
      if (far(a, c) || a.alive !== c.alive) return b.t < 1 ? a : c;
      return {
        ...a,
        x: lerp(a.x, c.x, b.t),
        y: lerp(a.y, c.y, b.t),
        z: lerp(a.z, c.z, b.t),
        yaw: lerpAngle(a.yaw, c.yaw, b.t),
        pitch: lerp(a.pitch, c.pitch, b.t),
        duck: lerp(a.duck, c.duck, b.t),
      };
    }
    if (b.t === 0 || b.i === 0 || b.t >= MAX_EXTRAP_TICKS) {
      this.stats.hold++;
      if (b.t === 0 || b.i === 0) return a;
    } else this.stats.extrap++;
    // Past the newest sample: carry on at the last velocity for at most 100 ms.
    const p = t.views[b.i - 1];
    const dt = t.ticks[b.i] - t.ticks[b.i - 1];
    if (far(p, a) || !a.alive) return a;
    const k = b.t / dt;
    return { ...a, x: a.x + (a.x - p.x) * k, y: a.y + (a.y - p.y) * k, z: a.z + (a.z - p.z) * k };
  }

  private sampleProp(t: Track<PropView>, rt: number): PropView | null {
    const b = bracket(t.ticks, rt);
    if (b.i < 0) return null;
    const a = t.views[b.i];
    if (b.j < 0) return a;
    const c = t.views[b.j];
    const q: [number, number, number, number] = [0, 0, 0, 1];
    nlerpQuat(a.q, c.q, b.t, q);
    return { id: a.id, x: lerp(a.x, c.x, b.t), y: lerp(a.y, c.y, b.t), z: lerp(a.z, c.z, b.t), q };
  }
}
