// Library (writing, blog posts): a neoclassical stone hall on a raised
// podium. A central portico (columns, pediment, the name in the frieze) is
// flanked by chapter bays: tall round-headed windows between pilasters, each
// bay with a brass plaque naming a chapter (`signs`). Long posts make long
// libraries: bays repeat along the width; wide halls get a copper dome.

import type { Ctx } from '../context';
import { divideBays, pick, storeysOf } from '../layout';
import { column, cornice, door, postLamp, rearWindows, shade, steps, windowUnit } from '../parts';

export function library(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const stone = pick(r, [p.c.stone, p.c.plaster[0], p.c.plaster[5]]);
  const trim = p.c.trim;
  const podium = 0.9;
  const storeys = storeysOf(ctx.spec.storeys, 1, 2, w > 14 ? 2 : 1);
  const hallH = storeys === 1 ? 5.2 : 7.4;
  const top = podium + hallH;
  // Hall set back 1.4 m behind the portico line (the portico projects to the facade).
  const porticoDepth = Math.min(2.2, d * 0.3);
  const hallFront = z - porticoDepth;
  const hd = d - porticoDepth;
  const cz = hallFront - hd / 2;

  // Podium and hall.
  kit.solid(w, podium, d, 0, 0, z - d / 2);
  kit.solid(w - 0.2, hallH, hd, 0, podium, cz, true);
  kit.slab(w, podium, d, 0, 0, z - d / 2, shade(p.c.stoneDark, 1.1));
  kit.slab(w + 0.1, 0.12, d + 0.1, 0, podium - 0.12, z - d / 2, shade(stone, 0.92));
  kit.slab(w - 0.2, hallH, hd, 0, podium, cz, stone);
  rearWindows(ctx, {
    cz,
    w: w - 0.2,
    d: hd,
    y0: podium,
    top,
    storeyH: hallH / storeys,
    winW: 1.2,
    winH: storeys === 1 ? 3 : 2.2,
    pitch: 3,
    frame: trim,
  });
  cornice(ctx, w - 0.2, d, top, trim, 1.3);
  // Attic band above the cornice and a low roof.
  kit.slab(w - 0.6, 0.6, hd - 0.4, 0, top + 0.38, cz, shade(stone, 0.96));
  kit.hip(w - 0.6, hd - 0.4, Math.min(1.6, hd * 0.2), 0, top + 0.98, cz, p.c.roofCopper);

  // Portico: columns in front of the central entrance, pediment with the name.
  const portW = Math.min(w - 1.2, Math.max(4.2, Math.min(9, w * 0.42)));
  const nCols = Math.max(2, Math.round(portW / 1.6) + 1);
  const colH = hallH - 0.4;
  const colZ = z - 0.45;
  for (let i = 0; i < nCols; i++) {
    const cx = -portW / 2 + 0.3 + ((portW - 0.6) * i) / (nCols - 1);
    column(ctx, cx, podium, colZ, colH, 0.22, trim);
  }
  // Entablature over the portico: architrave, frieze (the name), cornice; front face at z + 0.05.
  const entY = podium + colH;
  const entD = porticoDepth + 0.3;
  const entZ = z + 0.05 - entD / 2;
  kit.slab(portW + 0.3, 0.3, entD, 0, entY, entZ, shade(trim, 0.95));
  kit.slab(portW + 0.2, 0.7, entD - 0.1, 0, entY + 0.3, entZ - 0.05, trim);
  kit.slab(portW + 0.6, 0.16, entD + 0.2, 0, entY + 1.0, entZ + 0.05, shade(trim, 0.92));
  if (ctx.name)
    signs.add(ctx.name, portW - 0.4, 0.56, 0, entY + 0.65, z + 0.006, 0, {
      style: 'paint',
      ink: p.dusk ? '#efe3c6' : '#4a4236',
      weight: 600,
      upper: true,
    });
  // Pediment.
  const pedH = Math.min(1.6, portW * 0.18);
  kit.at(0, entY + 1.16, entZ + 0.05, 0, () => {
    kit.gable(portW + 0.6, pedH, entD + 0.2, 0, 0, 0, trim);
    kit.gable(portW - 0.2, pedH - 0.32, 0.1, 0, 0.12, (entD + 0.2) / 2 + 0.01, shade(stone, 0.9));
  });
  kit.sphere(0.18, 0, entY + 1.16 + pedH + 0.12, z, trim);
  // Portico floor and steps up to the podium.
  steps(ctx, 0, z, portW + 0.6, podium, 4);
  // Grand door in the hall front behind the columns.
  door(ctx, 0, podium, hallFront, 1.8, 3.1, {
    double: true,
    transom: true,
    color: p.c.timberDark,
    lamp: true,
  });

  // Chapter bays to each side of the portico.
  const wing = (w - 0.2 - portW - 0.6) / 2;
  const labels = ctx.labels;
  let labelIndex = 0;
  for (const side of [-1, 1]) {
    if (wing < 1.6) continue;
    const wingX = side * (portW / 2 + 0.3 + wing / 2);
    const bays = divideBays(wing, 2.6, 1.8);
    bays.centres.forEach((bc, i) => {
      const bx = wingX + bc;
      // Pilasters between bays.
      const px = bx - bays.width / 2 + (i === 0 && side === -1 ? 0.25 : 0);
      kit.solid(0.36, hallH - 0.2, 0.16, px, podium + 0.1, hallFront + 0.08);
      kit.slab(0.36, hallH - 0.2, 0.16, px, podium + 0.1, hallFront + 0.08, shade(stone, 1.04));
      for (let s = 0; s < storeys; s++) {
        const winH = storeys === 1 ? 2.6 : 2.2;
        const y = podium + 0.9 + winH / 2 + s * 3.5;
        windowUnit(ctx, bx, y, hallFront, Math.min(1.3, bays.width * 0.5), winH, {
          arch: true,
          mullion: 'grid',
          grid: [2, 4],
          frame: p.c.trim,
          litChance: 0.75,
        });
      }
      // Chapter plaque under the windows (brass), from the bay order left to right.
      const label = labels[labelIndex++] ?? '';
      if (label) {
        const pw = Math.min(bays.width - 0.3, 2.2);
        signs.add(label, pw, 0.42, bx, podium + 0.55, hallFront + 0.03, 0, {
          style: 'brass',
          weight: 600,
        });
      }
    });
    if (side === 1)
      kit.solid(0.36, hallH - 0.2, 0.16, w / 2 - 0.35, podium + 0.1, hallFront + 0.08);
    if (side === 1)
      kit.slab(
        0.36,
        hallH - 0.2,
        0.16,
        w / 2 - 0.35,
        podium + 0.1,
        hallFront + 0.08,
        shade(stone, 1.04),
      );
  }
  // Banners hanging between the outer columns (accent).
  if (nCols >= 3) {
    for (const s of [-1, 1]) {
      const bx = s * ((portW - 0.6) / (nCols - 1)) * ((nCols - 1) / 2 - 0.5);
      kit.slab(
        0.75,
        2.2,
        0.03,
        bx,
        entY - 2.5,
        colZ + 0.0,
        s < 0 ? p.accent : shade(p.accent, 0.75),
      );
      kit.box(0.9, 0.05, 0.05, bx, entY - 0.28, colZ, p.c.iron);
    }
  }
  // Lamps on the podium corners, stone urns, a dome on a long hall.
  if (w >= 9) for (const s of [-1, 1]) postLamp(ctx, s * (portW / 2 + 0.9), z - 0.4, 3.2);
  if (w >= 22) {
    const dr = Math.min(3.2, hd * 0.3);
    kit.cylinder(dr * 1.05, dr * 1.05, 1.2, 0, top + 0.98, cz, shade(stone, 0.98), 16);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      kit.box(
        0.25,
        0.7,
        0.06,
        Math.cos(a) * dr * 1.06,
        top + 1.55,
        cz + Math.sin(a) * dr * 1.06,
        p.c.glassDeep,
      );
    }
    kit.slab(dr * 2.3, 0.14, dr * 2.3, 0, top + 2.18, cz, trim);
    kit.dome(dr, 0, top + 2.3, cz, p.c.roofCopper, 16);
    kit.cylinder(0.25, 0.35, 0.8, 0, top + 2.3 + dr - 0.1, cz, trim, 8);
    kit.cone(0.3, 0.6, 0, top + 3.0 + dr, cz, p.c.roofCopper, 8);
  }
}
