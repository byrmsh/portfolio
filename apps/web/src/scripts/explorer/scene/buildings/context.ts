// What an archetype builder receives: the spec, the footprint, the geometry
// kit and sign set it draws into, the resolved palette, a seeded random
// stream, and hooks for the few parts that move (separate meshes with the
// shared body material, animated from the building's tick).

import type { Color, Object3D } from 'three';
import type { BuildingSpec } from './index';
import type { Kit } from './kit';
import type { TownPalette } from './palette';
import type { Signs } from './signs';

export interface Ctx {
  spec: BuildingSpec;
  /** Footprint width (x) and depth (z), clamped to sane minimums. */
  w: number;
  d: number;
  /** z of the street facade (depth / 2). */
  fz: number;
  kit: Kit;
  signs: Signs;
  p: TownPalette;
  r: () => number;
  name: string;
  labels: string[];
  /**
   * A moving part: `draw` fills a fresh kit around a local origin; the mesh is
   * placed at (x, y, z) and `update(object, t)` runs from the building's tick.
   */
  moving(
    x: number,
    y: number,
    z: number,
    draw: (kit: Kit) => void,
    update: (o: Object3D, t: number) => void,
  ): void;
  /** A scrolling LED ticker board facing +z (office). */
  ticker(text: string, w: number, h: number, x: number, y: number, z: number): void;
  /** Lit-window emission for this window, or null when it is dark (dusk), always null by day. */
  lit(chance?: number): Color | null;
}
