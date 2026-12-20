import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_TURN,
  arrivalYaw,
  buildingsAhead,
  buildingInView,
  footprintOf,
  pageRows,
  planCity,
} from './city';
import { FOOTPRINT_PER_PX, LANE_GAP_M, NODE_SPACING_M, ROAD_M, SIDEWALK_M } from './constants';
import {
  angleDelta,
  edgesOf,
  exitsOf,
  frontNodeOf,
  headingTo,
  nearestNode,
  nearestNodeOnPage,
  pagePoint,
  shortestPath,
  walkToward,
} from './streets';
import type { BlockSpec, CityPlan } from './types';

let nextId = 1;
function block(x: number, y: number, w: number, h: number): BlockSpec {
  const nodeId = nextId++;
  return {
    id: `b${nodeId}`,
    kind: 'content',
    nodeId,
    rect: { x, y, w, h },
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

describe('pageRows', () => {
  it('groups blocks that share a page row and keeps x order', () => {
    const blocks = grid();
    const rows = pageRows([...blocks].reverse());
    expect(rows.map((r) => r.map((b) => b.rect.x))).toEqual([
      [128, 478, 828],
      [128, 478, 828],
    ]);
  });
});

describe('planCity', () => {
  const plan = planCity(grid());

  it('makes one building per block, its footprint following the page size', () => {
    expect(plan.buildings).toHaveLength(6);
    for (const b of plan.buildings) {
      expect(b.x1 - b.x0).toBeCloseTo(330 * FOOTPRINT_PER_PX);
      expect(b.depth).toBeCloseTo(240 * FOOTPRINT_PER_PX);
      expect(b.design.archetype).toBe('house');
    }
  });

  it('clamps footprints so a long post stays walkable', () => {
    expect(footprintOf(block(0, 0, 700, 9000))).toEqual({ width: 21, depth: 60 });
    expect(footprintOf(block(0, 0, 1280, 56))).toEqual({ width: 38.4, depth: 6 });
  });

  it('keeps columns aligned across rows', () => {
    const xs = (r: number) => plan.buildings.filter((b) => b.row === r).map((b) => b.x0);
    expect(xs(0)).toEqual(xs(1));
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
      expect(row0[i].x0 - row0[i - 1].x1).toBeGreaterThanOrEqual(LANE_GAP_M - 1e-9);
  });

  it('leaves a full street (two sidewalks and the road) between rows', () => {
    const [a, b] = [0, 1].map((r) => plan.buildings.find((x) => x.row === r)!);
    const back =
      b.zFront - Math.max(...plan.buildings.filter((x) => x.row === 1).map((x) => x.depth));
    expect(back - a.zFront).toBeCloseTo(2 * SIDEWALK_M + ROAD_M);
  });

  it('builds a connected street graph with a checkpoint in front of every building', () => {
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

  it('gives a single column page one building per row between ring roads', () => {
    const column = [0, 1, 2, 3].map((i) => block(16, i * 300, 358, 280));
    const town = planCity(column);
    expect(new Set(town.buildings.map((b) => b.row)).size).toBe(4);
    expect(connected(town)).toBe(true);
  });

  it('plans a 1500 m page as one connected street network', () => {
    const blocks = Array.from({ length: 60 }, (_, i) =>
      block(100 + (i % 3) * 350, Math.floor(i / 3) * 1200, 330, 1100),
    );
    const big = planCity(blocks);
    expect(big.buildings).toHaveLength(60);
    expect(connected(big)).toBe(true);
  });
});

describe('page coordinates of the streets', () => {
  const blocks = grid();
  const plan = planCity(blocks, { pageWidth: 1280 });

  it('puts the avenue between the two page rows on the gap midline', () => {
    const avenue1 = plan.graph.nodes.filter(
      (n) => Math.abs(n.z - (plan.buildings[0].zFront + SIDEWALK_M + ROAD_M / 2)) < 1e-6,
    );
    expect(avenue1.length).toBeGreaterThan(3);
    for (const n of avenue1) expect(n.py).toBeCloseTo((540 + 560) / 2);
  });

  it('puts lanes in the gaps between cards and ring roads in the margins', () => {
    const pxs = new Set(plan.graph.nodes.map((n) => Math.round(n.px)));
    expect(pxs).toContain(468); // between the cards at 128 + 330 and 478
    expect(pxs).toContain(64); // the west margin's midline
    expect(pxs).toContain(1219); // the east margin's midline
  });

  it('never draws a street through a block', () => {
    for (const [a, b] of edgesOf(plan.graph)) {
      const [p, q] = [plan.graph.nodes[a], plan.graph.nodes[b]];
      for (let t = 0.05; t < 1; t += 0.1) {
        const x = p.px + (q.px - p.px) * t;
        const y = p.py + (q.py - p.py) * t;
        const inside = blocks.some(
          (r) => x > r.rect.x && x < r.rect.x + r.rect.w && y > r.rect.y && y < r.rect.y + r.rect.h,
        );
        expect(inside).toBe(false);
      }
    }
  });

  it('maps a ground point to the page along its street', () => {
    const [a, b] = edgesOf(plan.graph)[0];
    const [p, q] = [plan.graph.nodes[a], plan.graph.nodes[b]];
    expect(pagePoint(plan.graph, p.x, p.z)).toEqual({ px: p.px, py: p.py });
    const mid = pagePoint(plan.graph, (p.x + q.x) / 2, (p.z + q.z) / 2);
    expect(mid.px).toBeCloseTo((p.px + q.px) / 2);
    expect(mid.py).toBeCloseTo((p.py + q.py) / 2);
  });

  it('snaps a drop on a card to the street in front of it', () => {
    const card = plan.buildings[4];
    const r = blocks[4].rect;
    const node = nearestNodeOnPage(plan.graph, r.x + r.w / 2, r.y + r.h - 10);
    expect(node).toBe(frontNodeOf(plan.graph, card.id));
  });

  it('arrives looking down the street, towards more buildings, turned slightly to the card', () => {
    const node = frontNodeOf(plan.graph, plan.buildings[4].id)!;
    const n = plan.graph.nodes[node];
    const yaw = arrivalYaw(plan, node);
    // The card is due north (yaw 0); the avenue runs east-west.
    expect(Math.abs(angleDelta(yaw, 0))).toBeCloseTo(Math.PI / 2 - ARRIVAL_TURN);
    const along = yaw + Math.sign(angleDelta(yaw, 0)) * ARRIVAL_TURN;
    const back = along + Math.PI;
    expect(buildingsAhead(plan, n.x, n.z, along)).toBeGreaterThanOrEqual(
      buildingsAhead(plan, n.x, n.z, back),
    );
  });

  it('looks down a ring road, turned towards the nearest building', () => {
    const west = plan.graph.nodes.reduce((a, n) => (n.x < a.x ? n : a));
    const ring = plan.graph.nodes.find(
      (n) => n.x === west.x && n.z > plan.buildings[0].zFront - 2 && n.z < plan.buildings[0].zFront,
    );
    expect(ring).toBeDefined();
    const off = Math.abs(angleDelta(arrivalYaw(plan, ring!.id), headingTo(1, 0)));
    expect(off).toBeCloseTo(Math.PI / 2 - ARRIVAL_TURN);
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
