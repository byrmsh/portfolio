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

/**
 * A collision box in the kit's root frame (the building's local frame), for
 * the arena's colliders: what a player walking up to the building bumps
 * into. `sky` marks a main mass, which the map raises to its building ceiling
 * so nobody stands on a roof.
 */
export interface Solid {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  sky: boolean;
}

/** Corners of a w x h x d box standing on y0, centred on x and z. */
const corners = (w: number, h: number, d: number, x: number, y0: number, z: number) =>
  [0, 1, 2, 3, 4, 5, 6, 7].map(
    (i) =>
      new Vector3(x + (i & 1 ? w / 2 : -w / 2), y0 + (i & 2 ? h : 0), z + (i & 4 ? d / 2 : -d / 2)),
  );

export interface PartOptions {
  surface?: Surface;
  emission?: Color | null;
  /** Keep the geometry's own (smooth) normals instead of flat facets. */
  smooth?: boolean;
}

/** One part, unindexed and in the kit's frame, waiting for build(). */
interface Part {
  position: Float32Array;
  normal: Float32Array;
  /** Albedo, emission (r, g, b each), roughness, metalness, blink rate and phase, as added. */
  paint: number[];
}

export class Kit {
  private readonly parts: Part[] = [];
  private readonly stack: Matrix4[] = [new Matrix4()];
  /** Collision boxes recorded by solid() and solidCylinder(), in the root frame; build() leaves them. */
  readonly solids: Solid[] = [];

  get count() {
    return this.parts.length;
  }

  /**
   * Records a collision box w x h x d standing on y0, centred on x and z, in
   * the current frame (its axis-aligned bounds when the frame is rotated). It
   * draws nothing: call it beside the parts it stands for, with their numbers.
   */
  solid(w: number, h: number, d: number, x: number, y0: number, z: number, sky = false) {
    if (w <= 0 || h <= 0 || d <= 0) return;
    const s: Solid = {
      minX: Infinity,
      minY: Infinity,
      minZ: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
      maxZ: -Infinity,
      sky,
    };
    for (const c of corners(w, h, d, x, y0, z)) {
      c.applyMatrix4(this.top);
      s.minX = Math.min(s.minX, c.x);
      s.minY = Math.min(s.minY, c.y);
      s.minZ = Math.min(s.minZ, c.z);
      s.maxX = Math.max(s.maxX, c.x);
      s.maxY = Math.max(s.maxY, c.y);
      s.maxZ = Math.max(s.maxZ, c.z);
    }
    this.solids.push(s);
  }

  /**
   * A vertical cylinder of radius r standing on y0 as collision boxes: one
   * square for a thin one, else three boxes inscribed in the circle (a cross
   * and a square), which leave at most 8% of r uncovered at its rim.
   */
  solidCylinder(r: number, h: number, x: number, y0: number, z: number, sky = false) {
    if (r < 0.5) return this.solid(2 * r, h, 2 * r, x, y0, z, sky);
    const a = r * Math.cos(Math.PI / 8);
    const b = r * Math.sin(Math.PI / 8);
    const c = r * Math.SQRT1_2;
    this.solid(2 * a, h, 2 * b, x, y0, z, sky);
    this.solid(2 * b, h, 2 * a, x, y0, z, sky);
    this.solid(2 * c, h, 2 * c, x, y0, z, sky);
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
    const smooth = !!options.smooth && !!source.getAttribute('normal');
    const { position, normal } = smooth
      ? smoothPart(source, this.top)
      : flatPart(source.getAttribute('position').array, source.index?.array ?? null, this.top);
    source.dispose();
    this.push(position, normal, color, options);
  }

  private push(position: Float32Array, normal: Float32Array, color: Color, options: PartOptions) {
    const e = options.emission ?? NO_EMISSION;
    const s = options.surface ?? MATTE;
    const [rate, phase] = s.blink ?? [0, 0];
    this.parts.push({
      position,
      normal,
      paint: [color.r, color.g, color.b, e.r, e.g, e.b, s.rough, s.metal, rate, phase],
    });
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
    if (o?.smooth) return this.add(new BoxGeometry(w, h, d).translate(x, y, z), color, o);
    const { position, normal } = flatPart(boxPositions(w, h, d, x, y, z), BOX_INDEX, this.top);
    this.push(position, normal, color, o ?? {});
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
    let n = 0;
    for (const p of this.parts) n += p.position.length / 3;
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const emissions = new Float32Array(n * 3);
    const surfaces = new Float32Array(n * 4);
    let v = 0;
    for (const p of this.parts) {
      const count = p.position.length / 3;
      positions.set(p.position, v * 3);
      normals.set(p.normal, v * 3);
      const [r, g, b, er, eg, eb, rough, metal, rate, phase] = p.paint;
      for (let i = v; i < v + count; i++) {
        colors[i * 3] = r;
        colors[i * 3 + 1] = g;
        colors[i * 3 + 2] = b;
        emissions[i * 3] = er;
        emissions[i * 3 + 1] = eg;
        emissions[i * 3 + 2] = eb;
        surfaces[i * 4] = rough;
        surfaces[i * 4 + 1] = metal;
        surfaces[i * 4 + 2] = rate;
        surfaces[i * 4 + 3] = phase;
      }
      v += count;
    }
    this.parts.length = 0;
    const merged = new BufferGeometry();
    merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
    merged.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    merged.setAttribute('color', new Float32BufferAttribute(colors, 3));
    merged.setAttribute('emission', new Float32BufferAttribute(emissions, 3));
    merged.setAttribute('surface', new Float32BufferAttribute(surfaces, 4));
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }
}

/**
 * A part's triangles, unindexed and moved by `m`, with flat normals: what
 * toNonIndexed(), applyMatrix4() and computeVertexNormals() give, with the
 * same arithmetic, straight on the arrays (the kit's hot path: a town models
 * thousands of parts).
 */
function flatPart(
  src: ArrayLike<number>,
  index: ArrayLike<number> | null,
  m: Matrix4,
): Pick<Part, 'position' | 'normal'> {
  const n = index ? index.length : src.length / 3;
  const e = m.elements;
  const position = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = (index ? index[i] : i) * 3;
    const x = src[j];
    const y = src[j + 1];
    const z = src[j + 2];
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    position[i * 3] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
    position[i * 3 + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
    position[i * 3 + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
  }
  const normal = new Float32Array(n * 3);
  const p = position;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = i * 3;
    const b = a + 3;
    const c = a + 6;
    // (C - B) x (A - B), as computeVertexNormals.
    const cbx = p[c] - p[b];
    const cby = p[c + 1] - p[b + 1];
    const cbz = p[c + 2] - p[b + 2];
    const abx = p[a] - p[b];
    const aby = p[a + 1] - p[b + 1];
    const abz = p[a + 2] - p[b + 2];
    const nx = cby * abz - cbz * aby;
    const ny = cbz * abx - cbx * abz;
    const nz = cbx * aby - cby * abx;
    for (let k = a; k <= c; k += 3) {
      normal[k] = nx;
      normal[k + 1] = ny;
      normal[k + 2] = nz;
    }
  }
  // normalizeNormals(), from the stored (single precision) values.
  for (let k = 0; k < normal.length; k += 3) {
    const x = normal[k];
    const y = normal[k + 1];
    const z = normal[k + 2];
    const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    normal[k] = x * s;
    normal[k + 1] = y * s;
    normal[k + 2] = z * s;
  }
  return { position, normal };
}

/** BoxGeometry's faces (+x, -x, +y, -y, +z, -z): the axes along u, v and out, the u and v directions. */
const BOX_PLANES = [
  [2, 1, 0, -1, -1],
  [2, 1, 0, 1, -1],
  [0, 2, 1, 1, 1],
  [0, 2, 1, 1, -1],
  [0, 1, 2, 1, -1],
  [0, 1, 2, -1, -1],
] as const;
/** Each face's two triangles, as BoxGeometry indexes its four corners. */
const BOX_INDEX = BOX_PLANES.flatMap((_, f) => [0, 2, 1, 2, 3, 1].map((k) => f * 4 + k));

/**
 * The corners of new BoxGeometry(w, h, d).translate(x, y, z), in its order and
 * with its single precision rounding, without building the geometry.
 */
function boxPositions(w: number, h: number, d: number, x: number, y: number, z: number) {
  const size = [w, h, d];
  const shift = [x, y, z];
  const out = new Float32Array(72);
  const v = [0, 0, 0];
  let k = 0;
  BOX_PLANES.forEach(([u, vv, o, udir, vdir], face) => {
    const pw = size[u];
    const ph = size[vv];
    // The -x, -y and -z faces sit at minus half the size.
    const pd = face % 2 ? -size[o] : size[o];
    for (let iy = 0; iy < 2; iy++) {
      const py = iy * ph - ph / 2;
      for (let ix = 0; ix < 2; ix++) {
        const px = ix * pw - pw / 2;
        v[u] = px * udir;
        v[vv] = py * vdir;
        v[o] = pd / 2;
        for (let a = 0; a < 3; a++) out[k + a] = Math.fround(v[a]) + shift[a];
        k += 3;
      }
    }
  });
  return out;
}

/** A part keeping its own (smooth) normals, through three's own transforms. */
function smoothPart(source: BufferGeometry, m: Matrix4): Pick<Part, 'position' | 'normal'> {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(geometry.attributes))
    if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
  geometry.applyMatrix4(m);
  const out = {
    position: geometry.getAttribute('position').array as Float32Array,
    normal: geometry.getAttribute('normal').array as Float32Array,
  };
  geometry.dispose();
  return out;
}
