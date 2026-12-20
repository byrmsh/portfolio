// Building blocks for the arena's models, in the explorer's style
// (scene/environment/props.ts): primitives moved into place, stripped of UVs,
// painted one flat colour per piece and merged into one geometry per part, so
// each part draws in a single (instanced) call with a flat-shaded vertex-colour
// material.

import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Place {
  x?: number;
  y?: number;
  z?: number;
  /** Euler angles in radians, XYZ order. */
  rx?: number;
  ry?: number;
  rz?: number;
  /** Non-uniform scale, applied before the rotation. */
  sx?: number;
  sy?: number;
  sz?: number;
}

const m = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const v = new Vector3();
const s = new Vector3();

/** `geometry` made non-indexed, without UVs, scaled, rotated, moved and painted `hex`. */
export function piece(geometry: BufferGeometry, hex: string, p: Place = {}): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.deleteAttribute('uv');
  m.compose(
    v.set(p.x ?? 0, p.y ?? 0, p.z ?? 0),
    q.setFromEuler(e.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0)),
    s.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1),
  );
  g.applyMatrix4(m);
  paint(g, hex);
  return g;
}

/** Sets every vertex of `g` to one colour. */
export function paint(g: BufferGeometry, hex: string): BufferGeometry {
  const c = new Color(hex);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return g;
}

/** The pieces merged into one geometry (normals recomputed flat by the material). */
export function model(pieces: BufferGeometry[]): BufferGeometry {
  for (const p of pieces) if (!p.getAttribute('normal')) p.computeVertexNormals();
  const merged = mergeGeometries(pieces)!;
  pieces.forEach((p) => p.dispose());
  return merged;
}

/** A prism of `sides` faces along y (a hex bar is 6), height h, centred. */
export const prism = (radius: number, h: number, sides: number, open = false) =>
  new CylinderGeometry(radius, radius, h, sides, 1, open);

/** Triangles in a geometry (indexed or not). */
export function triangles(g: BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}
