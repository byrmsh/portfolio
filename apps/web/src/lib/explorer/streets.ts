// The street lattice and its checkpoints (plan revision 2, R2.6).
//
// Rows of buildings face south onto east-west avenues. Every row also has a
// paved lane in each gap between neighbouring buildings and at its ends, and a
// ring road closes the city on the west and east. Checkpoints (graph nodes)
// sit where these streets cross, in front of every facade, and at most
// NODE_SPACING_M apart; edges join neighbours along each street.

import { LANE_GAP_M, NODE_MERGE_M, NODE_SPACING_M, ROAD_M, SIDEWALK_M } from './constants';
import type { Building, StreetGraph, StreetNode, StreetSegment } from './types';

export interface RowLayout {
  /** Buildings in the row, west to east. */
  buildings: Building[];
  zFront: number;
  /** Deepest building in the row (m). */
  depth: number;
}

interface Stop {
  /** Position along the street: x for east-west streets, z for north-south ones. */
  at: number;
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
      if (stop.junction && !last.junction) last.at = stop.at;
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
    for (let k = 1; k <= extra; k++)
      out.push({ at: stops[i].at + (gap * k) / (extra + 1), junction: false });
  }
  return out;
}

class GraphBuilder {
  nodes: StreetNode[] = [];
  adj: Set<number>[] = [];

  nodeAt(x: number, z: number, facing?: number): number {
    const existing = this.nodes.find((n) => Math.hypot(n.x - x, n.z - z) < NODE_MERGE_M);
    if (existing) {
      if (facing !== undefined) existing.facing ??= facing;
      return existing.id;
    }
    const id = this.nodes.length;
    this.nodes.push(facing === undefined ? { id, x, z } : { id, x, z, facing });
    this.adj.push(new Set());
    return id;
  }

  link(a: number, b: number) {
    if (a === b) return;
    this.adj[a].add(b);
    this.adj[b].add(a);
  }

  /** Adds a straight street's checkpoints and joins consecutive ones. */
  addLine(stops: Stop[], place: (at: number) => [number, number]) {
    const ids = densify(mergeStops(stops)).map((s) => {
      const [x, z] = place(s.at);
      return this.nodeAt(x, z, s.facing);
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

export function buildStreets(rows: RowLayout[]): Streets {
  const all = rows.flatMap((r) => r.buildings);
  const half = SIDEWALK_M + ROAD_M / 2;
  const west = Math.min(...all.map((b) => b.x0)) - half;
  const east = Math.max(...all.map((b) => b.x1)) + half;
  const avenues = rows.map((_, r) => avenueZ(rows, r)).concat(avenueZ(rows, rows.length));
  const laneWidth = LANE_GAP_M - 2 * SIDEWALK_M;
  // A row's end lane right beside the ring road would double it; drop it.
  const rowLanes = rows.map((row) => laneXs(row).filter((x) => x - west > half && east - x > half));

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
    for (const x of rowLanes[r]) {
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
      { at: west, junction: true },
      { at: east, junction: true },
    ];
    // Lanes of the row north (a - 1) end here from above; lanes of row a start here.
    for (const r of [a - 1, a])
      for (const x of rowLanes[r] ?? []) stops.push({ at: x, junction: true });
    // Facades of the row north of this avenue face it.
    for (const b of rows[a - 1]?.buildings ?? [])
      stops.push({ at: (b.x0 + b.x1) / 2, junction: false, facing: b.id });
    g.addLine(stops, (x) => [x, z]);
  });
  const ringStops = avenues.map((z) => ({ at: z, junction: true }));
  for (const x of [west, east]) g.addLine(ringStops, (z) => [x, z]);
  rows.forEach((_, r) => {
    for (const x of rowLanes[r]) {
      g.addLine(
        [
          { at: avenues[r], junction: true },
          { at: avenues[r + 1], junction: true },
        ],
        (z) => [x, z],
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
