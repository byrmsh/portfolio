// Factory (code-heavy blocks): a brick mill of gabled spans, each gable
// facing the street with a big many-paned window (the rows of small panes
// read like lines of code), a striped chimney stack, a water tower on the
// roof, and a loading dock. The name sits on a lattice-framed rooftop sign in
// monospace; `signs` (languages, tags) become stencil plates on the spans.

import { Vector3 } from 'three';
import type { Ctx } from '../context';
import { METAL, SATIN } from '../kit';
import { divideBays, pick } from '../layout';
import { rearWindows, shade, wallLamp, windowUnit } from '../parts';

export function factory(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const cz = z - d / 2;
  const brick = pick(r, p.c.brick);
  const dark = shade(brick, 0.82);
  const wallH = Math.min(6.2, 4.6 + d * 0.12);
  const spans = divideBays(w, 7.5, 5);
  const rise = Math.min(2.4, spans.width * 0.3);

  kit.solid(w + 0.06, wallH, d + 0.06, 0, 0, cz, true);
  kit.slab(w + 0.06, 0.5, d + 0.06, 0, 0, cz, p.c.concreteDark);
  kit.slab(w, wallH - 0.5, d, 0, 0.5, cz, brick);
  rearWindows(ctx, {
    cz,
    w,
    d,
    y0: 0.5,
    top: wallH,
    storeyH: wallH - 0.5,
    winW: 1.8,
    winH: 2.2,
    pitch: 3.6,
    litChance: 0.25,
    frame: dark,
  });
  // Per span: a gable roof with the gable to the street, pilasters, a big window.
  let li = 0;
  spans.centres.forEach((sc, i) => {
    kit.at(sc, wallH, cz, 0, () => {
      kit.gable(spans.width - 0.02, rise, d, 0, 0, 0, brick);
    });
    // Roof slopes: two thin boxes over each gable.
    const half = spans.width / 2;
    const a = Math.atan2(rise, half);
    const len = (half + 0.25) / Math.cos(a);
    for (const s of [-1, 1]) {
      kit.at(
        sc + s * (half / 2 + 0.06),
        wallH + rise / 2 + 0.06,
        cz,
        0,
        () => kit.box(len, 0.12, d + 0.4, 0, 0, 0, p.c.roofSlate, { surface: SATIN }),
        0,
        -s * a,
      );
    }
    // Roof light strip along the ridge.
    const lit = ctx.lit(0.8);
    kit.box(0.5, 0.08, d - 1, sc, wallH + rise + 0.06, cz, lit ? shade(lit, 0.7) : p.c.glass, {
      emission: lit ? shade(lit, 0.6) : null,
    });
    // Pilasters between spans and at the ends.
    const px = sc - spans.width / 2 + (i === 0 ? 0.2 : 0);
    kit.solid(0.4, wallH, 0.16, px, 0, z + 0.08);
    kit.slab(0.4, wallH - 0.5, 0.16, px, 0.5, z + 0.08, dark);
    if (i === spans.count - 1) {
      kit.solid(0.4, wallH, 0.16, sc + spans.width / 2 - 0.2, 0, z + 0.08);
      kit.slab(0.4, wallH - 0.5, 0.16, sc + spans.width / 2 - 0.2, 0.5, z + 0.08, dark);
    }
    // Corbelled brick band under the gable.
    kit.slab(spans.width - 0.4, 0.18, 0.12, sc, wallH - 0.2, z + 0.06, dark);
    // Many-paned window; a round window in the gable.
    const ww = Math.min(3.6, spans.width - 1.6);
    const wh = wallH - 2.2;
    windowUnit(ctx, sc, 1.3 + wh / 2, z, ww, wh, {
      grid: [Math.max(4, Math.round(ww / 0.45)), Math.max(4, Math.round(wh / 0.42))],
      frame: p.c.iron,
      lintel: p.c.stone,
      depth: 0.12,
      litChance: 0.7,
    });
    kit.at(sc, wallH + rise * 0.42, z + 0.02, 0, () => {
      kit.pipeZ(0.42, 0.1, 0, 0, 0, p.c.stone, 12);
      kit.pipeZ(0.32, 0.12, 0, 0, 0, p.c.glassDeep, 12);
      kit.box(0.64, 0.05, 0.14, 0, 0, 0, p.c.iron);
      kit.box(0.05, 0.64, 0.14, 0, 0, 0, p.c.iron);
    });
    const label = ctx.labels[li++] ?? '';
    if (label)
      signs.add(label, Math.min(ww, 2.2), 0.4, sc, 0.9, z + 0.02, 0, {
        style: 'stencil',
        font: 'mono',
        weight: 600,
      });
  });

  // Chimney stack with bands at one back corner.
  const sx = (r() < 0.5 ? -1 : 1) * (w / 2 - 1.1);
  const stackH = wallH + rise + 6 + Math.min(4, w * 0.12);
  const sz = z - d + 1.2;
  kit.slab(1.5, 1.2, 1.5, sx, 0, sz, p.c.concreteDark);
  kit.cylinder(0.5, 0.72, stackH, sx, 1.2, sz, brick, 10);
  for (const f of [0.55, 0.75, 0.93])
    kit.cylinder(
      0.58 - f * 0.12,
      0.6 - f * 0.12,
      0.25,
      sx,
      1.2 + stackH * f,
      sz,
      f > 0.9 ? p.c.iron : p.c.stone,
      10,
    );
  kit.cylinder(0.62, 0.55, 0.3, sx, 1.2 + stackH, sz, p.c.iron, 10);

  // Water tower on the roof of the first span.
  const tx = spans.centres[0] + (spans.count > 1 ? 0 : -spans.width * 0.15);
  const tz = cz - d * 0.15;
  const ty = wallH + rise * 0.55;
  for (const [lx, lz] of [
    [-0.7, -0.7],
    [0.7, -0.7],
    [-0.7, 0.7],
    [0.7, 0.7],
  ])
    kit.slab(0.1, 1.9, 0.1, tx + lx, ty, tz + lz, p.c.timberDark);
  kit.rod(
    new Vector3(tx - 0.7, ty + 0.2, tz + 0.7),
    new Vector3(tx + 0.7, ty + 1.7, tz + 0.7),
    0.03,
    p.c.timberDark,
  );
  kit.cylinder(1.0, 1.0, 1.6, tx, ty + 1.9, tz, p.c.timber, 10, { surface: SATIN });
  for (const f of [0.25, 0.75])
    kit.cylinder(1.03, 1.03, 0.06, tx, ty + 1.9 + 1.6 * f, tz, p.c.iron, 10);
  kit.cone(1.15, 0.8, tx, ty + 3.5, tz, p.c.roofSlate, 10);

  // Rooftop name sign on a lattice frame (centre span).
  if (ctx.name) {
    const nw = Math.min(w - 1.5, Math.max(4, ctx.name.length * 0.5 + 1.2), 12);
    const ny = wallH + rise + 0.5;
    const nh = 1.1;
    const nzz = z - 1.2;
    for (const s of [-1, 0, 1]) {
      if (s === 0 && nw < 6) continue;
      const px = s * (nw / 2 - 0.3);
      kit.slab(0.08, ny - wallH + nh + 0.1, 0.08, px, wallH, nzz, p.c.iron, { surface: METAL });
      kit.rod(new Vector3(px, wallH, nzz - 0.8), new Vector3(px, ny + 0.2, nzz), 0.03, p.c.iron);
    }
    kit.slab(nw, 0.06, 0.06, 0, ny - 0.05, nzz, p.c.iron);
    kit.slab(nw, 0.06, 0.06, 0, ny + nh, nzz, p.c.iron);
    signs.add(ctx.name, nw - 0.2, nh, 0, ny + nh / 2, nzz + 0.05, 0, {
      style: 'board',
      font: 'mono',
      weight: 600,
      ink: undefined,
    });
    // Bulbs along the top of the sign glow at dusk.
    const bulbs = Math.round(nw / 0.6);
    for (let i = 0; i <= bulbs; i++)
      kit.sphere(
        0.05,
        -nw / 2 + (nw * i) / bulbs,
        ny + nh + 0.1,
        nzz + 0.04,
        p.dusk ? p.lamp : p.c.white,
        { emission: p.dusk ? shade(p.lamp, 2) : null },
      );
  }

  // Loading dock at the end span: platform, roll-up door, bumpers.
  const dx = spans.centres.at(-1)! + (spans.count === 1 ? spans.width * 0.25 : 0);
  if (w >= 9) {
    kit.solid(3.4, 1.0, 1.2, dx, 0, z + 0.6);
    kit.slab(3.4, 1.0, 1.2, dx, 0, z + 0.6, p.c.concrete);
    for (const s of [-1, 1]) kit.slab(0.25, 0.4, 0.15, dx + s * 1.1, 0.3, z + 1.25, p.c.iron);
    kit.slab(2.8, 2.6, 0.06, dx, 1.0, z + 0.03, p.c.metal, { surface: METAL });
    for (let k = 1; k < 11; k++)
      kit.box(2.8, 0.03, 0.03, dx, 1.0 + k * 0.24, z + 0.07, shade(p.c.metal, 0.8));
    kit.slab(3.0, 0.3, 0.6, dx, 3.6, z + 0.3, p.c.iron, { surface: METAL });
    // Hazard stripes on the dock edge.
    for (let k = 0; k < 8; k++)
      kit.box(0.2, 0.12, 0.02, dx - 1.5 + k * 0.42, 0.85, z + 1.21, k % 2 ? p.c.iron : p.c.warn);
  }
  wallLamp(ctx, spans.centres[0] - spans.width / 2 + 0.7, 3.4, z);
  // Pipes from the chimney base along the side.
  kit.pipeX(
    0.12,
    Math.min(w - 2, 6),
    sx - Math.sign(sx) * (Math.min(w - 2, 6) / 2),
    2.2,
    sz + 0.9,
    p.c.metalDark,
    8,
    { surface: METAL },
  );
}
