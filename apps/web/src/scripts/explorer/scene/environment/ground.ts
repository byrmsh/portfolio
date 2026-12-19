// The ground: lawn everywhere, asphalt avenues and ring roads with a dashed
// centre line, and paved lanes between the buildings of a row. Geometry is
// built from the plan's street segments; textures tile in world space.

import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
} from 'three';
import { ROAD_M } from '../../../../lib/explorer/constants';
import type { StreetSegment } from '../../../../lib/explorer/types';
import { asphaltTexture, lawnTexture, pavingTexture } from '../textures';
import type { LayerFactory } from './index';

interface Quad {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Flat quads at height y with world-space UVs (1 UV unit per `tile` metres). */
function quads(list: Quad[], y: number, tile: number): BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  list.forEach((q, i) => {
    const corners = [
      [q.x0, q.z0],
      [q.x0, q.z1],
      [q.x1, q.z1],
      [q.x1, q.z0],
    ];
    for (const [x, z] of corners) {
      position.push(x, y, z);
      uv.push(x / tile, -z / tile);
      normal.push(0, 1, 0);
    }
    const o = i * 4;
    index.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

const horizontal = (s: StreetSegment) => s.az === s.bz;

/**
 * The ground layers are a few millimetres apart; height alone loses to depth
 * precision on the huge lawn quad, so each layer is also pushed back in depth
 * by a polygon offset (more for lower layers).
 */
const behind = (steps: number) => ({
  polygonOffset: true,
  polygonOffsetFactor: steps,
  polygonOffsetUnits: steps * 4,
});

/** Road surface for a segment; avenues run half a road past their ends so corners close. */
function roadQuad(s: StreetSegment): Quad {
  const half = s.width / 2;
  const ext = s.kind === 'avenue' ? half : -ROAD_M / 2;
  if (horizontal(s)) {
    return {
      x0: Math.min(s.ax, s.bx) - ext,
      x1: Math.max(s.ax, s.bx) + ext,
      z0: s.az - half,
      z1: s.az + half,
    };
  }
  return {
    x0: s.ax - half,
    x1: s.ax + half,
    z0: Math.min(s.az, s.bz) - ext,
    z1: Math.max(s.az, s.bz) + ext,
  };
}

/** Dashed centre line, broken where other streets cross. */
function centreDashes(s: StreetSegment, crossings: number[]): Quad[] {
  const dash = 3;
  const gap = 3;
  const width = 0.15;
  const keepClear = ROAD_M / 2 + 0.8;
  const along = horizontal(s) ? [s.ax, s.bx] : [s.az, s.bz];
  const [a, b] = [Math.min(...along), Math.max(...along)];
  const out: Quad[] = [];
  for (let t = a + keepClear; t + dash <= b - keepClear; t += dash + gap) {
    if (crossings.some((c) => c > t - keepClear && c < t + dash + keepClear)) continue;
    out.push(
      horizontal(s)
        ? { x0: t, x1: t + dash, z0: s.az - width / 2, z1: s.az + width / 2 }
        : { x0: s.ax - width / 2, x1: s.ax + width / 2, z0: t, z1: t + dash },
    );
  }
  return out;
}

export const groundLayer: LayerFactory = ({ scene, plan, palette, disposer, anisotropy }) => {
  const { bounds, segments } = plan;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;

  const lawnMap = disposer.track(lawnTexture(palette.lawn, anisotropy));
  const lawn = new Mesh(
    disposer.track(quads([{ x0: cx - 900, x1: cx + 900, z0: cz - 900, z1: cz + 900 }], 0, 8)),
    disposer.track(new MeshStandardMaterial({ map: lawnMap, roughness: 1, ...behind(4) })),
  );
  lawn.receiveShadow = true;

  const avenues = segments.filter((s) => s.kind === 'avenue');
  const lanes = segments.filter((s) => s.kind === 'lane');
  const asphaltMap = disposer.track(asphaltTexture(palette.asphalt, anisotropy));
  const roads = new Mesh(
    disposer.track(quads(avenues.map(roadQuad), 0.006, 4)),
    disposer.track(new MeshStandardMaterial({ map: asphaltMap, roughness: 0.92, ...behind(1) })),
  );
  roads.receiveShadow = true;

  const pavingMap = disposer.track(pavingTexture(palette.paving, anisotropy));
  const paths = new Mesh(
    disposer.track(quads(lanes.map(roadQuad), 0.004, 2.4)),
    disposer.track(new MeshStandardMaterial({ map: pavingMap, roughness: 0.95, ...behind(2) })),
  );
  paths.receiveShadow = true;

  // Where other streets meet an avenue, its centre line pauses.
  const dashes = avenues.flatMap((s) => {
    const crossings = horizontal(s)
      ? segments
          .filter(
            (o) =>
              !horizontal(o) && (o.az === s.az || o.bz === s.az || (o.az < s.az && o.bz > s.az)),
          )
          .map((o) => o.ax)
      : segments.filter((o) => horizontal(o)).map((o) => o.az);
    return centreDashes(s, crossings);
  });
  const markings = new Mesh(
    disposer.track(quads(dashes, 0.009, 1)),
    disposer.track(
      new MeshBasicMaterial({
        color: palette.marking,
        transparent: true,
        opacity: palette.markingOpacity,
        depthWrite: false,
      }),
    ),
  );

  scene.add(lawn, roads, paths, markings);
  return {};
};
