// Plant (live infrastructure): a concrete control house with a status
// board of blinking LEDs, and a run of plant modules behind it (cooling
// towers, a glazed server hall with rack lights, tank pairs) joined by pipe
// racks. One module per `signs` entry gets a stencilled service name and its
// own status light; an antenna mast carries a red aircraft beacon. A fan on
// the control house roof turns.

import type { Ctx } from '../context';
import { GLASS, METAL, SATIN } from '../kit';
import { divideBays, pick } from '../layout';
import { door, led, parapet, rearWindows, shade, wallLamp } from '../parts';

export function plant(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const concrete = p.c.concrete;
  const ok = p.ok;
  // Control house at the left end.
  const cw = w < 8 ? w : Math.min(6.5, Math.max(4.5, w * 0.3));
  const cd = Math.min(d, 6);
  const cx = -w / 2 + cw / 2;
  const ch = w < 8 ? 4.2 : 3.8;
  const ccz = z - cd / 2;
  kit.solid(cw, ch, cd, cx, 0, ccz, true);
  kit.slab(cw, 0.3, cd, cx, 0, ccz, p.c.concreteDark);
  kit.slab(cw - 0.06, ch - 0.3, cd - 0.06, cx, 0.3, ccz, concrete);
  // Horizontal formwork lines.
  for (let y = 1.2; y < ch - 0.3; y += 0.9)
    kit.box(cw, 0.03, 0.02, cx, y, z - 0.02, shade(concrete, 0.9));
  parapet(ctx, cw, cd, ch, 0.35, shade(concrete, 0.96), cx, ccz);
  // The back and the open side(s) are seen from the ring road: windows, and the formwork lines round the back.
  rearWindows(ctx, {
    x: cx,
    cz: ccz,
    w: cw,
    d: cd,
    y0: 0.3,
    top: ch,
    storeyH: ch - 0.3,
    winW: 1.3,
    winH: 1.0,
    pitch: 2.4,
    litChance: 0.3,
    sides: w - cw < 3 ? [-1, 1] : [-1],
    frame: shade(concrete, 0.8),
  });
  for (let y = 1.2; y < ch - 0.3; y += 0.9)
    kit.box(cw, 0.03, 0.02, cx, y, ccz - cd / 2 + 0.02, shade(concrete, 0.9));
  // Door and its canopy.
  const dx = cx + cw / 2 - 1.2;
  door(ctx, dx, 0.3, z - 0.03, 1.0, 2.2, {
    color: p.c.metalDark,
    canopy: p.c.metalDark,
    glazed: false,
  });
  // Status board: a dark panel with a grid of LEDs, most green and blinking at different rates, one amber.
  const bw = Math.min(cw - 2.4, 2.4);
  const bx = cx - cw / 2 + 0.4 + bw / 2;
  kit.box(bw + 0.16, 1.5, 0.08, bx, 1.85, z + 0.02, p.c.iron, { surface: SATIN });
  kit.box(bw, 1.36, 0.06, bx, 1.85, z + 0.05, shade(p.c.iron, 0.6));
  const cols = Math.max(3, Math.floor(bw / 0.3));
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < 4; j++) {
      const roll = r();
      const color = roll < 0.08 ? p.c.warn : ok;
      led(
        ctx,
        bx - bw / 2 + (bw / cols) * (i + 0.5),
        1.35 + j * 0.3,
        z + 0.07,
        color,
        roll < 0.6 ? 0.4 + r() * 1.6 : 0,
        r(),
        0.09,
      );
    }
  if (ctx.name) {
    const nw = Math.min(cw - 0.4, Math.max(2.4, ctx.name.length * 0.22 + 0.6));
    signs.add(ctx.name, nw, 0.5, cx, ch - 0.55, z + 0.02, 0, {
      style: 'board',
      font: 'mono',
      weight: 500,
    });
  }
  wallLamp(ctx, dx - 0.85, 2.5, z);
  // Rooftop fan unit (the blades turn).
  const fy = ch + 0.04;
  kit.chamfer(1.5, 0.5, 1.5, cx + cw * 0.15, fy, ccz - 0.4, 0.04, p.c.metal, { surface: METAL });
  ctx.moving(
    cx + cw * 0.15,
    fy + 0.52,
    ccz - 0.4,
    (k) => {
      k.cylinder(0.08, 0.08, 0.06, 0, 0, 0, p.c.metalDark, 6);
      for (let i = 0; i < 4; i++)
        k.at(0, 0.03, 0, (i * Math.PI) / 2, () =>
          k.box(0.12, 0.02, 0.55, 0, 0, 0.3, p.c.metalDark, { surface: METAL }),
        );
    },
    (o, t) => {
      o.rotation.y = t * 4;
    },
  );
  // Antenna mast with a beacon.
  const mx = cx - cw / 2 + 0.5;
  const mh = 3.2;
  kit.cylinder(0.05, 0.07, mh, mx, ch, ccz - cd * 0.25, p.c.metal, 6, { surface: METAL });
  for (const y of [1.2, 2.2]) kit.box(0.6, 0.04, 0.04, mx, ch + y, ccz - cd * 0.25, p.c.metal);
  kit.sphere(0.11, mx, ch + mh + 0.08, ccz - cd * 0.25, shade(p.alert, 0.6), {
    surface: { rough: 0.4, metal: 0, blink: [0.7, 0] },
    emission: shade(p.alert, p.dusk ? 3 : 1.6),
  });

  // Plant modules along the rest of the width.
  const rest = w - cw;
  if (rest < 3) return;
  const mods = divideBays(rest - 0.4, 5, 3.4);
  const startX = -w / 2 + cw + 0.2 + (rest - 0.4) / 2;
  const kinds = ['tower', 'hall', 'tanks'] as const;
  let k0 = Math.floor(r() * 3);
  // Pipe rack along the front of the modules.
  const rackZ = z - 0.5;
  const rackL = rest - 0.2;
  const rackX = -w / 2 + cw + rest / 2;
  for (const [y, c] of [
    [2.6, p.c.metal],
    [2.9, p.accent],
    [3.2, p.c.roofCopper],
  ] as const)
    kit.pipeX(0.09, rackL, rackX, y, rackZ, c, 8, { surface: c === p.c.metal ? METAL : SATIN });
  const posts = Math.max(2, Math.round(rackL / 3) + 1);
  for (let i = 0; i < posts; i++) {
    const px = rackX - rackL / 2 + 0.1 + ((rackL - 0.2) * i) / (posts - 1);
    kit.solid(0.12, 3.35, 0.12, px, 0, rackZ);
    kit.slab(0.12, 3.35, 0.12, px, 0, rackZ, p.c.metalDark, { surface: METAL });
    kit.slab(0.12, 0.08, 0.6, px, 2.45, rackZ, p.c.metalDark, { surface: METAL });
  }
  let labelIndex = 0;
  mods.centres.forEach((mc) => {
    const mx2 = startX + mc;
    const mw = mods.width - 0.5;
    const md = Math.min(d - 1.2, Math.max(2.6, mw));
    const mz = z - 1.1 - md / 2;
    const kind = kinds[k0++ % 3];
    kit.slab(mw + 0.2, 0.2, md + 0.2, mx2, 0, mz, p.c.concreteDark);
    let plateY = 1.5;
    if (kind === 'tower') {
      // Cooling tower: a waisted shell of stacked frustums with a dark rim.
      const rr = Math.min(mw, md) * 0.45;
      const th = rr * 2.6;
      kit.solidCylinder(rr, 0.32 + th, mx2, 0, mz, true);
      kit.cylinder(rr * 0.82, rr, th * 0.45, mx2, 0.2, mz, shade(concrete, 1.03), 12);
      kit.cylinder(
        rr * 0.78,
        rr * 0.82,
        th * 0.3,
        mx2,
        0.2 + th * 0.45,
        mz,
        shade(concrete, 1.0),
        12,
      );
      kit.cylinder(
        rr * 0.86,
        rr * 0.78,
        th * 0.25,
        mx2,
        0.2 + th * 0.75,
        mz,
        shade(concrete, 0.97),
        12,
      );
      kit.cylinder(rr * 0.88, rr * 0.88, 0.12, mx2, 0.2 + th, mz, p.c.metalDark, 12);
      // Legs at the base.
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        kit.slab(
          0.12,
          0.5,
          0.12,
          mx2 + Math.cos(a) * rr * 0.98,
          0.2,
          mz + Math.sin(a) * rr * 0.98,
          shade(concrete, 0.85),
        );
      }
      plateY = 1.2;
    } else if (kind === 'hall') {
      // Server hall: glazed front with rack lights behind, louvres above, fans on the roof.
      const hh = 3.4;
      kit.solid(mw, 0.2 + hh, md, mx2, 0, mz, true);
      kit.slab(mw, hh, md, mx2, 0.2, mz, shade(p.c.metal, 1.1), { surface: SATIN });
      const gz = mz + md / 2;
      kit.box(mw - 0.6, 1.7, 0.04, mx2, 1.35, gz + 0.02, p.c.glassDeep, { surface: GLASS });
      const racks = Math.max(2, Math.floor((mw - 0.8) / 0.55));
      for (let i = 0; i < racks; i++) {
        const rx = mx2 - (mw - 0.8) / 2 + ((mw - 0.8) / racks) * (i + 0.5);
        for (let j = 0; j < 5; j++)
          led(
            ctx,
            rx,
            0.7 + j * 0.3,
            gz + 0.01,
            r() < 0.85 ? ok : p.c.warn,
            r() < 0.5 ? 1 + r() * 2.5 : 0,
            r(),
            0.05,
          );
      }
      for (let j = 0; j < 4; j++)
        kit.box(mw - 0.6, 0.05, 0.08, mx2, 2.55 + j * 0.18, gz + 0.04, shade(p.c.metal, 0.8));
      // Cladding seams on the back and sides, a louvre band and a service door on the back.
      const bz = mz - md / 2;
      const seam = shade(p.c.metal, 0.86);
      const seams = Math.max(2, Math.round(mw / 0.9));
      for (let i = 1; i < seams; i++)
        kit.box(
          0.05,
          hh - 0.1,
          0.04,
          mx2 - mw / 2 + (mw * i) / seams,
          0.2 + hh / 2,
          bz - 0.02,
          seam,
        );
      for (const sx of [-1, 1]) {
        const n = Math.max(2, Math.round(md / 0.9));
        for (let i = 1; i < n; i++)
          kit.box(
            0.04,
            hh - 0.1,
            0.05,
            mx2 + (sx * mw) / 2 + sx * 0.02,
            0.2 + hh / 2,
            mz - md / 2 + (md * i) / n,
            seam,
          );
      }
      for (let j = 0; j < 4; j++)
        kit.box(mw - 0.8, 0.06, 0.1, mx2, 2.4 + j * 0.2, bz - 0.05, shade(p.c.metalDark, 0.9));
      if (mw > 2.4) {
        kit.box(1.0, 2.1, 0.06, mx2 - mw / 2 + 0.9, 0.2 + 1.05, bz - 0.03, p.c.metalDark, {
          surface: SATIN,
        });
        kit.box(0.6, 0.16, 0.06, mx2 - mw / 2 + 0.9, 2.5, bz - 0.04, shade(ok, 0.8), {
          emission: shade(ok, p.dusk ? 1.4 : 0.5),
        });
      }
      for (let i = 0; i < Math.max(1, Math.round(mw / 2)); i++) {
        const fx = mx2 - mw / 2 + (mw / Math.max(1, Math.round(mw / 2))) * (i + 0.5);
        kit.cylinder(0.45, 0.5, 0.35, fx, 3.6, mz, p.c.metalDark, 10, { surface: METAL });
        kit.cylinder(0.38, 0.38, 0.02, fx, 3.95, mz, shade(p.c.metalDark, 0.6), 10);
      }
      plateY = 0.0;
    } else {
      // Twin tanks on saddles with a catwalk.
      const tr = Math.min(0.95, md * 0.22);
      kit.solid(mw - 0.3, 0.61 + tr * 2, 2 * (2 * tr + 0.15), mx2, 0, mz);
      for (const s of [-1, 1]) {
        const tz = mz + s * (tr + 0.15);
        kit.pipeX(tr, mw - 0.3, mx2, 0.45 + tr, tz, shade(p.c.white, 0.96), 12, { surface: SATIN });
        kit.slab(0.3, 0.45, tr * 1.6, mx2 - mw * 0.3, 0.2, tz, p.c.metalDark);
        kit.slab(0.3, 0.45, tr * 1.6, mx2 + mw * 0.3, 0.2, tz, p.c.metalDark);
        kit.box(
          0.04,
          tr * 2.02,
          tr * 2.02,
          mx2 + mw / 2 - 0.3,
          0.45 + tr,
          tz,
          shade(pick(r, [p.accent, p.c.awning[2]]), 0.9),
        );
      }
      kit.slab(mw - 0.4, 0.06, 0.6, mx2, 0.45 + tr * 2 + 0.1, mz, p.c.metalDark, {
        surface: METAL,
      });
      plateY = 0.7;
    }
    const label = ctx.labels[labelIndex++] ?? '';
    // Service plate and status light on the rack post nearest the module.
    if (label) {
      signs.add(label, Math.min(mw - 0.4, 1.8), 0.42, mx2, plateY ? 2.05 : 2.05, rackZ + 0.16, 0, {
        style: 'stencil',
        font: 'mono',
        weight: 600,
      });
      kit.box(Math.min(mw - 0.4, 1.8) + 0.08, 0.5, 0.06, mx2, 2.05, rackZ + 0.1, p.c.metalDark);
      led(
        ctx,
        mx2 + Math.min(mw - 0.4, 1.8) / 2 + 0.2,
        2.05,
        rackZ + 0.1,
        ok,
        0.5 + r(),
        r(),
        0.12,
      );
    }
  });
  // Low security fence along the front of the yard.
  const fenceL = rest - 0.2;
  const fx0 = -w / 2 + cw + 0.1;
  const fz = z - 0.08;
  kit.solid(fenceL, 1.125, 0.05, fx0 + fenceL / 2, 0, fz);
  kit.box(fenceL, 0.05, 0.05, fx0 + fenceL / 2, 1.1, fz, p.c.metalDark, { surface: METAL });
  kit.box(fenceL, 0.05, 0.05, fx0 + fenceL / 2, 0.15, fz, p.c.metalDark, { surface: METAL });
  for (let x = fx0; x <= fx0 + fenceL + 1e-3; x += 0.25)
    kit.box(0.025, 1.0, 0.025, x, 0.62, fz, p.c.metalDark);
}
