// The guess game's world map (plan 3.3): world-atlas countries-50m (a
// self-hosted, hashed asset fetched when the game loads), projected once
// with Equal Earth into a base frame of BASE_W x BASE_H px, each country
// cached as a Path2D there, then drawn into any canvas through a view
// transform (screen = base * k + offset). Small countries get a dot at their
// centre that is drawn and hit-tested larger, so they can always be picked.

import { geoCentroid, geoEqualEarth, geoPath, type ExtendedFeature } from 'd3';
import { feature, mesh } from 'topojson-client';
import atlasUrl from 'world-atlas/countries-50m.json?url';
import { codeOfFeature } from '../../../lib/geo/countries';

export const BASE_W = 1000;
export const BASE_H = 520;
/** Countries smaller than this on screen (px^2) get a dot. */
const DOT_AREA = 24;
const DOT_R = 3;
const DOT_HIT_R = 9;

export interface Country {
  code: string;
  /** All of the country's shapes, in base px. */
  path: Path2D;
  /** Bounds in base px: [x0, y0, x1, y1]. */
  box: [number, number, number, number];
  /** Centre in base px (of its largest shape). */
  cx: number;
  cy: number;
  /** Area in base px^2. */
  area: number;
}

export interface World {
  countries: Country[];
  byCode: Map<string, Country>;
  /** Shared borders and coasts, drawn once over the fills. */
  borders: Path2D;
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
    let main = features[0];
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
      const a = path.area(f);
      area += a;
      if (a > mainArea) [main, mainArea] = [f, a];
    }
    if (!Number.isFinite(box[0])) continue;
    // A country spanning the antimeridian (Russia, Fiji) centres on its main body.
    const [cx, cy] = projection(geoCentroid(main)) ?? [
      (box[0] + box[2]) / 2,
      (box[1] + box[3]) / 2,
    ];
    countries.push({ code, path: shape, box, cx, cy, area });
  }
  // Large countries first, so small ones and their dots draw on top.
  countries.sort((a, b) => b.area - a.area);
  const borders = new Path2D(path(mesh(topo, object)) ?? '');
  return {
    countries,
    byCode: new Map(countries.map((c) => [c.code, c])),
    borders,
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
  ocean: string;
  land: string;
  border: string;
  hover: string;
  accent: string;
  wrong: string;
  /** Fills for wrong guesses and the selection, solid (the land blended towards red or the accent). */
  wrongFill: string;
  selectedFill: string;
  text: string;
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
  const land = v('--surface', '#ffffff');
  const accent = v('--color-accent', '#10b981');
  // The sea a little blue against the land, in either theme.
  const sea = v('--surface-2', '#eef2f6');
  const dark = rgbOf(land).reduce((a, b) => a + b, 0) < 3 * 110;
  return {
    ocean: blend(sea, dark ? '#1e3a8a' : '#bfdbfe', dark ? 0.28 : 0.55),
    land: dark ? blend(land, '#ffffff', 0.06) : land,
    border: v('--border-strong', '#94a3b8'),
    hover: blend(land, accent, 0.25),
    accent,
    wrong: '#ef4444',
    wrongFill: blend(land, '#ef4444', dark ? 0.55 : 0.5),
    selectedFill: blend(land, accent, 0.6),
    text: v('--text-primary', '#0f172a'),
  };
}

export interface MapMarks {
  hover?: string | null;
  selected?: string | null;
  wrong?: Iterable<string>;
  answer?: string | null;
  /** Numbered pins (guess order) at these countries. */
  pins?: string[];
}

const isDot = (c: Country, k: number) => c.area * k * k < DOT_AREA;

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
  ctx.save();
  ctx.fillStyle = paint.ocean;
  ctx.fillRect(0, 0, w, h);
  ctx.setTransform(
    ctx.getTransform().multiply(new DOMMatrix([view.k, 0, 0, view.k, view.x, view.y])),
  );
  const fillOf = (code: string) =>
    code === marks.answer
      ? paint.accent
      : wrong.has(code)
        ? paint.wrongFill
        : code === marks.selected
          ? paint.selectedFill
          : code === marks.hover
            ? paint.hover
            : null;
  ctx.fillStyle = paint.land;
  for (const c of world.countries) ctx.fill(c.path);
  for (const c of world.countries) {
    const fill = fillOf(c.code);
    if (!fill) continue;
    ctx.fillStyle = fill;
    ctx.fill(c.path);
  }
  ctx.lineJoin = 'round';
  ctx.strokeStyle = paint.border;
  ctx.lineWidth = 0.6 / view.k;
  ctx.stroke(world.borders);
  ctx.lineWidth = 0.8 / view.k;
  ctx.stroke(world.sphere);
  // The answer and the selection get a heavier outline.
  for (const code of [marks.selected, marks.answer]) {
    const c = code ? world.byCode.get(code) : null;
    if (!c) continue;
    ctx.strokeStyle = paint.accent;
    ctx.lineWidth = 1.8 / view.k;
    ctx.stroke(c.path);
  }
  ctx.restore();

  // Dots for countries too small to see, then pins: screen-sized.
  const at = (c: Country) => [c.cx * view.k + view.x, c.cy * view.k + view.y] as const;
  for (const c of world.countries) {
    if (!isDot(c, view.k)) continue;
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
