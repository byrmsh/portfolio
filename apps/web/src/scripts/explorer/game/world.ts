// The guess game's world map (plan 3.3): world-atlas countries-50m (a
// self-hosted, hashed asset fetched when the game loads), projected once
// with Equal Earth into a base frame of BASE_W x BASE_H px, each country
// cached as a Path2D there, then drawn into any canvas through a view
// transform (screen = base * k + offset). Small countries get a dot at their
// centre that is drawn and hit-tested larger, so they can always be picked.

import { geoCentroid, geoEqualEarth, geoGraticule10, geoPath, type ExtendedFeature } from 'd3';
import { feature, mesh } from 'topojson-client';
import atlasUrl from 'world-atlas/countries-50m.json?url';
import { codeOfFeature } from '../../../lib/geo/countries';

export const BASE_W = 1000;
export const BASE_H = 520;
/** Countries smaller than this on screen (px^2) get a dot. */
const DOT_AREA = 24;
const DOT_R = 3;
const DOT_HIT_R = 9;
const LAND_TONES = 4;

export interface Country {
  code: string;
  /** All of the country's shapes, in base px. */
  path: Path2D;
  /** Bounds in base px: [x0, y0, x1, y1]. */
  box: [number, number, number, number];
  /** Centre in base px (of its largest piece of land). */
  cx: number;
  cy: number;
  /** Bounds and area of that largest piece, where its name is placed. */
  body: [number, number, number, number];
  bodyArea: number;
  /** Area in base px^2. */
  area: number;
  /** Which of the land tones it is filled with (a hash of its code). */
  tone: number;
}

export interface World {
  countries: Country[];
  byCode: Map<string, Country>;
  /** Shared borders and coasts, drawn once over the fills. */
  borders: Path2D;
  /** Coastlines alone, for the light shallows drawn around the land. */
  coasts: Path2D;
  /** Meridians and parallels every 10 degrees. */
  graticule: Path2D;
  sphere: Path2D;
}

/** Base px to screen px. */
export interface View {
  k: number;
  x: number;
  y: number;
}

let loading: Promise<World> | null = null;

/** The world, fetched and projected once per page. */
export function loadWorld(): Promise<World> {
  loading ??= fetch(atlasUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`atlas ${r.status}`);
      return r.json() as Promise<Topology>;
    })
    .then(build)
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

type Topology = Parameters<typeof feature>[0];
type CountryFeature = ExtendedFeature<GeoJSON.Geometry, { name: string }>;

function build(topo: Topology): World {
  const object = topo.objects.countries as Parameters<typeof mesh>[1];
  const fc = (feature as (t: Topology, o: unknown) => unknown)(topo, object) as {
    features: CountryFeature[];
  };
  const sphere = { type: 'Sphere' } as const;
  const projection = geoEqualEarth().fitSize([BASE_W, BASE_H], sphere);
  const path = geoPath(projection);
  const groups = new Map<string, CountryFeature[]>();
  for (const f of fc.features) {
    const code = codeOfFeature(f.id as string | undefined, f.properties?.name);
    if (!code) continue;
    const list = groups.get(code) ?? [];
    list.push(f);
    groups.set(code, list);
  }
  const countries: Country[] = [];
  for (const [code, features] of groups) {
    const shape = new Path2D();
    let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    let area = 0;
    let main: GeoJSON.Geometry | null = null;
    let mainArea = -1;
    for (const f of features) {
      const d = path(f);
      if (!d) continue;
      shape.addPath(new Path2D(d));
      const [[x0, y0], [x1, y1]] = path.bounds(f);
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
    if (!Number.isFinite(box[0]) || !main) continue;
    // A country spanning the antimeridian (Russia, Fiji) centres on its main body.
    const [cx, cy] = projection(geoCentroid(main)) ?? [
      (box[0] + box[2]) / 2,
      (box[1] + box[3]) / 2,
    ];
    const [[b0, b1], [b2, b3]] = path.bounds(main);
    const tone = [...code].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % LAND_TONES;
    countries.push({
      code,
      path: shape,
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
  const borders = new Path2D(path(mesh(topo, object)) ?? '');
  const coasts = new Path2D(path(mesh(topo, object, (a, b) => a === b)) ?? '');
  return {
    countries,
    byCode: new Map(countries.map((c) => [c.code, c])),
    borders,
    coasts,
    graticule: new Path2D(path(geoGraticule10()) ?? ''),
    sphere: new Path2D(path(sphere) ?? ''),
  };
}

/** The view that fits base-px bounds into a w x h box with `pad` (share) around, at most `maxK` times the whole-world fit. */
export function fitView(
  w: number,
  h: number,
  box: [number, number, number, number] = [0, 0, BASE_W, BASE_H],
  pad = 0,
  maxK = Infinity,
): View {
  const world = Math.min(w / BASE_W, h / BASE_H);
  const bw = Math.max(1, box[2] - box[0]) * (1 + 2 * pad);
  const bh = Math.max(1, box[3] - box[1]) * (1 + 2 * pad);
  const k = Math.min(w / bw, h / bh, world * maxK);
  const cx = (box[0] + box[2]) / 2;
  const cy = (box[1] + box[3]) / 2;
  return { k, x: w / 2 - cx * k, y: h / 2 - cy * k };
}

export function unionBox(
  boxes: [number, number, number, number][],
): [number, number, number, number] {
  return boxes.reduce(
    (a, b) => [
      Math.min(a[0], b[0]),
      Math.min(a[1], b[1]),
      Math.max(a[2], b[2]),
      Math.max(a[3], b[3]),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}

export interface Paint {
  /** Around the globe's outline. */
  frame: string;
  ocean: string;
  /** The ocean's rim, darker, for a soft curve towards the edge. */
  oceanDeep: string;
  shallows: string;
  graticule: string;
  land: string;
  /** The land in a few faint tints, one per country, so neighbours read apart. */
  landTones: string[];
  border: string;
  hover: string;
  accent: string;
  /** The selection's outline, a darker accent. */
  accentEdge: string;
  wrong: string;
  /** Fills for wrong guesses on the result map, solid (the land blended towards red). */
  wrongFill: string;
  /** Countries already guessed on the panel's map: grey, hatched in red. */
  eliminated: string;
  text: string;
  label: string;
  font: string;
}

let probe: CanvasRenderingContext2D | null = null;

/** A CSS colour as [r, g, b] (via a canvas, which resolves any syntax the browser knows). */
function rgbOf(color: string): [number, number, number] {
  probe ??= document.createElement('canvas').getContext('2d')!;
  probe.fillStyle = '#000';
  probe.fillStyle = color;
  probe.clearRect(0, 0, 1, 1);
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

/** `a` blended `t` of the way to `b`. */
function blend(a: string, b: string, t: number): string {
  const x = rgbOf(a);
  const y = rgbOf(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** Colours from the site's theme variables (light or dark, whichever is on). */
export function readPaint(): Paint {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const surface = v('--surface', '#ffffff');
  const accent = v('--color-accent', '#10b981');
  const sea = v('--surface-2', '#eef2f6');
  const text = v('--text-primary', '#0f172a');
  const dark = rgbOf(surface).reduce((a, b) => a + b, 0) < 3 * 110;
  const land = dark ? blend(surface, '#ffffff', 0.12) : surface;
  const ocean = dark ? blend(sea, '#1d4ed8', 0.3) : blend(sea, '#93c5fd', 0.48);
  // Faint tints: leaf, sand, sage and slate, mixed lightly into the land.
  const tints = ['#84cc16', '#f59e0b', '#10b981', '#64748b'];
  return {
    frame: sea,
    ocean,
    oceanDeep: dark ? blend(ocean, '#020617', 0.35) : blend(ocean, '#3b82f6', 0.22),
    shallows: dark ? blend(ocean, '#93c5fd', 0.22) : blend(ocean, '#ffffff', 0.55),
    graticule: blend(ocean, text, dark ? 0.14 : 0.1),
    land,
    landTones: tints.map((t) => blend(land, t, dark ? 0.08 : 0.13)),
    border: v('--border-strong', '#94a3b8'),
    hover: blend(land, accent, dark ? 0.35 : 0.3),
    accent,
    accentEdge: blend(accent, dark ? '#ffffff' : '#000000', 0.3),
    wrong: '#ef4444',
    wrongFill: blend(land, '#ef4444', dark ? 0.55 : 0.5),
    eliminated: blend(land, '#94a3b8', dark ? 0.32 : 0.5),
    text,
    label: blend(land, text, dark ? 0.7 : 0.62),
    font: getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif',
  };
}

export interface MapMarks {
  hover?: string | null;
  selected?: string | null;
  /** Wrong guesses on the result map, in red. */
  wrong?: Iterable<string>;
  /** Countries already guessed on the panel's map, greyed and hatched. */
  eliminated?: Iterable<string>;
  answer?: string | null;
  /** Numbered pins (guess order) at these countries. */
  pins?: string[];
  /** Names large countries where they fit, more as the map zooms in. */
  label?: (code: string) => string;
  /** Screen boxes [x0, y0, x1, y1] names must keep clear of (buttons over the map). */
  labelAvoid?: [number, number, number, number][];
}

const isDot = (c: Country, k: number) => c.area * k * k < DOT_AREA;

/** Hatching for eliminated countries: thin red diagonals, the same on screen at any zoom. */
function hatch(ctx: CanvasRenderingContext2D, color: string, k: number): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 12;
  const t = tile.getContext('2d')!;
  t.strokeStyle = color;
  t.globalAlpha = 0.55;
  t.lineWidth = 1.5;
  t.beginPath();
  for (const o of [-12, 0, 12]) {
    t.moveTo(o, 12);
    t.lineTo(o + 12, 0);
  }
  t.stroke();
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern?.setTransform(new DOMMatrix().scale(1 / k));
  return pattern;
}

/** Draws the world through `view` into a context already scaled to CSS px. */
export function drawWorld(
  ctx: CanvasRenderingContext2D,
  world: World,
  view: View,
  w: number,
  h: number,
  paint: Paint,
  marks: MapMarks = {},
) {
  const wrong = new Set(marks.wrong ?? []);
  const eliminated = new Set(marks.eliminated ?? []);
  const { k } = view;
  // Only the countries on screen (the map may be zoomed far in).
  const x0 = -view.x / k;
  const y0 = -view.y / k;
  const x1 = (w - view.x) / k;
  const y1 = (h - view.y) / k;
  const shown = world.countries.filter(
    (c) => c.box[2] >= x0 && c.box[0] <= x1 && c.box[3] >= y0 && c.box[1] <= y1,
  );

  ctx.save();
  ctx.fillStyle = paint.frame;
  ctx.fillRect(0, 0, w, h);
  ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([k, 0, 0, k, view.x, view.y])));
  // The ocean, a little deeper towards the rim of the globe.
  const sea = ctx.createRadialGradient(
    BASE_W / 2,
    BASE_H / 2,
    BASE_H * 0.15,
    BASE_W / 2,
    BASE_H / 2,
    BASE_W * 0.55,
  );
  sea.addColorStop(0, paint.ocean);
  sea.addColorStop(1, paint.oceanDeep);
  ctx.fillStyle = sea;
  ctx.fill(world.sphere);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = paint.graticule;
  ctx.lineWidth = 0.6 / k;
  ctx.stroke(world.graticule);
  // Light shallows along the coasts, under the land.
  ctx.strokeStyle = paint.shallows;
  ctx.lineWidth = 3.5 / k;
  ctx.stroke(world.coasts);

  const fillOf = (code: string) =>
    code === marks.answer
      ? paint.accent
      : wrong.has(code)
        ? paint.wrongFill
        : eliminated.has(code)
          ? paint.eliminated
          : code === marks.selected
            ? paint.accent
            : code === marks.hover
              ? paint.hover
              : null;
  paint.landTones.forEach((tone, i) => {
    ctx.fillStyle = tone;
    for (const c of shown) if (c.tone === i) ctx.fill(c.path);
  });
  for (const c of shown) {
    const fill = fillOf(c.code);
    if (!fill) continue;
    ctx.fillStyle = fill;
    ctx.fill(c.path);
  }
  if (eliminated.size) {
    const pattern = hatch(ctx, paint.wrong, k);
    if (pattern) {
      ctx.fillStyle = pattern;
      for (const c of shown) if (eliminated.has(c.code)) ctx.fill(c.path);
    }
  }
  ctx.strokeStyle = paint.border;
  ctx.lineWidth = 0.6 / k;
  ctx.stroke(world.borders);
  ctx.lineWidth = 0.8 / k;
  ctx.stroke(world.sphere);
  // The hover, the selection and the answer get a heavier outline.
  const outline = (code: string | null | undefined, color: string, width: number) => {
    const c = code ? world.byCode.get(code) : null;
    if (!c) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width / k;
    ctx.stroke(c.path);
  };
  if (marks.hover && !eliminated.has(marks.hover) && marks.hover !== marks.selected)
    outline(marks.hover, paint.text, 1.2);
  outline(marks.selected, paint.accentEdge, 1.8);
  outline(marks.answer, paint.accent, 1.8);
  ctx.restore();

  const at = (c: Country) => [c.cx * k + view.x, c.cy * k + view.y] as const;
  // The selection is named by its pin and the search box, so its name stays off.
  const named = marks.selected ? shown.filter((c) => c.code !== marks.selected) : shown;
  if (marks.label) drawLabels(ctx, named, view, w, h, paint, marks.label, marks.labelAvoid);

  // Dots for countries too small to see, then pins: screen-sized.
  for (const c of shown) {
    if (!isDot(c, k)) continue;
    const [x, y] = at(c);
    if (x < -10 || y < -10 || x > w + 10 || y > h + 10) continue;
    const fill = fillOf(c.code);
    ctx.beginPath();
    ctx.arc(x, y, fill ? DOT_R + 1.5 : DOT_R, 0, Math.PI * 2);
    ctx.fillStyle = fill ?? paint.land;
    ctx.strokeStyle = fill ? paint.text : paint.border;
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.stroke();
  }
  for (const code of [marks.selected]) {
    const c = code ? world.byCode.get(code) : null;
    if (c) drawPin(ctx, ...at(c), paint.accent, '');
  }
  (marks.pins ?? []).forEach((code, i) => {
    const c = world.byCode.get(code);
    if (c && code !== marks.answer) drawPin(ctx, ...at(c), paint.wrong, String(i + 1));
  });
  const answer = marks.answer ? world.byCode.get(marks.answer) : null;
  if (answer) drawTarget(ctx, ...at(answer));
}

/**
 * Country names, largest countries first, each only where it fits inside its
 * country's bounds and clear of the names already placed; zooming in makes
 * room for more.
 */
function drawLabels(
  ctx: CanvasRenderingContext2D,
  countries: Country[],
  view: View,
  w: number,
  h: number,
  paint: Paint,
  label: (code: string) => string,
  avoid: [number, number, number, number][] = [],
) {
  const placed: [number, number, number, number][] = [...avoid];
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = paint.land;
  ctx.fillStyle = paint.label;
  for (const c of countries) {
    const bw = (c.body[2] - c.body[0]) * view.k;
    const size = Math.sqrt(c.bodyArea) * view.k;
    if (bw < 36 || size < 22) continue;
    const x = c.cx * view.k + view.x;
    const y = c.cy * view.k + view.y;
    const px = Math.round(Math.min(13, Math.max(9, size / 7)));
    ctx.font = `600 ${px}px ${paint.font}`;
    const text = label(c.code);
    const tw = ctx.measureText(text).width;
    if (tw > bw * 0.92) continue;
    // Whole names only: none cut by the map's edge.
    if (x - tw / 2 < 2 || x + tw / 2 > w - 2 || y - px < 0 || y + px > h) continue;
    const r: [number, number, number, number] = [
      x - tw / 2 - 3,
      y - px / 2 - 2,
      x + tw / 2 + 3,
      y + px / 2 + 2,
    ];
    if (placed.some((p) => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1])) continue;
    placed.push(r);
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.7;
    ctx.strokeText(text, x, y);
    ctx.globalAlpha = 1;
    ctx.fillText(text, x, y);
  }
  ctx.restore();
}

/** A map pin whose tip is at (x, y), with a label in its head. */
function drawPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  label: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-3, -7, -9, -11, -9, -18);
  ctx.arc(0, -18, 9, Math.PI, 0);
  ctx.bezierCurveTo(9, -11, 3, -7, 0, 0);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
  if (label) {
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, -18);
  } else {
    ctx.beginPath();
    ctx.arc(0, -18, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
  ctx.restore();
}

/** The answer's marker: a flag on a pole with a checkered field (our own drawing). */
function drawTarget(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.ellipse(0, 0, 6, 2.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fill();
  ctx.fillStyle = '#1f2937';
  ctx.fillRect(-1.2, -30, 2.4, 30);
  const cell = 4;
  for (let r = 0; r < 3; r++)
    for (let q = 0; q < 4; q++) {
      ctx.fillStyle = (r + q) % 2 ? '#111827' : '#ffffff';
      ctx.fillRect(1.2 + q * cell, -30 + r * cell, cell, cell);
    }
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 1;
  ctx.strokeRect(1.2, -30, cell * 4, cell * 3);
  ctx.restore();
}

/** The country at screen point (x, y) through `view`, dots included, or null. */
export function countryAt(
  ctx: CanvasRenderingContext2D,
  world: World,
  view: View,
  x: number,
  y: number,
): string | null {
  // Dots first: they sit on top and are the only way to hit a tiny country.
  let best: [string, number] | null = null;
  for (const c of world.countries) {
    if (!isDot(c, view.k)) continue;
    const d = Math.hypot(c.cx * view.k + view.x - x, c.cy * view.k + view.y - y);
    if (d <= DOT_HIT_R && (!best || d < best[1])) best = [c.code, d];
  }
  if (best) return best[0];
  const bx = (x - view.x) / view.k;
  const by = (y - view.y) / view.k;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  try {
    // Small countries first (the list is largest first), so an enclave beats its surround.
    for (let i = world.countries.length - 1; i >= 0; i--) {
      const c = world.countries[i];
      if (bx < c.box[0] || bx > c.box[2] || by < c.box[1] || by > c.box[3]) continue;
      if (ctx.isPointInPath(c.path, bx, by)) return c.code;
    }
  } finally {
    ctx.restore();
  }
  return null;
}
