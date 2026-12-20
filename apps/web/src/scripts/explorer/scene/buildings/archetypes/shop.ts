// Shop (generic fallback): a mixed-use block of traditional shopfronts
// (stall riser, glazing, pilasters, fascia, striped awning) with flats above
// and a flat roof behind a parapet. A wide footprint becomes a parade of
// shop units of 5-9 m, each with its own colours; the main unit carries the
// name on its fascia and on a two-sided blade sign.

import type { Ctx } from '../context';
import { GLASS, SATIN } from '../kit';
import { pick, splitUnits, storeysOf } from '../layout';
import {
  acUnit,
  awning,
  cornice,
  door,
  mass,
  parapet,
  planter,
  shade,
  vent,
  wallAc,
  windowBays,
  windowUnit,
} from '../parts';

/** How far the shop interior sits behind the shopfront line (m); callers set the ground-floor block back by this. */
export const SHOPFRONT_RECESS = 0.45;

export interface ShopfrontOptions {
  fascia: string;
  frame: import('three').Color;
  awningColors: import('three').Color[] | null;
  /** Shop window display colours (goods behind the glass). */
  goods?: import('three').Color[];
  signStyle?: 'board' | 'paper' | 'accent' | 'neon';
  font?: 'sans' | 'mono';
}

/** One shopfront `uw` wide centred at ux on facade z: ground floor 0..3.4 m. Returns the fascia top. */
export function shopfront(
  ctx: Ctx,
  ux: number,
  uw: number,
  z: number,
  o: ShopfrontOptions,
): number {
  const { kit, p, r, signs } = ctx;
  const frame = o.frame;
  const riser = 0.55;
  const glassTop = 2.75;
  const fasciaH = 0.62;
  const pil = 0.26;
  const inner = uw - 2 * pil;
  // Pilasters with consoles.
  for (const s of [-1, 1]) {
    const px = ux + s * (uw / 2 - pil / 2);
    kit.solid(
      pil,
      glassTop + fasciaH + 0.1,
      0.18 + SHOPFRONT_RECESS,
      px,
      0,
      z + 0.09 - SHOPFRONT_RECESS / 2,
    );
    kit.slab(
      pil,
      glassTop + fasciaH + 0.1,
      0.18 + SHOPFRONT_RECESS,
      px,
      0,
      z + 0.09 - SHOPFRONT_RECESS / 2,
      frame,
      { surface: SATIN },
    );
    kit.slab(pil + 0.08, 0.3, 0.24, px, glassTop + fasciaH - 0.2, z + 0.12, shade(frame, 1.1), {
      surface: SATIN,
    });
    kit.slab(pil + 0.06, 0.16, 0.22, px, 0, z + 0.11, shade(frame, 0.85));
  }
  // Fascia board and its cornice.
  kit.slab(inner, fasciaH, 0.12, ux, glassTop, z + 0.06, frame, { surface: SATIN });
  kit.slab(uw + 0.12, 0.1, 0.3, ux, glassTop + fasciaH, z + 0.15, shade(frame, 0.9), {
    surface: SATIN,
  });
  if (o.fascia) {
    signs.add(o.fascia, inner - 0.2, fasciaH - 0.12, ux, glassTop + fasciaH / 2, z + 0.125, 0, {
      style: o.signStyle ?? 'board',
      font: o.font,
      weight: 600,
      upper: o.font !== 'mono',
    });
  }
  // Door at one end, glazing in the rest.
  const doorW = Math.min(1.1, inner * 0.35);
  const doorLeft = r() < 0.5;
  const doorX = ux + (doorLeft ? -1 : 1) * (inner / 2 - doorW / 2 - 0.05);
  const glazeW = inner - doorW - 0.15;
  const gx = ux + (doorLeft ? 1 : -1) * (inner / 2 - glazeW / 2);
  // The shop interior: the block behind a shopfront starts SHOPFRONT_RECESS back, so the
  // window is an open, lit display (a back wall, shelves of goods) seen through slim glazing bars.
  const back = z - SHOPFRONT_RECESS;
  const lit = ctx.lit(0.95);
  const interior = lit
    ? shade(lit, 0.42)
    : p.dusk
      ? shade(p.c.timber, 0.6)
      : shade(p.c.plaster[1], 0.82);
  kit.box(inner, glassTop, 0.04, ux, glassTop / 2, back + 0.02, interior, {
    emission: lit ? shade(lit, 0.45) : null,
  });
  kit.slab(
    inner,
    0.05,
    SHOPFRONT_RECESS,
    ux,
    glassTop - 0.05,
    z - SHOPFRONT_RECESS / 2,
    shade(frame, 0.7),
  );
  kit.slab(inner, 0.05, SHOPFRONT_RECESS, ux, 0, z - SHOPFRONT_RECESS / 2, p.c.timberDark);
  // Header band closing the gap between the fascia and the floor above.
  kit.slab(uw, 0.5, 0.06, ux, glassTop + fasciaH - 0.1, z + 0.02, frame);
  if (glazeW > 0.5) {
    // The window, from the display's back wall out to the riser's face; the door recess stays open.
    kit.solid(glazeW, glassTop, SHOPFRONT_RECESS + 0.12, gx, 0, z + 0.06 - SHOPFRONT_RECESS / 2);
    kit.slab(glazeW, riser, 0.12, gx, 0, z + 0.06, shade(frame, 0.9), { surface: SATIN });
    const gh = glassTop - riser;
    // A faint pane only at the very top (reads as glass catching the sky), then the bars.
    kit.box(glazeW, 0.4, 0.02, gx, glassTop - 0.22, z + 0.02, lit ? shade(lit, 0.7) : p.c.glass, {
      surface: GLASS,
      emission: lit ? shade(lit, 0.5) : null,
    });
    const panes = Math.max(1, Math.round(glazeW / 1.4));
    for (let i = 1; i < panes; i++)
      kit.box(
        0.06,
        gh,
        0.08,
        gx - glazeW / 2 + (glazeW * i) / panes,
        riser + gh / 2,
        z + 0.05,
        frame,
      );
    kit.box(glazeW, 0.06, 0.08, gx, glassTop - 0.45, z + 0.05, frame);
    kit.box(glazeW, 0.08, 0.1, gx, riser, z + 0.06, frame);
    // Goods on display: two shelves of small coloured boxes behind the bars.
    if (o.goods) {
      for (let row = 0; row < 2; row++) {
        const n = Math.max(2, Math.floor(glazeW / 0.32));
        for (let i = 0; i < n; i++) {
          if (r() < 0.25) continue;
          const bh = 0.18 + r() * 0.22;
          kit.slab(
            0.2,
            bh,
            0.14,
            gx - glazeW / 2 + (glazeW / n) * (i + 0.5),
            riser + 0.12 + row * 0.75,
            z - 0.22,
            pick(r, o.goods),
          );
        }
        kit.slab(glazeW - 0.1, 0.04, 0.32, gx, riser + 0.08 + row * 0.75, z - 0.22, p.c.timber);
      }
    }
  }
  door(ctx, doorX, 0.05, back + 0.04, doorW, 2.25, { glazed: true, frame, transom: false });
  kit.slab(
    doorW + 0.2,
    0.05,
    SHOPFRONT_RECESS + 0.3,
    doorX,
    0,
    z - SHOPFRONT_RECESS / 2 + 0.15,
    p.c.stone,
  );
  if (o.awningColors)
    awning(ctx, ux, glassTop - 0.02, z + 0.1, inner, {
      colors: o.awningColors,
      proj: 1.15,
      drop: 0.6,
    });
  return glassTop + fasciaH + 0.1;
}

export function shop(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const units = splitUnits(w, 5, 9, r);
  const storeys = storeysOf(ctx.spec.storeys, 1, 4, 2 + Math.round(r()));
  const groundH = 3.6;
  const sh = 2.9;
  const wall = pick(r, [...p.c.plaster, p.c.brick[2]]);
  const z = ctx.fz;
  const cz = z - d / 2;
  // Ground floor block and the floors above as one mass; shopfronts sit on its face.
  kit.solid(w, groundH, d - SHOPFRONT_RECESS, 0, 0, cz - SHOPFRONT_RECESS / 2, true);
  kit.slab(w, groundH, d - SHOPFRONT_RECESS, 0, 0, cz - SHOPFRONT_RECESS / 2, shade(wall, 0.92));
  const upper = storeys - 1;
  const top = upper > 0 ? groundH + upper * sh : groundH;
  if (upper > 0) {
    mass(ctx, {
      w,
      d,
      cz,
      storeys: upper,
      storeyH: sh,
      wall,
      plinthH: groundH,
      plinth: null,
      bands: shade(wall, 0.88),
    });
    kit.slab(w + 0.14, 0.16, d + 0.14, 0, groundH - 0.02, cz, shade(p.c.stone, 1));
  }
  cornice(ctx, w, d, top, p.c.trim);
  parapet(ctx, w - 0.1, d - 0.1, top + 0.32, 0.5, wall);

  const main = Math.floor(units.length / 2);
  let x = -w / 2;
  let labelIndex = 0;
  const colorStart = Math.floor(r() * p.c.awning.length);
  units.forEach((uw, i) => {
    const ux = x + uw / 2;
    x += uw;
    const ac = p.c.awning[(colorStart + i * 2) % p.c.awning.length];
    const frame = pick(r, [p.c.door[0], p.c.door[2], p.c.frame, p.c.door[1], p.c.timberDark]);
    const text = i === main ? ctx.name : (ctx.labels[labelIndex++] ?? '');
    shopfront(ctx, ux, uw - 0.1, z, {
      fascia: text,
      frame,
      awningColors: r() < 0.85 ? [ac, p.c.trim] : null,
      goods: [p.c.awning[1], p.c.awning[3], p.c.awning[2], p.c.trim, p.c.awning[5]],
    });
    // Flats above: windows per bay with lintels, the odd AC box.
    for (let s = 0; s < upper; s++) {
      const y = groundH + s * sh + 1.45;
      for (const bx of windowBays(uw, 1.9, 0.6)) {
        windowUnit(ctx, ux + bx, y, z, 1, 1.45, {
          mullion: 'transom',
          lintel: p.c.trim,
          flowerBox: s === 0 && r() < 0.3,
        });
        if (r() < 0.12) wallAc(ctx, ux + bx + 0.2, y - 1.05, z);
      }
    }
    if (i === main && ctx.name) {
      // Two-sided blade sign on an iron bracket at first-floor height.
      const bx = ux + (uw / 2 - 0.35) * (r() < 0.5 ? -1 : 1);
      const by = upper > 0 ? groundH + 1.2 : groundH - 0.5;
      kit.box(0.05, 0.05, 1.2, bx, by + 0.55, z + 0.6, p.c.iron);
      kit.box(0.06, 0.3, 0.05, bx, by + 0.42, z + 0.03, p.c.iron);
      kit.box(0.08, 0.95, 0.95, bx, by, z + 0.62, shade(frame, 0.9));
      signs.add(ctx.name, 0.84, 0.82, bx, by, z + 0.62, Math.PI / 2, {
        style: 'paper',
        weight: 700,
        twoSided: true,
        thickness: 0.08,
        wrap: true,
      });
    }
    if (r() < 0.5) planter(ctx, ux - uw / 2 + 0.6, z + 0.4, 0.7, 0.4, 0.4);
  });
  // Roof clutter.
  const roofY = top + 0.36;
  for (let i = 0; i < Math.max(1, Math.round(w / 6)); i++) {
    const rx = -w / 2 + 1 + r() * (w - 2);
    if (r() < 0.6) acUnit(ctx, rx, roofY, cz - d * 0.15, 0);
    else vent(ctx, rx, roofY, cz);
  }
}
