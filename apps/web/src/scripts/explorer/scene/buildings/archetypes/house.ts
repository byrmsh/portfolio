// House (generic fallback): a terrace of pitched-roof townhouses. A wide
// footprint becomes several houses of 4.5-8 m each, varied in colour, height,
// roof orientation and details; a deep one gets a front garden.

import type { Ctx } from '../context';
import { pick, splitUnits, storeysOf } from '../layout';
import {
  chimney,
  door,
  hedge,
  mass,
  pitchedRoof,
  planter,
  pot,
  shade,
  wallLamp,
  windowBays,
  windowUnit,
} from '../parts';

export function house(ctx: Ctx) {
  const { d, p, r, kit, signs } = ctx;
  // End walls carry side windows whose sills project; keep them on the plot.
  const w = ctx.w - 0.4;
  const units = splitUnits(w, 4.5, 8, r);
  const garden = d >= 7 ? Math.min(2.2, d * 0.22) : 0;
  const hd = d - garden;
  const front = ctx.fz - garden;
  const cz = front - hd / 2;
  const baseStoreys = storeysOf(ctx.spec.storeys, 1, 3, 2);
  let x = -w / 2;
  let wallIndex = Math.floor(r() * p.c.plaster.length);
  units.forEach((uw, i) => {
    const ux = x + uw / 2;
    x += uw;
    wallIndex = (wallIndex + 1 + Math.floor(r() * 2)) % p.c.plaster.length;
    const wall = p.c.plaster[wallIndex];
    const storeys = Math.max(
      1,
      Math.min(3, baseStoreys + (units.length > 1 ? Math.round(r() * 2 - 1) : 0)),
    );
    const sh = 2.8;
    const top = mass(ctx, {
      x: ux,
      w: uw - 0.04,
      d: hd,
      cz,
      storeys,
      storeyH: sh,
      wall,
      plinthH: 0.5,
      bands: storeys > 1 ? shade(wall, 0.9) : null,
      // Terraced units share party walls; only the end walls get windows.
      rear: {
        sides: [...(i === 0 ? [-1 as const] : []), ...(i === units.length - 1 ? [1 as const] : [])],
      },
    });
    const roof = r() < 0.5 ? p.c.roofTile : p.c.roofSlate;
    const gableFront = uw <= 6.2 && hd >= uw * 0.8 && r() < 0.65;
    const rise = gableFront ? Math.min(uw * 0.42, 2.6) : Math.min(hd * 0.38, 2.4);
    pitchedRoof(ctx, uw - 0.04, hd, top, rise, roof, wall, !gableFront, ux, cz, 0.22);
    chimney(
      ctx,
      ux + (r() < 0.5 ? -1 : 1) * uw * 0.28,
      top + rise * 0.3,
      cz - hd * 0.18,
      rise * 0.75 + 0.6,
    );
    if (gableFront) {
      // A small round attic window in the gable.
      windowUnit(ctx, ux, top + rise * 0.38, front, 0.5, 0.5, { mullion: 'cross', sill: false });
    }

    // Ground floor: door to one side, windows in the rest.
    const doorLeft = r() < 0.5;
    const doorW = 1.05;
    const doorX = ux + (uw < 5 ? 0 : (doorLeft ? -1 : 1) * (uw / 2 - 1.3));
    // No canopy on a bungalow: the name plaque goes above it, and there is no room under the eaves.
    const canopy = r() < 0.5 && storeys > 1 ? shade(roof, 1.05) : null;
    door(ctx, doorX, 0.5, front, doorW, 2.2, { transom: true, steps: 2, canopy });
    wallLamp(ctx, doorX + (doorLeft ? 1 : -1) * 0.95, 2.2, front);
    const shutters = r() < 0.45 ? pick(r, p.c.door) : null;
    const pitch = 1.8;
    for (let s = 0; s < storeys; s++) {
      const y = 0.5 + s * sh + (s === 0 ? 1.55 : 1.45);
      for (const bx of windowBays(uw, pitch, 0.7)) {
        const wx = ux + bx;
        if (s === 0 && Math.abs(wx - doorX) < 1.25) continue;
        windowUnit(ctx, wx, y, front, 0.95, 1.35, {
          mullion: 'cross',
          shutters: uw > 4 ? shutters : null,
          lintel: shade(wall, 0.85),
          flowerBox: s === 1 && r() < 0.5,
        });
      }
    }
    // Side windows on the end walls.
    for (const side of i === 0 ? [-1] : i === units.length - 1 ? [1] : []) {
      kit.at(ux + side * (uw / 2), 0, cz, side * (Math.PI / 2), () => {
        for (let s = 0; s < storeys; s++)
          for (const bz of windowBays(hd, 2.4, 0.9))
            windowUnit(ctx, bz, 0.5 + s * sh + 1.5, 0, 0.8, 1.2, { mullion: 'vertical' });
      });
    }
    // Name plaque over the door of the first house; labels on the others.
    const label = i === 0 ? ctx.name : (ctx.labels[i - 1] ?? '');
    if (label) {
      const pw = Math.min(uw - 0.6, Math.max(1.6, label.length * 0.16 + 0.6), 3.4);
      // Above the door, or above its canopy so the canopy does not hide it.
      const py = canopy ? 3.6 : 3.15;
      signs.add(label, pw, 0.42, doorX, py, front + 0.13, 0, { style: 'paper', weight: 600 });
      kit.box(pw + 0.08, 0.5, 0.05, doorX, py, front + 0.09, p.c.timberDark);
    }
    // Front garden: hedge with a gap at the path, a pot by the door.
    if (garden > 0) {
      const hz = ctx.fz - 0.35;
      const gap = 1.3;
      const leftW = doorX - gap / 2 - (ux - uw / 2);
      const rightW = ux + uw / 2 - (doorX + gap / 2);
      if (leftW > 0.4) hedge(ctx, ux - uw / 2 + leftW / 2 + 0.05, hz, leftW - 0.1, 0.65, 0.5);
      if (rightW > 0.4)
        hedge(ctx, doorX + gap / 2 + rightW / 2 - 0.05, hz, rightW - 0.1, 0.65, 0.5);
      kit.slab(gap - 0.1, 0.03, garden - 0.1, doorX, 0, front + garden / 2, p.c.path);
      pot(ctx, doorX + (doorLeft ? 1 : -1) * 1.1, front + 0.45, 0.9);
    } else if (r() < 0.6 && Math.abs(doorX + (doorLeft ? 1.4 : -1.4) - ux) + 0.45 < uw / 2) {
      planter(ctx, doorX + (doorLeft ? 1.4 : -1.4), front + 0.35, 0.9, 0.4, 0.4);
    }
  });
}
