// STUB until refactor R2 lands (lane L2): the street's prop instance handles,
// as plan section 4 specifies them for scene/environment. When R2 is on main
// these types come from there and this file goes, except `stubPropHandles`'s
// gallery use, which then builds the real street layer instead.

import { InstancedMesh, Matrix4, MeshStandardMaterial, type Scene } from 'three';
import type { Disposer } from '../../explorer/scene/disposer';
import { benchGeometry, binGeometry } from './street-props';

export type DynamicPropKind = 'bench' | 'bin';
export interface PropHandle {
  kind: DynamicPropKind;
  /** Into furnish(plan).benches or .bins. */
  index: number;
  mesh: InstancedMesh;
  instance: number;
}
export interface PropHandles {
  readonly handles: readonly PropHandle[];
  setMatrix(h: PropHandle, m: Matrix4): void;
  hide(h: PropHandle): void;
  /** needsUpdate once per frame. */
  commit(): void;
}

/**
 * Stand-in for the street's bench and bin meshes (feet at the local origin,
 * as the street draws them): `benches` and `bins` instances, all hidden
 * until placed.
 */
export function stubPropHandles(
  scene: Scene,
  disposer: Disposer,
  benches: number,
  bins: number,
): PropHandles {
  const material = disposer.track(
    new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }),
  );
  const handles: PropHandle[] = [];
  const zero = new Matrix4().makeScale(0, 0, 0);
  const meshes: InstancedMesh[] = [];
  const layer = (kind: DynamicPropKind, n: number, g: ReturnType<typeof benchGeometry>) => {
    if (!n) return;
    // The street's geometry has its feet at the origin.
    const feet = g.translate(0, kind === 'bench' ? 0.4 : 0.425, 0);
    const mesh = disposer.track(new InstancedMesh(disposer.track(feet), material, n));
    mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, zero);
      handles.push({ kind, index: i, mesh, instance: i });
    }
    meshes.push(mesh);
    scene.add(mesh);
    disposer.add(() => scene.remove(mesh));
  };
  layer('bench', benches, benchGeometry());
  layer('bin', bins, binGeometry());
  return {
    handles,
    setMatrix: (h, m) => h.mesh.setMatrixAt(h.instance, m),
    hide: (h) => h.mesh.setMatrixAt(h.instance, zero),
    commit: () => meshes.forEach((m) => (m.instanceMatrix.needsUpdate = true)),
  };
}
