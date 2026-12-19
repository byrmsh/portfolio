// Sky light plus one shadow-casting sun (or moon in the dark theme) whose
// shadow camera covers the whole city. The shadow map is redrawn only when
// the stage asks (shadowMap.autoUpdate is off).

import { DirectionalLight, HemisphereLight, Vector3 } from 'three';
import type { LayerFactory } from './index';

export const lightingLayer: LayerFactory = ({ scene, plan, palette, quality, disposer }) => {
  const { bounds } = plan;
  const centre = new Vector3((bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2);
  const radius = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 + 12;

  const hemi = new HemisphereLight(palette.hemi.sky, palette.hemi.ground, palette.hemi.intensity);
  const sun = new DirectionalLight(palette.sun.color, palette.sun.intensity);
  const dir = new Vector3(...palette.sun.direction).normalize();
  sun.position.copy(centre).addScaledVector(dir, radius + 60);
  sun.target.position.copy(centre);
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -radius;
  cam.right = cam.top = radius;
  cam.near = 1;
  cam.far = 2 * radius + 120;
  cam.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;

  scene.add(hemi, sun, sun.target);
  disposer.add(() => sun.shadow.map?.dispose());
  return {};
};
