// Geometry kit: accumulates low-poly parts (boxes, chamfered boxes, prisms,
// roofs, cylinders, blobs), each with an albedo, a surface (roughness,
// metalness, blink) and an optional emission, under a transform stack, and
// merges them into one non-indexed, flat-shaded BufferGeometry carrying the
// attributes the shared body material reads (see material.ts).

import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Shape,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Surface {
  rough: number;
  metal: number;
  /** Blink rate in Hz (0 = steady) and phase in [0, 1). */
  blink?: [number, number];
}

export const MATTE: Surface = { rough: 0.92, metal: 0 };
export const SATIN: Surface = { rough: 0.6, metal: 0 };
export const METAL: Surface = { rough: 0.42, metal: 0.55 };
export const GLASS: Surface = { rough: 0.16, metal: 0.25 };

const NO_EMISSION = new Color(0, 0, 0);

export interface PartOptions {
  surface?: Surface;
  emission?: Color | null;
  /** Keep the geometry's own (smooth) normals instead of flat facets. */
  smooth?: boolean;
}

export class Kit {
  private readonly parts: BufferGeometry[] = [];
  private readonly stack: Matrix4[] = [new Matrix4()];

  get count() {
    return this.parts.length;
  }

  private get top(): Matrix4 {
    return this.stack[this.stack.length - 1];
  }

  /** Runs `draw` with an extra transform (translation, then rotation about Y). */
  at(x: number, y: number, z: number, ry: number, draw: () => void, rx = 0, rz = 0) {
    const m = new Matrix4().makeTranslation(x, y, z);
    if (ry) m.multiply(new Matrix4().makeRotationY(ry));
    if (rx) m.multiply(new Matrix4().makeRotationX(rx));
    if (rz) m.multiply(new Matrix4().makeRotationZ(rz));
    this.stack.push(this.top.clone().multiply(m));
    try {
      draw();
    } finally {
      this.stack.pop();
    }
  }

  /** Adds a geometry (consumed: the kit disposes it). */
  add(source: BufferGeometry, color: Color, options: PartOptions = {}) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    for (const name of Object.keys(geometry.attributes))
      if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
    geometry.applyMatrix4(this.top);
    if (!options.smooth || !geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const n = geometry.getAttribute('position').count;
    const surface = options.surface ?? MATTE;
    const emission = options.emission ?? NO_EMISSION;
    const colors = new Float32Array(n * 3);
    const emissions = new Float32Array(n * 3);
    const surfaces = new Float32Array(n * 4);
    const [rate, phase] = surface.blink ?? [0, 0];
    for (let i = 0; i < n; i++) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      emissions[i * 3] = emission.r;
      emissions[i * 3 + 1] = emission.g;
      emissions[i * 3 + 2] = emission.b;
      surfaces[i * 4] = surface.rough;
      surfaces[i * 4 + 1] = surface.metal;
      surfaces[i * 4 + 2] = rate;
      surfaces[i * 4 + 3] = phase;
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.setAttribute('emission', new Float32BufferAttribute(emissions, 3));
    geometry.setAttribute('surface', new Float32BufferAttribute(surfaces, 4));
    this.parts.push(geometry);
  }

  /** Axis-aligned box centred at (x, y, z). */
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: Color,
    o?: PartOptions,
  ) {
    if (w <= 0 || h <= 0 || d <= 0) return;
    this.add(new BoxGeometry(w, h, d).translate(x, y, z), color, o);
  }

  /** Box standing on y0 (bottom face at y0), centred on x and z. */
  slab(
    w: number,
    h: number,
    d: number,
    x: number,
    y0: number,
    z: number,
    color: Color,
    o?: PartOptions,
  ) {
    this.box(w, h, d, x, y0 + h / 2, z, color, o);
  }

  /** Box with every edge chamfered by `b`, standing on y0. */
  chamfer(
    w: number,
    h: number,
    d: number,
    x: number,
    y0: number,
    z: number,
    b: number,
    color: Color,
    o?: PartOptions,
  ) {
    const bb = Math.min(b, w / 2.2, h / 2.2, d / 2.2);
    if (bb <= 0.005) return this.slab(w, h, d, x, y0, z, color, o);
    const shape = new Shape();
    const hw = w / 2 - bb;
    const hh = h / 2 - bb;
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();
    const g = new ExtrudeGeometry(shape, {
      depth: d - 2 * bb,
      bevelEnabled: true,
      bevelThickness: bb,
      bevelSize: bb,
      bevelSegments: 1,
      curveSegments: 1,
    });
    g.translate(x, y0 + h / 2, z - d / 2 + bb);
    this.add(g, color, o);
  }

  /**
   * Gable prism: a triangular section `w` wide (along x) and `h` tall, run
   * `len` along z, base at y0. Rotate with `at` for a ridge along x.
   */
  gable(
    w: number,
    h: number,
    len: number,
    x: number,
    y0: number,
    z: number,
    color: Color,
    o?: PartOptions,
  ) {
    const hw = w / 2;
    const hl = len / 2;
    const p = [
      [-hw, 0, hl],
      [hw, 0, hl],
      [0, h, hl],
      [hw, 0, -hl],
      [-hw, 0, -hl],
      [0, h, -hl],
    ];
    const tri = (a: number, b: number, c: number) => [...p[a], ...p[b], ...p[c]];
    const positions = [
      ...tri(0, 1, 2), // front gable
      ...tri(3, 4, 5), // back gable
      ...tri(1, 3, 5),
      ...tri(1, 5, 2), // right slope
      ...tri(4, 0, 2),
      ...tri(4, 2, 5), // left slope
      ...tri(0, 4, 3),
      ...tri(0, 3, 1), // floor
    ];
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(positions, 3));
    g.translate(x, y0, z);
    this.add(g, color, o);
  }

  /**
   * A prism: the polygon `points` (x, y pairs, counter-clockwise) in the
   * xy-plane, extruded `len` along z and centred on z. Base offset (x, y0, z).
   */
  prism(
    points: [number, number][],
    len: number,
    x: number,
    y0: number,
    z: number,
    color: Color,
    o?: PartOptions,
  ) {
    const shape = new Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (const [px, py] of points.slice(1)) shape.lineTo(px, py);
    shape.closePath();
    const g = new ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, curveSegments: 1 });
    g.translate(x, y0, z - len / 2);
    this.add(g, color, o);
  }

  /** Hip roof over a w x d rectangle (ridge along the longer side), base at y0. */
  hip(
    w: number,
    d: number,
    h: number,
    x: number,
    y0: number,
    z: number,
    color: Color,
    o?: PartOptions,
  ) {
    const hw = w / 2;
    const hd = d / 2;
    const alongX = w >= d;
    const r = alongX ? Math.max(0, hw - hd) : Math.max(0, hd - hw);
    const a: [number, number, number] = alongX ? [-r, h, 0] : [0, h, -r];
    const b: [number, number, number] = alongX ? [r, h, 0] : [0, h, r];
    const c = {
      fl: [-hw, 0, hd],
      fr: [hw, 0, hd],
      br: [hw, 0, -hd],
      bl: [-hw, 0, -hd],
    };
    const t = (...v: number[][]) => v.flat();
    const positions = alongX
      ? t(
          c.fl,
          c.fr,
          b,
          c.fl,
          b,
          a,
          c.br,
          c.bl,
          a,
          c.br,
          a,
          b,
          c.fr,
          c.br,
          b,
          c.bl,
          c.fl,
          a,
          c.fl,
          c.bl,
          c.br,
          c.fl,
          c.br,
          c.fr,
        )
      : t(
          c.fr,
          c.br,
          a,
          c.fr,
          a,
          b,
          c.bl,
          c.fl,
          b,
          c.bl,
          b,
          a,
          c.fl,
          c.fr,
          b,
          c.br,
          c.bl,
          a,
          c.fl,
          c.bl,
          c.br,
          c.fl,
          c.br,
          c.fr,
        );
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(positions, 3));
    g.translate(x, y0, z);
    this.add(g, color, o);
  }

  /** Cylinder (or frustum) standing on y0. */
  cylinder(
    rTop: number,
    rBottom: number,
    h: number,
    x: number,
    y0: number,
    z: number,
    color: Color,
    segments = 8,
    o?: PartOptions,
  ) {
    this.add(
      new CylinderGeometry(rTop, rBottom, h, segments, 1).translate(x, y0 + h / 2, z),
      color,
      o,
    );
  }

  /** Horizontal cylinder along x (pipes, rollers), centred at (x, y, z). */
  pipeX(
    r: number,
    len: number,
    x: number,
    y: number,
    z: number,
    color: Color,
    segments = 6,
    o?: PartOptions,
  ) {
    this.add(
      new CylinderGeometry(r, r, len, segments, 1).rotateZ(Math.PI / 2).translate(x, y, z),
      color,
      o,
    );
  }

  /** Horizontal cylinder along z, centred at (x, y, z). */
  pipeZ(
    r: number,
    len: number,
    x: number,
    y: number,
    z: number,
    color: Color,
    segments = 6,
    o?: PartOptions,
  ) {
    this.add(
      new CylinderGeometry(r, r, len, segments, 1).rotateX(Math.PI / 2).translate(x, y, z),
      color,
      o,
    );
  }

  cone(
    r: number,
    h: number,
    x: number,
    y0: number,
    z: number,
    color: Color,
    segments = 8,
    o?: PartOptions,
  ) {
    this.add(new ConeGeometry(r, h, segments, 1).translate(x, y0 + h / 2, z), color, o);
  }

  /** Upper hemisphere (domes), base at y0. */
  dome(r: number, x: number, y0: number, z: number, color: Color, segments = 12, o?: PartOptions) {
    const g = new SphereGeometry(
      r,
      segments,
      Math.max(3, segments / 3),
      0,
      Math.PI * 2,
      0,
      Math.PI / 2,
    );
    this.add(g.translate(x, y0, z), color, { smooth: true, ...o });
  }

  /** Low-poly blob (foliage, shrubs), squashed by `sy`. */
  blob(r: number, x: number, y: number, z: number, color: Color, sy = 1, o?: PartOptions) {
    const g = new IcosahedronGeometry(r, 0).scale(1, sy, 1).translate(x, y, z);
    this.add(g, color, o);
  }

  sphere(r: number, x: number, y: number, z: number, color: Color, o?: PartOptions) {
    this.add(new SphereGeometry(r, 8, 6).translate(x, y, z), color, o);
  }

  /** A rod between two points (chains, graph edges, braces). */
  rod(a: Vector3, b: Vector3, r: number, color: Color, o?: PartOptions) {
    const len = a.distanceTo(b);
    if (len < 1e-4) return;
    const g = new CylinderGeometry(r, r, len, 5, 1);
    const dir = b.clone().sub(a).normalize();
    const m = new Matrix4().lookAt(
      new Vector3(),
      dir,
      Math.abs(dir.y) > 0.99 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0),
    );
    g.rotateX(Math.PI / 2)
      .applyMatrix4(m)
      .translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.add(g, color, o);
  }

  /** Merges every part into one geometry; the kit is empty afterwards. Null when nothing was added. */
  build(): BufferGeometry | null {
    if (!this.parts.length) return null;
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    if (!merged) return null;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }
}
