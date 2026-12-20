// Gallery (image-heavy blocks): a white modernist art museum of staggered
// volumes. A glazed ground floor runs under a cantilevered upper box whose
// street face is a huge picture window framing a colour-block artwork; tall
// exhibition banners (`signs`) hang down the facade, the name is lettered on
// the white wall, and an abstract sculpture stands on a plinth outside.

import type { Ctx } from '../context';
import { GLASS, METAL, SATIN } from '../kit';
import { pick, range, splitUnits } from '../layout';
import { pot, shade } from '../parts';

/** A colour-block artwork (a few rectangles in a frame) on plane z, centred at (x, y). */
function artwork(ctx: Ctx, x: number, y: number, z: number, w: number, h: number) {
  const { kit, p, r } = ctx;
  const colors = [
    p.accent,
    p.c.awning[1],
    p.c.awning[3],
    p.c.awning[2],
    p.c.awning[5],
    p.c.roofCopper,
    p.c.brick[2],
  ];
  // Slim dark frame, white mat, then the work.
  kit.box(w + 0.16, h + 0.16, 0.08, x, y, z + 0.04, p.c.metalDark, { surface: METAL });
  kit.box(w, h, 0.02, x, y, z + 0.09, p.c.white);
  const iw = w * 0.86;
  const ih = h * 0.8;
  const style = r();
  if (style < 0.45) {
    // Colour fields: two or three stacked bands, softly separated.
    const bands = 2 + Math.floor(r() * 2);
    let by = y - ih / 2;
    for (let i = 0; i < bands; i++) {
      const bh = i === bands - 1 ? y + ih / 2 - by : ih * range(r, 0.22, 0.45);
      kit.box(iw, bh - 0.06, 0.02, x, by + bh / 2, z + 0.105, pick(r, colors));
      by += bh;
    }
  } else if (style < 0.75) {
    // Blocks: a loose grid of rectangles on the white mat.
    const cols = 3;
    for (let i = 0; i < cols; i++) {
      const cx = x - iw / 2 + (iw / cols) * (i + 0.5);
      const bh = ih * range(r, 0.35, 0.95);
      kit.box(iw / cols - 0.12, bh, 0.02, cx, y - ih / 2 + bh / 2, z + 0.105, pick(r, colors));
    }
  } else {
    // A landscape: sky, hills, sun.
    kit.box(iw, ih, 0.02, x, y, z + 0.1, shade(p.c.water, 1.15));
    kit.box(iw, ih * 0.35, 0.02, x, y - ih * 0.325, z + 0.105, p.c.leaf[1]);
    kit.box(iw * 0.6, ih * 0.2, 0.02, x + iw * 0.2, y - ih * 0.1, z + 0.104, p.c.leaf[3]);
    kit.pipeZ(ih * 0.12, 0.02, x - iw * 0.25, y + ih * 0.22, z + 0.106, p.c.warn, 12);
  }
}

export function gallery(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const white = shade(p.c.white, 0.98);
  const grey = shade(p.c.concrete, 1.02);
  const volumes = splitUnits(w, 6, 12, r);
  let x = -w / 2;
  let named = false;
  let bannerIndex = 0;
  volumes.forEach((vw, i) => {
    const vx = x + vw / 2;
    x += vw;
    const setback = i % 2 === 1 ? Math.min(1.2, d * 0.12) : 0;
    const vd = d - setback;
    const vz = z - setback;
    const vcz = vz - vd / 2;
    const groundH = 3.8;
    const upperH = range(r, 3.6, 5.4) + (vw > 9 ? 1 : 0);
    const top = groundH + upperH;
    const shell = i % 2 ? grey : white;
    // Glazed ground floor recessed under the upper box.
    const lit = ctx.lit(1);
    // Out to the mullions on the glass.
    kit.solid(vw - 0.6, groundH, vd - 1.31, vx, 0, vcz - 0.655, true);
    kit.slab(vw - 0.6, groundH, vd - 1.4, vx, 0, vcz - 0.7, shade(p.c.glassDeep, 1));
    kit.box(
      vw - 0.6,
      groundH - 0.3,
      0.05,
      vx,
      (groundH - 0.3) / 2 + 0.15,
      vz - 1.4 + 0.03,
      lit ? shade(lit, 0.5) : p.c.glass,
      { surface: GLASS, emission: lit },
    );
    const mul = Math.max(2, Math.round(vw / 2));
    for (let k = 0; k <= mul; k++)
      kit.slab(
        0.06,
        groundH - 0.2,
        0.08,
        vx - (vw - 0.6) / 2 + ((vw - 0.6) * k) / mul,
        0.1,
        vz - 1.35,
        p.c.iron,
        { surface: METAL },
      );
    kit.slab(vw, 0.12, 1.4, vx, 0, vz - 0.7, p.c.stone);
    // End walls at the plot edge so volumes read as solid.
    for (const s of [-1, 1]) kit.solid(0.4, groundH, vd, vx + s * (vw / 2 - 0.2), 0, vcz, true);
    kit.slab(0.4, groundH, vd, vx - vw / 2 + 0.2, 0, vcz, shell);
    kit.slab(0.4, groundH, vd, vx + vw / 2 - 0.2, 0, vcz, shell);
    // Upper box with a thin shadow gap and a deep reveal frame.
    kit.slab(vw, 0.12, vd, vx, groundH - 0.04, vcz, shade(shell, 0.7));
    kit.slab(vw, upperH, vd, vx, groundH + 0.08, vcz, shell, { surface: SATIN });
    kit.slab(vw + 0.06, 0.18, vd + 0.06, vx, top, vcz, shade(shell, 0.92));
    // Picture window: a deep frame with an artwork inside (one per volume), or vertical slots.
    const pw = Math.min(vw - 1.8, 6.5);
    const ph = Math.min(upperH - 1.2, pw * 0.62);
    const py = groundH + 0.3 + upperH / 2;
    if (i % 2 === 0 || vw > 8) {
      // Deep reveal around the picture window.
      kit.box(pw + 0.6, 0.25, 0.6, vx, py + ph / 2 + 0.17, vz + 0.3, shade(shell, 0.95));
      kit.box(pw + 0.6, 0.25, 0.6, vx, py - ph / 2 - 0.17, vz + 0.3, shade(shell, 0.95));
      for (const s of [-1, 1])
        kit.box(0.25, ph + 0.6, 0.6, vx + s * (pw / 2 + 0.17), py, vz + 0.3, shade(shell, 0.9));
      kit.box(pw + 0.1, ph + 0.1, 0.04, vx, py, vz + 0.02, shade(p.c.glassDeep, 0.9));
      artwork(ctx, vx, py, vz + 0.05, pw - 0.3, ph - 0.3);
    } else {
      const slots = Math.max(2, Math.floor(vw / 1.6));
      for (let k = 0; k < slots; k++) {
        const sl = ctx.lit(0.6);
        kit.box(
          0.35,
          upperH - 1.4,
          0.04,
          vx - vw / 2 + (vw / slots) * (k + 0.5),
          py,
          vz + 0.02,
          sl ? shade(sl, 0.6) : p.c.glassDeep,
          { surface: GLASS, emission: sl },
        );
      }
    }
    // Banners down the facade beside the picture window.
    const bx = vx + (vw / 2 - 0.65) * (i % 2 ? -1 : 1);
    const label = ctx.labels[bannerIndex] ?? '';
    if (vw - pw > 1.8) {
      bannerIndex++;
      const bc = pick(r, [p.accent, p.c.awning[1], p.c.awning[2], p.c.awning[5]]);
      kit.box(0.9, 0.05, 0.1, bx, top - 0.5, vz + 0.12, p.c.iron);
      kit.box(0.8, upperH - 1.4, 0.03, bx, top - 0.55 - (upperH - 1.4) / 2, vz + 0.16, bc, {
        surface: SATIN,
      });
      if (label)
        signs.add(label, upperH - 1.8, 0.62, bx, top - 0.55 - (upperH - 1.4) / 2, vz + 0.18, 0, {
          style: 'paint',
          ink: '#ffffff',
          weight: 700,
          upper: true,
          roll: -Math.PI / 2,
        });
    }
    // Name on the first big volume, lettered on the fascia above the glazing.
    if (!named && ctx.name) {
      named = true;
      const nw = Math.min(vw - 0.8, Math.max(3, ctx.name.length * 0.45 + 0.8));
      kit.box(vw - 0.6, 1.0, 0.06, vx, groundH - 0.6, vz - 1.36, shade(p.c.iron, 1.3));
      signs.add(ctx.name, nw, 0.8, vx, groundH - 0.6, vz - 1.32, 0, {
        style: 'paint',
        ink: '#f4f1ea',
        weight: 600,
        upper: true,
      });
    }
  });
  // Wide steps and the sculpture.
  kit.slab(Math.min(w - 1, 6), 0.12, 0.6, 0, 0, z + 0.3, p.c.stone);
  const sx = -w / 2 + Math.min(1.4, w * 0.2);
  kit.solid(0.9, 2.9, 0.9, sx, 0, z - 0.2);
  kit.slab(0.9, 0.8, 0.9, sx, 0, z - 0.2, grey);
  kit.at(sx, 0.8, z - 0.2, range(r, 0, 1.5), () => {
    kit.box(0.18, 1.6, 0.18, 0, 0.8, 0, p.accent, { surface: METAL });
    kit.at(
      0,
      1.3,
      0,
      0.6,
      () => kit.box(0.9, 0.14, 0.14, 0.3, 0, 0, p.c.iron, { surface: METAL }),
      0,
      0.5,
    );
    kit.sphere(0.24, -0.1, 1.85, 0, p.c.awning[3], { surface: METAL });
  });
  if (w > 8) pot(ctx, w / 2 - 0.8, z - 0.2, 1.2);
}
