// Park (footer, plaza): a lawn with stone edging, crossing gravel paths, a
// fountain (or a bandstand on big plots) at the crossing, trees, hedges,
// benches and lamps. The name hangs on an entrance arch at the front path;
// footer links (`signs`) become the blades of a fingerpost.

import { Vector3 } from 'three';
import type { Ctx } from '../context';
import { METAL, SATIN } from '../kit';
import { range } from '../layout';
import { bench, hedge, postLamp, shade, tree } from '../parts';

export function park(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const cz = z - d / 2;
  const pathW = Math.min(1.8, Math.max(1.1, w * 0.08));
  // Lawn plate with kerb.
  kit.slab(w, 0.1, d, 0, 0, cz, shade(p.c.stone, 0.95));
  kit.slab(w - 0.3, 0.06, d - 0.3, 0, 0.08, cz, p.c.lawn);
  // Paths: one from the street to the centre and across.
  const fx = 0;
  const fz = cz + (d > 7 ? 0.4 : 0);
  kit.slab(pathW, 0.05, z - fz, 0, 0.1, (z + fz) / 2, p.c.path);
  kit.slab(w - 0.3, 0.05, pathW, 0, 0.1, fz, p.c.path);
  if (d > 8) kit.slab(pathW, 0.05, fz - (z - d) - 0.15, 0, 0.1, (fz + z - d + 0.15) / 2, p.c.path);

  // Centre piece.
  const big = w >= 16 && d >= 9;
  const R = Math.min(2.2, Math.min(w, d) * 0.2);
  if (big) {
    // Bandstand: octagonal platform, posts, a flared roof.
    const br = Math.min(2.6, d * 0.24);
    // The platform, then the ring of posts and rails up to the roof.
    kit.solidCylinder(br + 0.3, 0.55, fx, 0, fz);
    kit.solidCylinder(br + 0.06, 3.05, fx, 0, fz);
    kit.cylinder(br + 0.2, br + 0.3, 0.45, fx, 0.1, fz, p.c.stone, 8);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      kit.slab(0.12, 2.5, 0.12, fx + Math.sin(a) * br, 0.55, fz + Math.cos(a) * br, p.c.white, {
        surface: SATIN,
      });
      kit.box(
        0.05,
        0.05,
        2 * br * Math.sin(Math.PI / 8),
        fx + Math.sin(a + Math.PI / 8) * br * 0.93,
        1.3,
        fz + Math.cos(a + Math.PI / 8) * br * 0.93,
        p.c.white,
      );
    }
    kit.at(fx, 0, fz, Math.PI / 8, () => {
      kit.cylinder(br + 0.25, br + 0.25, 0.2, 0, 3.05, 0, p.c.white, 8);
      kit.cylinder(0.2, br + 0.5, 1.4, 0, 3.25, 0, p.c.roofCopper, 8, { surface: SATIN });
    });
    kit.sphere(0.15, fx, 4.7, fz, shade(p.c.warn, 0.9), { surface: METAL });
  } else {
    // Fountain: round basin, water, a two-tier column.
    kit.solidCylinder(R + 0.08, 0.6, fx, 0, fz);
    kit.solid(0.5, 1.85, 0.5, fx, 0, fz);
    kit.cylinder(R, R + 0.08, 0.5, fx, 0.1, fz, p.c.stone, 14);
    kit.cylinder(R - 0.18, R - 0.18, 0.02, fx, 0.52, fz, p.c.water, 14, {
      surface: { rough: 0.1, metal: 0.2 },
      emission: p.dusk ? shade(p.c.water, 0.3) : null,
    });
    kit.cylinder(0.18, 0.25, 1.1, fx, 0.5, fz, p.c.stone, 8);
    kit.cylinder(R * 0.42, R * 0.3, 0.16, fx, 1.25, fz, p.c.stone, 12);
    kit.cylinder(R * 0.36, R * 0.36, 0.02, fx, 1.41, fz, p.c.water, 12, {
      surface: { rough: 0.1, metal: 0.2 },
    });
    kit.cylinder(0.08, 0.1, 0.45, fx, 1.4, fz, p.c.stone, 8);
    kit.blob(0.12, fx, 1.92, fz, shade(p.c.water, 1.3), 1.4, { surface: { rough: 0.1, metal: 0 } });
  }

  // Trees in the four lawn quarters, more along wide plots.
  const quarters: [number, number][] = [];
  const nx = Math.max(1, Math.round(w / 9));
  for (let i = 0; i < nx; i++) {
    const tx = -w / 2 + (w / nx) * (i + 0.5);
    for (const tz of [z - d + 1.4, d > 6 ? z - 1.6 : NaN]) {
      if (Number.isNaN(tz)) continue;
      const x = Math.abs(tx) < pathW + 1.4 ? tx + (tx < 0 ? -1 : 1) * (pathW + 1.4) : tx;
      if (Math.abs(x) > w / 2 - 0.8) continue;
      if (big && Math.hypot(x - fx, tz - fz) < 3.5) continue;
      quarters.push([x + range(r, -0.4, 0.4), tz + range(r, -0.3, 0.3)]);
    }
  }
  quarters.forEach(([x, tz], i) =>
    tree(ctx, x, tz, range(r, 4, 5.6), i % 3 === 2 ? 'cone' : 'round'),
  );
  // Hedge along the back.
  if (d > 5) hedge(ctx, 0, z - d + 0.45, w - 0.6, 0.8, 0.6);
  // Benches facing the centre.
  for (const s of [-1, 1]) {
    if (w < 7) continue;
    bench(ctx, fx + s * (pathW / 2 + (big ? 3.4 : R + 1.2)), fz - pathW / 2 - 0.4, 0);
  }
  if (w > 9) for (const s of [-1, 1]) postLamp(ctx, s * (pathW / 2 + 0.4), z - 0.6, 3.2);

  // Entrance arch over the front path with the name.
  if (ctx.name) {
    const aw = Math.max(pathW + 1.2, Math.min(w - 0.6, ctx.name.length * 0.2 + 1.4, 5));
    const ah = 2.9;
    const az = z - 0.3;
    for (const s of [-1, 1]) {
      kit.solid(0.16, ah + 0.1, 0.16, s * (aw / 2), 0, az);
      kit.slab(0.16, ah, 0.16, s * (aw / 2), 0.1, az, p.c.iron, { surface: METAL });
      kit.sphere(0.09, s * (aw / 2), ah + 0.2, az, p.c.iron);
    }
    kit.slab(aw + 0.3, 0.08, 0.1, 0, ah - 0.02, az, p.c.iron, { surface: METAL });
    kit.box(aw - 0.2, 0.55, 0.05, 0, ah - 0.4, az, p.c.timberDark);
    for (const s of [-1, 1])
      kit.rod(
        new Vector3(s * (aw / 2 - 0.4), ah - 0.13, az),
        new Vector3(s * (aw / 2 - 0.4), ah, az),
        0.012,
        p.c.iron,
      );
    signs.add(ctx.name, aw - 0.3, 0.48, 0, ah - 0.4, az, 0, {
      style: 'paper',
      weight: 600,
      twoSided: true,
      thickness: 0.06,
    });
  }
  // Fingerpost with the footer links.
  if (ctx.labels.length) {
    const fpx = Math.min(w / 2 - 0.9, pathW / 2 + 1.2);
    const fpz = z - 0.7;
    const n = Math.min(4, ctx.labels.length);
    kit.solid(0.14, 1.7 + n * 0.36, 0.14, fpx, 0, fpz);
    kit.cylinder(0.06, 0.07, 1.6 + n * 0.36, fpx, 0.1, fpz, p.c.white, 6, { surface: SATIN });
    kit.sphere(0.08, fpx, 1.75 + n * 0.36, fpz, p.c.white);
    ctx.labels.slice(0, n).forEach((label, i) => {
      const ry = (i % 2 ? -1 : 1) * 0.35;
      const dir = i % 2 ? -1 : 1;
      const bw = 1.15;
      const y = 1.45 + i * 0.36;
      kit.at(fpx, y, fpz, ry, () => {
        kit.solid(bw, 0.26, 0.05, (dir * bw) / 2, -0.13, 0);
        kit.box(bw, 0.26, 0.05, (dir * bw) / 2, 0, 0, p.c.white, { surface: SATIN });
      });
      // Sign faces both ways along the blade.
      const cx = fpx + (Math.cos(ry) * (dir * bw)) / 2;
      const czz = fpz - (Math.sin(ry) * (dir * bw)) / 2;
      signs.add(label, bw - 0.08, 0.22, cx, y, czz, ry, {
        style: 'enamel',
        weight: 600,
        twoSided: true,
        thickness: 0.06,
        arrow: false,
      });
    });
  }
}
