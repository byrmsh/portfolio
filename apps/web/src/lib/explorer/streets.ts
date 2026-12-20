// The street lattice and its checkpoints (plan revisions 2 and 3, R2.6, R3.2).
//
// Rows of buildings face south onto east-west avenues. Every row also has a
// paved lane in each gap between neighbouring buildings and at its ends, and a
// ring road closes the town on the west and east. Checkpoints (graph nodes)
// sit where these streets cross, in front of every building, and at most
// NODE_SPACING_M apart; edges join neighbours along each street.
//
// Each street stands for a gap on the page: an avenue for the gap between two
// page rows, a lane for the gap between two blocks, a ring road for a page
// margin. Every checkpoint carries its page point (px, py) on that gap's
// midline, which the 2D drop overlay draws and snaps to.

import { LANE_GAP_M, NODE_MERGE_M, NODE_SPACING_M, ROAD_M, SIDEWALK_M } from './constants';
import type { Building, Rect, StreetGraph, StreetNode, StreetSegment } from './types';

export interface RowLayout {
  /** Buildings in the row, west to east. */
  buildings: Building[];
  /** Their blocks' page rects, in the same order. */
  rects: Rect[];
  zFront: number;
  /** Deepest building in the row (m). */
  depth: number;
}

interface Stop {
  /** Position along the street: x for east-west streets, z for north-south ones. */
  at: number;
  /** The same position on the page: px for east-west streets, py for north-south ones. */
  page: number;
  junction: boolean;
  facing?: number;
}

/** Centreline z of the avenue north of row `r` (r = rows.length gives the last, southern one). */
export function avenueZ(rows: RowLayout[], r: number): number {
  const half = SIDEWALK_M + ROAD_M / 2;
  if (r < rows.length) return rows[r].zFront - rows[r].depth - half;
  return rows[rows.length - 1].zFront + half;
}

/** X of the lanes inside and at the ends of a row. */
export function laneXs(row: RowLayout): number[] {
  const b = row.buildings;
  if (!b.length) return [];
  const xs = [b[0].x0 - LANE_GAP_M / 2];
  for (let i = 1; i < b.length; i++) xs.push((b[i - 1].x1 + b[i].x0) / 2);
  xs.push(b[b.length - 1].x1 + LANE_GAP_M / 2);
  return xs;
}

function mergeStops(stops: Stop[]): Stop[] {
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  const out: Stop[] = [];
  for (const stop of sorted) {
    const last = out[out.length - 1];
    if (last && stop.at - last.at < NODE_MERGE_M) {
      // Keep the junction's position; carry over whichever facade is faced.
      if (stop.junction && !last.junction) {
        last.at = stop.at;
        last.page = stop.page;
      }
      last.junction ||= stop.junction;
      last.facing ??= stop.facing;
      continue;
    }
    out.push({ ...stop });
  }
  return out;
}

function densify(stops: Stop[]): Stop[] {
  const out: Stop[] = [];
  for (let i = 0; i < stops.length; i++) {
    out.push(stops[i]);
    const next = stops[i + 1];
    if (!next) break;
    const gap = next.at - stops[i].at;
    const extra = Math.ceil(gap / NODE_SPACING_M) - 1;
    for (let k = 1; k <= extra; k++) {
      const t = k / (extra + 1);
      out.push({
        at: stops[i].at + gap * t,
        page: stops[i].page + (next.page - stops[i].page) * t,
        junction: false,
      });
    }
  }
  return out;
}

class GraphBuilder {
  nodes: StreetNode[] = [];
  adj: Set<number>[] = [];

  nodeAt(x: number, z: number, px: number, py: number, facing?: number): number {
    const existing = this.nodes.find((n) => Math.hypot(n.x - x, n.z - z) < NODE_MERGE_M);
    if (existing) {
      if (facing !== undefined) existing.facing ??= facing;
      return existing.id;
    }
    const id = this.nodes.length;
    const node: StreetNode = { id, x, z, px, py };
    if (facing !== undefined) node.facing = facing;
    this.nodes.push(node);
    this.adj.push(new Set());
    return id;
  }

  link(a: number, b: number) {
    if (a === b) return;
    this.adj[a].add(b);
    this.adj[b].add(a);
  }

  /** Adds a straight street's checkpoints and joins consecutive ones. */
  addLine(stops: Stop[], place: (at: number, page: number) => [number, number, number, number]) {
    const ids = densify(mergeStops(stops)).map((s) => {
      const [x, z, px, py] = place(s.at, s.page);
      return this.nodeAt(x, z, px, py, s.facing);
    });
    for (let i = 1; i < ids.length; i++) this.link(ids[i - 1], ids[i]);
  }

  build(): StreetGraph {
    return { nodes: this.nodes, adj: this.adj.map((s) => [...s].sort((a, b) => a - b)) };
  }
}

export interface Streets {
  segments: StreetSegment[];
  graph: StreetGraph;
  /** X of the west and east ring roads' centrelines. */
  ring: { west: number; east: number };
}

/** Page midlines of the gaps the streets stand for. */
function pageGaps(rows: RowLayout[], pageWidth: number) {
  const tops = rows.map((r) => Math.min(...r.rects.map((q) => q.y)));
  const bottoms = rows.map((r) => Math.max(...r.rects.map((q) => q.y + q.h)));
  const avenues = rows.map((_, a) =>
    a === 0 ? Math.max(2, tops[0] - 16) : (bottoms[a - 1] + tops[a]) / 2,
  );
  avenues.push(bottoms[bottoms.length - 1] + 16);
  // A full-bleed block (a fixed nav bar) has no gutter beside it; the ring
  // roads run down the gutters of the rest, not along the page's edges.
  const rects = rows.flatMap((r) => r.rects);
  const inner = rects.filter((q) => q.x > 4 || q.x + q.w < pageWidth - 4);
  const all = inner.length ? inner : rects;
  const west = Math.max(2, Math.min(...all.map((q) => q.x)) / 2);
  const right = Math.max(...all.map((q) => q.x + q.w));
  const east = Math.min(pageWidth - 2, (right + pageWidth) / 2);
  const lanes = rows.map(({ rects }) => {
    const xs = [(west + rects[0].x) / 2];
    for (let i = 1; i < rects.length; i++)
      xs.push((rects[i - 1].x + rects[i - 1].w + rects[i].x) / 2);
    const last = rects[rects.length - 1];
    xs.push((last.x + last.w + east) / 2);
    return xs;
  });
  return { avenues, west, east, lanes };
}

export function buildStreets(rows: RowLayout[], pageWidth: number): Streets {
  const all = rows.flatMap((r) => r.buildings);
  const half = SIDEWALK_M + ROAD_M / 2;
  const west = Math.min(...all.map((b) => b.x0)) - half;
  const east = Math.max(...all.map((b) => b.x1)) + half;
  const avenues = rows.map((_, r) => avenueZ(rows, r)).concat(avenueZ(rows, rows.length));
  const laneWidth = LANE_GAP_M - 2 * SIDEWALK_M;
  const page = pageGaps(rows, pageWidth);
  // A row's end lane less than a building plot from the ring road only
  // doubles it (on the page, a second line in the same gutter); drop it.
  const plot = half + LANE_GAP_M;
  const rowLanes = rows.map((row, r) =>
    laneXs(row)
      .map((x, i) => ({ x, px: page.lanes[r][i] }))
      .filter(({ x }) => x - west > plot && east - x > plot),
  );

  const segments: StreetSegment[] = [];
  for (const z of avenues)
    segments.push({ kind: 'avenue', ax: west, az: z, bx: east, bz: z, width: ROAD_M });
  for (const x of [west, east]) {
    segments.push({
      kind: 'avenue',
      ax: x,
      az: avenues[0],
      bx: x,
      bz: avenues[avenues.length - 1],
      width: ROAD_M,
    });
  }
  rows.forEach((_, r) => {
    for (const { x } of rowLanes[r]) {
      segments.push({
        kind: 'lane',
        ax: x,
        az: avenues[r],
        bx: x,
        bz: avenues[r + 1],
        width: laneWidth,
      });
    }
  });

  const g = new GraphBuilder();
  avenues.forEach((z, a) => {
    const stops: Stop[] = [
      { at: west, page: page.west, junction: true },
      { at: east, page: page.east, junction: true },
    ];
    // Lanes of the row north (a - 1) end here from above; lanes of row a start here.
    for (const r of [a - 1, a])
      for (const lane of rowLanes[r] ?? [])
        stops.push({ at: lane.x, page: lane.px, junction: true });
    // Buildings of the row north of this avenue face it.
    (rows[a - 1]?.buildings ?? []).forEach((b, i) => {
      const rect = rows[a - 1].rects[i];
      stops.push({
        at: (b.x0 + b.x1) / 2,
        page: rect.x + rect.w / 2,
        junction: false,
        facing: b.id,
      });
    });
    g.addLine(stops, (x, px) => [x, z, px, page.avenues[a]]);
  });
  const ringStops = avenues.map((z, a) => ({ at: z, page: page.avenues[a], junction: true }));
  g.addLine(ringStops, (z, py) => [west, z, page.west, py]);
  g.addLine(ringStops, (z, py) => [east, z, page.east, py]);
  rows.forEach((_, r) => {
    for (const lane of rowLanes[r]) {
      g.addLine(
        [
          { at: avenues[r], page: page.avenues[r], junction: true },
          { at: avenues[r + 1], page: page.avenues[r + 1], junction: true },
        ],
        (z, py) => [lane.x, z, lane.px, py],
      );
    }
  });

  return { segments, graph: g.build(), ring: { west, east } };
}

// ---------------------------------------------------------------------------
// Graph queries. Yaw is the camera heading in radians: 0 looks north (-Z) and
// positive yaw turns left (towards -X), matching three.js rotation.y.

export function headingTo(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

/** Signed smallest difference a - b, in (-PI, PI]. */
export function angleDelta(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

export interface Exit {
  to: number;
  yaw: number;
  length: number;
}

/** The ways out of a checkpoint, one per edge. */
export function exitsOf(graph: StreetGraph, nodeId: number): Exit[] {
  const n = graph.nodes[nodeId];
  return graph.adj[nodeId].map((to) => {
    const m = graph.nodes[to];
    return { to, yaw: headingTo(m.x - n.x, m.z - n.z), length: Math.hypot(m.x - n.x, m.z - n.z) };
  });
}

/** The exit closest to `yaw`, if one lies within `maxAngle` radians of it. */
export function exitToward(
  graph: StreetGraph,
  nodeId: number,
  yaw: number,
  maxAngle = Math.PI / 4,
): Exit | null {
  let best: Exit | null = null;
  let bestDelta = maxAngle;
  for (const exit of exitsOf(graph, nodeId)) {
    const d = Math.abs(angleDelta(exit.yaw, yaw));
    if (d <= bestDelta) {
      best = exit;
      bestDelta = d;
    }
  }
  return best;
}

/**
 * Checkpoints from `from` towards a ground point: leave by the exit facing the
 * point, then keep going straight while that brings us closer to it.
 * Returns the path including `from`, or null when no exit faces the point.
 */
export function walkToward(
  graph: StreetGraph,
  from: number,
  x: number,
  z: number,
): number[] | null {
  const start = graph.nodes[from];
  const first = exitToward(graph, from, headingTo(x - start.x, z - start.z), Math.PI / 3);
  if (!first) return null;
  const path = [from, first.to];
  const dist = (id: number) => Math.hypot(graph.nodes[id].x - x, graph.nodes[id].z - z);
  let yaw = first.yaw;
  while (path.length < 64) {
    const here = path[path.length - 1];
    const next = exitToward(graph, here, yaw, 0.05);
    if (!next || path.includes(next.to) || dist(next.to) >= dist(here)) break;
    path.push(next.to);
    yaw = next.yaw;
  }
  return path;
}

export function nearestNode(graph: StreetGraph, x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (const n of graph.nodes) {
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bestD) {
      best = n.id;
      bestD = d;
    }
  }
  return best;
}

export function frontNodeOf(graph: StreetGraph, buildingId: number): number | null {
  return graph.nodes.find((n) => n.facing === buildingId)?.id ?? null;
}

/** Shortest route between two checkpoints by street length (Dijkstra), including both ends. */
export function shortestPath(graph: StreetGraph, from: number, to: number): number[] | null {
  const n = graph.nodes.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  dist[from] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++)
      if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0) return null;
    if (u === to) break;
    done[u] = true;
    for (const v of graph.adj[u]) {
      const d =
        dist[u] +
        Math.hypot(graph.nodes[u].x - graph.nodes[v].x, graph.nodes[u].z - graph.nodes[v].z);
      if (d < dist[v]) {
        dist[v] = d;
        prev[v] = u;
      }
    }
  }
  const path = [to];
  while (path[0] !== from) path.unshift(prev[path[0]]);
  return path;
}

/** The checkpoint nearest a page point (document px), by its page position. */
export function nearestNodeOnPage(
  graph: StreetGraph,
  x: number,
  y: number,
  allowed?: ReadonlySet<number>,
): number {
  let best = 0;
  let bestD = Infinity;
  for (const n of graph.nodes) {
    if (allowed && !allowed.has(n.id)) continue;
    const d = (n.px - x) ** 2 + (n.py - y) ** 2;
    if (d < bestD) {
      best = n.id;
      bestD = d;
    }
  }
  return best;
}

/** Every street edge once, as node id pairs. */
export function edgesOf(graph: StreetGraph): [number, number][] {
  const out: [number, number][] = [];
  graph.adj.forEach((list, a) => {
    for (const b of list) if (a < b) out.push([a, b]);
  });
  return out;
}

/** Length of the shortest street route between two checkpoints (m), or Infinity. */
export function routeLength(graph: StreetGraph, path: number[] | null): number {
  if (!path) return Infinity;
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const a = graph.nodes[path[i - 1]];
    const b = graph.nodes[path[i]];
    length += Math.hypot(a.x - b.x, a.z - b.z);
  }
  return length;
}

/**
 * The page point (document px) for a ground position: projected onto the
 * nearest street edge and interpolated between the page points of its two
 * checkpoints, so a visitor gliding along a street moves smoothly across the
 * page too.
 */
export function pagePoint(graph: StreetGraph, x: number, z: number): { px: number; py: number } {
  let best: { px: number; py: number } | null = null;
  let bestD = Infinity;
  for (const [a, b] of edgesOf(graph)) {
    const p = graph.nodes[a];
    const q = graph.nodes[b];
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - p.x) * dx + (z - p.z) * dz) / len2)) : 0;
    const d = Math.hypot(p.x + dx * t - x, p.z + dz * t - z);
    if (d < bestD) {
      bestD = d;
      best = { px: p.px + (q.px - p.px) * t, py: p.py + (q.py - p.py) * t };
    }
  }
  if (best) return best;
  const n = graph.nodes[nearestNode(graph, x, z)];
  return n ? { px: n.px, py: n.py } : { px: 0, py: 0 };
}

/** Within this many px of the same page border, an edge counts as running along it. */
const BORDER_PX = 6;

/**
 * The street edges to draw over a page `width` x `height` px: all but those
 * running along a page border, which would only trace the page's outline.
 */
export function pageEdges(graph: StreetGraph, width: number, height: number): [number, number][] {
  return edgesOf(graph).filter(([a, b]) => {
    const [p, q] = [graph.nodes[a], graph.nodes[b]];
    const both = (test: (n: StreetNode) => boolean) => test(p) && test(q);
    return !(
      both((n) => n.px <= BORDER_PX) ||
      both((n) => n.px >= width - BORDER_PX) ||
      both((n) => n.py <= BORDER_PX) ||
      both((n) => n.py >= height - BORDER_PX)
    );
  });
}
