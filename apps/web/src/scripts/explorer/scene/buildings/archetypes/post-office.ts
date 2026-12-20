// Post office (contact): a symmetrical brick civic building with stone
// dressings and a slate hip roof. The entrance bay projects, rises into a
// gable with a clock, and carries the name on a gilded board; brass plates
// beside the door list the contact channels (`signs`). A pillar box, a flag
// and lanterns stand out front; wide plots repeat window bays in the wings.

import type { Ctx } from '../context';
import { SATIN } from '../kit';
import { divideBays, pick, storeysOf } from '../layout';
import {
  chimney,
  cornice,
  door,
  flag,
  rearWindows,
  shade,
  steps,
  wallLamp,
  windowUnit,
} from '../parts';

export function postOffice(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const front = z - 0.6;
  const bd = d - 0.6;
  const cz = front - bd / 2;
  const brick = pick(r, p.c.brick);
  const stone = p.c.stone;
  const storeys = storeysOf(ctx.spec.storeys, 1, 3, w >= 9 ? 2 : 1);
  const plinth = 0.6;
  const sh = 3.4;
  const top = plinth + storeys * sh;

  kit.solid(w, top, bd, 0, 0, cz, true);
  kit.slab(w, plinth, bd, 0, 0, cz, shade(p.c.stoneDark, 1.05));
  kit.slab(w - 0.1, top - plinth, bd - 0.1, 0, plinth, cz, brick);
  rearWindows(ctx, {
    cz,
    w: w - 0.1,
    d: bd - 0.1,
    y0: plinth,
    top,
    storeyH: sh,
    winW: 1.1,
    winH: 1.8,
    frame: stone,
  });
  // Stone quoins at the corners and a band between storeys.
  for (const s of [-1, 1])
    for (let y = plinth; y < top - 0.2; y += 0.5)
      kit.slab(
        ((y / 0.5) | 0) % 2 ? 0.5 : 0.36,
        0.25,
        0.1,
        s * (w / 2 - 0.25),
        y,
        front + 0.02,
        stone,
      );
  for (let i = 1; i < storeys; i++)
    kit.slab(w, 0.2, bd + 0.02, 0, plinth + i * sh - 0.1, cz, stone);
  cornice(ctx, w - 0.1, bd + 0.6, top, stone);
  // Hip roof with chimneys.
  const rh = Math.min(2.6, bd * 0.35);
  kit.hip(w + 0.2, bd + 0.2, rh, 0, top + 0.32, cz, p.c.roofSlate, { surface: SATIN });
  for (const s of [-1, 1])
    chimney(ctx, s * (w / 2 - 1.2), top + 0.32 + rh * 0.3, cz - bd * 0.1, rh * 0.85, brick);

  // Projecting entrance bay with a gable and clock.
  const ew = Math.min(4.4, w - 0.3, Math.max(3, w * 0.34));
  kit.solid(ew, top - 0.1, 0.62, 0, 0, z - 0.31, true);
  kit.slab(ew, top - 0.1, 0.62, 0, 0, z - 0.31, shade(brick, 1.04));
  kit.slab(ew + 0.1, 0.24, 0.7, 0, top - 0.12, z - 0.31, stone);
  const gh = Math.min(1.7, ew * 0.38);
  kit.at(0, top + 0.12, z - 0.6, 0, () => {
    kit.gable(ew + 0.2, gh, 1.25, 0, 0, 0, stone);
    kit.gable(ew - 0.3, gh - 0.3, 0.1, 0, 0.12, 0.62, brick);
  });
  kit.at(0, top + 0.12 + gh * 0.42, z + 0.03, 0, () => {
    kit.pipeZ(Math.min(0.42, gh * 0.3) + 0.06, 0.06, 0, 0, 0, stone, 16);
    kit.pipeZ(Math.min(0.42, gh * 0.3), 0.08, 0, 0, 0, p.c.white, 16, {
      emission: p.dusk ? shade(p.lamp, 0.8) : null,
    });
    kit.box(0.03, 0.28, 0.03, 0, 0.1, 0.06, p.c.iron);
    kit.box(0.2, 0.03, 0.03, 0.08, 0, 0.06, p.c.iron);
  });
  door(ctx, 0, plinth, z, 1.8, 2.6, {
    double: true,
    transom: true,
    color: shade(p.c.door[0], 0.9),
    glazed: true,
  });
  steps(ctx, 0, z, 2.8, plinth, 3);
  if (ctx.name) {
    const nw = ew - 0.4;
    kit.box(nw + 0.12, 0.62, 0.06, 0, plinth + 3.45, z + 0.04, p.c.iron);
    signs.add(ctx.name, nw, 0.52, 0, plinth + 3.45, z + 0.075, 0, {
      style: 'board',
      weight: 600,
      upper: true,
      ink: undefined,
    });
  }
  if (storeys > 1)
    windowUnit(ctx, 0, plinth + sh + 1.7, z, 1.3, 1.7, {
      arch: true,
      mullion: 'grid',
      grid: [2, 3],
      frame: p.c.trim,
      lintel: stone,
    });
  wallLamp(ctx, -1.3, plinth + 2.3, z);
  wallLamp(ctx, 1.3, plinth + 2.3, z);
  // Brass plates for the contact channels beside the door.
  // They fit between the door surround (1.05 m out) and the bay edge; a bay too narrow gets none.
  const plateW = Math.min(0.95, ew / 2 - 1.2);
  if (plateW >= 0.55)
    ctx.labels.slice(0, 4).forEach((label, i) => {
      const side = i % 2 ? 1 : -1;
      const row = Math.floor(i / 2);
      signs.add(
        label,
        plateW,
        0.3,
        side * (1.1 + plateW / 2),
        plinth + 1.55 - row * 0.38,
        z + 0.012,
        0,
        { style: 'brass', weight: 600 },
      );
    });

  // Wings: tall arched windows below, square above.
  const wing = (w - ew) / 2;
  for (const s of [-1, 1]) {
    if (wing < 1.4) continue;
    const bays = divideBays(wing - 0.5, 2.2, 1.4);
    bays.centres.forEach((bc) => {
      const bx = s * (ew / 2 + (wing - 0.5) / 2 + 0.05) + bc;
      windowUnit(ctx, bx, plinth + 1.45, front, Math.min(1.1, bays.width * 0.55), 1.8, {
        arch: true,
        mullion: 'grid',
        grid: [2, 3],
        frame: p.c.trim,
        lintel: stone,
      });
      for (let k = 1; k < storeys; k++)
        windowUnit(ctx, bx, plinth + k * sh + 1.5, front, Math.min(1.1, bays.width * 0.55), 1.5, {
          mullion: 'cross',
          frame: p.c.trim,
          lintel: stone,
        });
    });
  }
  // Pillar box and flag.
  const px = w > 6 ? -(ew / 2 + 1.0) : -w / 2 + 0.5;
  kit.solidCylinder(0.32, 1.5, px, 0, z + 0.35);
  kit.cylinder(0.27, 0.27, 1.2, px, 0, z + 0.35, p.c.red, 10, { surface: SATIN });
  kit.cylinder(0.32, 0.3, 0.12, px, 0, z + 0.35, shade(p.c.red, 0.6), 10);
  kit.dome(0.3, px, 1.2, z + 0.35, p.c.red, 10, { surface: SATIN });
  kit.box(0.28, 0.05, 0.06, px, 0.98, z + 0.62, p.c.iron);
  kit.box(0.22, 0.14, 0.02, px, 0.72, z + 0.62, p.c.white);
  if (w > 7) flag(ctx, ew / 2 + 0.5, top - 0.6, z, p.accent);
}
