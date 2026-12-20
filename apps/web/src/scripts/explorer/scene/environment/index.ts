// The world around the buildings, as a list of independent layers: light,
// sky, ground, and street furniture and greenery. Each layer adds its objects
// to the scene, registers its GPU resources with the session's disposer, and
// may react to camera movement and blend between the day and dusk palettes
// when the site's theme changes (theme(t), t = 0 day to 1 dusk). A new layer is a `LayerFactory` in its own
// file, appended to LAYERS.

import type { Camera, InstancedMesh, Matrix4, Scene, WebGLRenderer } from 'three';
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
  /**
   * Benches and bins are moved at run time through `Environment.props`
   * (the arena): they stop casting into the static shadow map and are never
   * frustum culled. Off for the street.
   */
  dynamicProps?: boolean;
}

export type DynamicPropKind = 'bench' | 'bin';

/** One movable prop: a single instance of its kind's mesh. */
export interface PropHandle {
  kind: DynamicPropKind;
  /** Position in furnish(plan).benches or .bins. */
  index: number;
  mesh: InstancedMesh;
  instance: number;
}

export interface PropHandles {
  /** Every bench, then every bin, each in furnish() order. */
  readonly handles: readonly PropHandle[];
  /** Places the prop with a world matrix (the street's own is position, rotation and scale on the slab). */
  setMatrix(h: PropHandle, m: Matrix4): void;
  /** Makes the prop invisible (a zero-scale matrix) until the next setMatrix. */
  hide(h: PropHandle): void;
  /** Uploads the meshes changed since the last commit; once per frame. */
  commit(): void;
}

export interface EnvironmentLayer {
  /** Per frame while rendering; return true to keep animating. */
  update?(dt: number, camera: Camera): boolean;
  /** Shows the street `t` of the way from day (0) to dusk (1). */
  theme?(t: number): void;
  /** The movable props, from the layer that builds them. */
  props?: PropHandles;
}

export type LayerFactory = (ctx: EnvironmentContext) => EnvironmentLayer;

const LAYERS: LayerFactory[] = [lightingLayer, skyLayer, groundLayer, propsLayer];

export interface Environment {
  update(dt: number, camera: Camera): boolean;
  theme(t: number): void;
  readonly props: PropHandles;
}

const NO_PROPS: PropHandles = { handles: [], setMatrix() {}, hide() {}, commit() {} };

export function buildEnvironment(ctx: EnvironmentContext): Environment {
  const layers = LAYERS.map((make) => make(ctx));
  return {
    props: layers.find((layer) => layer.props)?.props ?? NO_PROPS,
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
