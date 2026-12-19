import { describe, expect, it } from 'vitest';
import { buildingInView, packRows, pageRows, planCity } from './city';
import { LANE_GAP_M, NODE_SPACING_M, PX_TO_M, ROAD_M, SIDEWALK_M } from './constants';
import { exitsOf, frontNodeOf, nearestNode, shortestPath, walkToward } from './streets';
import type { BlockSpec, CityPlan } from './types';

let nextId = 1;
function block(
  x: number,
  y: number,
  w: number,
  h: number,
  crop?: { y0: number; y1: number; index: number; count: number },
): BlockSpec {
  const nodeId = crop && crop.index > 0 ? nextId - 1 : nextId++;
  return {
    id: `b${nodeId}${crop ? `.${crop.index}` : ''}`,
    kind: 'content',
    nodeId,
    rect: { x, y, w, h },
    crop: crop ? { y0: crop.y0, y1: crop.y1 } : { y0: 0, y1: h },
    part: crop ? { index: crop.index, count: crop.count } : { index: 0, count: 1 },
    label: `block ${nodeId}`,
  };
}

/** A 2 x 3 grid of 330 x 240 px cards. */
const grid = () =>
  [0, 1].flatMap((r) => [0, 1, 2].map((c) => block(128 + c * 350, 300 + r * 260, 330, 240)));

function overlaps(a: { x0: number; x1: number; z0: number; z1: number }, b: typeof a) {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
}

function connected(plan: CityPlan) {
  const seen = new Set([0]);
  const queue = [0];
  while (queue.length)
    for (const n of plan.graph.adj[queue.pop()!]) if (!seen.has(n)) (seen.add(n), queue.push(n));
  return seen.size === plan.graph.nodes.length;
}

describe('pageRows and packRows', () => {
  it('groups blocks that share a page row and keeps x order', () => {
    const blocks = grid();
    const rows = pageRows([...blocks].reverse());
    expect(rows.map((r) => r.map((b) => b.rect.x))).toEqual([
      [128, 478, 828],
      [128, 478, 828],
    ]);
  });

  it('keeps the chunks of one element together and in order', () => {
    const parts = [0, 1, 2].map((i) =>
      block(0, 0, 700, 3000, { y0: i * 1000, y1: (i + 1) * 1000, index: i, count: 3 }),
    );
    const rows = pageRows([parts[2], parts[0], parts[1]]);
    expect(rows).toHaveLength(1);
    expect(rows[0].map((b) => b.part.index)).toEqual([0, 1, 2]);
  });

  it('packs page rows into street rows up to the target width', () => {
    const rows = pageRows(grid());
    // Each page row is 3 x 3.9 m + 2 lanes, about 22 m: two do not fit in 34 m.
    expect(packRows(rows, 34)).toHaveLength(2);
    expect(packRows(rows, 60)).toHaveLength(1);
  });
});

describe('planCity', () => {
  const plan = planCity(grid());

  it('makes one building per block at 1 px = 1 cm', () => {
    expect(plan.buildings).toHaveLength(6);
    for (const b of plan.buildings) {
      expect(b.facade.w).toBeCloseTo(330 * PX_TO_M);
      expect(b.facade.h).toBeCloseTo(240 * PX_TO_M);
      expect(b.height).toBeGreaterThan(b.facade.h);
      expect(b.depth).toBeGreaterThanOrEqual(3);
      expect(b.depth).toBeLessThanOrEqual(8);
    }
  });

  it('never overlaps footprints and leaves at least a lane between neighbours', () => {
    const fp = plan.buildings.map((b) => ({
      x0: b.x0,
      x1: b.x1,
      z0: b.zFront - b.depth,
      z1: b.zFront,
    }));
    for (let i = 0; i < fp.length; i++)
      for (let j = i + 1; j < fp.length; j++) expect(overlaps(fp[i], fp[j])).toBe(false);
    const row0 = plan.buildings.filter((b) => b.row === 0);
    for (let i = 1; i < row0.length; i++)
      expect(row0[i].x0 - row0[i - 1].x1).toBeCloseTo(LANE_GAP_M);
  });

  it('leaves a full street (two sidewalks and the road) between rows', () => {
    const [a, b] = [0, 1].map((r) => plan.buildings.find((x) => x.row === r)!);
    const back =
      b.zFront - Math.max(...plan.buildings.filter((x) => x.row === 1).map((x) => x.depth));
    expect(back - a.zFront).toBeCloseTo(2 * SIDEWALK_M + ROAD_M);
  });

  it('builds a connected street graph with a checkpoint in front of every facade', () => {
    expect(connected(plan)).toBe(true);
    for (const b of plan.buildings) {
      const id = frontNodeOf(plan.graph, b.id);
      expect(id).not.toBeNull();
      const n = plan.graph.nodes[id!];
      expect(n.x).toBeCloseTo((b.x0 + b.x1) / 2);
      expect(n.z - b.zFront).toBeCloseTo(SIDEWALK_M + ROAD_M / 2);
    }
  });

  it('keeps the adjacency symmetric, edges axis-aligned and no longer than the node spacing', () => {
    plan.graph.adj.forEach((list, a) => {
      for (const b of list) {
        expect(plan.graph.adj[b]).toContain(a);
        const [p, q] = [plan.graph.nodes[a], plan.graph.nodes[b]];
        expect(Math.min(Math.abs(p.x - q.x), Math.abs(p.z - q.z))).toBeLessThan(1e-6);
        expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThanOrEqual(NODE_SPACING_M + 1e-6);
      }
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(4);
    });
  });

  it('puts no checkpoint inside a footprint or its sidewalk', () => {
    for (const n of plan.graph.nodes) {
      for (const b of plan.buildings) {
        const inside =
          n.x > b.x0 - SIDEWALK_M + 0.01 &&
          n.x < b.x1 + SIDEWALK_M - 0.01 &&
          n.z > b.zFront - b.depth - SIDEWALK_M + 0.01 &&
          n.z < b.zFront + SIDEWALK_M - 0.01;
        expect(inside).toBe(false);
      }
    }
  });

  it('gives a single column page a boulevard of shopfronts', () => {
    const column = [0, 1, 2, 3].map((i) => block(16, i * 300, 358, 280));
    const boulevard = planCity(column);
    expect(new Set(boulevard.buildings.map((b) => b.row)).size).toBe(1);
    expect(connected(boulevard)).toBe(true);
  });

  it('plans a 1500 m page quickly', () => {
    const blocks = Array.from({ length: 60 }, (_, i) =>
      block(100 + (i % 3) * 350, Math.floor(i / 3) * 1200, 330, 1100),
    );
    const t0 = performance.now();
    const big = planCity(blocks);
    expect(performance.now() - t0).toBeLessThan(30);
    expect(connected(big)).toBe(true);
  });
});

describe('street queries', () => {
  const plan = planCity(grid());
  const b = plan.buildings[4];
  const front = frontNodeOf(plan.graph, b.id)!;

  it('offers exits along the avenue from a facade checkpoint', () => {
    const yaws = exitsOf(plan.graph, front).map((e) => Math.round((e.yaw * 180) / Math.PI));
    expect(yaws.sort()).toEqual([-90, 90]);
  });

  it('walks toward a ground point along a straight street', () => {
    const n = plan.graph.nodes[front];
    const path = walkToward(plan.graph, front, n.x + 40, n.z)!;
    expect(path[0]).toBe(front);
    expect(path.length).toBeGreaterThan(2);
    for (const id of path) expect(plan.graph.nodes[id].z).toBeCloseTo(n.z);
    expect(walkToward(plan.graph, front, n.x, n.z - 30)).toBeNull();
  });

  it('finds the nearest checkpoint and the building in view', () => {
    const n = plan.graph.nodes[front];
    expect(nearestNode(plan.graph, n.x + 0.3, n.z - 0.2)).toBe(front);
    expect(buildingInView(plan, n.x, n.z, 0).id).toBe(b.id);
  });

  it('routes between two facades along the streets', () => {
    const a = frontNodeOf(plan.graph, plan.buildings[0].id)!;
    const path = shortestPath(plan.graph, a, front)!;
    expect(path[0]).toBe(a);
    expect(path[path.length - 1]).toBe(front);
    for (let i = 1; i < path.length; i++) expect(plan.graph.adj[path[i - 1]]).toContain(path[i]);
    expect(shortestPath(plan.graph, front, front)).toEqual([front]);
  });
});
