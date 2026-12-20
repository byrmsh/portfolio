// Office (activity monitor): a modern mid-rise with a curtain wall of
// glass bays between aluminium fins and slab-edge bands, a solid stair core,
// a recessed glazed lobby under a canopy carrying the name, and a scrolling
// LED ticker on a steel frame along the roof edge (`signs` joined, or the
// name). Wide footprints get a set-back top floor.

import type { Ctx } from '../context';
import { GLASS, METAL, SATIN } from '../kit';
import { divideBays, pick, storeysOf } from '../layout';
import { acUnit, planter, rearWindows, shade } from '../parts';

export function office(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const cz = z - d / 2;
  const storeys = storeysOf(ctx.spec.storeys, 3, 6, w > 14 ? 5 : 4);
  const lobbyH = 4.2;
  const sh = 3.3;
  const top = lobbyH + (storeys - 1) * sh;
  const clad = pick(r, [p.c.concrete, p.c.plaster[3], p.c.stone]);
  const fin = p.c.metal;
  const coreW = Math.min(2.6, w * 0.22);
  const coreLeft = r() < 0.5;
  const coreX = (coreLeft ? -1 : 1) * (w / 2 - coreW / 2);
  const glassW = w - coreW;
  const glassX = (coreLeft ? 1 : -1) * (coreW / 2);

  // Volume behind the curtain wall, from the core to the far side: clad, so
  // the back and side read as a building, and only beside the core, so no
  // face of it lies in the plane of a core face (that z-fights).
  const away = coreLeft ? 1 : -1;
  const inner = coreX + (away * coreW) / 2;
  const outer = away * (w / 2 - 0.15);
  const vw = Math.abs(outer - inner);
  const vx = (outer + inner) / 2;
  const volume = shade(clad, 0.86);
  kit.slab(vw, top - lobbyH, d - 0.3, vx, lobbyH, cz - 0.15, volume, { surface: SATIN });
  kit.solid(vw, lobbyH, d - 1.3, vx, 0, cz - 0.65, true);
  kit.slab(vw, lobbyH, d - 1.3, vx, 0, cz - 0.65, volume, { surface: SATIN });
  // Ribbon windows across the back, a band per storey like the sides.
  rearWindows(ctx, {
    x: vx,
    cz: cz - 0.15,
    w: vw,
    d: d - 0.3,
    y0: 0,
    top,
    storeyH: sh,
    back: true,
    sides: [],
    winW: 1.5,
    winH: 1.9,
    pitch: 1.9,
    litChance: 0.4,
    frame: fin,
  });
  // Stair core: solid cladding, full height plus a little.
  kit.solid(coreW, top + 0.9, d, coreX, 0, cz, true);
  kit.slab(coreW, top + 0.9, d, coreX, 0, cz, clad, { surface: SATIN });
  // Core: vertical panel joints and a stair-window slot per floor, on the front and the outer side.
  for (const face of [0, coreLeft ? -1 : 1]) {
    const fx = face === 0 ? coreX : coreX + face * (coreW / 2);
    const fzz = face === 0 ? z : cz;
    kit.at(fx, 0, fzz, face === 0 ? 0 : face * (Math.PI / 2), () => {
      const span = face === 0 ? coreW : d;
      for (let k = 1; k < Math.round(span / 1.2); k++)
        kit.box(
          0.03,
          top - 0.4,
          0.02,
          -span / 2 + (span * k) / Math.round(span / 1.2),
          top / 2 + 0.2,
          0.01,
          shade(clad, 0.88),
        );
      for (let s = 0; s < storeys; s++) {
        const lit = ctx.lit(0.5);
        kit.box(
          face === 0 ? 0.4 : 1.6,
          s === 0 ? 2.4 : 1.6,
          0.04,
          0,
          s === 0 ? 1.6 : lobbyH + (s - 1) * sh + 1.65,
          0.02,
          lit ? shade(lit, 0.6) : p.c.glass,
          { surface: GLASS, emission: lit },
        );
      }
    });
  }

  // Curtain wall: per storey, bays of glass between fins; slab bands between storeys.
  const bays = divideBays(glassW - 0.2, 1.6, 1.2);
  for (let s = 1; s < storeys; s++) {
    const y0 = lobbyH + (s - 1) * sh;
    kit.slab(glassW, 0.45, 0.4, glassX, y0 - 0.2, z - 0.1, clad, { surface: SATIN });
    bays.centres.forEach((bc) => {
      const lit = ctx.lit(0.55);
      kit.box(
        bays.width - 0.08,
        sh - 0.5,
        0.04,
        glassX + bc,
        y0 + 0.25 + (sh - 0.5) / 2,
        z - 0.25,
        lit ? shade(lit, 0.4) : p.c.glass,
        { surface: GLASS, emission: lit ? shade(lit, 0.5) : null },
      );
      // Blinds drawn to random heights.
      if (r() < 0.4)
        kit.box(
          bays.width - 0.1,
          0.3 + r() * 0.9,
          0.02,
          glassX + bc,
          y0 + sh - 0.55,
          z - 0.27,
          shade(p.c.white, 0.92),
        );
    });
  }
  kit.slab(glassW, 0.45, 0.4, glassX, top - 0.2, z - 0.1, clad, { surface: SATIN });
  // Fins at every bay edge, full height above the lobby.
  for (let i = 0; i <= bays.count; i++) {
    const fx = glassX - (glassW - 0.2) / 2 + i * bays.width;
    kit.slab(0.08, top - lobbyH + 0.2, 0.32, fx, lobbyH - 0.2, z - 0.08, fin, { surface: METAL });
  }
  // The side wall away from the core: banded glass.
  for (const s of [away]) {
    kit.at(s * (w / 2 - 0.15), 0, cz, s * (Math.PI / 2), () => {
      for (let k = 1; k < storeys; k++) {
        const y0 = lobbyH + (k - 1) * sh;
        kit.box(d - 0.8, sh - 0.6, 0.04, 0, y0 + sh / 2, 0.02, p.c.glass, {
          surface: GLASS,
          emission: ctx.lit(0.4),
        });
        kit.box(d - 0.3, 0.45, 0.1, 0, y0, 0.05, clad);
      }
    });
  }

  // Lobby: recessed glass box, canopy with the name.
  const lobbyZ = z - 1.2;
  // The glass and its mullions, closing the gap to the volume behind.
  kit.solid(glassW - 0.4, lobbyH, 0.18, glassX, 0, lobbyZ - 0.01);
  const lit = ctx.lit(1);
  kit.box(
    glassW - 0.4,
    lobbyH - 0.5,
    0.05,
    glassX,
    (lobbyH - 0.5) / 2 + 0.1,
    lobbyZ,
    lit ? shade(lit, 0.45) : p.c.glass,
    { surface: GLASS, emission: lit ? shade(lit, 0.5) : null },
  );
  // Entrance: a transom rail across the lobby glass and a pair of darker revolving-door leaves with pull bars.
  kit.box(glassW - 0.4, 0.08, 0.08, glassX, 2.6, lobbyZ + 0.04, p.c.metalDark, { surface: METAL });
  for (const s of [-1, 1]) {
    kit.box(
      0.88,
      2.45,
      0.03,
      glassX + s * 0.47,
      0.1 + 1.225,
      lobbyZ + 0.035,
      lit ? shade(lit, 0.3) : p.c.glassDeep,
      { surface: GLASS, emission: lit ? shade(lit, 0.3) : null },
    );
    kit.box(0.04, 0.9, 0.06, glassX + s * 0.1, 1.2, lobbyZ + 0.07, p.c.metal, { surface: METAL });
  }
  const lm = Math.max(2, Math.round((glassW - 0.4) / 1.8));
  for (let i = 0; i <= lm; i++)
    kit.slab(
      0.07,
      lobbyH - 0.4,
      0.1,
      glassX - (glassW - 0.4) / 2 + ((glassW - 0.4) * i) / lm,
      0.1,
      lobbyZ + 0.03,
      p.c.metalDark,
      { surface: METAL },
    );
  // Columns at the street line holding the floors above.
  for (let i = 0; i <= Math.max(1, Math.round(glassW / 5)); i++) {
    const n = Math.max(1, Math.round(glassW / 5));
    const px = glassX - glassW / 2 + 0.3 + ((glassW - 0.6) * i) / n;
    kit.solid(0.4, lobbyH, 0.4, px, 0, z - 0.35);
    kit.slab(0.4, lobbyH, 0.4, px, 0, z - 0.35, clad);
  }
  kit.solid(glassW, 0.12, 1.2, glassX, 0, z - 0.6);
  kit.slab(glassW, 0.12, 1.2, glassX, 0, z - 0.6, p.c.stone);
  const canopyW = Math.min(glassW - 0.6, 7);
  const canX = glassX;
  kit.slab(canopyW, 0.7, 1.6, canX, 3.0, z + 0.5, p.c.metalDark, { surface: METAL });
  kit.slab(canopyW - 0.1, 0.04, 1.5, canX, 2.97, z + 0.5, p.dusk ? p.lamp : shade(p.c.white, 0.9), {
    emission: p.dusk ? shade(p.lamp, 1.2) : null,
  });
  if (ctx.name)
    signs.add(ctx.name, canopyW - 0.4, 0.62, canX, 3.35, z + 1.31, 0, {
      style: 'paint',
      ink: '#f4f4f2',
      weight: 600,
      scale: 0.72,
    });

  // Rooftop: plant and the ticker frame.
  const roofY = top;
  kit.slab(glassW - 0.2, 0.05, d - 0.6, glassX, roofY, cz, p.c.roofTar);
  for (let i = 0; i < Math.max(1, Math.round(w / 7)); i++)
    acUnit(ctx, -w / 2 + 1.5 + r() * (w - 3), roofY, cz - d * 0.2);
  const tw = Math.min(glassW - 0.6, Math.max(4, glassW * 0.8));
  const th = Math.min(0.9, 0.35 + tw * 0.05);
  const ty = roofY + 0.9 + th / 2;
  const tx = glassX;
  kit.slab(tw + 0.24, th + 0.24, 0.2, tx, ty - th / 2 - 0.12, z - 0.45, p.c.iron, {
    surface: METAL,
  });
  for (const s of [-1, 1]) {
    kit.slab(0.12, 0.95, 0.12, tx + s * (tw / 2 - 0.2), roofY, z - 0.45, p.c.iron, {
      surface: METAL,
    });
    kit.slab(0.1, 0.1, 0.9, tx + s * (tw / 2 - 0.2), roofY, z - 0.9, p.c.iron);
  }
  // Only the block's own text scrolls by; with none, the board stays dark.
  const text = ctx.labels.length ? ctx.labels.join('  ·  ') : ctx.name;
  if (text) ctx.ticker(text, tw, th, tx, ty, z - 0.34);
  // Planters along the lobby front.
  if (glassW > 6)
    for (const s of [-1, 1]) planter(ctx, glassX + s * (glassW / 2 - 1.2), z + 0.25, 1.4, 0.5, 0.5);
}
