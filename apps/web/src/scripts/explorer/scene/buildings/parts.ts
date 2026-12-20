// Shared architectural parts drawn into a Ctx's kit: windows, doors,
// shopfronts, awnings, cornices, roofs, steps, columns, lamps, planters,
// trees, benches and rooftop clutter. Every part faces +z at the given z
// (the facade plane) unless it takes a rotation; use kit.at for side walls.

import {
  BufferGeometry as BufferGeometryRef,
  Color,
  Float32BufferAttribute as Float32Ref,
  Vector3,
} from 'three';
import type { Ctx } from './context';
import { GLASS, METAL, SATIN, type Surface } from './kit';
import { pick, range } from './layout';

const shade = (c: Color, k: number) => c.clone().multiplyScalar(k);
export { shade };

export interface WindowOptions {
  frame?: Color;
  mullion?: 'none' | 'cross' | 'vertical' | 'grid' | 'transom';
  sill?: boolean;
  lintel?: Color | null;
  shutters?: Color | null;
  /** Round-headed window: a half-disc fanlight on top. */
  arch?: boolean;
  litChance?: number;
  /** Frame depth proud of the wall. */
  depth?: number;
  /** Small-pane grid for factory sashes: columns x rows. */
  grid?: [number, number];
  /** Plant box under the window. */
  flowerBox?: boolean;
}

/** A framed window with glass, sill, lintel and optional shutters, centred at (x, y) on plane z. */
export function windowUnit(
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  o: WindowOptions = {},
) {
  const { kit, p } = ctx;
  const frame = o.frame ?? p.c.trim;
  const depth = o.depth ?? 0.1;
  const t = Math.min(0.09, w * 0.08);
  const lit = ctx.lit(o.litChance);
  const glassColor = lit ? shade(lit, 0.6) : p.c.glass;
  // Reveal: a dark recess behind the glass reads as depth.
  kit.box(w, h, 0.02, x, y, z + 0.005, shade(p.c.glassDeep, 0.8));
  kit.box(w - t, h - t, 0.02, x, y, z + 0.03, glassColor, { surface: GLASS, emission: lit });
  // Frame.
  kit.box(w + t, t, depth, x, y + h / 2, z + depth / 2, frame, { surface: SATIN });
  kit.box(w + t, t, depth, x, y - h / 2, z + depth / 2, frame, { surface: SATIN });
  kit.box(t, h, depth, x - w / 2, y, z + depth / 2, frame, { surface: SATIN });
  kit.box(t, h, depth, x + w / 2, y, z + depth / 2, frame, { surface: SATIN });
  const bar = t * 0.55;
  const m = o.mullion ?? 'cross';
  if (o.grid) {
    const [cols, rows] = o.grid;
    for (let i = 1; i < cols; i++)
      kit.box(bar, h, 0.05, x - w / 2 + (w * i) / cols, y, z + 0.05, frame);
    for (let j = 1; j < rows; j++)
      kit.box(w, bar, 0.05, x, y - h / 2 + (h * j) / rows, z + 0.05, frame);
  } else if (m === 'cross' || m === 'vertical') {
    kit.box(bar, h, 0.05, x, y, z + 0.05, frame);
    if (m === 'cross') kit.box(w, bar, 0.05, x, y + h * 0.18, z + 0.05, frame);
  } else if (m === 'transom') {
    kit.box(w, bar, 0.05, x, y + h * 0.28, z + 0.05, frame);
  }
  if (o.arch) {
    // Fanlight: a stepped half-disc approximation above the frame.
    const r = w / 2;
    kit.at(x, y + h / 2, z + 0.005, 0, () => {
      kit.add(halfDisc(r + t, 0.02 + depth), frame, { surface: SATIN });
    });
    kit.at(x, y + h / 2, z + 0.03, 0, () => {
      kit.add(halfDisc(r - t / 2, depth), glassColor, { surface: GLASS, emission: lit });
    });
  }
  if (o.sill !== false)
    kit.box(w + 0.18, 0.07, 0.16, x, y - h / 2 - 0.035, z + 0.08, shade(p.c.stone, 1.02));
  if (o.lintel)
    kit.box(w + 0.22, 0.12, 0.08, x, y + h / 2 + (o.arch ? w / 2 : 0) + 0.08, z + 0.04, o.lintel);
  if (o.shutters) {
    const sw = w * 0.48;
    for (const s of [-1, 1]) {
      kit.box(sw, h, 0.04, x + s * (w / 2 + sw / 2 + 0.04), y, z + 0.03, o.shutters);
      // Louvre lines.
      for (let i = 1; i < 4; i++)
        kit.box(
          sw * 0.8,
          0.025,
          0.02,
          x + s * (w / 2 + sw / 2 + 0.04),
          y - h / 2 + (h * i) / 4,
          z + 0.055,
          shade(o.shutters, 0.8),
        );
    }
  }
  if (o.flowerBox) {
    kit.slab(w + 0.1, 0.18, 0.22, x, y - h / 2 - 0.25, z + 0.12, p.c.timber);
    for (let i = 0; i < 4; i++)
      kit.blob(
        0.1,
        x - w / 2 + 0.12 + (i * (w - 0.2)) / 3,
        y - h / 2 - 0.02,
        z + 0.14,
        pick(ctx.r, p.c.leaf),
        0.8,
      );
  }
}

/** A half disc in the xy-plane (flat bottom on y = 0), thickness along z, 6 segments. */
function halfDisc(r: number, depth: number) {
  // Built as a thin extrusion of a polygon fan.
  const pts: [number, number][] = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI - (i / n) * Math.PI;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const pos: number[] = [];
  const zf = depth / 2;
  const zb = -depth / 2;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    pos.push(0, 0, zf, bx, by, zf, ax, ay, zf);
    // Rim.
    pos.push(ax, ay, zf, bx, by, zf, bx, by, zb, ax, ay, zf, bx, by, zb, ax, ay, zb);
  }
  const g = new BufferGeometryRef();
  g.setAttribute('position', new Float32Ref(pos, 3));
  // Fan winding above is clockwise seen from +z; flip it.
  return flip(g);
}

function flip(g: BufferGeometryRef) {
  const a = g.getAttribute('position').array as Float32Array;
  for (let i = 0; i < a.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const t = a[i + 3 + k];
      a[i + 3 + k] = a[i + 6 + k];
      a[i + 6 + k] = t;
    }
  }
  return g;
}

export interface DoorOptions {
  color?: Color;
  transom?: boolean;
  canopy?: Color | null;
  steps?: number;
  frame?: Color;
  double?: boolean;
  glazed?: boolean;
  lamp?: boolean;
}

/** A door at x on facade z (bottom at y0), with frame, panels, step and optional canopy and lamps. */
export function door(
  ctx: Ctx,
  x: number,
  y0: number,
  z: number,
  w: number,
  h: number,
  o: DoorOptions = {},
) {
  const { kit, p } = ctx;
  const color = o.color ?? pick(ctx.r, p.c.door);
  const frame = o.frame ?? p.c.trim;
  const t = 0.1;
  kit.box(w, h, 0.04, x, y0 + h / 2, z + 0.005, shade(color, 0.6));
  if (o.glazed) {
    const lit = ctx.lit(0.9);
    kit.box(w - 0.12, h - 0.12, 0.04, x, y0 + h / 2, z + 0.02, lit ? shade(lit, 0.7) : p.c.glass, {
      surface: GLASS,
      emission: lit,
    });
    if (o.double) kit.box(0.06, h, 0.06, x, y0 + h / 2, z + 0.04, frame);
  } else {
    const leaves = o.double ? 2 : 1;
    const lw = (w - 0.06) / leaves;
    for (let i = 0; i < leaves; i++) {
      const lx = x - w / 2 + 0.03 + lw * (i + 0.5);
      kit.box(lw - 0.03, h - 0.06, 0.05, lx, y0 + (h - 0.06) / 2, z + 0.03, color, {
        surface: SATIN,
      });
      // Raised panels.
      kit.box(lw * 0.62, h * 0.32, 0.03, lx, y0 + h * 0.27, z + 0.065, shade(color, 1.1));
      kit.box(lw * 0.62, h * 0.32, 0.03, lx, y0 + h * 0.66, z + 0.065, shade(color, 1.1));
      // Handle.
      kit.box(
        0.04,
        0.12,
        0.05,
        lx + (i === 0 ? lw * 0.36 : -lw * 0.36),
        y0 + h * 0.48,
        z + 0.09,
        p.c.metal,
        { surface: METAL },
      );
    }
  }
  kit.box(w + 2 * t, t, 0.12, x, y0 + h + t / 2, z + 0.06, frame, { surface: SATIN });
  kit.box(t, h, 0.12, x - w / 2 - t / 2, y0 + h / 2, z + 0.06, frame, { surface: SATIN });
  kit.box(t, h, 0.12, x + w / 2 + t / 2, y0 + h / 2, z + 0.06, frame, { surface: SATIN });
  if (o.transom) {
    const lit = ctx.lit(0.8);
    kit.box(w, 0.36, 0.03, x, y0 + h + t + 0.18, z + 0.02, lit ? shade(lit, 0.7) : p.c.glass, {
      surface: GLASS,
      emission: lit,
    });
    kit.box(w + 2 * t, t, 0.12, x, y0 + h + t + 0.36 + t / 2, z + 0.06, frame, { surface: SATIN });
  }
  const steps = o.steps ?? 0;
  for (let i = 0; i < steps; i++) {
    const sd = 0.32 * (steps - i);
    kit.solid(w + 0.5 - i * 0.08, (y0 / steps) * (i + 1), sd, x, 0, z + sd / 2);
    kit.slab(
      w + 0.5 - i * 0.08,
      y0 / steps,
      sd,
      x,
      (y0 / steps) * i,
      z + sd / 2,
      shade(p.c.stone, 0.96 - i * 0.02),
    );
  }
  if (o.canopy) {
    const cy = y0 + h + (o.transom ? 0.6 : 0.25);
    kit.slab(w + 0.7, 0.1, 0.9, x, cy, z + 0.45, o.canopy, { surface: SATIN });
    kit.slab(w + 0.7, 0.04, 0.9, x, cy - 0.04, z + 0.45, shade(o.canopy, 0.7));
    for (const s of [-1, 1])
      kit.rod(
        new Vector3(x + s * (w / 2 + 0.25), cy + 0.08, z + 0.85),
        new Vector3(x + s * (w / 2 + 0.25), cy + 0.8, z + 0.02),
        0.015,
        p.c.iron,
        { surface: METAL },
      );
  }
  if (o.lamp) for (const s of [-1, 1]) wallLamp(ctx, x + s * (w / 2 + 0.35), y0 + h * 0.85, z);
}

/** Iron bracket lantern on a wall at z. */
export function wallLamp(ctx: Ctx, x: number, y: number, z: number) {
  const { kit, p } = ctx;
  const iron = p.c.iron;
  kit.box(0.1, 0.18, 0.04, x, y, z + 0.02, iron, { surface: METAL });
  kit.box(0.04, 0.04, 0.26, x, y + 0.05, z + 0.15, iron, { surface: METAL });
  const glow = p.dusk ? shade(p.lamp, 2.2) : null;
  kit.box(0.14, 0.2, 0.14, x, y - 0.08, z + 0.3, p.dusk ? p.lamp : shade(p.c.trim, 0.95), {
    emission: glow,
  });
  kit.cone(0.12, 0.1, x, y + 0.02, z + 0.3, iron, 4, { surface: METAL });
}

/** Street lamp post standing at (x, z). */
export function postLamp(ctx: Ctx, x: number, z: number, h = 3.4) {
  const { kit, p } = ctx;
  const iron = p.c.iron;
  kit.solid(0.24, h + 0.52, 0.24, x, 0, z);
  kit.cylinder(0.09, 0.12, 0.35, x, 0, z, iron, 6, { surface: METAL });
  kit.cylinder(0.045, 0.055, h - 0.35, x, 0.35, z, iron, 6, { surface: METAL });
  const glow = p.dusk ? shade(p.lamp, 2.4) : null;
  kit.cylinder(0.16, 0.1, 0.32, x, h, z, p.dusk ? p.lamp : shade(p.c.trim, 0.95), 6, {
    emission: glow,
  });
  kit.cone(0.22, 0.16, x, h + 0.32, z, iron, 6, { surface: METAL });
  kit.sphere(0.04, x, h + 0.52, z, iron);
}

export interface AwningOptions {
  colors: Color[];
  stripes?: number;
  /** Projection from the wall (m) and drop (m). */
  proj?: number;
  drop?: number;
  valance?: boolean;
}

/** Sloped fabric awning hung at height y on facade z, `w` wide, striped. */
export function awning(ctx: Ctx, x: number, y: number, z: number, w: number, o: AwningOptions) {
  const { kit, p } = ctx;
  const proj = o.proj ?? 1.1;
  const drop = o.drop ?? 0.55;
  const len = Math.hypot(proj, drop);
  const angle = Math.atan2(drop, proj);
  const stripes = Math.max(1, o.stripes ?? Math.max(3, Math.round(w / 0.45)));
  const sw = w / stripes;
  kit.at(
    x,
    y,
    z,
    0,
    () => {
      for (let i = 0; i < stripes; i++) {
        const c = o.colors[i % o.colors.length];
        const sx = -w / 2 + sw * (i + 0.5);
        kit.box(sw + 0.001, 0.035, len, sx, 0, len / 2, c, { surface: SATIN });
      }
    },
    angle,
  );
  if (o.valance !== false) {
    for (let i = 0; i < stripes; i++) {
      const c = o.colors[i % o.colors.length];
      const sx = x - w / 2 + sw * (i + 0.5);
      kit.box(sw + 0.001, 0.2, 0.03, sx, y - drop - 0.1, z + proj, c, { surface: SATIN });
      // Scallop tab.
      kit.box(sw * 0.55, 0.07, 0.03, sx, y - drop - 0.235, z + proj, c, { surface: SATIN });
    }
  }
  for (const s of [-1, 1]) {
    kit.rod(
      new Vector3(x + s * (w / 2 - 0.05), y - drop, z + proj),
      new Vector3(x + s * (w / 2 - 0.05), y - drop - 0.55, z + 0.02),
      0.014,
      p.c.iron,
      { surface: METAL },
    );
  }
  kit.box(w + 0.06, 0.06, 0.08, x, y + 0.02, z + 0.04, p.c.iron, { surface: METAL });
}

/** Stepped cornice band around the top of a w x d block at height y. */
export function cornice(ctx: Ctx, w: number, d: number, y: number, color: Color, big = 1) {
  const { kit } = ctx;
  const fz = ctx.fz;
  const cz = fz - d / 2;
  kit.slab(w + 0.12 * big, 0.14 * big, d + 0.12 * big, 0, y, cz, shade(color, 0.94));
  kit.slab(w + 0.3 * big, 0.12 * big, d + 0.3 * big, 0, y + 0.14 * big, cz, color);
  kit.slab(w + 0.2 * big, 0.06 * big, d + 0.2 * big, 0, y + 0.26 * big, cz, shade(color, 0.9));
}

/** Flat roof top: a parapet wall ring and a tar roof deck inset, for a w x d block whose top is y. */
export function parapet(
  ctx: Ctx,
  w: number,
  d: number,
  y: number,
  h: number,
  color: Color,
  x = 0,
  cz?: number,
) {
  const { kit, p } = ctx;
  const z = cz ?? ctx.fz - d / 2;
  const t = 0.2;
  kit.slab(w - 2 * t, 0.04, d - 2 * t, x, y, z, p.c.roofTar);
  kit.slab(w, h, t, x, y, z + d / 2 - t / 2, color);
  kit.slab(w, h, t, x, y, z - d / 2 + t / 2, color);
  kit.slab(t, h, d - 2 * t, x - w / 2 + t / 2, y, z, color);
  kit.slab(t, h, d - 2 * t, x + w / 2 - t / 2, y, z, color);
  // Coping.
  kit.slab(w + 0.08, 0.06, t + 0.08, x, y + h, z + d / 2 - t / 2, shade(p.c.stone, 1.03));
  kit.slab(w + 0.08, 0.06, t + 0.08, x, y + h, z - d / 2 + t / 2, shade(p.c.stone, 1.03));
  kit.slab(t + 0.08, 0.06, d - 2 * t, x - w / 2 + t / 2, y + h, z, shade(p.c.stone, 1.03));
  kit.slab(t + 0.08, 0.06, d - 2 * t, x + w / 2 - t / 2, y + h, z, shade(p.c.stone, 1.03));
}

/**
 * Pitched roof over a w x d block (top of the walls at y0): two thick slopes
 * with eaves overhang, a ridge cap, and wall-coloured gable ends. Ridge along
 * x (`alongX`) or along z (gable facing the street).
 */
export function pitchedRoof(
  ctx: Ctx,
  w: number,
  d: number,
  y0: number,
  rise: number,
  color: Color,
  wall: Color,
  alongX: boolean,
  x = 0,
  cz?: number,
  overhang = 0.35,
) {
  const { kit, p } = ctx;
  const z = cz ?? ctx.fz - d / 2;
  const span = alongX ? d : w;
  const len = alongX ? w : d;
  const half = span / 2;
  const a = Math.atan2(rise, half);
  const slope = (half + overhang) / Math.cos(a);
  const th = 0.14;
  kit.at(x, y0, z, alongX ? 0 : Math.PI / 2, () => {
    // Gable-end wall infill (triangle prism under the slopes).
    kit.at(0, 0, 0, Math.PI / 2, () => kit.gable(span, rise, len - 0.02, 0, 0, 0, wall));
    for (const s of [-1, 1]) {
      kit.at(0, rise, 0, 0, () => {
        const cx = 0;
        const cy = -Math.sin(a) * (slope / 2) + (th / 2) * Math.cos(a);
        const czz = s * (Math.cos(a) * (slope / 2) + (th / 2) * Math.sin(a));
        kit.at(
          cx,
          cy,
          czz,
          0,
          () => {
            kit.box(len + 2 * overhang * 0.8, th, slope, 0, 0, 0, color, { surface: SATIN });
            // Tile courses: shallow ribs across the slope.
            const courses = Math.max(2, Math.floor(slope / 0.55));
            for (let i = 1; i < courses; i++)
              kit.box(
                len + 2 * overhang * 0.8,
                0.03,
                0.05,
                0,
                th / 2 + 0.012,
                -slope / 2 + (i * slope) / courses,
                shade(color, 0.86),
              );
            // Fascia board at the eave.
            kit.box(
              len + 2 * overhang * 0.8 + 0.02,
              th * 1.6,
              0.06,
              0,
              -th * 0.2,
              slope / 2,
              shade(p.c.trim, 0.95),
            );
          },
          s * a,
        );
      });
    }
    kit.box(len + 2 * overhang * 0.8 + 0.06, 0.12, 0.2, 0, rise + th * 0.9, 0, shade(color, 0.8));
  });
}

/** Stone steps leading out from facade z, `n` treads rising to `top`. */
export function steps(
  ctx: Ctx,
  x: number,
  z: number,
  w: number,
  top: number,
  n: number,
  color?: Color,
) {
  const { kit, p } = ctx;
  const c = color ?? p.c.stone;
  const rise = top / n;
  for (let i = 0; i < n; i++) {
    const depth = 0.34 * (n - i);
    kit.solid(w - i * 0.12, rise * (i + 1), depth, x, 0, z + depth / 2);
    kit.slab(w - i * 0.12, rise, depth, x, rise * i, z + depth / 2, shade(c, 1 - i * 0.025));
  }
}

/** Classical column standing on y0: plinth, 8-sided shaft with entasis, capital. */
export function column(
  ctx: Ctx,
  x: number,
  y0: number,
  z: number,
  h: number,
  r: number,
  color: Color,
) {
  const { kit } = ctx;
  kit.solid(r * 2, h, r * 2, x, y0, z);
  kit.slab(r * 2.6, 0.12, r * 2.6, x, y0, z, shade(color, 0.95));
  kit.cylinder(r * 1.12, r * 1.2, 0.1, x, y0 + 0.12, z, color, 8);
  kit.cylinder(r * 0.88, r, h - 0.5, x, y0 + 0.22, z, color, 8);
  kit.cylinder(r * 1.25, r * 0.9, 0.12, x, y0 + h - 0.28, z, color, 8);
  kit.slab(r * 2.7, 0.16, r * 2.7, x, y0 + h - 0.16, z, shade(color, 0.97));
}

/** Low-poly tree: trunk and stacked foliage blobs (or a cone for conifers). */
export function tree(ctx: Ctx, x: number, z: number, h: number, kind: 'round' | 'cone' = 'round') {
  const { kit, p, r } = ctx;
  const leaf = pick(r, p.c.leaf);
  // The trunk only: the crown starts above head height.
  kit.solid(0.24 * h * 0.3, h * 0.45, 0.24 * h * 0.3, x, 0, z);
  kit.cylinder(0.08 * h * 0.3, 0.12 * h * 0.3, h * 0.45, x, 0, z, p.c.trunk, 5);
  if (kind === 'cone') {
    kit.cone(h * 0.26, h * 0.5, x, h * 0.3, z, leaf, 7);
    kit.cone(h * 0.2, h * 0.4, x, h * 0.55, z, shade(leaf, 1.08), 7);
  } else {
    const s = h * 0.24;
    kit.blob(s, x, h * 0.62, z, leaf, 0.9);
    kit.blob(s * 0.75, x + s * 0.55, h * 0.56, z + s * 0.2, shade(leaf, 0.92), 0.9);
    kit.blob(s * 0.7, x - s * 0.45, h * 0.72, z - s * 0.25, shade(leaf, 1.08), 0.9);
  }
}

/** Planter box with shrubs (or a single round pot) at (x, z). */
export function planter(ctx: Ctx, x: number, z: number, w: number, d = 0.45, h = 0.45) {
  const { kit, p, r } = ctx;
  // Up into the shrubs, so a player bumps into them rather than wading through.
  kit.solid(w, h + 0.2, d, x, 0, z);
  kit.chamfer(w, h, d, x, 0, z, 0.04, shade(p.c.concrete, 0.95));
  kit.slab(w - 0.1, 0.04, d - 0.1, x, h - 0.02, z, p.c.timberDark);
  const n = Math.max(1, Math.round(w / 0.4));
  for (let i = 0; i < n; i++)
    kit.blob(
      range(r, 0.2, 0.27),
      x - w / 2 + (w / n) * (i + 0.5),
      h + 0.1,
      z,
      pick(r, p.c.leaf),
      0.85,
    );
}

export function pot(ctx: Ctx, x: number, z: number, s = 1) {
  const { kit, p, r } = ctx;
  kit.solid(0.5 * s, 0.9 * s, 0.5 * s, x, 0, z);
  kit.cylinder(0.22 * s, 0.16 * s, 0.4 * s, x, 0, z, p.c.pot, 7);
  kit.blob(0.3 * s, x, 0.62 * s, z, pick(r, p.c.leaf), 1.1);
}

/** Park bench facing +z (rotate with kit.at). */
export function bench(ctx: Ctx, x: number, z: number, ry = 0) {
  const { kit, p } = ctx;
  kit.at(x, 0, z, ry, () => {
    kit.solid(1.6, 0.84, 0.46, 0, 0, -0.015);
    for (const s of [-0.7, 0.7]) {
      kit.slab(0.06, 0.42, 0.42, s, 0, 0, p.c.iron, { surface: METAL });
      kit.slab(0.06, 0.45, 0.06, s, 0.42, -0.2, p.c.iron, { surface: METAL });
    }
    for (let i = 0; i < 3; i++)
      kit.slab(1.6, 0.04, 0.12, 0, 0.42, -0.16 + i * 0.14, p.c.timber, { surface: SATIN });
    for (let i = 0; i < 2; i++)
      kit.slab(1.6, 0.1, 0.035, 0, 0.58 + i * 0.16, -0.22, p.c.timber, { surface: SATIN });
  });
}

/** Rooftop AC unit standing on y0. */
export function acUnit(ctx: Ctx, x: number, y0: number, z: number, ry = 0) {
  const { kit, p } = ctx;
  kit.at(x, y0, z, ry, () => {
    kit.chamfer(0.9, 0.6, 0.6, 0, 0, 0, 0.03, p.c.concrete, { surface: SATIN });
    kit.cylinder(0.22, 0.22, 0.02, 0, 0.6, 0, p.c.metalDark, 8, { surface: METAL });
    for (let i = 0; i < 4; i++) kit.box(0.7, 0.02, 0.02, 0, 0.12 + i * 0.1, 0.31, p.c.metalDark);
  });
}

/** A small wall-mounted AC box with a drip pipe, on facade z. */
export function wallAc(ctx: Ctx, x: number, y: number, z: number) {
  const { kit, p } = ctx;
  kit.chamfer(0.7, 0.45, 0.32, x, y, z + 0.18, 0.03, p.c.white, { surface: SATIN });
  kit.box(0.5, 0.02, 0.02, x, y + 0.12, z + 0.35, p.c.metalDark);
  kit.box(0.5, 0.02, 0.02, x, y + 0.22, z + 0.35, p.c.metalDark);
  kit.box(0.02, 0.02, 0.32, x - 0.3, y + 0.05, z + 0.18, p.c.metalDark);
}

/** Brick chimney with a cap, standing on y0. */
export function chimney(ctx: Ctx, x: number, y0: number, z: number, h: number, color?: Color) {
  const { kit, p } = ctx;
  const c = color ?? p.c.brick[0];
  kit.slab(0.55, h, 0.55, x, y0, z, c);
  kit.slab(0.7, 0.12, 0.7, x, y0 + h, z, shade(p.c.stone, 0.95));
  kit.cylinder(0.1, 0.1, 0.22, x - 0.1, y0 + h + 0.12, z, p.c.metalDark, 6);
}

/** Rooftop vent stack / mushroom vent on y0. */
export function vent(ctx: Ctx, x: number, y0: number, z: number) {
  const { kit, p } = ctx;
  kit.cylinder(0.08, 0.08, 0.45, x, y0, z, p.c.metal, 6, { surface: METAL });
  kit.cone(0.16, 0.12, x, y0 + 0.45, z, p.c.metal, 6, { surface: METAL });
}

/** Status LED (steady or blinking at `rate` Hz) on facade z. */
export function led(
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  color: Color,
  rate = 0,
  phase = 0,
  size = 0.08,
) {
  const surface: Surface = { rough: 0.4, metal: 0, blink: rate ? [rate, phase] : undefined };
  ctx.kit.box(size, size, 0.04, x, y, z + 0.02, shade(color, 0.6), {
    surface,
    emission: shade(color, ctx.p.dusk ? 2.6 : 1.4),
  });
}

/** A low hedge run along x at (x, z). */
export function hedge(ctx: Ctx, x: number, z: number, w: number, h = 0.7, d = 0.6) {
  const { kit, p } = ctx;
  kit.solid(w, h, d, x, 0, z);
  kit.chamfer(w, h, d, x, 0, z, 0.12, shade(p.c.leaf[1], 0.95));
}

/** Flag on a short pole projecting from a wall at z (or standing when `standing`). */
export function flag(ctx: Ctx, x: number, y: number, z: number, color: Color, standing = false) {
  const { kit, p } = ctx;
  if (standing) {
    kit.cylinder(0.04, 0.05, y, x, 0, z, p.c.metal, 6, { surface: METAL });
    kit.sphere(0.07, x, y + 0.02, z, p.c.metal, { surface: METAL });
    kit.box(1.1, 0.7, 0.02, x + 0.57, y - 0.42, z, color);
  } else {
    kit.rod(new Vector3(x, y, z), new Vector3(x, y + 0.6, z + 1.0), 0.025, p.c.metal, {
      surface: METAL,
    });
    kit.box(0.02, 0.9, 0.55, x, y + 0.1, z + 0.75, color);
  }
}

export interface MassOptions {
  x?: number;
  w: number;
  d: number;
  /** Centre z of the block (default: flush with the street facade). */
  cz?: number;
  storeys: number;
  storeyH: number;
  wall: Color;
  plinthH?: number;
  /** Plinth colour; null leaves the plinth out (the caller models the ground floor itself). */
  plinth?: Color | null;
  /** Band between storeys. */
  bands?: Color | null;
  /** Corner pilasters / quoins. */
  corners?: Color | null;
  /** Windows on the back and sides (rearWindows); false for none. Default: back and both sides. */
  rear?: Pick<RearWindowOptions, 'back' | 'sides' | 'litChance' | 'frame'> | false;
}

/** A rectangular building block: plinth, walls, storey bands and corner pilasters. Returns the wall top y. */
export function mass(ctx: Ctx, o: MassOptions): number {
  const { kit, p } = ctx;
  const x = o.x ?? 0;
  const cz = o.cz ?? ctx.fz - o.d / 2;
  const ph = o.plinthH ?? 0.45;
  const top = ph + o.storeys * o.storeyH;
  // One box to the sky over the plinth's outline, or from the wall bottom when the caller models the ground floor.
  if (o.plinth !== null) kit.solid(o.w + 0.08, top, o.d + 0.08, x, 0, cz, true);
  else kit.solid(o.w, top - ph, o.d, x, ph, cz, true);
  if (o.plinth !== null) kit.slab(o.w + 0.08, ph, o.d + 0.08, x, 0, cz, o.plinth ?? p.c.plinth);
  kit.slab(o.w, top - ph, o.d, x, ph, cz, o.wall);
  if (o.bands) {
    for (let i = 1; i < o.storeys; i++)
      kit.slab(o.w + 0.1, 0.12, o.d + 0.1, x, ph + i * o.storeyH - 0.06, cz, o.bands);
  }
  if (o.corners) {
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        kit.slab(
          0.32,
          top - ph,
          0.32,
          x + sx * (o.w / 2 - 0.12),
          ph,
          cz + sz * (o.d / 2 - 0.12),
          o.corners,
        );
  }
  if (o.rear !== false)
    rearWindows(ctx, { ...o.rear, x, cz, w: o.w, d: o.d, y0: ph, top, storeyH: o.storeyH });
  return top;
}

/** Window x-positions for a facade run of width w centred at x: one per bay of ~pitch. */
export function windowBays(w: number, pitch: number, margin = 0.6): number[] {
  const usable = w - 2 * margin;
  if (usable < 0.8) return [];
  const n = Math.max(1, Math.round(usable / pitch));
  const step = usable / n;
  return Array.from({ length: n }, (_, i) => -usable / 2 + step * (i + 0.5));
}

export interface RearWindowOptions {
  /** Centre x and z of the block, its width and depth. */
  x?: number;
  cz: number;
  w: number;
  d: number;
  /** Bottom of the first windowed storey and the wall top. */
  y0: number;
  top: number;
  storeyH: number;
  /** Windowed faces: the back, and the sides by sign (-1 left, +1 right). Default: all three. */
  back?: boolean;
  sides?: readonly (-1 | 1)[];
  /** Window size and spacing along the wall (m). */
  winW?: number;
  winH?: number;
  pitch?: number;
  litChance?: number;
  frame?: Color;
}

/**
 * Plain windows on the walls the street facade does not cover: the back and
 * the sides. The town is walked on every side (ring roads, cross streets), so
 * a wall with no openings reads as a flat slab, and at dusk as a black one.
 * Each window is a dark reveal, a pane that may be lit, a sill and a lintel.
 */
export function rearWindows(ctx: Ctx, o: RearWindowOptions) {
  const { kit, p } = ctx;
  const x = o.x ?? 0;
  const storeys = Math.max(1, Math.floor((o.top - o.y0) / o.storeyH + 0.25));
  const winW = o.winW ?? 1.0;
  const winH = Math.min(o.winH ?? 1.5, o.storeyH * 0.62);
  const pitch = o.pitch ?? 2.6;
  const frame = o.frame ?? p.c.trim;
  const faces: { at: [number, number, number]; span: number }[] = [];
  if (o.back !== false) faces.push({ at: [x, o.cz - o.d / 2, Math.PI], span: o.w });
  for (const s of o.sides ?? [-1, 1])
    faces.push({ at: [x + (s * o.w) / 2, o.cz, (s * Math.PI) / 2], span: o.d });
  for (const { at, span } of faces) {
    const bays = windowBays(span, pitch, 0.9);
    if (!bays.length) continue;
    kit.at(at[0], 0, at[1], at[2], () => {
      for (let s = 0; s < storeys; s++) {
        const y = o.y0 + o.storeyH * s + o.storeyH * 0.52;
        if (y + winH / 2 > o.top - 0.15) break;
        for (const bx of bays) {
          const lit = ctx.lit(o.litChance ?? 0.35);
          kit.box(winW, winH, 0.03, bx, y, 0.01, shade(p.c.glassDeep, 0.8));
          kit.box(winW - 0.12, winH - 0.12, 0.03, bx, y, 0.03, lit ? shade(lit, 0.6) : p.c.glass, {
            surface: GLASS,
            emission: lit,
          });
          kit.box(winW + 0.16, 0.07, 0.14, bx, y - winH / 2 - 0.035, 0.07, frame, {
            surface: SATIN,
          });
          kit.box(winW + 0.1, 0.08, 0.06, bx, y + winH / 2 + 0.04, 0.03, frame, { surface: SATIN });
        }
      }
    });
  }
}
