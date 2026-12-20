// The world around the buildings, as a list of independent layers: light,
// sky, ground, and street furniture and greenery. Each layer adds its objects
// to the scene, registers its GPU resources with the session's disposer, and
// may react to camera movement and blend between the day and dusk palettes
// when the site's theme changes (theme(t), t = 0 day to 1 dusk). A new layer is a `LayerFactory` in its own
// file, appended to LAYERS.

import type { Camera, Scene, WebGLRenderer } from 'three';
import type { CityPlan } from '../../../../lib/explorer/types';
import type { Disposer } from '../disposer';
import type { Quality } from '../quality';
import type { Palette, Themes } from '../theme';
import { groundLayer } from './ground';
import { lightingLayer } from './lighting';
import { propsLayer } from './props';
import { skyLayer } from './sky';

export interface EnvironmentContext {
  scene: Scene;
  renderer: WebGLRenderer;
  plan: CityPlan;
  /** The palette the town is built in (the site's theme when it was built). */
  palette: Palette;
  /** Both palettes, for theme(t). */
  themes: Themes;
  quality: Quality;
  disposer: Disposer;
  anisotropy: number;
}

export interface EnvironmentLayer {
  /** Per frame while rendering; return true to keep animating. */
  update?(dt: number, camera: Camera): boolean;
  /** Shows the street `t` of the way from day (0) to dusk (1). */
  theme?(t: number): void;
}

export type LayerFactory = (ctx: EnvironmentContext) => EnvironmentLayer;

const LAYERS: LayerFactory[] = [lightingLayer, skyLayer, groundLayer, propsLayer];

export interface Environment {
  update(dt: number, camera: Camera): boolean;
  theme(t: number): void;
}

export function buildEnvironment(ctx: EnvironmentContext): Environment {
  const layers = LAYERS.map((make) => make(ctx));
  return {
    update(dt, camera) {
      let busy = false;
      for (const layer of layers) busy = (layer.update?.(dt, camera) ?? false) || busy;
      return busy;
    },
    theme(t) {
      for (const layer of layers) layer.theme?.(t);
    },
  };
}
