// Block list to town plan (plan revision 3, R3.2).
//
// The town is the page's own grid: blocks that share a page row stand in one
// row of buildings, west to east, and the rows follow each other south like
// the page runs down. Footprints follow the page size (FOOTPRINT_PER_PX,
// clamped) and keep the page's x positions where the lanes allow, so columns
// line up across rows. Every building faces south, onto the avenue that
// stands for the gap below its block.

import { designFor } from './archetype';
import { DEPTH_M, FOOTPRINT_PER_PX, LANE_GAP_M, ROAD_M, SIDEWALK_M, WIDTH_M } from './constants';
import { clamp } from './math';
import { angleDelta, buildStreets, exitsOf, headingTo, type RowLayout } from './streets';
import type { BlockSpec, Building, CityPlan } from './types';

/** Blocks that overlap vertically by more than a quarter of the shorter one share a page row. */
export function pageRows(blocks: BlockSpec[]): BlockSpec[][] {
  const sorted = [...blocks].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const bands: { top: number; bottom: number; blocks: BlockSpec[] }[] = [];
  for (const block of sorted) {
    const band = bands[bands.length - 1];
    const overlap = band ? band.bottom - block.rect.y : -1;
    if (band && overlap > 0.25 * Math.min(block.rect.h, band.bottom - band.top)) {
      band.blocks.push(block);
      band.bottom = Math.max(band.bottom, block.rect.y + block.rect.h);
    } else {
      bands.push({ top: block.rect.y, bottom: block.rect.y + block.rect.h, blocks: [block] });
    }
  }
  return bands.map((band) =>
    band.blocks.sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y),
  );
}

export function footprintOf(block: BlockSpec): { width: number; depth: number } {
  return {
    width: clamp(block.rect.w * FOOTPRINT_PER_PX, WIDTH_M.min, WIDTH_M.max),
    depth: clamp(block.rect.h * FOOTPRINT_PER_PX, DEPTH_M.min, DEPTH_M.max),
  };
}

export interface PlanOptions {
  /** Document width in px, for the east margin the east ring road stands for. */
  pageWidth?: number;
  /** Seeds building variety per page (the path). */
  pageKey?: string;
}

/** Half a street: the avenue's centreline to the building line (m). */
const HALF_STREET = SIDEWALK_M + ROAD_M / 2;

export function planCity(blocks: BlockSpec[], options: PlanOptions = {}): CityPlan {
  if (!blocks.length) throw new Error('planCity needs at least one block');
  const rowsOfBlocks = pageRows(blocks);
  const buildings: Building[] = [];
  const rows: RowLayout[] = [];
  const pageRight = Math.max(...blocks.map((b) => b.rect.x + b.rect.w));
  const pageWidth = Math.max(options.pageWidth ?? pageRight + 32, pageRight);

  // Avenue 0 runs north of the first row; each row then takes its deepest building.
  let avenue = 0;
  rowsOfBlocks.forEach((items, r) => {
    const sizes = items.map(footprintOf);
    const depth = Math.max(...sizes.map((s) => s.depth));
    const zFront = avenue + HALF_STREET + depth;
    let east = -Infinity;
    const placed = items.map((block, i) => {
      const x0 = Math.max(block.rect.x * FOOTPRINT_PER_PX, east + LANE_GAP_M);
      const building: Building = {
        id: buildings.length,
        blockId: block.id,
        x0,
        x1: x0 + sizes[i].width,
        zFront,
        depth: sizes[i].depth,
        row: r,
        design: designFor(block, options.pageKey),
      };
      east = building.x1;
      buildings.push(building);
      return building;
    });
    rows.push({ buildings: placed, rects: items.map((b) => b.rect), zFront, depth });
    avenue = zFront + HALF_STREET;
  });

  const { segments, graph, ring } = buildStreets(rows, pageWidth);
  const edge = ROAD_M / 2;
  const zs = segments.flatMap((s) => [s.az, s.bz]);
  return {
    blocks,
    buildings,
    segments,
    graph,
    bounds: {
      minX: ring.west - edge,
      maxX: ring.east + edge,
      minZ: Math.min(...zs) - edge,
      maxZ: Math.max(...zs) + edge,
    },
  };
}

/** Centre of a building's footprint on the ground. */
export function footprintCentre(b: Building): { x: number; z: number } {
  return { x: (b.x0 + b.x1) / 2, z: b.zFront - b.depth / 2 };
}

/** Distance from a ground point to a building's footprint (0 inside), and the closest point on it. */
export function toFootprint(b: Building, x: number, z: number) {
  const cx = clamp(x, b.x0, b.x1);
  const cz = clamp(z, b.zFront - b.depth, b.zFront);
  return { distance: Math.hypot(x - cx, z - cz), x: cx, z: cz };
}

/**
 * The building a viewer at (x, z) looking along `yaw` is looking at: the
 * nearest footprint in front of them, weighting off-axis ones down.
 */
export function buildingInView(plan: CityPlan, x: number, z: number, yaw: number): Building {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  let best = plan.buildings[0];
  let bestScore = Infinity;
  for (const b of plan.buildings) {
    const p = toFootprint(b, x, z);
    const dx = p.x - x;
    const dz = p.z - z;
    const d = Math.hypot(dx, dz) || 1e-6;
    const cos = (dx * fx + dz * fz) / d;
    const score = (d + 1) * (cos > 0.5 ? 1 : 2.5 - cos);
    if (score < bestScore) {
      best = b;
      bestScore = score;
    }
  }
  return best;
}

/** The most an arrival heading turns off the street axis towards its building (rad). */
export const ARRIVAL_TURN = 0.18;
/** Half-angle of the cone, and its reach, in which buildings count as ahead. */
const AHEAD_COS = Math.cos((40 * Math.PI) / 180);
const AHEAD_M = 120;

/** Buildings whose footprint centre lies within the cone ahead along `yaw`. */
export function buildingsAhead(plan: CityPlan, x: number, z: number, yaw: number): number {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  let count = 0;
  for (const b of plan.buildings) {
    const c = footprintCentre(b);
    const dx = c.x - x;
    const dz = c.z - z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-6 && d < AHEAD_M && (dx * fx + dz * fz) / d > AHEAD_COS) count++;
  }
  return count;
}

/**
 * Heading on arrival at a checkpoint, the way Street View opens: down the
 * street axis from the road centreline, in whichever direction has more
 * buildings ahead (closer to the building on a tie), turned at most
 * ARRIVAL_TURN towards the building the checkpoint fronts, else the nearest
 * one, so it sits at the edge of the view without filling it.
 */
export function arrivalYaw(plan: CityPlan, nodeId: number): number {
  const node = plan.graph.nodes[nodeId];
  let target = node.facing === undefined ? null : plan.buildings[node.facing];
  if (!target) {
    let bestD = Infinity;
    for (const b of plan.buildings) {
      const d = toFootprint(b, node.x, node.z).distance;
      if (d < bestD) {
        target = b;
        bestD = d;
      }
    }
  }
  const p = toFootprint(target!, node.x, node.z);
  const toward = headingTo(p.x - node.x, p.z - node.z);
  let along: number | null = null;
  let bestAhead = -1;
  for (const exit of exitsOf(plan.graph, nodeId)) {
    const ahead = buildingsAhead(plan, node.x, node.z, exit.yaw);
    const closer =
      along !== null &&
      Math.abs(angleDelta(exit.yaw, toward)) < Math.abs(angleDelta(along, toward));
    if (ahead > bestAhead || (ahead === bestAhead && closer)) {
      along = exit.yaw;
      bestAhead = ahead;
    }
  }
  if (along === null) return toward;
  const delta = angleDelta(toward, along);
  return along + Math.sign(delta) * Math.min(ARRIVAL_TURN, Math.abs(delta));
}
