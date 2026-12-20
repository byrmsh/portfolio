// The health packs, armour batteries and the power battery on the map: each
// kind is one instanced mesh, plus one for each battery kind's glowing bands. Items float and
// spin (90 degrees a second, a gentle bob; still under reduced motion); a
// taken item is not drawn until the snapshot mask says it is back.

import {
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from 'three';
import type { ArenaMap, MapPickup } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';
import { EMERALD, POWER_GLOW } from './models/palette';
import {
  batteryGeometry,
  batteryGlowGeometry,
  healthPackGeometry,
  powerBatteryGeometry,
  powerBatteryGlowGeometry,
} from './models/pickups';

export const SPIN_RAD_S = Math.PI / 2;
export const BOB_M = 0.05;
const BOB_HZ = 0.5;
const UP = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);

export class PickupsView {
  private readonly health: InstancedMesh;
  private readonly armour: InstancedMesh;
  private readonly glow: InstancedMesh;
  private readonly power: InstancedMesh;
  private readonly powerGlow: InstancedMesh;
  private readonly items: readonly MapPickup[];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();

  constructor(
    scene: Scene,
    disposer: Disposer,
    map: ArenaMap,
    private readonly reducedMotion: boolean,
  ) {
    const flat = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6 }),
    );
    const glow = disposer.track(new MeshBasicMaterial({ color: EMERALD }));
    const powerGlow = disposer.track(new MeshBasicMaterial({ color: POWER_GLOW }));
    const count = (k: MapPickup['kind']) =>
      Math.max(1, map.pickups.filter((p) => p.kind === k).length);
    const make = (
      g: ReturnType<typeof healthPackGeometry>,
      mat: MeshStandardMaterial | MeshBasicMaterial,
      n: number,
    ) => {
      const mesh = disposer.track(new InstancedMesh(disposer.track(g), mat, n));
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      disposer.add(() => scene.remove(mesh));
      return mesh;
    };
    this.health = make(healthPackGeometry(), flat, count('health'));
    this.armour = make(batteryGeometry(), flat, count('armour'));
    this.glow = make(batteryGlowGeometry(), glow, count('armour'));
    this.power = make(powerBatteryGeometry(), flat, count('power'));
    this.powerGlow = make(powerBatteryGlowGeometry(), powerGlow, count('power'));
    this.items = map.pickups;
    this.sync(0xffff, 0);
  }

  /** `mask` bit i set: pickup i is available. `t` in seconds drives the spin and bob. */
  sync(mask: number, t: number): void {
    let h = 0;
    let a = 0;
    let w = 0;
    const still = this.reducedMotion;
    for (const pickup of this.items) {
      if (!(mask & (1 << pickup.id))) continue;
      const phase = pickup.id * 1.7;
      const yaw = still ? phase : phase + t * SPIN_RAD_S;
      const bob = still ? 0 : Math.sin((t * BOB_HZ + pickup.id * 0.13) * Math.PI * 2) * BOB_M;
      this.m.compose(
        this.p.set(pickup.x, pickup.y + bob, pickup.z),
        this.q.setFromAxisAngle(UP, yaw),
        ONE,
      );
      if (pickup.kind === 'health') this.health.setMatrixAt(h++, this.m);
      else if (pickup.kind === 'power') {
        this.power.setMatrixAt(w, this.m);
        this.powerGlow.setMatrixAt(w++, this.m);
      } else {
        this.armour.setMatrixAt(a, this.m);
        this.glow.setMatrixAt(a++, this.m);
      }
    }
    for (const [mesh, n] of [
      [this.health, h],
      [this.armour, a],
      [this.glow, a],
      [this.power, w],
      [this.powerGlow, w],
    ] as const) {
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
