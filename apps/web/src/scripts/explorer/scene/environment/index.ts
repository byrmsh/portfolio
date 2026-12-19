// The world around the buildings, as a list of independent layers: light,
// sky and ground today. Each layer adds its objects to the scene, registers
// its GPU resources with the session's disposer, and may react to the
// transition and to camera movement.
//
// Extension point (slice 3): street trees, lamps, benches and other props are
// new layers. Write a `LayerFactory` in its own file and append it to
// LAYERS; nothing else in the scene needs to change.

import type { Camera, Scene, WebGLRenderer } from 'three';
import type { CityPlan } from '../../../../lib/explorer/types';
import type { Disposer } from '../disposer';
import type { Quality } from '../quality';
import type { Palette } from '../theme';
import { groundLayer } from './ground';
import { lightingLayer } from './lighting';
import { skyLayer } from './sky';

export interface EnvironmentContext {
  scene: Scene;
  renderer: WebGLRenderer;
  plan: CityPlan;
  palette: Palette;
  quality: Quality;
  disposer: Disposer;
  anisotropy: number;
}

export interface EnvironmentLayer {
  /** Transition progress, 0 (flat page) to 1 (street). */
  setTransition?(u: number): void;
  /** Per frame while rendering; return true to keep animating. */
  update?(dt: number, camera: Camera): boolean;
}

export type LayerFactory = (ctx: EnvironmentContext) => EnvironmentLayer;

const LAYERS: LayerFactory[] = [lightingLayer, skyLayer, groundLayer];

export interface Environment {
  setTransition(u: number): void;
  update(dt: number, camera: Camera): boolean;
}

export function buildEnvironment(ctx: EnvironmentContext): Environment {
  const layers = LAYERS.map((make) => make(ctx));
  return {
    setTransition(u) {
      for (const layer of layers) layer.setTransition?.(u);
    },
    update(dt, camera) {
      let busy = false;
      for (const layer of layers) busy = (layer.update?.(dt, camera) ?? false) || busy;
      return busy;
    },
  };
}
