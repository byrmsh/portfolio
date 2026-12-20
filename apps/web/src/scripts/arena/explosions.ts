// Bomb blasts, sized from the blast itself (BOMBS.grenade.radius) so a frag
// looks as big as it hits. A fireball: one instanced low-poly sphere per blast
// (a pool of FIREBALL_POOL, additive, so fading its instance colour to black
// fades it out) that swells from nothing to its full radius in a quarter second
// while cooling from white through yellow and orange. A shock ring: one
// instanced flat ring per frag (SHOCK_POOL) that sweeps along the ground out to
// the blast radius, so the reach shows even from inside it. Debris sparks: one
// pooled Points object, DEBRIS_PER_BLAST per blast, thrown out hard enough to
// carry most of the radius, pulled down by gravity and dimmed over
// DEBRIS_LIFE_S. A flash bomb uses the fireball pool with a smaller, white,
// short fireball and pale sparks, and no ring. Everything is one draw call per
// kind, created once with the session.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  RingGeometry,
  type Scene,
} from 'three';
import { BOMBS, type Vec3 } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';

export const FIREBALL_POOL = 4;
export const SHOCK_POOL = 4;
export const DEBRIS_POOL = 160;
export const DEBRIS_PER_BLAST = 40;
export const DEBRIS_LIFE_S = 0.9;

export type BlastKind = 'frag' | 'flash';

/** The frag's damage radius (m), which every frag visual is a share of. */
const R = BOMBS.grenade.radius;
/** Fireball radius (m), life and swell time (s), and the debris' launch speed (m/s), by kind. */
export const SHAPE = {
  frag: { radius: R * 0.3, life: 0.8, grow: 0.25, speed: R * 1.1 },
  flash: { radius: 2.5, life: 0.25, grow: 0.06, speed: 10 },
} as const;
/** The frag's ground ring: out to the blast radius in `grow` s, gone by `life` s. */
export const SHOCK = { radius: R, grow: 0.35, life: 0.6 } as const;
const SHOCK_COLOR = new Color('#fed7aa');

/** The fireball's colour over its life share (0 to 1): white, yellow, orange, then dark. */
const RAMP = {
  frag: [new Color('#fffbeb'), new Color('#fde047'), new Color('#f97316'), new Color('#000000')],
  flash: [new Color('#ffffff'), new Color('#f0f9ff'), new Color('#bae6fd'), new Color('#000000')],
} as const;
const DEBRIS = { frag: new Color('#fdba74'), flash: new Color('#e0f2fe') } as const;

/** The colour on `ramp` at `k` in [0, 1], written to `out`. */
export function rampAt(ramp: readonly Color[], k: number, out: Color): Color {
  const x = Math.max(0, Math.min(1, k)) * (ramp.length - 1);
  const i = Math.min(Math.floor(x), ramp.length - 2);
  return out.copy(ramp[i]).lerp(ramp[i + 1], x - i);
}

interface Ball {
  kind: BlastKind;
  x: number;
  y: number;
  z: number;
  age: number;
}

export class Explosions {
  private readonly balls: InstancedMesh;
  private readonly live: (Ball | null)[] = Array.from({ length: FIREBALL_POOL }, () => null);
  private nextBall = 0;
  private readonly rings: InstancedMesh;
  private readonly shocks: (Ball | null)[] = Array.from({ length: SHOCK_POOL }, () => null);
  private nextShock = 0;
  private readonly points: Points;
  private readonly position: BufferAttribute;
  private readonly color: BufferAttribute;
  private readonly velocity = new Float32Array(DEBRIS_POOL * 3);
  private readonly age = new Float32Array(DEBRIS_POOL).fill(Infinity);
  private readonly base: Color[] = Array.from({ length: DEBRIS_POOL }, () => new Color());
  private nextDebris = 0;
  private readonly m = new Matrix4();
  private readonly c = new Color();

  constructor(scene: Scene, disposer: Disposer) {
    this.balls = disposer.track(
      new InstancedMesh(
        disposer.track(new IcosahedronGeometry(1, 1)),
        disposer.track(
          new MeshBasicMaterial({
            transparent: true,
            blending: AdditiveBlending,
            depthWrite: false,
          }),
        ),
        FIREBALL_POOL,
      ),
    );
    this.balls.frustumCulled = false;
    this.balls.count = FIREBALL_POOL;
    this.balls.visible = false;
    for (let i = 0; i < FIREBALL_POOL; i++) {
      this.balls.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.balls.setColorAt(i, this.c.setRGB(0, 0, 0));
    }
    scene.add(this.balls);
    disposer.add(() => scene.remove(this.balls));

    // A unit ring lying flat; each instance scales it to the shock front's radius.
    const ring = disposer.track(new RingGeometry(0.82, 1, 48, 1));
    ring.rotateX(-Math.PI / 2);
    this.rings = disposer.track(
      new InstancedMesh(
        ring,
        disposer.track(
          new MeshBasicMaterial({
            transparent: true,
            blending: AdditiveBlending,
            depthWrite: false,
          }),
        ),
        SHOCK_POOL,
      ),
    );
    this.rings.frustumCulled = false;
    this.rings.visible = false;
    for (let i = 0; i < SHOCK_POOL; i++) {
      this.rings.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.rings.setColorAt(i, this.c.setRGB(0, 0, 0));
    }
    scene.add(this.rings);
    disposer.add(() => scene.remove(this.rings));

    const g = disposer.track(new BufferGeometry());
    this.position = new BufferAttribute(new Float32Array(DEBRIS_POOL * 3), 3);
    this.color = new BufferAttribute(new Float32Array(DEBRIS_POOL * 3), 3);
    g.setAttribute('position', this.position);
    g.setAttribute('color', this.color);
    this.points = new Points(
      g,
      disposer.track(
        new PointsMaterial({
          size: 0.14,
          vertexColors: true,
          transparent: true,
          blending: AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
    disposer.add(() => scene.remove(this.points));
  }

  /** A blast at `at`: a frag's fireball and debris, or a flash bomb's white pop. */
  blast(at: Vec3, kind: BlastKind = 'frag'): void {
    this.live[this.nextBall] = { kind, x: at.x, y: at.y, z: at.z, age: 0 };
    this.nextBall = (this.nextBall + 1) % FIREBALL_POOL;
    this.balls.visible = true;
    if (kind === 'frag') {
      this.shocks[this.nextShock] = { kind, x: at.x, y: at.y, z: at.z, age: 0 };
      this.nextShock = (this.nextShock + 1) % SHOCK_POOL;
      this.rings.visible = true;
    }
    const speed = SHAPE[kind].speed;
    for (let n = 0; n < DEBRIS_PER_BLAST; n++) {
      const i = this.nextDebris;
      this.nextDebris = (this.nextDebris + 1) % DEBRIS_POOL;
      this.position.setXYZ(i, at.x, at.y, at.z);
      const a = Math.random() * Math.PI * 2;
      const up = 0.1 + Math.random() * 0.9;
      const s = speed * (0.4 + Math.random() * 0.8);
      const r = Math.sqrt(1 - up * up);
      this.velocity.set([Math.cos(a) * r * s, up * s, Math.sin(a) * r * s], i * 3);
      this.age[i] = 0;
      this.base[i].copy(DEBRIS[kind]);
    }
    this.points.visible = true;
  }

  /** Advances every blast; returns true while anything is still showing. */
  frame(dt: number): boolean {
    let alive = false;
    for (let i = 0; i < FIREBALL_POOL; i++) {
      const b = this.live[i];
      if (!b) continue;
      b.age += dt;
      const shape = SHAPE[b.kind];
      if (b.age >= shape.life) {
        this.live[i] = null;
        this.balls.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        this.balls.setColorAt(i, this.c.setRGB(0, 0, 0));
        continue;
      }
      alive = true;
      // Ease out to full size, then keep swelling a little while it cools.
      const g = Math.min(1, b.age / shape.grow);
      const radius = shape.radius * (1 - (1 - g) ** 3) * (1 + 0.15 * (b.age / shape.life));
      this.m.makeScale(radius, radius, radius).setPosition(b.x, b.y + 0.3 * radius, b.z);
      this.balls.setMatrixAt(i, this.m);
      this.balls.setColorAt(i, rampAt(RAMP[b.kind], b.age / shape.life, this.c));
    }
    this.balls.instanceMatrix.needsUpdate = true;
    if (this.balls.instanceColor) this.balls.instanceColor.needsUpdate = true;
    this.balls.visible = alive;

    let rings = false;
    for (let i = 0; i < SHOCK_POOL; i++) {
      const b = this.shocks[i];
      if (!b) continue;
      b.age += dt;
      if (b.age >= SHOCK.life) {
        this.shocks[i] = null;
        this.rings.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        this.rings.setColorAt(i, this.c.setRGB(0, 0, 0));
        continue;
      }
      rings = true;
      const g = Math.min(1, b.age / SHOCK.grow);
      const radius = SHOCK.radius * (1 - (1 - g) ** 2);
      // Just above the ground under the blast, bright while it runs out, then gone.
      this.m.makeScale(radius, 1, radius).setPosition(b.x, Math.max(0.03, b.y - 0.03), b.z);
      this.rings.setMatrixAt(i, this.m);
      const k = 0.55 * (1 - b.age / SHOCK.life);
      this.rings.setColorAt(i, this.c.copy(SHOCK_COLOR).multiplyScalar(k));
    }
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
    this.rings.visible = rings;
    alive ||= rings;

    let sparks = false;
    for (let i = 0; i < DEBRIS_POOL; i++) {
      if (!(this.age[i] < DEBRIS_LIFE_S)) {
        this.color.setXYZ(i, 0, 0, 0);
        continue;
      }
      sparks = true;
      this.age[i] += dt;
      this.velocity[i * 3 + 1] -= 9.8 * dt;
      this.position.setXYZ(
        i,
        this.position.getX(i) + this.velocity[i * 3] * dt,
        Math.max(0.02, this.position.getY(i) + this.velocity[i * 3 + 1] * dt),
        this.position.getZ(i) + this.velocity[i * 3 + 2] * dt,
      );
      const k = Math.max(0, 1 - this.age[i] / DEBRIS_LIFE_S);
      const c = this.base[i];
      this.color.setXYZ(i, c.r * k, c.g * k, c.b * k);
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
    this.points.visible = sparks;
    return alive || sparks;
  }
}
