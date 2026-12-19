// Block list to city plan: buildings on a street lattice (plan revision 2, R2.4).
//
// The page's reading order is kept: blocks that share a page row stay
// together, west to east, and page rows are packed into street rows of about
// TARGET_ROW_M before wrapping to the next street south. A block's content is
// its building's south facade at 1 px = 1 cm; chunks of a split block stand
// side by side like successive shopfronts.

import {
  CORNICE_M,
  UPPER_STOREY_M,
  DEPTH_MAX_M,
  DEPTH_MIN_M,
  DEPTH_PER_WIDTH,
  FRAME_M,
  LANE_GAP_M,
  PLINTH_M,
  PX_TO_M,
  ROAD_M,
  SIDEWALK_M,
  TARGET_ROW_M,
} from './constants';
import { buildStreets, type RowLayout } from './streets';
import type { BlockSpec, Building, CityPlan, Rect } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Blocks grouped by source element, so the chunks of one element stay in order. */
interface Unit {
  rect: Rect;
  blocks: BlockSpec[];
}

function unitsOf(blocks: BlockSpec[]): Unit[] {
  const byNode = new Map<number, Unit>();
  for (const block of blocks) {
    const unit = byNode.get(block.nodeId);
    if (unit) unit.blocks.push(block);
    else byNode.set(block.nodeId, { rect: block.rect, blocks: [block] });
  }
  for (const unit of byNode.values()) unit.blocks.sort((a, b) => a.part.index - b.part.index);
  return [...byNode.values()];
}

/** Units that overlap vertically by more than a quarter of the shorter one share a page row. */
export function pageRows(blocks: BlockSpec[]): BlockSpec[][] {
  const units = unitsOf(blocks).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const bands: { bottom: number; units: Unit[] }[] = [];
  for (const unit of units) {
    const band = bands[bands.length - 1];
    const overlap = band ? band.bottom - unit.rect.y : -1;
    if (band && overlap > 0.25 * Math.min(unit.rect.h, band.bottom - band.units[0].rect.y)) {
      band.units.push(unit);
      band.bottom = Math.max(band.bottom, unit.rect.y + unit.rect.h);
    } else {
      bands.push({ bottom: unit.rect.y + unit.rect.h, units: [unit] });
    }
  }
  return bands.map((band) =>
    band.units.sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y).flatMap((u) => u.blocks),
  );
}

export function facadeSize(block: BlockSpec) {
  return { w: block.rect.w * PX_TO_M, h: (block.crop.y1 - block.crop.y0) * PX_TO_M };
}

export function footprintWidth(block: BlockSpec): number {
  return facadeSize(block).w + 2 * FRAME_M;
}

const rowWidth = (items: BlockSpec[]) =>
  items.reduce((sum, b) => sum + footprintWidth(b), 0) + Math.max(0, items.length - 1) * LANE_GAP_M;

/** Greedy wrap of page rows into street rows; a page row wider than the target wraps by block. */
export function packRows(rows: BlockSpec[][], target = TARGET_ROW_M): BlockSpec[][] {
  const out: BlockSpec[][] = [];
  let current: BlockSpec[] = [];
  const flush = () => {
    if (current.length) out.push(current);
    current = [];
  };
  for (const row of rows) {
    if (current.length && rowWidth([...current, ...row]) <= target) {
      current.push(...row);
      continue;
    }
    flush();
    if (rowWidth(row) <= target) {
      current = [...row];
      continue;
    }
    for (const block of row) {
      if (current.length && rowWidth([...current, block]) > target) flush();
      current.push(block);
    }
  }
  flush();
  return out;
}

export function planCity(blocks: BlockSpec[], target = TARGET_ROW_M): CityPlan {
  if (!blocks.length) throw new Error('planCity needs at least one block');
  const streetRows = packRows(pageRows(blocks), target);
  const buildings: Building[] = [];
  const rows: RowLayout[] = [];
  let zFront = 0;

  streetRows.forEach((items, r) => {
    let x = -rowWidth(items) / 2;
    const placed = items.map((block) => {
      const facade = facadeSize(block);
      const width = footprintWidth(block);
      const building: Building = {
        id: buildings.length,
        blockId: block.id,
        x0: x,
        x1: x + width,
        zFront: 0,
        depth: clamp(width * DEPTH_PER_WIDTH, DEPTH_MIN_M, DEPTH_MAX_M),
        facade,
        height: PLINTH_M + facade.h + UPPER_STOREY_M + CORNICE_M,
        row: r,
      };
      buildings.push(building);
      x += width + LANE_GAP_M;
      return building;
    });
    const depth = Math.max(...placed.map((b) => b.depth));
    // Each row stands a full street (two sidewalks and the road) south of the previous one.
    zFront += r === 0 ? 0 : 2 * SIDEWALK_M + ROAD_M + depth;
    for (const b of placed) b.zFront = zFront;
    rows.push({ buildings: placed, zFront, depth });
  });

  const { segments, graph, ring } = buildStreets(rows);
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

/** Centre of a building's content panel, in world metres. */
export function facadeCenter(b: Building): { x: number; y: number; z: number } {
  return { x: (b.x0 + b.x1) / 2, y: PLINTH_M + b.facade.h / 2, z: b.zFront };
}

/**
 * The building a viewer at (x, z) looking along `yaw` is reading: the facade
 * in front of them that is nearest, weighting off-axis facades down.
 * Falls back to the nearest facade overall.
 */
export function buildingInView(plan: CityPlan, x: number, z: number, yaw: number): Building {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  let best = plan.buildings[0];
  let bestScore = Infinity;
  for (const b of plan.buildings) {
    const c = facadeCenter(b);
    const dx = c.x - x;
    const dz = c.z - z;
    const d = Math.hypot(dx, dz) || 1e-6;
    const cos = (dx * fx + dz * fz) / d;
    // Facades face south: only those north of the viewer are readable.
    const visible = z >= b.zFront - 0.5;
    const score = d * (visible ? 1 : 3) * (cos > 0.5 ? 1 : 2.5 - cos);
    if (score < bestScore) {
      best = b;
      bestScore = score;
    }
  }
  return best;
}
