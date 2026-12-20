// Roof colliders for the arena map, read from a building model's own
// triangles. The archetypes record boxes for their walls and main masses
// (Kit.solid, "sky" marking a main mass); what stands on top of a mass (the
// roof itself, parapets, gables, domes, chimneys, roof units, a tower's upper
// stages) and what overhangs beside one (eaves, a portico's entablature, a
// canopy) is too varied to record by hand, so it comes from the mesh.
//
// A heightfield over the masses, reaching ROOF_REACH past them, gives each
// cell the highest point modelled above it and its floor: the mass top on a
// mass, and off one the lowest overhead surface (at least ROOF_CLEAR up, so a
// doorway, an awning or anything a walker passes under stays open). Heights
// cluster into levels at most ROOF_STEP tall, so a slope becomes a stair a
// player walks up or slides down while a flat roof stays exact, and each
// level's cells become boxes from the level below (or the cell's floor) up to
// the level, merged into as few rectangles as a greedy pass finds.

import type { BufferGeometry, Mesh } from 'three';
import type { Solid } from '../../scripts/explorer/scene/building-kit';

/** Heightfield cell (m). */
export const ROOF_CELL = 0.25;
/** How far past a main mass the heightfield reaches (m): eaves, cornices, a portico 2.2 m deep plus its entablature. */
export const ROOF_REACH = 3;
/** Off a mass, only what is modelled at least this high (m above the building's ground) becomes a box. */
export const ROOF_CLEAR = 2.4;
/** The thinnest box an overhang gets (m), so a flat canopy is something to land on. */
const MIN_THICK = 0.1;
/** The tallest level a slope is cut into (m): under MOVE.stepHeight, so a pitched roof is a stair. */
export const ROOF_STEP = 0.4;
/** The fewest cells a roof box covers; smaller rectangles are dropped (see roofSolids). */
const MIN_CELLS = 4;
/** Samples per cell along each axis, so a part half a cell wide still lands in its cell. */
const SUB = 2;

interface Field {
  /** The highest modelled point over each cell. */
  top: Float64Array;
  /** The lowest modelled point at least ROOF_CLEAR up over each cell. */
  over: Float64Array;
}

/** Samples the meshes' triangles over an nx by nz grid of cells (see Field); -Infinity / Infinity where there is nothing. */
function sample(
  meshes: Mesh[],
  x0: number,
  z0: number,
  nx: number,
  nz: number,
  cell: number,
): Field {
  const sx = nx * SUB;
  const sz = nz * SUB;
  const s = cell / SUB;
  const top = new Float64Array(nx * nz).fill(-Infinity);
  const over = new Float64Array(nx * nz).fill(Infinity);
  for (const mesh of meshes) {
    mesh.updateMatrixWorld(true);
    const g = mesh.geometry as BufferGeometry;
    const pos = g.getAttribute('position');
    const index = g.index;
    const n = index ? index.count : pos.count;
    const e = mesh.matrixWorld.elements;
    const world = (i: number): [number, number, number] => {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      return [
        e[0] * x + e[4] * y + e[8] * z + e[12],
        e[1] * x + e[5] * y + e[9] * z + e[13],
        e[2] * x + e[6] * y + e[10] * z + e[14],
      ];
    };
    for (let t = 0; t + 2 < n; t += 3) {
      const a = world(index ? index.getX(t) : t);
      const b = world(index ? index.getX(t + 1) : t + 1);
      const c = world(index ? index.getX(t + 2) : t + 2);
      const det = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
      // A vertical face covers no ground.
      if (Math.abs(det) < 1e-9) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0], c[0]) - x0) / s - 0.5));
      const i1 = Math.min(sx - 1, Math.floor((Math.max(a[0], b[0], c[0]) - x0) / s - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(a[2], b[2], c[2]) - z0) / s - 0.5));
      const j1 = Math.min(sz - 1, Math.floor((Math.max(a[2], b[2], c[2]) - z0) / s - 0.5));
      for (let i = i0; i <= i1; i++) {
        const px = x0 + (i + 0.5) * s;
        for (let j = j0; j <= j1; j++) {
          const pz = z0 + (j + 0.5) * s;
          const u = ((px - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (pz - a[2])) / det;
          const v = ((b[0] - a[0]) * (pz - a[2]) - (px - a[0]) * (b[2] - a[2])) / det;
          if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
          const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
          const k = Math.floor(i / SUB) * nz + Math.floor(j / SUB);
          if (y > top[k]) top[k] = y;
          if (y >= ROOF_CLEAR && y < over[k]) over[k] = y;
        }
      }
    }
  }
  return { top, over };
}

/** Splits the set cells of an nx by nz grid into rectangles, greedily: the longest run along z, then as many rows along x as repeat it. */
function rectangles(grid: Uint8Array, nx: number, nz: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      if (!grid[i * nz + j]) continue;
      let j1 = j;
      while (j1 + 1 < nz && grid[i * nz + j1 + 1]) j1++;
      const full = (r: number) => {
        for (let jj = j; jj <= j1; jj++) if (!grid[r * nz + jj]) return false;
        return true;
      };
      let i1 = i;
      while (i1 + 1 < nx && full(i1 + 1)) i1++;
      for (let ii = i; ii <= i1; ii++) for (let jj = j; jj <= j1; jj++) grid[ii * nz + jj] = 0;
      out.push([i, j, i1, j1]);
    }
  return out;
}

/** rectangles() run along z first and along x first, whichever gives fewer. */
function fewest(grid: Uint8Array, nx: number, nz: number): [number, number, number, number][] {
  const t = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) t[j * nx + i] = grid[i * nz + j];
  const a = rectangles(grid, nx, nz);
  const b = rectangles(t, nz, nx).map(([j, i, j1, i1]): [number, number, number, number] => [
    i,
    j,
    i1,
    j1,
  ]);
  return b.length < a.length ? b : a;
}

/** Boxes, in the building's local frame, for what is modelled on and around its main masses (see the header). */
export function roofSolids(meshes: Mesh[], solids: readonly Solid[]): Solid[] {
  const masses = solids.filter((m) => m.sky);
  if (!masses.length) return [];
  const cell = ROOF_CELL;
  const x0 = Math.min(...masses.map((m) => m.minX)) - ROOF_REACH;
  const z0 = Math.min(...masses.map((m) => m.minZ)) - ROOF_REACH;
  const nx = Math.ceil((Math.max(...masses.map((m) => m.maxX)) + ROOF_REACH - x0) / cell);
  const nz = Math.ceil((Math.max(...masses.map((m) => m.maxZ)) + ROOF_REACH - z0) / cell);
  const { top, over } = sample(meshes, x0, z0, nx, nz, cell);
  // Each cell's floor: the top of the highest mass under it, else (within the reach) the overhang's underside.
  const base = new Float64Array(nx * nz).fill(-Infinity);
  /** Cells off every mass, whose floor is an overhang's underside. */
  const off = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const k = i * nz + j;
      const cx = x0 + (i + 0.5) * cell;
      const cz = z0 + (j + 0.5) * cell;
      let near = false;
      for (const m of masses) {
        if (cx > m.minX && cx < m.maxX && cz > m.minZ && cz < m.maxZ)
          base[k] = Math.max(base[k], m.maxY);
        if (
          cx > m.minX - ROOF_REACH &&
          cx < m.maxX + ROOF_REACH &&
          cz > m.minZ - ROOF_REACH &&
          cz < m.maxZ + ROOF_REACH
        )
          near = true;
      }
      if (base[k] === -Infinity && near && over[k] < Infinity) {
        base[k] = Math.min(over[k], top[k] - MIN_THICK);
        off[k] = 1;
      }
    }
  const q = (v: number) => Math.round(v * 100) / 100;
  const cells: number[] = [];
  for (let k = 0; k < nx * nz; k++)
    if (base[k] > -Infinity && top[k] > base[k] + 0.02) cells.push(k);
  if (!cells.length) return [];
  // Levels: a new one starts when the current one would grow past ROOF_STEP; each is its highest height.
  const heights = [...new Set(cells.map((k) => q(top[k])))].sort((a, b) => a - b);
  const levels: number[] = [];
  let start = heights[0];
  for (let n = 1; n < heights.length; n++) {
    if (heights[n] - start > ROOF_STEP) {
      levels.push(heights[n - 1]);
      start = heights[n];
    }
  }
  levels.push(heights[heights.length - 1]);
  const level = new Float64Array(nx * nz).fill(-Infinity);
  for (const k of cells) level[k] = levels.find((l) => l >= q(top[k]) - 1e-9)!;
  // An overhang's underside snaps down to the level below it (or to a ROOF_STEP multiple, never
  // under ROOF_CLEAR), so a sloping eave makes a few boxes rather than one per cell.
  for (const k of cells) {
    if (!off[k]) continue;
    const under = levels.filter((l) => l <= base[k] + 1e-9).pop();
    base[k] = under ?? Math.floor((base[k] + 1e-9) / ROOF_STEP) * ROOF_STEP;
  }
  const out: Solid[] = [];
  levels.forEach((to, n) => {
    const below = n > 0 ? levels[n - 1] : -Infinity;
    // The cells reaching this level, grouped by where their box starts.
    const from = new Map<number, Uint8Array>();
    for (const k of cells) {
      if (level[k] < to - 1e-9) continue;
      const y0 = q(Math.max(below, base[k]));
      if (y0 >= to - 1e-9) continue;
      let grid = from.get(y0);
      if (!grid) from.set(y0, (grid = new Uint8Array(nx * nz)));
      grid[k] = 1;
    }
    for (const [y0, grid] of from)
      for (const [i, j, i1, j1] of fewest(grid, nx, nz).filter(
        // A sliver at a level's rim (a dome's stair edge, an antenna) is left to the level below.
        ([i, j, i1, j1]) => (i1 - i + 1) * (j1 - j + 1) >= MIN_CELLS,
      ))
        out.push({
          minX: x0 + i * cell,
          minY: y0,
          minZ: z0 + j * cell,
          maxX: x0 + (i1 + 1) * cell,
          maxY: to,
          maxZ: z0 + (j1 + 1) * cell,
          sky: false,
        });
  });
  return out;
}
