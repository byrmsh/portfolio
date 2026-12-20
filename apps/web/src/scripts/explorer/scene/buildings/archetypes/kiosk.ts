// Kiosk (latest updates, changelog): an octagonal newsstand pavilion with
// a serving hatch under a little awning, an accent fascia carrying the name,
// a flared roof with a clock finial, and newspaper racks. Larger plots add
// an advertising column and notice boards pinned with the updates (`signs`),
// benches and potted trees, so the kiosk sits in a small square instead of
// being stretched.

import type { Ctx } from '../context';
import { GLASS, METAL, SATIN } from '../kit';
import { pick } from '../layout';
import { bench, pot, postLamp, shade } from '../parts';

function pavilion(ctx: Ctx, x: number, zc: number, R: number) {
  const { kit, p, signs } = ctx;
  const body = shade(p.c.door[0], 1.05);
  const seg = 8;
  // Rotate so a flat face of the octagon faces the street (+z).
  const rot = Math.PI / seg;
  const apothem = R * Math.cos(Math.PI / seg);
  const side = 2 * R * Math.sin(Math.PI / seg);
  // The octagon's faces lie on the axes, so its bounds are the apothem square.
  kit.solid(2 * apothem, 3, 2 * apothem, x, 0, zc, true);
  kit.at(x, 0, zc, rot, () => {
    kit.cylinder(R + 0.08, R + 0.12, 0.2, 0, 0, 0, p.c.stone, seg);
    kit.cylinder(R, R, 0.95, 0, 0.2, 0, body, seg, { surface: SATIN });
    kit.cylinder(R + 0.06, R + 0.06, 0.08, 0, 1.15, 0, shade(body, 0.8), seg);
    // Upper glazed band.
    const lit = ctx.lit(1);
    kit.cylinder(R - 0.04, R - 0.04, 1.2, 0, 1.23, 0, lit ? shade(lit, 0.6) : p.c.glass, seg, {
      surface: GLASS,
      emission: lit ? shade(lit, 0.8) : null,
    });
    kit.cylinder(R + 0.04, R + 0.04, 0.55, 0, 2.43, 0, shade(body, 0.9), seg, { surface: SATIN });
    // Flared roof, then a drum and the finial.
    kit.cylinder(R * 0.55, R + 0.55, 0.75, 0, 2.98, 0, p.c.roofCopper, seg, { surface: SATIN });
    kit.cylinder(R + 0.58, R + 0.58, 0.08, 0, 2.94, 0, shade(p.c.roofCopper, 0.8), seg);
    kit.cylinder(R * 0.45, R * 0.55, 0.45, 0, 3.73, 0, body, seg);
    kit.cone(R * 0.5, 0.55, 0, 4.18, 0, p.c.roofCopper, seg);
    kit.sphere(0.07, 0, 4.78, 0, shade(p.c.warn, 0.9), { surface: METAL });
  });
  // Mullions at the octagon corners (in world orientation, corners sit between faces).
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2 + rot;
    kit.slab(
      0.06,
      1.2,
      0.06,
      x + Math.sin(a) * (R - 0.02),
      1.23,
      zc + Math.cos(a) * (R - 0.02),
      p.c.iron,
    );
  }
  // Clock faces on the drum (front and back).
  for (const s of [1, -1]) {
    const cz = zc + s * (R * 0.5 + 0.02);
    kit.at(x, 3.95, cz, s > 0 ? 0 : Math.PI, () => {
      kit.pipeZ(0.2, 0.04, 0, 0, 0, p.c.white, 12);
      kit.box(0.02, 0.15, 0.02, 0, 0.05, 0.03, p.c.iron);
      kit.box(0.11, 0.02, 0.02, 0.04, 0, 0.03, p.c.iron);
    });
  }
  // Serving hatch on the front face with a small striped awning.
  const fz = zc + apothem;
  kit.solid(side * 0.8, 0.05, 0.32, x, 1.175, fz + 0.14);
  kit.box(side * 0.8, 0.05, 0.32, x, 1.2, fz + 0.14, p.c.timber);
  const stripes = 5;
  for (let i = 0; i < stripes; i++) {
    const c = i % 2 ? p.c.trim : p.accent;
    kit.at(
      x - side * 0.45 + (side * 0.9 * (i + 0.5)) / stripes,
      2.4,
      fz,
      0,
      () => kit.box((side * 0.9) / stripes, 0.03, 0.55, 0, 0, 0.27, c, { surface: SATIN }),
      0.45,
    );
  }
  // Name fascia on the band, one per front-ish face (front, and the two angled ones get the accent colour).
  if (ctx.name) {
    // A fascia board standing proud of the front face, wider than the face itself.
    const nw = Math.max(1.9, R * 1.7);
    kit.box(nw + 0.1, 0.5, 0.1, x, 2.7, fz + 0.12, shade(body, 0.8));
    signs.add(ctx.name, nw, 0.44, x, 2.7, fz + 0.175, 0, {
      style: 'accent',
      weight: 700,
      upper: true,
      wrap: nw < 2.6,
    });
  }
  // Newspaper rack.
  kit.solid(side * 0.9, 1.1, 0.4, x, 0, fz + 0.3);
  kit.slab(side * 0.9, 0.06, 0.4, x, 0.75, fz + 0.3, p.c.iron, { surface: METAL });
  for (let i = 0; i < 4; i++)
    kit.box(
      side * 0.18,
      0.28,
      0.03,
      x - side * 0.33 + i * side * 0.22,
      0.95,
      fz + 0.32,
      pick(ctx.r, [p.c.white, p.c.awning[3], p.c.awning[1]]),
      { surface: SATIN },
    );
}

export function kiosk(ctx: Ctx) {
  const { w, d, p, kit, signs } = ctx;
  const z = ctx.fz;
  // The flared roof reaches R + 0.6, so that is what has to fit the plot.
  const R = Math.max(0.7, Math.min(1.35, (Math.min(w, d) - 1.25) / 2));
  const wide = w >= 7;
  const zc = z - Math.min(Math.max(R + 0.9, Math.min(d / 2, R + 1.5)), d - R - 0.62);
  // Paved square under everything.
  kit.slab(w - 0.1, 0.06, d - 0.1, 0, 0, z - d / 2, shade(p.c.path, 1));
  pavilion(ctx, 0, zc, R);
  if (!wide) {
    if (ctx.labels[0]) {
      kit.solid(0.1, 1.6, 0.1, R + 0.3, 0, z - 0.4);
      kit.box(0.05, 1.1, 0.05, R + 0.3, 0.55, z - 0.4, p.c.iron);
      signs.add(ctx.labels[0], 1, 0.6, R + 0.3, 1.3, z - 0.37, 0.3, {
        style: 'paper',
        weight: 600,
        wrap: true,
      });
    }
    return;
  }
  // Notice boards and an advertising column either side.
  const labels = ctx.labels;
  let li = 0;
  for (const s of [-1, 1]) {
    const bx = s * Math.min(w / 2 - 1.6, R + 2.6);
    if (s < 0) {
      // Notice board on two posts with pinned cards.
      const bw = 2.2;
      kit.solid(bw, 2.1, 0.1, bx, 0, z - 1.0);
      for (const k of [-1, 1])
        kit.slab(0.08, 2.1, 0.08, bx + k * (bw / 2 - 0.1), 0, z - 1.0, p.c.timberDark);
      kit.slab(bw, 1.2, 0.08, bx, 0.85, z - 1.0, shade(p.c.timber, 1.15));
      kit.at(bx, 2.05, z - 1.0, 0, () => kit.gable(bw + 0.3, 0.35, 0.4, 0, 0, 0, p.c.roofCopper));
      for (let i = 0; i < 2; i++) {
        const label = labels[li++] ?? '';
        if (label)
          signs.add(
            label,
            bw * 0.44,
            0.5,
            bx - bw / 4 + (i * bw) / 2,
            1.45 - (i % 2) * 0.12,
            z - 0.95,
            0,
            { style: 'paper', weight: 600 },
          );
      }
    } else {
      // Advertising column: a drum with a cornice and a little dome.
      const cr = 0.55;
      kit.solidCylinder(cr + 0.12, 2.8, bx, 0, z - 1.0);
      kit.cylinder(cr + 0.1, cr + 0.12, 0.3, bx, 0, z - 1.0, p.c.iron, 12);
      kit.cylinder(cr, cr, 2.3, bx, 0.3, z - 1.0, shade(p.c.white, 0.95), 12);
      kit.cylinder(cr + 0.14, cr + 0.08, 0.2, bx, 2.6, z - 1.0, p.c.iron, 12);
      kit.dome(cr * 0.9, bx, 2.8, z - 1.0, p.c.roofCopper, 12);
      kit.sphere(0.06, bx, 2.8 + cr * 0.9, z - 1.0, shade(p.c.warn, 0.9));
      for (let i = 0; i < 2; i++) {
        const label = labels[li++] ?? '';
        if (label)
          signs.add(label, cr * 1.6, 0.7, bx, 1.1 + i * 0.85, z - 1.0 + cr + 0.01, 0, {
            style: 'paper',
            weight: 600,
          });
      }
    }
  }
  // Benches, potted trees and a lamp around the square.
  if (w >= 10) {
    for (const s of [-1, 1]) {
      bench(ctx, s * (w / 2 - 1.4), z - d + 1.4, s > 0 ? -Math.PI / 2 : Math.PI / 2);
      pot(ctx, s * (w / 2 - 0.6), z - 0.5, 1.3);
    }
    postLamp(ctx, R + 1.2, zc - R - 0.4, 3.4);
  }
}
