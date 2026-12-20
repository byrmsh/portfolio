// Benches and bins as the street draws them (scene/environment/props.ts),
// for the props that have no instance in the street's own meshes: a map whose
// bench or bin carries no `spot` (the hand-written fixture), and the gallery.
// Origins at the centre of the prop's box (PROPS.bench.half, PROPS.bin.half).

import { BoxGeometry, type BufferGeometry, CylinderGeometry } from 'three';
import { PROPS } from '@portfolio/arena-core';
import { model, piece } from './kit';

const WOOD = '#a47148';
const FRAME = '#10b981';
const BIN = '#2f4a3c';
const METAL = '#3f4148';

/** The street's bench, its feet on y = -half. */
export function benchGeometry(): BufferGeometry {
  const y0 = -PROPS.bench.half[1];
  return model([
    piece(new BoxGeometry(1.6, 0.05, 0.17), WOOD, { y: y0 + 0.45, z: 0.1 }),
    piece(new BoxGeometry(1.6, 0.05, 0.17), WOOD, { y: y0 + 0.45, z: -0.1 }),
    piece(new BoxGeometry(1.6, 0.16, 0.045), WOOD, { y: y0 + 0.74, z: -0.23 }),
    piece(new BoxGeometry(0.06, 0.45, 0.46), FRAME, { x: -0.68, y: y0 + 0.225 }),
    piece(new BoxGeometry(0.06, 0.45, 0.46), FRAME, { x: 0.68, y: y0 + 0.225 }),
    piece(new BoxGeometry(0.06, 0.34, 0.045), FRAME, { x: -0.68, y: y0 + 0.64, z: -0.23 }),
    piece(new BoxGeometry(0.06, 0.34, 0.045), FRAME, { x: 0.68, y: y0 + 0.64, z: -0.23 }),
  ]);
}

export function binGeometry(): BufferGeometry {
  const y0 = -PROPS.bin.half[1];
  return model([
    piece(new CylinderGeometry(0.22, 0.2, 0.78, 10), BIN, { y: y0 + 0.39 }),
    piece(new CylinderGeometry(0.235, 0.235, 0.07, 10), METAL, { y: y0 + 0.8 }),
  ]);
}

/**
 * The street meshes' local origin is the prop's feet; the map's is its box
 * centre. A street instance drawn at a map pose is raised by this much in its
 * own frame.
 */
export const FEET_TO_CENTRE = { bench: PROPS.bench.half[1], bin: PROPS.bin.half[1] } as const;
