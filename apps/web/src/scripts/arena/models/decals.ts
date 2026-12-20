// The π emblem painted on the ground at every spawn point (1.2 m across,
// emerald at 40 % opacity), all spawns in one instanced draw call.
// The π comes from the HUD's emblem (hud/emblem.ts), the one source for every use.

import {
  CanvasTexture,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  type Scene,
  SRGBColorSpace,
} from 'three';
import type { MapSpawn } from '@portfolio/arena-core';
import type { Disposer } from '../../explorer/scene/disposer';
import { emblemCanvas } from '../hud/emblem';
import { EMERALD } from './palette';

export const DECAL_SIZE = 1.2;
const DECAL_OPACITY = 0.4;
/** Above the street surface (the ground layers sit within a few millimetres of y = 0). */
const DECAL_Y = 0.02;

/** One decal per spawn, turned to the spawn's yaw. */
export function spawnDecals(
  scene: Scene,
  disposer: Disposer,
  spawns: readonly MapSpawn[],
): InstancedMesh | null {
  if (!spawns.length) return null;
  const texture = disposer.track(new CanvasTexture(emblemCanvas(256, '#ffffff')));
  texture.colorSpace = SRGBColorSpace;
  const material = disposer.track(
    new MeshBasicMaterial({
      map: texture,
      color: EMERALD,
      transparent: true,
      opacity: DECAL_OPACITY,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
    }),
  );
  const geometry = disposer.track(new PlaneGeometry(DECAL_SIZE, DECAL_SIZE).rotateX(-Math.PI / 2));
  const mesh = disposer.track(new InstancedMesh(geometry, material, spawns.length));
  const m = new Matrix4();
  spawns.forEach((s, i) => {
    m.makeRotationY(s.yaw);
    m.setPosition(s.x, DECAL_Y, s.z);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.renderOrder = 1;
  scene.add(mesh);
  disposer.add(() => scene.remove(mesh));
  return mesh;
}
