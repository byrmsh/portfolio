// Tower (the name / hero header): the town's landmark. A slender stone
// campanile on a rusticated base with an arched entrance; the shaft rises in
// pilaster-framed stages with slit windows to a clock stage, an open belfry
// that glows at dusk, and a copper spire with an accent beacon. The name is
// on a big board over the door (read from the street) and on a band under
// the clocks (read from afar); the tagline (`signs[0]`) sits on a plaque.
// Wide plots add low arcaded wings instead of fattening the tower.

import type { Ctx } from '../context';
import { METAL, SATIN } from '../kit';
import { pick } from '../layout';
import { column, door, postLamp, rearWindows, shade, windowUnit } from '../parts';

export function tower(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const stone = pick(r, [p.c.stone, p.c.plaster[0], p.c.plaster[5]]);
  const trim = p.c.trim;
  const T = Math.min(w, d, 6.4) - 0.7;
  const tz = z - T / 2 - 0.1;
  const baseH = 4.4;
  const shaftH = 7 + T * 1.3 + Math.min(6, Math.max(0, (ctx.spec.storeys ?? 3) - 2) * 1.6);
  const clockH = Math.max(2.4, T * 0.62);
  const belfryH = Math.max(2.4, T * 0.55);
  // Base: wider, rusticated courses.
  kit.solid(T + 0.5, baseH, T + 0.5, 0, 0, tz, true);
  kit.slab(T + 0.5, baseH, T + 0.5, 0, 0, tz, shade(stone, 0.92));
  for (let y = 0.5; y < baseH; y += 0.5)
    kit.slab(T + 0.56, 0.05, T + 0.56, 0, y, tz, shade(stone, 0.82));
  kit.slab(T + 0.7, 0.28, T + 0.7, 0, baseH, tz, trim);
  // Shaft with corner pilasters and slit windows per stage.
  const s0 = baseH + 0.28;
  kit.slab(T, shaftH, T, 0, s0, tz, stone);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      kit.slab(
        0.42,
        shaftH,
        0.42,
        sx * (T / 2 - 0.12),
        s0,
        tz + sz * (T / 2 - 0.12),
        shade(stone, 1.06),
      );
  const stages = Math.max(2, Math.round(shaftH / 3.2));
  for (let i = 1; i < stages; i++)
    kit.slab(T + 0.12, 0.14, T + 0.12, 0, s0 + (shaftH * i) / stages, tz, trim);
  for (let face = 0; face < 4; face++) {
    const a = (face * Math.PI) / 2;
    kit.at(Math.sin(a) * (T / 2), 0, tz + Math.cos(a) * (T / 2), a, () => {
      for (let i = 0; i < stages; i++) {
        const y = s0 + (shaftH * (i + 0.5)) / stages;
        windowUnit(
          ctx,
          0,
          y,
          0,
          Math.min(0.55, T * 0.12),
          Math.min(1.7, (shaftH / stages) * 0.55),
          { arch: true, mullion: 'none', frame: trim, sill: true, litChance: 0.5 },
        );
      }
    });
  }
  // Clock stage: projecting cornice, clocks on all four faces, the name band on the front.
  const c0 = s0 + shaftH;
  kit.slab(T + 0.5, 0.3, T + 0.5, 0, c0, tz, trim);
  kit.slab(T + 0.2, clockH, T + 0.2, 0, c0 + 0.3, tz, shade(stone, 1.03));
  const cr = Math.min(clockH, T) * 0.3;
  for (let face = 0; face < 4; face++) {
    const a = (face * Math.PI) / 2;
    kit.at(
      Math.sin(a) * (T / 2 + 0.1),
      c0 + 0.3 + clockH * 0.55,
      tz + Math.cos(a) * (T / 2 + 0.1),
      a,
      () => {
        kit.pipeZ(cr + 0.12, 0.1, 0, 0, 0.04, trim, 20);
        kit.pipeZ(cr, 0.12, 0, 0, 0.05, p.c.white, 20, {
          emission: p.dusk ? shade(p.lamp, 0.9) : null,
        });
        for (let h = 0; h < 12; h++) {
          const ha = (h / 12) * Math.PI * 2;
          kit.box(
            0.05,
            h % 3 ? 0.08 : 0.16,
            0.02,
            Math.sin(ha) * cr * 0.82,
            Math.cos(ha) * cr * 0.82,
            0.12,
            p.c.iron,
          );
        }
        kit.at(0, 0, 0.13, -0.5, () => kit.box(0.06, cr * 0.55, 0.02, 0, cr * 0.25, 0, p.c.iron));
        kit.at(0, 0, 0.14, 2.1, () => kit.box(0.05, cr * 0.8, 0.02, 0, cr * 0.38, 0, p.c.iron));
      },
    );
  }
  if (ctx.name) {
    const bw = T + 0.1;
    signs.add(
      ctx.name,
      bw - 0.3,
      Math.min(0.75, clockH * 0.22),
      0,
      c0 + 0.3 + clockH * 0.13,
      tz + T / 2 + 0.11,
      0,
      { style: 'paint', ink: p.dusk ? '#f1e6cf' : '#3b352c', weight: 700, upper: true },
    );
  }
  // Belfry: open arches on piers (lit inside at dusk), balustrade, then the spire.
  const b0 = c0 + 0.3 + clockH;
  kit.slab(T + 0.6, 0.25, T + 0.6, 0, b0, tz, trim);
  const glow = p.dusk ? shade(p.lamp, 1.1) : null;
  kit.slab(
    T - 0.6,
    belfryH,
    T - 0.6,
    0,
    b0 + 0.25,
    tz,
    p.dusk ? shade(p.lamp, 0.8) : shade(stone, 0.55),
    { emission: glow },
  );
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      kit.slab(0.55, belfryH, 0.55, sx * (T / 2 - 0.1), b0 + 0.25, tz + sz * (T / 2 - 0.1), stone);
  for (let face = 0; face < 4; face++) {
    const a = (face * Math.PI) / 2;
    kit.at(Math.sin(a) * (T / 2), b0 + 0.25, tz + Math.cos(a) * (T / 2), a, () => {
      const piers = 2;
      for (let k = 1; k < piers; k++)
        column(ctx, -T / 2 + (T * k) / piers, 0, -0.1, belfryH - 0.5, 0.12, trim);
      kit.slab(T, 0.5, 0.3, 0, belfryH - 0.5, -0.1, stone);
      kit.slab(T, 0.7, 0.14, 0, 0, -0.04, shade(stone, 1.04));
    });
  }
  const sp0 = b0 + 0.25 + belfryH;
  kit.slab(T + 0.5, 0.3, T + 0.5, 0, sp0, tz, trim);
  const spireH = T * 1.5 + 2;
  kit.at(0, sp0 + 0.3, tz, Math.PI / 4, () => {
    kit.cone((T / 2 + 0.2) * Math.SQRT2, spireH, 0, 0, 0, p.c.roofCopper, 4, { surface: SATIN });
  });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      kit.cone(
        0.22,
        1.1,
        sx * (T / 2 + 0.05),
        sp0 + 0.3,
        tz + sz * (T / 2 + 0.05),
        p.c.roofCopper,
        4,
      );
  const top = sp0 + 0.3 + spireH;
  kit.cylinder(0.03, 0.03, 0.9, 0, top - 0.1, tz, p.c.metal, 5, { surface: METAL });
  kit.sphere(0.2, 0, top + 0.9, tz, shade(p.accent, 0.8), {
    surface: { rough: 0.3, metal: 0, blink: [0.25, 0] },
    emission: shade(p.accent, p.dusk ? 3 : 1.2),
  });

  // Entrance: an arched portal with the name board over it, lamps, the tagline plaque.
  const fz = tz + T / 2 + 0.25;
  kit.solid(Math.min(T, 2.8) + 0.5, 3.6, 0.3, 0, 0, fz - 0.05);
  kit.slab(Math.min(T, 2.8) + 0.5, 3.6, 0.3, 0, 0, fz - 0.05, shade(stone, 1.05));
  door(ctx, 0, 0.15, fz + 0.1, Math.min(1.6, T * 0.4), 2.5, {
    double: true,
    color: p.c.timberDark,
    transom: false,
  });
  kit.solid(Math.min(T, 2.8) + 0.8, 0.15, 1.1, 0, 0, fz + 0.5);
  kit.slab(Math.min(T, 2.8) + 0.8, 0.15, 1.1, 0, 0, fz + 0.5, p.c.stone);
  if (ctx.name) {
    const nw = Math.max(Math.min(T + 0.4, 5.5), 2.6);
    kit.box(nw + 0.14, 0.78, 0.08, 0, 3.15, fz + 0.16, p.c.iron);
    signs.add(ctx.name, nw, 0.66, 0, 3.15, fz + 0.205, 0, { style: 'board', weight: 600 });
  }
  const tagline = ctx.labels[0];
  if (tagline)
    signs.add(tagline, Math.min(T - 0.4, 2.4), 0.36, 0, 1.0, fz + 0.12, 0, {
      style: 'brass',
      weight: 500,
    });

  // Arcaded wings on wide plots.
  const wing = (w - T - 0.5) / 2;
  if (wing >= 2.4) {
    const wd = Math.min(d - 1, 4.5);
    for (const s of [-1, 1]) {
      const wx = s * (T / 2 + 0.25 + wing / 2);
      const wz = z - wd / 2;
      kit.solid(wing, 3.6, wd - 1.6, wx, 0, wz - 0.8, true);
      kit.slab(wing, 3.6, wd - 1.6, wx, 0, wz - 0.8, stone);
      rearWindows(ctx, {
        x: wx,
        cz: wz - 0.8,
        w: wing,
        d: wd - 1.6,
        y0: 0,
        top: 3.2,
        storeyH: 3.2,
        sides: [s as -1 | 1],
        winH: 1.5,
        frame: trim,
      });
      const n = Math.max(2, Math.round(wing / 1.8));
      for (let i = 0; i <= n; i++)
        column(ctx, wx - wing / 2 + 0.25 + ((wing - 0.5) * i) / n, 0, z - 0.3, 3.2, 0.14, trim);
      kit.slab(wing, 0.5, wd, wx, 3.2, wz, trim);
      kit.slab(wing + 0.1, 0.15, wd + 0.1, wx, 3.7, wz, shade(trim, 0.92));
      kit.hip(wing + 0.1, wd + 0.1, 0.9, wx, 3.85, wz, p.c.roofTile, { surface: SATIN });
      postLamp(ctx, wx + s * (wing / 2 - 0.5), z + 0.6, 3.3);
    }
  } else if (w > T + 1.6) {
    for (const s of [-1, 1]) postLamp(ctx, s * (w / 2 - 0.5), z - 0.3, 3.3);
  }
}
