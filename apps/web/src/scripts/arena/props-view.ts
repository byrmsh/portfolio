// The props players throw about: benches and bins are the street's own
// instances, moved through the prop handles of the environment layer; crates
// are an arena-only instanced mesh. Every frame the view takes the props in
// the latest interpolated snapshot (a prop missing from it keeps its last
// pose) and the held prop's predicted position, and writes only the
// instances that moved.

import {
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from 'three';
import type { ArenaMap, MapProp, PropView, Vec3 } from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';
import { crateGeometry } from './models/crate';
import type { PropHandle, PropHandles } from '../explorer/scene/environment';
import { benchGeometry, binGeometry, FEET_TO_CENTRE } from './models/street-props';

interface Slot {
  prop: MapProp;
  /** A street instance, or an instance of one of this view's own meshes. */
  handle: PropHandle | null;
  mesh: InstancedMesh | null;
  instance: number;
  /** Raised in the prop's frame from its centre to the mesh origin (the street's feet). */
  lift: number;
  pos: Vector3;
  q: Quaternion;
  dirty: boolean;
}

const ONE = new Vector3(1, 1, 1);

export class PropsView {
  private readonly slots = new Map<number, Slot>();
  private readonly handles: PropHandles;
  private readonly own: InstancedMesh[] = [];
  private readonly m = new Matrix4();
  private readonly lift = new Matrix4();
  private held: { id: number; pos: Vector3 } | null = null;

  constructor(o: { scene: Scene; disposer: Disposer; handles: PropHandles; map: ArenaMap }) {
    const { scene, disposer, handles, map } = o;
    this.handles = handles;
    const byKey = new Map(handles.handles.map((h) => [`${h.kind}:${h.index}`, h]));
    // Benches and bins with no street instance (a map without `spot`), and every crate, are ours.
    const loose = { crate: [] as MapProp[], bench: [] as MapProp[], bin: [] as MapProp[] };
    for (const prop of map.props) {
      const handle = prop.spot
        ? (byKey.get(`${prop.spot.layer}:${prop.spot.index}`) ?? null)
        : null;
      if (handle) this.add(prop, handle, null, 0, FEET_TO_CENTRE[prop.kind as 'bench' | 'bin']);
      else loose[prop.kind].push(prop);
    }
    const material = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }),
    );
    const geometries = { crate: crateGeometry, bench: benchGeometry, bin: binGeometry };
    for (const kind of ['crate', 'bench', 'bin'] as const) {
      const list = loose[kind];
      if (!list.length) continue;
      const mesh = disposer.track(
        new InstancedMesh(disposer.track(geometries[kind]()), material, list.length),
      );
      mesh.frustumCulled = false;
      // They take the town's static shadows but cast none (the shadow map stays still).
      mesh.receiveShadow = true;
      list.forEach((prop, i) => this.add(prop, null, mesh, i, 0));
      this.own.push(mesh);
      scene.add(mesh);
      disposer.add(() => scene.remove(mesh));
    }
    this.flush();
  }

  /** Applies the latest prop poses; `held` overrides the held prop's position with the predicted one. */
  sync(props: readonly PropView[], held: { id: number; pos: Vec3 } | null): void {
    for (const p of props) {
      const s = this.slots.get(p.id);
      if (!s) continue;
      if (s.pos.x !== p.x || s.pos.y !== p.y || s.pos.z !== p.z || !sameQ(s.q, p.q)) {
        s.pos.set(p.x, p.y, p.z);
        s.q.set(p.q[0], p.q[1], p.q[2], p.q[3]);
        s.dirty = true;
      }
    }
    if (this.held && (!held || held.id !== this.held.id)) {
      // Released: back to its snapshot pose.
      const s = this.slots.get(this.held.id);
      if (s) s.dirty = true;
    }
    this.held = held ? { id: held.id, pos: new Vector3(held.pos.x, held.pos.y, held.pos.z) } : null;
    if (this.held) {
      const s = this.slots.get(this.held.id);
      if (s) s.dirty = true;
    }
    this.flush();
  }

  private add(
    prop: MapProp,
    handle: PropHandle | null,
    mesh: InstancedMesh | null,
    instance: number,
    lift: number,
  ) {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), prop.yaw);
    this.slots.set(prop.id, {
      prop,
      handle,
      mesh,
      instance,
      lift,
      pos: new Vector3(prop.x, prop.y, prop.z),
      q,
      dirty: true,
    });
  }

  private flush() {
    let street = false;
    const touched = new Set<InstancedMesh>();
    for (const s of this.slots.values()) {
      if (!s.dirty) continue;
      s.dirty = false;
      const pos = this.held && this.held.id === s.prop.id ? this.held.pos : s.pos;
      this.m.compose(pos, s.q, ONE);
      if (s.lift) this.m.multiply(this.lift.makeTranslation(0, -s.lift, 0));
      if (s.handle) {
        this.handles.setMatrix(s.handle, this.m);
        street = true;
      } else if (s.mesh) {
        s.mesh.setMatrixAt(s.instance, this.m);
        touched.add(s.mesh);
      }
    }
    if (street) this.handles.commit();
    for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
  }
}

const sameQ = (a: Quaternion, b: readonly number[]) =>
  a.x === b[0] && a.y === b[1] && a.z === b[2] && a.w === b[3];
