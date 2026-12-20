// Gauss beams: each beam segment is one instance of a unit box stretched
// from its start to its end, in one additive instanced mesh (one draw call).
// A primary beam is thin and orange, a charged one thicker and near white;
// both fade out over BEAM_LIFE_S. Instance colours carry the fade, since
// additive black draws nothing.

import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from 'three';
import type { Vec3 } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';

export const BEAM_POOL = 48;
export const BEAM_LIFE_S = 0.2;
const PRIMARY = { color: new Color('#fb923c'), width: 0.025 };
const CHARGED = { color: new Color('#fff7ed'), width: 0.06 };

export class Beams {
  private readonly mesh: InstancedMesh;
  private readonly age = new Float32Array(BEAM_POOL).fill(Infinity);
  private readonly base: Color[] = Array.from({ length: BEAM_POOL }, () => new Color());
  private next = 0;
  private live = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly mid = new Vector3();
  private readonly scale = new Vector3();
  private readonly z = new Vector3(0, 0, 1);
  private readonly black = new Color(0, 0, 0);
  private readonly c = new Color();

  constructor(scene: Scene, disposer: Disposer) {
    const material = disposer.track(
      new MeshBasicMaterial({
        blending: AdditiveBlending,
        depthWrite: false,
        transparent: true,
        toneMapped: false,
      }),
    );
    this.mesh = disposer.track(
      new InstancedMesh(disposer.track(new BoxGeometry(1, 1, 1)), material, BEAM_POOL),
    );
    this.mesh.frustumCulled = false;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < BEAM_POOL; i++) {
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.black);
    }
    scene.add(this.mesh);
    disposer.add(() => scene.remove(this.mesh));
  }

  /** One beam's segments, each with the damage it carried (a weaker leg draws fainter). */
  add(segments: readonly { from: Vec3; to: Vec3; damage: number }[], charged: boolean): void {
    const style = charged ? CHARGED : PRIMARY;
    const top = segments[0]?.damage || 1;
    for (const s of segments) {
      this.a.set(s.from.x, s.from.y, s.from.z);
      this.b.set(s.to.x, s.to.y, s.to.z);
      const len = this.a.distanceTo(this.b);
      if (len < 1e-3) continue;
      const i = this.next;
      this.next = (this.next + 1) % BEAM_POOL;
      this.mid.addVectors(this.a, this.b).multiplyScalar(0.5);
      this.q.setFromUnitVectors(this.z, this.b.sub(this.a).normalize());
      this.scale.set(style.width, style.width, len);
      this.m.compose(this.mid, this.q, this.scale);
      this.mesh.setMatrixAt(i, this.m);
      this.base[i].copy(style.color).multiplyScalar(0.4 + 0.6 * Math.min(1, s.damage / top));
      this.age[i] = 0;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.live = BEAM_POOL;
  }

  /** Fades the live beams; false when none is left to draw. */
  frame(dt: number): boolean {
    if (this.live === 0) return false;
    let live = 0;
    for (let i = 0; i < BEAM_POOL; i++) {
      if (this.age[i] === Infinity) continue;
      this.age[i] += dt;
      const k = 1 - this.age[i] / BEAM_LIFE_S;
      if (k <= 0) {
        this.age[i] = Infinity;
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        this.mesh.setColorAt(i, this.black);
        this.mesh.instanceMatrix.needsUpdate = true;
      } else {
        this.mesh.setColorAt(i, this.c.copy(this.base[i]).multiplyScalar(k * k));
        live++;
      }
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.live = live;
    return live > 0;
  }
}
