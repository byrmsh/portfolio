// Record shop (playlist, lyrics): a narrow, boldly painted shop with a neon
// fascia, a window full of record sleeves, and a giant vinyl disc on the
// facade that slowly spins. A wide footprint flanks the shop with brick
// poster walls; `signs` become gig posters by the door.

import type { Ctx } from '../context';
import { METAL, SATIN } from '../kit';
import { pick } from '../layout';
import { awning, cornice, parapet, rearWindows, shade, wallLamp, windowUnit } from '../parts';
import { SHOPFRONT_RECESS, shopfront } from './shop';

export function recordShop(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const cz = z - d / 2;
  const shopW = Math.min(w, 8.5);
  const paint = pick(r, [
    p.c.door[0],
    p.c.door[2],
    shade(p.c.awning[5], 0.85),
    shade(p.c.brick[1], 0.95),
  ]);
  const groundH = 3.6;
  const upperH = 3.2;
  const top = groundH + upperH;

  // Shop block (painted), with poster-wall wings when wide.
  kit.solid(shopW, groundH, d - SHOPFRONT_RECESS, 0, 0, cz - SHOPFRONT_RECESS / 2, true);
  kit.slab(
    shopW,
    groundH,
    d - SHOPFRONT_RECESS,
    0,
    0,
    cz - SHOPFRONT_RECESS / 2,
    shade(paint, 0.9),
  );
  kit.slab(shopW, upperH, d, 0, groundH, cz, paint);
  rearWindows(ctx, { cz, w: shopW, d, y0: 0, top, storeyH: 3.4, winH: 1.6 });
  cornice(ctx, shopW, d, top, p.c.trim);
  parapet(ctx, shopW - 0.1, d - 0.1, top + 0.32, 0.4, paint);
  shopfront(ctx, 0, shopW - 0.2, z, {
    fascia: ctx.name,
    frame: p.c.iron,
    awningColors: null,
    goods: [p.accent, p.c.awning[1], p.c.awning[3], p.c.white, p.c.awning[2], p.c.vinyl],
    signStyle: 'neon',
    font: 'sans',
  });
  // Short canvas awning only over the window side.
  awning(ctx, 0, 2.73, z + 0.12, shopW - 0.8, {
    colors: [p.c.vinyl, shade(p.c.vinyl, 1.6)],
    stripes: 1,
    proj: 0.8,
    drop: 0.35,
    valance: true,
  });

  // Upstairs: two windows either side of the disc.
  const discR = Math.min(1.35, shopW * 0.2, upperH * 0.42);
  const discY = groundH + upperH / 2 + 0.05;
  for (const s of [-1, 1]) {
    const wx = s * Math.max(discR + 1.0, shopW * 0.32);
    if (Math.abs(wx) + 0.6 < shopW / 2)
      windowUnit(ctx, wx, discY, z, 0.95, 1.4, {
        mullion: 'vertical',
        frame: p.c.trim,
        lintel: shade(paint, 0.8),
      });
  }
  // Disc mount: a dark backing ring on the wall; the disc itself spins.
  kit.pipeZ(discR + 0.1, 0.1, 0, discY, z + 0.05, p.c.iron, 16, { surface: METAL });
  ctx.moving(
    0,
    discY,
    z + 0.16,
    (k) => {
      k.pipeZ(discR, 0.06, 0, 0, 0, p.c.vinyl, 20, { surface: { rough: 0.25, metal: 0.1 } });
      for (const f of [0.82, 0.64])
        k.pipeZ(discR * f, 0.065, 0, 0, 0.002, shade(p.c.vinyl, 1.9), 20, {
          surface: { rough: 0.3, metal: 0.1 },
        });
      k.pipeZ(discR * 0.46, 0.07, 0, 0, 0.004, p.c.vinyl, 20, {
        surface: { rough: 0.25, metal: 0.1 },
      });
      k.pipeZ(discR * 0.34, 0.075, 0, 0, 0.006, p.accent, 16, {
        emission: p.dusk ? shade(p.accent, 0.5) : null,
      });
      k.box(discR * 0.12, discR * 0.1, 0.08, 0, discR * 0.2, 0.01, p.c.white);
      k.pipeZ(0.04, 0.09, 0, 0, 0.01, p.c.metal, 8, { surface: METAL });
    },
    (o, t) => {
      o.rotation.z = -t * 1.2;
    },
  );

  // Speaker cabinets either side of the door and a bench.
  for (const s of [-1, 1]) {
    const sx = s * (shopW / 2 - 0.55);
    kit.solid(0.55, 0.9, 0.42, sx, 0, z + 0.4);
    kit.chamfer(0.55, 0.9, 0.42, sx, 0, z + 0.4, 0.03, p.c.vinyl, { surface: SATIN });
    kit.pipeZ(0.16, 0.04, sx, 0.58, z + 0.62, shade(p.c.vinyl, 2), 10);
    kit.pipeZ(0.08, 0.04, sx, 0.25, z + 0.62, shade(p.c.vinyl, 2), 8);
  }

  // Poster wings.
  const wing = (w - shopW) / 2;
  if (wing >= 1.2) {
    const wallC = pick(r, p.c.brick);
    for (const s of [-1, 1]) {
      const wx = s * (shopW / 2 + wing / 2);
      const wh = groundH + 1.2;
      kit.solid(wing, wh, d, wx, 0, cz, true);
      kit.slab(wing, wh, d, wx, 0, cz, wallC);
      kit.slab(wing + 0.04, 0.2, d + 0.04, wx, wh, cz, p.c.concrete);
      // Posters pasted in a loose grid.
      const cols = Math.max(1, Math.floor((wing - 0.6) / 0.8));
      for (let c = 0; c < cols; c++)
        for (let row = 0; row < 2; row++) {
          if (r() < 0.15) continue;
          const px = wx - (cols * 0.8) / 2 + 0.4 + c * 0.8 + (r() - 0.5) * 0.08;
          const ph = 0.8 + r() * 0.2;
          const py = 1.3 + row * 1.15;
          kit.box(0.62, ph, 0.02, px, py, z + 0.015, pick(r, [p.c.white, p.c.trim, p.c.awning[3]]));
          kit.box(
            0.5,
            ph * 0.55,
            0.022,
            px,
            py + ph * 0.12,
            z + 0.02,
            pick(r, [p.accent, p.c.awning[1], p.c.awning[2], p.c.awning[5], p.c.vinyl]),
          );
          kit.box(0.4, 0.05, 0.022, px, py - ph * 0.3, z + 0.02, p.c.vinyl);
        }
      wallLamp(ctx, wx, wh - 0.6, z);
    }
  }
  // Gig posters on the pilaster faces: the labels (tracks, lyrics).
  ctx.labels.slice(0, 2).forEach((label, i) => {
    const s = i === 0 ? -1 : 1;
    signs.add(label, 1.5, 0.42, s * (shopW / 2 - 1.15), groundH + 0.25, z + 0.02, 0, {
      style: 'paper',
      font: 'mono',
      weight: 500,
    });
  });
}
