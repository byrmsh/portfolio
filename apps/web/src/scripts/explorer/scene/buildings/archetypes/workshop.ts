// Workshop (projects): a brick maker's shed with a sawtooth roof whose
// glazed north lights face the street, one bay per tooth. Every bay has a
// big workshop door (roll-up shutter or glazed steel doors) with a stencilled
// label (`signs`: one project per door), a gooseneck lamp over it, and work
// clutter outside: crates, drums, a bench with a vice.

import type { Ctx } from '../context';
import { GLASS, METAL, SATIN } from '../kit';
import { divideBays, pick, range } from '../layout';
import { rearWindows, shade } from '../parts';

export function workshop(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const cz = z - d / 2;
  const brick = pick(r, p.c.brick);
  const wallH = 4.3;
  const bays = divideBays(w, 4.6, 3.2);
  const toothH = Math.min(1.9, bays.width * 0.42);
  const steel = pick(r, [p.c.door[0], p.c.door[2], p.c.metalDark]);
  const roof = p.c.roofZinc;

  // Shell: plinth, brick walls, a concrete lintel band.
  kit.solid(w + 0.06, wallH, d + 0.06, 0, 0, cz, true);
  kit.slab(w + 0.06, 0.35, d + 0.06, 0, 0, cz, p.c.concreteDark);
  kit.slab(w, wallH - 0.35, d, 0, 0.35, cz, brick);
  kit.slab(w + 0.08, 0.22, d + 0.08, 0, wallH - 0.22, cz, p.c.concrete);
  rearWindows(ctx, {
    cz,
    w,
    d,
    y0: 0.35,
    top: wallH - 0.22,
    storeyH: wallH - 0.6,
    winW: 1.6,
    winH: 1.6,
    pitch: 3.4,
    frame: p.c.concrete,
  });
  // Brick piers between bays.
  bays.centres.forEach((bc, i) => {
    if (i > 0) kit.solid(0.34, wallH - 0.25, 0.12, bc - bays.width / 2, 0, z + 0.06);
    if (i > 0)
      kit.slab(0.34, wallH - 0.6, 0.12, bc - bays.width / 2, 0.35, z + 0.06, shade(brick, 0.9));
  });

  // Sawtooth roof: per bay a right-triangle prism running front to back, vertical glazed face on the left.
  bays.centres.forEach((bc) => {
    const x0 = bc - bays.width / 2;
    const x1 = bc + bays.width / 2;
    kit.prism(
      [
        [x0, 0],
        [x1, 0],
        [x0 + 0.05, toothH],
        [x0, toothH],
      ],
      d + 0.2,
      0,
      wallH,
      cz,
      roof,
      { surface: SATIN },
    );
    // North-light glazing on the vertical face, seen end-on from the street as a dark band.
    const lit = ctx.lit(0.8);
    kit.box(
      0.06,
      toothH * 0.7,
      d - 0.3,
      x0 - 0.02,
      wallH + toothH * 0.45,
      cz,
      lit ? shade(lit, 0.7) : p.c.glass,
      { surface: GLASS, emission: lit },
    );
    // Front end of each tooth: a brick gable infill with a round vent.
    kit.prism(
      [
        [x0 + 0.1, 0],
        [x1 - 0.2, 0],
        [x0 + 0.1, toothH * 0.9 - 0.12],
      ],
      0.1,
      0,
      wallH,
      z + 0.06,
      brick,
    );
    kit.cylinder(
      0.22,
      0.22,
      0.05,
      x0 + bays.width * 0.28,
      wallH + toothH * 0.22,
      z + 0.12,
      p.c.metalDark,
      8,
      { surface: METAL },
    );
  });

  // Bays: doors, labels, lamps.
  let labelIndex = 0;
  bays.centres.forEach((bc, i) => {
    const dw = Math.min(3.2, bays.width - 1);
    const dh = Math.min(3.1, wallH - 1.1);
    const kind = r() < 0.55 ? 'shutter' : 'glazed';
    // Steel frame.
    kit.slab(dw + 0.24, 0.16, 0.16, bc, dh, z + 0.08, p.c.metalDark, { surface: METAL });
    for (const s of [-1, 1]) {
      kit.solid(0.12, dh, 0.16, bc + s * (dw / 2 + 0.06), 0, z + 0.08);
      kit.slab(0.12, dh, 0.16, bc + s * (dw / 2 + 0.06), 0, z + 0.08, p.c.metalDark, {
        surface: METAL,
      });
    }
    if (kind === 'shutter') {
      const open = r() < 0.4 ? range(r, 0.35, 0.6) : 0;
      const sh = dh * (1 - open);
      if (open > 0) {
        // Lit interior glimpsed under the half-open shutter.
        const glow = ctx.lit(1);
        kit.box(
          dw,
          dh - sh,
          0.04,
          bc,
          (dh - sh) / 2,
          z - 0.15,
          glow ? shade(glow, 0.5) : shade(p.c.timberDark, 0.6),
          { emission: glow ? shade(glow, 0.6) : null },
        );
        kit.slab(0.9, 0.85, 0.5, bc - dw * 0.2, 0, z - 0.6, p.c.timber);
      }
      kit.box(dw, sh, 0.05, bc, dh - sh / 2, z + 0.02, steel, { surface: SATIN });
      for (let k = 1; k < Math.floor(sh / 0.22); k++)
        kit.box(dw, 0.03, 0.03, bc, dh - k * 0.22, z + 0.06, shade(steel, 0.8));
      kit.box(dw + 0.1, 0.36, 0.3, bc, dh + 0.26, z + 0.15, shade(steel, 0.85), { surface: METAL });
    } else {
      // Glazed steel doors in a grid.
      const lit = ctx.lit(0.85);
      kit.box(dw, dh, 0.03, bc, dh / 2, z + 0.02, lit ? shade(lit, 0.6) : p.c.glass, {
        surface: GLASS,
        emission: lit,
      });
      const cols = 4;
      const rows = 4;
      for (let k = 1; k < cols; k++)
        kit.box(0.05, dh, 0.06, bc - dw / 2 + (dw * k) / cols, dh / 2, z + 0.04, p.c.iron);
      for (let k = 1; k < rows; k++)
        kit.box(dw, 0.05, 0.06, bc, (dh * k) / rows, z + 0.04, p.c.iron);
      kit.box(0.08, dh, 0.08, bc, dh / 2, z + 0.06, p.c.iron);
    }
    // Door label: a stencilled plate above the opening.
    const label = ctx.labels[labelIndex++] ?? '';
    if (label)
      signs.add(label, Math.min(dw, 2.4), 0.42, bc, dh + 0.7, z + 0.012, 0, {
        style: 'stencil',
        font: 'mono',
        weight: 600,
      });
    // Gooseneck lamp.
    const ly = wallH - 0.45;
    const lx = bc + (label ? Math.min(dw, 2.4) / 2 + 0.3 : 0);
    kit.box(0.04, 0.04, 0.45, lx, ly, z + 0.22, p.c.iron, { surface: METAL });
    kit.cone(0.2, 0.16, lx, ly - 0.22, z + 0.45, steel, 8, { surface: METAL });
    kit.box(0.18, 0.03, 0.18, lx, ly - 0.23, z + 0.45, p.dusk ? p.lamp : shade(p.c.white, 0.9), {
      emission: p.dusk ? shade(p.lamp, 2.4) : null,
    });
    // Clutter in front of some bays.
    const roll = r();
    const cx = bc + (r() < 0.5 ? -1 : 1) * (dw / 2 + 0.1);
    if (roll < 0.35) {
      kit.solid(0.6, 1.0, 0.6, cx, 0, z + 0.45);
      kit.chamfer(0.6, 0.55, 0.6, cx, 0, z + 0.45, 0.03, p.c.timber);
      kit.chamfer(0.5, 0.45, 0.5, cx + 0.05, 0.55, z + 0.45, 0.03, shade(p.c.timber, 1.12));
    } else if (roll < 0.6) {
      kit.solid(0.98, 0.85, 0.48, cx, 0, z + 0.4);
      for (const k of [0, 1])
        kit.cylinder(
          0.24,
          0.24,
          0.85,
          cx + k * 0.5 - 0.25,
          0,
          z + 0.4,
          k ? p.accent : shade(p.c.awning[2], 0.9),
          8,
          { surface: SATIN },
        );
    } else if (roll < 0.8 && i === 0) {
      // Workbench with a vice.
      kit.solid(1.6, 1.1, 0.6, bc - dw / 2 + 0.6, 0, z + 0.5);
      kit.slab(1.6, 0.08, 0.6, bc - dw / 2 + 0.6, 0.86, z + 0.5, p.c.timber);
      for (const s of [-0.7, 0.7])
        kit.slab(0.07, 0.86, 0.5, bc - dw / 2 + 0.6 + s, 0, z + 0.5, p.c.timberDark);
      kit.slab(0.18, 0.16, 0.14, bc - dw / 2 + 0.1, 0.94, z + 0.6, p.c.metalDark, {
        surface: METAL,
      });
    }
  });

  // Name board across the front, above the doors, on steel brackets.
  if (ctx.name) {
    const bw = Math.min(w - 1, Math.max(3.4, ctx.name.length * 0.42 + 1.2));
    const by = wallH + 0.55;
    kit.slab(bw + 0.16, 0.86, 0.1, 0, by - 0.43, z + 0.28, p.c.timberDark);
    for (const s of [-1, 1])
      kit.box(0.08, 0.08, 0.34, s * (bw / 2 - 0.3), by - 0.5, z + 0.12, p.c.iron);
    signs.add(ctx.name, bw, 0.72, 0, by, z + 0.335, 0, {
      style: 'paper',
      weight: 700,
      upper: true,
    });
  }
  // Downpipes at the corners.
  for (const s of [-1, 1])
    kit.cylinder(0.06, 0.06, wallH, s * (w / 2 - 0.12), 0, z + 0.1, p.c.metalDark, 6, {
      surface: METAL,
    });
}
