// Gate (site navigation): a town gateway you walk through. Masonry piers
// with capped tops and lanterns carry a deep lintel lettered with the name
// on both faces; under the central opening the menu items (`signs`) hang as
// two-sided enamel street signs on chains, in columns of two. Wider plots
// get pedestrian side arches and railings out to the plot edge.

import { Vector3 } from 'three';
import type { Ctx } from '../context';
import { METAL, SATIN } from '../kit';
import { pick } from '../layout';
import { planter, shade } from '../parts';

function pier(
  ctx: Ctx,
  x: number,
  z: number,
  pw: number,
  pd: number,
  h: number,
  stone: import('three').Color,
  lantern: boolean,
) {
  const { kit, p } = ctx;
  kit.slab(pw + 0.2, 0.5, pd + 0.2, x, 0, z, shade(stone, 0.85));
  kit.slab(pw, h - 0.5, pd, x, 0.5, z, stone);
  for (let y = 1.0; y < h - 0.3; y += 0.6)
    kit.slab(pw + 0.04, 0.05, pd + 0.04, x, y, z, shade(stone, 0.86));
  kit.slab(pw + 0.24, 0.18, pd + 0.24, x, h, z, p.c.trim);
  kit.slab(pw * 0.7, 0.3, pd * 0.7, x, h + 0.18, z, shade(stone, 0.95));
  if (lantern) {
    const glow = p.dusk ? shade(p.lamp, 2.4) : null;
    kit.slab(0.12, 0.25, 0.12, x, h + 0.48, z, p.c.iron, { surface: METAL });
    kit.slab(0.32, 0.42, 0.32, x, h + 0.7, z, p.dusk ? p.lamp : shade(p.c.white, 0.95), {
      emission: glow,
    });
    kit.cone(0.3, 0.26, x, h + 1.12, z, p.c.iron, 4, { surface: METAL });
    kit.sphere(0.05, x, h + 1.42, z, p.c.iron);
  } else {
    kit.sphere(
      Math.min(pw, pd) * 0.32,
      x,
      h + 0.48 + Math.min(pw, pd) * 0.25,
      z,
      shade(stone, 1.05),
    );
  }
}

export function gate(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const pd = Math.min(d - 0.4, 1.3);
  const gz = ctx.fz - Math.max(pd / 2 + 0.2, Math.min(d / 2, 1.2));
  const stone = pick(r, [p.c.stone, p.c.plaster[5], p.c.brick[2]]);
  const pw = Math.min(1.1, Math.max(0.7, w * 0.07));
  const labels = ctx.labels;
  const rows = labels.length > 3 ? 2 : 1;
  const cols = Math.max(1, Math.ceil(labels.length / rows));
  const signW = 1.55;
  const centre = Math.min(w - 2 * pw - 0.2, Math.max(4.2, cols * (signW + 0.35) + 0.5));
  const H = 2.5 + rows * 0.62 + 0.55;
  const beamH = 1.0;
  // Central piers.
  for (const s of [-1, 1]) pier(ctx, s * (centre / 2 + pw / 2), gz, pw, pd, H + beamH, stone, true);
  // Lintel: a deep beam with a stepped cornice and a raised parapet block in the middle.
  kit.slab(centre + 2 * pw + 0.2, beamH, pd, 0, H, gz, stone);
  kit.slab(centre + 2 * pw + 0.5, 0.18, pd + 0.3, 0, H + beamH, gz, p.c.trim);
  kit.slab(centre + 0.2, 0.12, pd + 0.06, 0, H - 0.12, gz, shade(stone, 0.85));
  const crestW = Math.min(centre * 0.5, 3.2);
  kit.slab(crestW, 0.5, pd * 0.7, 0, H + beamH + 0.18, gz, shade(stone, 1.04));
  kit.at(0, H + beamH + 0.68, gz, 0, () =>
    kit.gable(crestW + 0.3, 0.5, pd * 0.8, 0, 0, 0, p.c.trim),
  );
  kit.sphere(0.16, 0, H + beamH + 1.3, gz, shade(p.accent, 0.9), { surface: METAL });
  // Name on both faces of the beam.
  if (ctx.name) {
    signs.add(
      ctx.name,
      Math.min(centre + 2 * pw - 0.4, ctx.name.length * 0.42 + 1.4),
      beamH - 0.3,
      0,
      H + beamH / 2,
      gz,
      0,
      {
        style: 'paint',
        ink: p.dusk ? '#f1e6cf' : '#3b352c',
        weight: 700,
        upper: true,
        twoSided: true,
        thickness: pd + 0.01,
      },
    );
  }
  // Hanging street signs under the beam: columns of chains with up to two signs each.
  const colPitch = centre / cols;
  labels.forEach((label, i) => {
    const c = i % cols;
    const row = Math.floor(i / cols);
    const sx = -centre / 2 + colPitch * (c + 0.5);
    const sw = Math.min(signW, colPitch - 0.35);
    const top = H - 0.12;
    const sy = top - 0.5 - row * 0.62;
    for (const k of [-1, 1]) {
      const cx = sx + k * (sw / 2 - 0.12);
      kit.rod(new Vector3(cx, top, gz), new Vector3(cx, sy + 0.22, gz), 0.012, p.c.iron, {
        surface: METAL,
      });
    }
    // Board edge (thin frame behind the enamel faces).
    kit.box(sw + 0.04, 0.48, 0.05, sx, sy, gz, shade(p.c.iron, 1.2), { surface: SATIN });
    signs.add(label, sw, 0.44, sx, sy, gz, 0, {
      style: 'enamel',
      weight: 600,
      twoSided: true,
      thickness: 0.055,
    });
  });
  // Side pedestrian arches and railings.
  let edge = centre / 2 + pw;
  const room = w / 2 - edge;
  if (room >= 2.4) {
    const side = Math.min(2.2, room - pw - 0.2);
    const sh = 2.7;
    for (const s of [-1, 1]) {
      const ox = s * (edge + side / 2);
      kit.slab(side, 0.6, pd * 0.8, ox, sh, gz, stone);
      kit.slab(side + 0.1, 0.12, pd * 0.8 + 0.1, ox, sh + 0.6, gz, p.c.trim);
      pier(ctx, s * (edge + side + pw * 0.4), gz, pw * 0.8, pd * 0.8, sh + 0.72, stone, false);
    }
    edge += side + pw * 0.8;
  }
  const rail = w / 2 - edge - 0.1;
  if (rail > 0.6) {
    for (const s of [-1, 1]) {
      const x0 = s * edge;
      const x1 = s * (w / 2 - 0.15);
      kit.slab(rail, 0.4, 0.35, (x0 + x1) / 2, 0, gz, shade(stone, 0.9));
      kit.box(rail, 0.05, 0.05, (x0 + x1) / 2, 1.5, gz, p.c.iron, { surface: METAL });
      for (let x = Math.min(x0, x1) + 0.12; x < Math.max(x0, x1); x += 0.16) {
        kit.box(0.03, 1.1, 0.03, x, 0.95, gz, p.c.iron);
        kit.cone(0.035, 0.1, x, 1.5, gz, p.c.iron, 4);
      }
      pier(ctx, x1, gz, 0.45, 0.45, 1.7, stone, false);
    }
  }
  // Planters flanking the gate on the street side.
  if (d >= 2.6)
    for (const s of [-1, 1])
      planter(ctx, s * (centre / 2 + pw / 2), gz + pd / 2 + 0.45, pw + 0.1, 0.5, 0.45);
}
