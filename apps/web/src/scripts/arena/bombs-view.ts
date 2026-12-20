// Bombs in the world: every live bomb drawn where the snapshots put it
// (interpolated by SnapshotBuffer), tumbling while it moves, and each smoke
// cloud as a billow of soft grey sprites. A cloud is placed from the server's
// bomb id and position and timed from the server's age, so every client draws
// the same cloud at the same moment, including a client that joined after the
// pop. The session asks how deep in smoke the camera is (a grey screen
// overlay) and whether a sight line passes through a cloud (name tags).

import {
  CanvasTexture,
  type BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
} from 'three';
import { BOMBS, TICK_HZ, type BombView, type Vec3 } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';
import { flashBody, grenadeBody, smokeBody } from './models/bombs';

/** Sprites in one smoke cloud: smaller puffs, more of them, so a 20 m cloud reads as smoke, not a few blobs, and stays opaque. */
const PUFFS = 96;
/** Peak opacity of one puff; overlapping puffs make the cloud opaque. */
const PUFF_OPACITY = 0.72;
/** A cloud thinner than this no longer hides a name tag. */
const TAG_HIDE = 0.4;

/** Deterministic PRNG (mulberry32), seeded per cloud. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The cloud's radius share and its opacity share `t` s after the pop. */
export function smokeShape(t: number): { size: number; density: number } {
  const S = BOMBS.smoke;
  const life = S.life / TICK_HZ;
  if (t < 0 || t >= life) return { size: 0, density: 0 };
  const size = 0.25 + 0.75 * smooth(t / S.growS);
  const density = Math.min(1, t / 0.3) * Math.min(1, (life - t) / S.fadeS);
  return { size, density };
}

function puffTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
}

interface Cloud {
  group: Group;
  material: SpriteMaterial;
  /** Each puff's offset from the centre (share of the radius) and its own size share. */
  puffs: { x: number; y: number; z: number; s: number; sprite: Sprite }[];
  /** performance.now() ms of the pop, from the server's age when first seen. */
  bornAt: number;
  at: Vec3;
  seen: boolean;
  density: number;
  radius: number;
}

export class BombsView {
  private readonly geometries: BufferGeometry[];
  private readonly material: MeshStandardMaterial;
  private readonly live = new Map<
    number,
    { mesh: Mesh; kind: number; x: number; z: number; spin: number; seen: boolean }
  >();
  private readonly clouds = new Map<number, Cloud>();
  private readonly texture: CanvasTexture;

  constructor(
    private readonly scene: Scene,
    disposer: Disposer,
  ) {
    this.geometries = [grenadeBody(), smokeBody(), flashBody()].map((g) => disposer.track(g));
    this.material = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6 }),
    );
    this.texture = disposer.track(puffTexture());
    disposer.add(() => {
      for (const b of this.live.values()) scene.remove(b.mesh);
      for (const c of this.clouds.values()) {
        scene.remove(c.group);
        c.material.dispose();
      }
    });
  }

  /** Per frame: `bombs` sampled at the render tick, `now` in performance.now() ms. */
  sync(bombs: readonly BombView[], now: number): void {
    for (const b of this.live.values()) b.seen = false;
    for (const c of this.clouds.values()) c.seen = false;
    for (const v of bombs) {
      if (v.smoking) this.cloud(v, now);
      else this.bomb(v);
    }
    for (const [id, b] of this.live)
      if (!b.seen) {
        this.scene.remove(b.mesh);
        this.live.delete(id);
      }
    for (const [id, c] of this.clouds) {
      // A cloud that left the snapshots (cleared, or the socket reset) goes at once.
      if (!c.seen) {
        this.scene.remove(c.group);
        c.material.dispose();
        this.clouds.delete(id);
        continue;
      }
      this.shape(c, now);
    }
  }

  private bomb(v: BombView) {
    let b = this.live.get(v.id);
    if (b && b.kind !== v.kind) {
      this.scene.remove(b.mesh);
      b = undefined;
    }
    if (!b) {
      const mesh = new Mesh(this.geometries[v.kind], this.material);
      this.scene.add(mesh);
      b = { mesh, kind: v.kind, x: v.x, z: v.z, spin: 0, seen: true };
      this.live.set(v.id, b);
    }
    b.seen = true;
    // Tumble with the ground speed; still once it stops.
    const moved = Math.hypot(v.x - b.x, v.z - b.z);
    b.spin += moved / 0.05;
    b.x = v.x;
    b.z = v.z;
    b.mesh.position.set(v.x, v.y, v.z);
    b.mesh.rotation.set(b.spin, 0, b.spin * 0.4);
  }

  private cloud(v: BombView, now: number) {
    let c = this.clouds.get(v.id);
    if (!c) {
      // Smoke never shows a live canister any more.
      const b = this.live.get(v.id);
      if (b) {
        this.scene.remove(b.mesh);
        this.live.delete(v.id);
      }
      const material = new SpriteMaterial({
        map: this.texture,
        color: '#9ca3af',
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      const group = new Group();
      const r = rng(v.id * 2654435761 + Math.round(v.x * 64) * 31 + Math.round(v.z * 64));
      const puffs: Cloud['puffs'] = [];
      for (let i = 0; i < PUFFS; i++) {
        // Spread through a squashed half sphere above the canister.
        const a = r() * Math.PI * 2;
        const up = r();
        const d = Math.cbrt(r()) * 0.8;
        const sprite = new Sprite(material);
        group.add(sprite);
        puffs.push({
          x: Math.cos(a) * d * Math.sqrt(1 - up * up),
          y: up * d * 0.55 + 0.1,
          z: Math.sin(a) * d * Math.sqrt(1 - up * up),
          s: 0.5 + r() * 0.35,
          sprite,
        });
      }
      this.scene.add(group);
      c = {
        group,
        material,
        puffs,
        bornAt: now - (v.age / TICK_HZ) * 1000,
        at: { x: v.x, y: v.y, z: v.z },
        seen: true,
        density: 0,
        radius: 0,
      };
      this.clouds.set(v.id, c);
    }
    c.seen = true;
  }

  private shape(c: Cloud, now: number) {
    const { size, density } = smokeShape((now - c.bornAt) / 1000);
    const R = BOMBS.smoke.radius * size;
    c.radius = R;
    c.density = density;
    c.material.opacity = PUFF_OPACITY * density;
    c.group.visible = density > 0;
    c.group.position.set(c.at.x, c.at.y, c.at.z);
    for (const p of c.puffs) {
      p.sprite.position.set(p.x * R, p.y * R, p.z * R);
      p.sprite.scale.setScalar(R * p.s);
    }
  }

  /** 0 to 1: how deep in smoke the point is (1 at a full cloud's heart). */
  smokeAt(p: Vec3): number {
    let best = 0;
    for (const c of this.clouds.values()) {
      if (c.density <= 0 || c.radius <= 0) continue;
      const cy = c.at.y + c.radius * 0.35;
      const d = Math.hypot(p.x - c.at.x, (p.y - cy) * 1.3, p.z - c.at.z) / c.radius;
      best = Math.max(best, c.density * smooth((1 - d) / 0.4));
    }
    return Math.min(1, best);
  }

  /** True when the segment from a to b passes through the thick of a cloud. */
  hides(a: Vec3, b: Vec3): boolean {
    for (const c of this.clouds.values()) {
      if (c.density < TAG_HIDE) continue;
      const r = c.radius * 0.75;
      const cy = c.at.y + c.radius * 0.35;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const len2 = dx * dx + dy * dy + dz * dz || 1;
      const t = Math.max(
        0,
        Math.min(1, ((c.at.x - a.x) * dx + (cy - a.y) * dy + (c.at.z - a.z) * dz) / len2),
      );
      const d = Math.hypot(a.x + dx * t - c.at.x, a.y + dy * t - cy, a.z + dz * t - c.at.z);
      if (d < r) return true;
    }
    return false;
  }

  /** Where a live bomb is drawn, for its bounce sound. */
  at(id: number): Vec3 | undefined {
    const b = this.live.get(id);
    return b ? b.mesh.position : this.clouds.get(id)?.at;
  }
}
