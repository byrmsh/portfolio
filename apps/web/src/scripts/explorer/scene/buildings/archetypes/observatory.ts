// Observatory (knowledge graph): a stone drum on a square podium, crowned
// by a slowly turning dome with an open slit and a telescope. In front, a
// sculpture of the graph itself: glowing nodes joined by brass rods. Wide
// footprints add low wings (with label plaques) and a smaller second dome.

import { Vector3 } from 'three';
import type { Ctx } from '../context';
import { METAL, SATIN } from '../kit';
import { pick } from '../layout';
import { door, postLamp, shade, steps, windowUnit } from '../parts';

function domeAssembly(
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  rad: number,
  speed: number,
  phase: number,
) {
  const { p } = ctx;
  ctx.moving(
    x,
    y,
    z,
    (k) => {
      k.dome(rad, 0, 0, 0, p.c.white, 18, { surface: { rough: 0.35, metal: 0.35 } });
      // Shutter slit: dark panels along the meridian facing +z.
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        const a = ((i + 0.5) / steps) * (Math.PI / 2);
        k.at(
          0,
          Math.sin(a) * rad,
          Math.cos(a) * rad,
          0,
          () => k.box(rad * 0.32, rad * 0.27, 0.06, 0, 0, 0, p.c.iron),
          -a,
        );
      }
      // Rails either side of the slit.
      for (const s of [-1, 1]) {
        for (let i = 0; i < steps; i++) {
          const a0 = (i / steps) * (Math.PI / 2);
          const a1 = ((i + 1) / steps) * (Math.PI / 2);
          k.rod(
            new Vector3(s * rad * 0.18, Math.sin(a0) * rad, Math.cos(a0) * rad),
            new Vector3(s * rad * 0.18, Math.sin(a1) * rad, Math.cos(a1) * rad),
            0.035,
            p.c.metalDark,
            { surface: METAL },
          );
        }
      }
      // Telescope tube pointing out of the slit.
      k.rod(
        new Vector3(0, rad * 0.35, 0),
        new Vector3(0, rad * 1.05, rad * 0.75),
        rad * 0.13,
        p.c.metalDark,
        { surface: METAL },
      );
      k.sphere(rad * 0.08, 0, rad * 1.07, rad * 0.77, shade(p.c.glass, 1.2), {
        emission: p.dusk ? shade(p.accent, 0.8) : null,
      });
      k.cylinder(rad * 1.04, rad * 1.04, 0.12, 0, -0.02, 0, p.c.metal, 18, { surface: METAL });
    },
    (o, t) => {
      o.rotation.y = Math.sin(t * speed + phase) * 0.9;
    },
  );
}

export function observatory(ctx: Ctx) {
  const { w, d, p, r, kit, signs } = ctx;
  const z = ctx.fz;
  const stone = pick(r, [p.c.stone, p.c.plaster[3], p.c.plaster[0]]);
  const yard = Math.min(2.6, d * 0.26);
  const front = z - yard;
  const body = d - yard;
  const cz = front - body / 2;
  const R = Math.min(body * 0.42, w * 0.36, 4.2);
  const podH = 0.7;
  const drumH = 3.6 + R * 0.3;

  // Podium and drum.
  kit.solid(Math.min(w, R * 2 + 1.6), podH, body, 0, 0, cz);
  kit.solidCylinder(R + 0.05, drumH, 0, podH, cz, true);
  kit.slab(Math.min(w, R * 2 + 1.6), podH, body, 0, 0, cz, shade(p.c.stoneDark, 1.1));
  kit.cylinder(R, R + 0.05, drumH, 0, podH, cz, stone, 16);
  kit.cylinder(R + 0.18, R + 0.18, 0.22, 0, podH + drumH - 0.22, cz, p.c.trim, 16);
  kit.cylinder(R + 0.08, R + 0.08, 0.14, 0, podH + 0.9, cz, shade(stone, 0.92), 16);
  // Windows around the drum (facing outward).
  const nWin = 8;
  for (let i = 0; i < nWin; i++) {
    const a = (i / nWin) * Math.PI * 2 + Math.PI / nWin;
    if (Math.cos(a) > 0.85) continue;
    kit.at(Math.sin(a) * R, 0, cz + Math.cos(a) * R, a, () => {
      windowUnit(ctx, 0, podH + drumH * 0.58, -0.04, 0.6, 1.3, {
        arch: true,
        mullion: 'vertical',
        frame: p.c.trim,
        sill: true,
      });
    });
  }
  // Entrance portal facing the street.
  const portalZ = cz + R - 0.1;
  kit.solid(2.6, 3.4, 1.2, 0, podH, portalZ + 0.5);
  kit.slab(2.6, 3.4, 1.2, 0, podH, portalZ + 0.5, shade(stone, 1.04));
  kit.at(0, podH + 3.4, portalZ + 0.5, 0, () => kit.gable(2.9, 0.7, 1.4, 0, 0, 0, p.c.trim));
  door(ctx, 0, podH, portalZ + 1.1, 1.3, 2.4, {
    double: true,
    color: p.c.timberDark,
    transom: true,
  });
  steps(ctx, 0, portalZ + 1.1, 2.6, podH, 3);
  if (ctx.name) {
    const nw = Math.min(Math.max(2.6, ctx.name.length * 0.2 + 0.6), w - 0.6, 5);
    signs.add(ctx.name, nw, 0.46, 0, podH + 3.0 + 0.1, portalZ + 1.12 + 0.1, 0, {
      style: 'brass',
      weight: 600,
      upper: true,
    });
    kit.box(nw + 0.1, 0.54, 0.06, 0, podH + 3.1, portalZ + 1.14, p.c.trim);
  }
  domeAssembly(ctx, 0, podH + drumH, cz, R * 0.98, 0.15, ctx.spec.seed % 7);

  // Wings and a second, smaller dome on wide footprints.
  const wing = (w - (R * 2 + 1.6)) / 2;
  if (wing > 2.2) {
    const wingH = 3.6;
    const wd = Math.min(body, R * 1.6);
    let li = 0;
    for (const s of [-1, 1]) {
      const wx = s * (R + 0.8 + wing / 2);
      kit.solid(wing, podH + wingH, wd, wx, 0, front - wd / 2, true);
      kit.slab(wing, podH, wd, wx, 0, front - wd / 2, shade(p.c.stoneDark, 1.1));
      kit.slab(wing - 0.1, wingH, wd - 0.1, wx, podH, front - wd / 2, stone);
      kit.slab(wing + 0.1, 0.25, wd + 0.1, wx, podH + wingH, front - wd / 2, p.c.trim);
      const nb = Math.max(1, Math.round(wing / 2.2));
      for (let i = 0; i < nb; i++) {
        const bx = wx - wing / 2 + (wing / nb) * (i + 0.5);
        windowUnit(ctx, bx, podH + 1.9, front, 0.9, 1.6, { mullion: 'cross', frame: p.c.trim });
        const label = ctx.labels[li++] ?? '';
        if (label)
          signs.add(label, Math.min(wing / nb - 0.3, 1.8), 0.34, bx, podH + 0.62, front + 0.02, 0, {
            style: 'brass',
            weight: 600,
          });
      }
      if (s === 1 && wing > 4) {
        const r2 = Math.min(1.4, wd * 0.32);
        kit.cylinder(r2 + 0.1, r2 + 0.1, 0.8, wx, podH + wingH + 0.25, front - wd / 2, stone, 12);
        domeAssembly(ctx, wx, podH + wingH + 1.05, front - wd / 2, r2, 0.22, 2);
      }
    }
  }

  // The graph sculpture in the forecourt: nodes on short posts, joined by rods.
  const gx = w > 8 ? -Math.min(w / 2 - 1.5, R + 1.2) : -w / 2 + 1.1;
  const gz = z - Math.min(1.2, yard * 0.5);
  const rnd = r;
  const nodes: Vector3[] = [];
  const count = 6;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rnd() * 0.5;
    const rad = 0.35 + rnd() * 0.5;
    nodes.push(
      new Vector3(gx + Math.cos(a) * rad, 1.0 + rnd() * 1.4, gz + Math.sin(a) * rad * 0.6),
    );
  }
  nodes.push(new Vector3(gx, 1.7, gz));
  // The plinth, and the bounds of the nodes and rods above it.
  kit.solidCylinder(0.6, 0.45, gx, 0, gz);
  const nx0 = Math.min(...nodes.map((n) => n.x)) - 0.16;
  const nx1 = Math.max(...nodes.map((n) => n.x)) + 0.16;
  const nz0 = Math.min(...nodes.map((n) => n.z)) - 0.16;
  const nz1 = Math.max(...nodes.map((n) => n.z)) + 0.16;
  const ny1 = Math.max(...nodes.map((n) => n.y)) + 0.16;
  kit.solid(nx1 - nx0, ny1 - 0.45, nz1 - nz0, (nx0 + nx1) / 2, 0.45, (nz0 + nz1) / 2);
  kit.cylinder(0.5, 0.6, 0.45, gx, 0, gz, shade(stone, 0.95), 8);
  kit.cylinder(0.05, 0.05, 1.3, gx, 0.45, gz, p.c.metalDark, 6);
  const brass = shade(p.c.warn, 0.85);
  for (let i = 0; i < count; i++) {
    kit.rod(nodes[i], nodes[count], 0.025, brass, { surface: METAL });
    kit.rod(nodes[i], nodes[(i + 1) % count], 0.02, brass, { surface: METAL });
    if (i % 2 === 0) kit.rod(nodes[i], nodes[(i + 3) % count], 0.018, brass, { surface: METAL });
  }
  nodes.forEach((n, i) => {
    const c = i === count ? p.accent : i % 3 === 0 ? p.c.white : shade(p.accent, 0.8);
    kit.sphere(i === count ? 0.16 : 0.1, n.x, n.y, n.z, c, {
      surface: SATIN,
      emission: p.dusk ? shade(c, 0.9) : null,
    });
  });
  if (w > 8) postLamp(ctx, Math.min(w / 2 - 1, R + 1.6), z - 0.5, 3.2);
}
