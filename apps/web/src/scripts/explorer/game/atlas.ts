// The world atlas projected for the guess map: world-atlas countries-50m
// (TopoJSON) through Equal Earth into a base frame of BASE_W x BASE_H px.
// This part touches no DOM, so it runs in a worker (atlas-worker.ts) and the
// page only turns its flat point arrays into Path2D objects (world.ts).
//
// Every shape is kept at a few levels of detail: level 0 has every point,
// and each later level keeps a point only once it is LEVEL_EPS[level] base
// px from the last one kept, so a zoomed-out view draws a fraction of them.

import { geoCentroid, geoEqualEarth, geoGraticule10, geoPath, type ExtendedFeature } from 'd3';
import { feature, mesh } from 'topojson-client';
import { codeOfFeature } from '../../../lib/geo/countries';

export const BASE_W = 1000;
export const BASE_H = 520;
export const LEVEL_EPS = [0, 0.6, 1.6];
/** The coasts have one coarser level, for the wide soft shallows. */
export const COAST_EPS = [...LEVEL_EPS, 3.2];
const LAND_TONES = 4;

/** One level of a shape: its points, where each ring (or line) starts, and which rings close. */
export interface Rings {
  xy: Float32Array;
  starts: Uint32Array;
  closed: Uint8Array;
}

export interface AtlasCountry {
  code: string;
  levels: Rings[];
  box: [number, number, number, number];
  cx: number;
  cy: number;
  body: [number, number, number, number];
  bodyArea: number;
  area: number;
  tone: number;
}

export interface Atlas {
  countries: AtlasCountry[];
  borders: Rings[];
  coasts: Rings[];
  graticule: Rings[];
  sphere: Rings[];
}

/** A d3-geo path context writing every level of detail in one pass. */
class RingSink {
  private readonly xy: number[][];
  private readonly starts: number[][];
  private readonly closed: number[][];
  private readonly last: number[][];
  private readonly pending: boolean[];
  private px = 0;
  private py = 0;

  constructor(private readonly eps: number[]) {
    this.xy = eps.map(() => []);
    this.starts = eps.map(() => []);
    this.closed = eps.map(() => []);
    this.last = eps.map(() => [0, 0]);
    this.pending = eps.map(() => false);
  }

  get empty() {
    return !this.starts[0].length;
  }

  moveTo(x: number, y: number) {
    this.flush();
    for (let i = 0; i < this.eps.length; i++) {
      this.starts[i].push(this.xy[i].length / 2);
      this.closed[i].push(0);
      this.xy[i].push(x, y);
      this.last[i][0] = x;
      this.last[i][1] = y;
    }
  }

  lineTo(x: number, y: number) {
    this.xy[0].push(x, y);
    for (let i = 1; i < this.eps.length; i++) {
      const l = this.last[i];
      const dx = x - l[0];
      const dy = y - l[1];
      if (dx * dx + dy * dy >= this.eps[i] * this.eps[i]) {
        this.xy[i].push(x, y);
        l[0] = x;
        l[1] = y;
        this.pending[i] = false;
      } else {
        this.pending[i] = true;
      }
    }
    this.px = x;
    this.py = y;
  }

  closePath() {
    this.flush();
    for (const c of this.closed) c[c.length - 1] = 1;
  }

  arc() {
    // Points are not drawn: the countries are polygons and the borders lines.
  }

  /** The last point of a line always lands, so rings and lines end where they should. */
  private flush() {
    for (let i = 1; i < this.eps.length; i++) {
      if (this.pending[i]) this.xy[i].push(this.px, this.py);
      this.pending[i] = false;
    }
  }

  done(): Rings[] {
    this.flush();
    return this.eps.map((_, i) => ({
      xy: Float32Array.from(this.xy[i]),
      starts: Uint32Array.from(this.starts[i]),
      closed: Uint8Array.from(this.closed[i]),
    }));
  }
}

type Topology = Parameters<typeof feature>[0];
type CountryFeature = ExtendedFeature<GeoJSON.Geometry, { name: string }>;

export function projectAtlas(topo: Topology): Atlas {
  const object = topo.objects.countries as Parameters<typeof mesh>[1];
  const fc = (feature as (t: Topology, o: unknown) => unknown)(topo, object) as {
    features: CountryFeature[];
  };
  const sphere = { type: 'Sphere' } as const;
  const projection = geoEqualEarth().fitSize([BASE_W, BASE_H], sphere);
  const path = geoPath(projection);
  type Shape = Parameters<typeof path>[0];
  const draw = (sink: RingSink, shape: Shape) =>
    geoPath(projection, sink as unknown as CanvasRenderingContext2D)(shape);
  const ringsOf = (shape: Shape, eps = LEVEL_EPS) => {
    const sink = new RingSink(eps);
    draw(sink, shape);
    return sink.done();
  };
  const groups = new Map<string, CountryFeature[]>();
  for (const f of fc.features) {
    const code = codeOfFeature(f.id as string | undefined, f.properties?.name);
    if (!code) continue;
    const list = groups.get(code) ?? [];
    list.push(f);
    groups.set(code, list);
  }
  const countries: AtlasCountry[] = [];
  for (const [code, features] of groups) {
    const sink = new RingSink(LEVEL_EPS);
    let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    let area = 0;
    let main: GeoJSON.Geometry | null = null;
    let mainArea = -1;
    for (const f of features) {
      draw(sink, f);
      const [[x0, y0], [x1, y1]] = path.bounds(f);
      if (!Number.isFinite(x0)) continue;
      box = [
        Math.min(box[0], x0),
        Math.min(box[1], y0),
        Math.max(box[2], x1),
        Math.max(box[3], y1),
      ];
      area += path.area(f);
      // The largest single polygon: France's mainland, not France with
      // French Guiana, whose joint centre falls in the Atlantic.
      const g = f.geometry;
      const pieces: GeoJSON.Geometry[] =
        g?.type === 'MultiPolygon'
          ? g.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }))
          : g
            ? [g]
            : [];
      for (const piece of pieces) {
        const a = path.area(piece);
        if (a > mainArea) [main, mainArea] = [piece, a];
      }
    }
    if (sink.empty || !Number.isFinite(box[0]) || !main) continue;
    // A country spanning the antimeridian (Russia, Fiji) centres on its main body.
    const [cx, cy] = projection(geoCentroid(main)) ?? [
      (box[0] + box[2]) / 2,
      (box[1] + box[3]) / 2,
    ];
    const [[b0, b1], [b2, b3]] = path.bounds(main);
    const tone = [...code].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % LAND_TONES;
    countries.push({
      code,
      levels: sink.done(),
      box,
      cx,
      cy,
      body: [b0, b1, b2, b3],
      bodyArea: mainArea,
      area,
      tone,
    });
  }
  // Large countries first, so small ones and their dots draw on top.
  countries.sort((a, b) => b.area - a.area);
  return {
    countries,
    borders: ringsOf(mesh(topo, object)),
    coasts: ringsOf(
      mesh(topo, object, (a, b) => a === b),
      COAST_EPS,
    ),
    graticule: ringsOf(geoGraticule10(), [0]),
    sphere: ringsOf(sphere, [0]),
  };
}

/** Every buffer in an atlas, to hand it from the worker without copying. */
export function atlasBuffers(atlas: Atlas): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  const add = (levels: Rings[]) => {
    for (const r of levels)
      out.push(
        r.xy.buffer as ArrayBuffer,
        r.starts.buffer as ArrayBuffer,
        r.closed.buffer as ArrayBuffer,
      );
  };
  for (const c of atlas.countries) add(c.levels);
  for (const l of [atlas.borders, atlas.coasts, atlas.graticule, atlas.sphere]) add(l);
  return out;
}
