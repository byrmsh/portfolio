// The π emblem painted on the ground at every spawn point (1.2 m across,
// emerald at 40 % opacity), all spawns in one instanced draw call.
//
// `emblemCanvas` is a placeholder with the signature of the HUD's
// (hud/emblem.ts, lane L4), which is the one π source for every use; L1's
// integration slice swaps this import for that one.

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
import { EMERALD } from './palette';

/** Placeholder for hud/emblem.ts: a ring with π inside, `color` on transparent, `px` square. */
export function emblemCanvas(px: number, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  const s = px / 100;
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = 7 * s;
  g.beginPath();
  g.arc(50 * s, 50 * s, 44 * s, 0, Math.PI * 2);
  g.stroke();
  g.lineCap = 'round';
  g.lineWidth = 8 * s;
  g.beginPath();
  // The bar, with a small upturn at its left end; the left leg straight, the right with a foot.
  g.moveTo(25 * s, 37 * s);
  g.quadraticCurveTo(29 * s, 31 * s, 36 * s, 31 * s);
  g.lineTo(76 * s, 31 * s);
  g.moveTo(41 * s, 32 * s);
  g.lineTo(38 * s, 72 * s);
  g.moveTo(61 * s, 32 * s);
  g.lineTo(61 * s, 64 * s);
  g.quadraticCurveTo(61 * s, 72 * s, 69 * s, 71 * s);
  g.stroke();
  return c;
}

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
