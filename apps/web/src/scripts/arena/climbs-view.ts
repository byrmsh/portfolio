// Draws the stairs and scaffolds onto the roofs (lib/arena/climbs.ts): every
// collider box as a box of the same bounds, merged into one mesh in the town's
// body material, and nothing else, so the model and the collision match.

import { Mesh } from 'three';
import type { ArenaMap } from '@portfolio/arena-core';
import { arenaClimbs, type ClimbPart } from '../../lib/arena/climbs';
import type { CityPlan } from '../../lib/explorer/types';
import type { BuildingTheme } from '../explorer/scene/building-kit';
import { Kit, METAL, SATIN } from '../explorer/scene/buildings/kit';
import { createBodyMaterial } from '../explorer/scene/buildings/material';
import { townPalette } from '../explorer/scene/buildings/palette';
import type { Disposer } from '../explorer/scene/disposer';

export function buildClimbs(map: ArenaMap, theme: BuildingTheme, disposer: Disposer): Mesh | null {
  const { boxes } = arenaClimbs(map.plan as CityPlan, map.statics);
  if (!boxes.length) return null;
  const p = townPalette(theme);
  const color: Record<ClimbPart, typeof p.c.timber> = {
    tread: p.c.timber,
    deck: p.c.timberDark,
    post: p.c.metalDark,
    rail: p.c.metal,
  };
  const kit = new Kit();
  for (const b of boxes) {
    const surface = b.part === 'post' || b.part === 'rail' ? METAL : SATIN;
    kit.slab(
      b.maxX - b.minX,
      b.maxY - b.minY,
      b.maxZ - b.minZ,
      (b.minX + b.maxX) / 2,
      b.minY,
      (b.minZ + b.maxZ) / 2,
      color[b.part],
      { surface },
    );
  }
  const geometry = kit.build();
  if (!geometry) return null;
  const body = createBodyMaterial(theme.mode === 'dusk');
  const mesh = new Mesh(geometry, body.material);
  mesh.name = 'climbs';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  disposer.add(() => {
    geometry.dispose();
    body.material.dispose();
  });
  return mesh;
}
