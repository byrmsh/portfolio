// Small world effects. Hit sparks: one pooled Points object of 128 points
// (one draw call), 8 per burst, orange off metal and grey dust off the world,
// thrown out, pulled down and faded over 0.35 s. Blob shadows: a soft dark
// disc under each moving thing (players, props), one instanced mesh that
// does not write depth, since the town's shadow map stays static.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  NormalBlending,
  PlaneGeometry,
  Points,
  PointsMaterial,
  type Scene,
  SRGBColorSpace,
} from 'three';
import type { Vec3 } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';

export const SPARK_POOL = 128;
export const SPARKS_PER_HIT = 8;
export const SPARK_LIFE_S = 0.35;
export const BLOB_MAX = 64;
const BLOB_RADIUS = 0.5;
const BLOB_OPACITY = 0.32;

const KINDS = { metal: new Color('#fb923c'), dust: new Color('#a8a29e') } as const;

/** A radial gradient on a small canvas: `inner` at the centre to transparent at the edge. */
export function softDisc(inner: string, size = 64): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.55, `${inner}99`);
  grad.addColorStop(1, `${inner}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export class Effects {
  private readonly points: Points;
  private readonly position: BufferAttribute;
  private readonly color: BufferAttribute;
  private readonly velocity = new Float32Array(SPARK_POOL * 3);
  private readonly age = new Float32Array(SPARK_POOL).fill(Infinity);
  private readonly base: Color[] = Array.from({ length: SPARK_POOL }, () => new Color());
  private next = 0;
  private readonly blobsMesh: InstancedMesh;
  private readonly m = new Matrix4();

  constructor(scene: Scene, disposer: Disposer) {
    const g = disposer.track(new BufferGeometry());
    this.position = new BufferAttribute(new Float32Array(SPARK_POOL * 3), 3);
    this.color = new BufferAttribute(new Float32Array(SPARK_POOL * 3), 3);
    g.setAttribute('position', this.position);
    g.setAttribute('color', this.color);
    this.points = new Points(
      g,
      disposer.track(
        new PointsMaterial({
          size: 0.09,
          vertexColors: true,
          map: disposer.track(softDisc('#ffffff', 32)),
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

    const blob = disposer.track(
      new MeshBasicMaterial({
        map: disposer.track(softDisc('#000000')),
        transparent: true,
        opacity: BLOB_OPACITY,
        depthWrite: false,
        blending: NormalBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
      }),
    );
    this.blobsMesh = disposer.track(
      new InstancedMesh(
        disposer.track(new PlaneGeometry(BLOB_RADIUS * 2, BLOB_RADIUS * 2).rotateX(-Math.PI / 2)),
        blob,
        BLOB_MAX,
      ),
    );
    this.blobsMesh.frustumCulled = false;
    this.blobsMesh.count = 0;
    this.blobsMesh.renderOrder = 1;
    scene.add(this.blobsMesh);
    disposer.add(() => scene.remove(this.blobsMesh));
  }

  /** A burst of `count` sparks at `at` (a shotgun pellet throws fewer). */
  sparks(at: Vec3, kind: 'metal' | 'dust', count: number = SPARKS_PER_HIT): void {
    const speed = kind === 'metal' ? 4 : 2;
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % SPARK_POOL;
      this.position.setXYZ(i, at.x, at.y, at.z);
      // A random direction on the upper hemisphere-ish, faster for metal.
      const a = Math.random() * Math.PI * 2;
      const up = 0.2 + Math.random() * 0.8;
      const s = speed * (0.5 + Math.random() * 0.7);
      const r = Math.sqrt(1 - up * up);
      this.velocity.set([Math.cos(a) * r * s, up * s, Math.sin(a) * r * s], i * 3);
      this.age[i] = 0;
      this.base[i].copy(KINDS[kind]);
    }
    this.points.visible = true;
  }

  /** A blob shadow on the ground under each point (feet or prop centres; y is taken as the ground). */
  blobs(points: readonly Vec3[]): void {
    const n = Math.min(points.length, BLOB_MAX);
    for (let i = 0; i < n; i++) {
      const p = points[i];
      this.m.makeTranslation(p.x, p.y + 0.02, p.z);
      this.blobsMesh.setMatrixAt(i, this.m);
    }
    this.blobsMesh.count = n;
    this.blobsMesh.visible = n > 0;
    this.blobsMesh.instanceMatrix.needsUpdate = true;
  }

  /** Advances the sparks; returns true while any is still alive. */
  frame(dt: number): boolean {
    let alive = false;
    for (let i = 0; i < SPARK_POOL; i++) {
      if (!(this.age[i] < SPARK_LIFE_S)) {
        this.color.setXYZ(i, 0, 0, 0);
        continue;
      }
      alive = true;
      this.age[i] += dt;
      this.velocity[i * 3 + 1] -= 9.8 * dt;
      this.position.setXYZ(
        i,
        this.position.getX(i) + this.velocity[i * 3] * dt,
        this.position.getY(i) + this.velocity[i * 3 + 1] * dt,
        this.position.getZ(i) + this.velocity[i * 3 + 2] * dt,
      );
      const k = Math.max(0, 1 - this.age[i] / SPARK_LIFE_S);
      const c = this.base[i];
      this.color.setXYZ(i, c.r * k, c.g * k, c.b * k);
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
    this.points.visible = alive;
    return alive;
  }
}
