// The arena's town: the street's own CityMesh and environment built from the
// baked map's plan (as Session.buildTown does it, without navigation, the
// minimap or link signs), with the benches and bins movable and the stairs
// onto the roofs (climbs-view.ts).

import type { ArenaMap } from '@portfolio/arena-core';
import type { CityPlan } from '../../lib/explorer/types';
import { disposeBuildingCache } from '../explorer/scene/building-kit';
import { CityMesh } from '../explorer/scene/city-mesh';
import type { Disposer } from '../explorer/scene/disposer';
import { buildEnvironment, type Environment } from '../explorer/scene/environment';
import type { Quality } from '../explorer/scene/quality';
import type { Stage } from '../explorer/scene/stage';
import { buildingTheme, readPalette, readThemes } from '../explorer/scene/theme';
import { buildClimbs } from './climbs-view';

export interface ArenaTown {
  city: CityMesh;
  env: Environment;
}

export function buildArenaTown(
  stage: Stage,
  map: ArenaMap,
  disposer: Disposer,
  quality: Quality,
): ArenaTown {
  // Runs last: whatever the town put in the scene goes with it.
  disposer.add(() => {
    stage.scene.clear();
    stage.scene.fog = null;
    stage.scene.background = null;
  });
  const plan = map.plan as CityPlan;
  const palette = readPalette();
  const anisotropy = Math.min(8, stage.maxAnisotropy);
  disposer.add(() => disposeBuildingCache());
  const city = new CityMesh(plan, palette, buildingTheme(palette), disposer, anisotropy);
  stage.scene.add(city.group);
  const climbs = buildClimbs(map, buildingTheme(palette), disposer);
  if (climbs) stage.scene.add(climbs);
  const env = buildEnvironment({
    scene: stage.scene,
    renderer: stage.renderer,
    plan,
    palette,
    themes: readThemes(),
    quality,
    disposer,
    anisotropy,
    dynamicProps: true,
  });
  stage.renderer.toneMappingExposure = palette.exposure;
  city.tickAll(0);
  return { city, env };
}
