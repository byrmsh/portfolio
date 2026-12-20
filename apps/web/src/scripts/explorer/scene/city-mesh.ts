// The town's buildings and paved ground (plan R3.1, R3.2): one designed
// building per block, placed with its front on the avenue south of its row,
// a raised paved slab under every city block, and an outskirts ring of plain
// houses and shops beyond the ring roads. Buildings come from the building
// kit (scene/building-kit.ts); this file only places them. On a theme change
// it readies every building's other theme a few at a time (prepareTheme),
// then blends to it (theme).

import {
  BufferAttribute,
  BufferGeometry,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  type Intersection,
  type Object3D,
} from 'three';
import { SLAB_H } from '../../../lib/explorer/constants';
import {
  cityBlocks,
  outskirtLots,
  outskirtsStrip,
  type GroundRect,
} from '../../../lib/explorer/townscape';
import type { CityPlan } from '../../../lib/explorer/types';
import {
  buildBuilding,
  themeBuildings,
  type BuildingTheme,
  type BuiltBuilding,
  type SignFace,
} from './building-kit';
import type { Disposer } from './disposer';
import { pavingTexture } from './textures';
import { retint, type Palette, type Themes } from './theme';

/**
 * The layer of shadow-only meshes: the sun's shadow camera sees it, the
 * street camera and the pickers do not.
 */
export const SHADOW_LAYER = 1;

/** Height of the paved slabs, which buildings stand on (m); lives in lib/explorer/constants.ts. */
export { SLAB_H };

function roundedRect({ x0, z0, x1, z1 }: GroundRect, r: number): Shape {
  // Shape space is (x, -z) so that rotating the extrusion by -90 degrees about X lays it on the ground.
  const s = new Shape();
  const [a, b, c, d] = [x0, -z1, x1, -z0];
  const k = Math.min(r, (c - a) / 2, (d - b) / 2);
  s.moveTo(a + k, b);
  s.lineTo(c - k, b);
  s.quadraticCurveTo(c, b, c, b + k);
  s.lineTo(c, d - k);
  s.quadraticCurveTo(c, d, c - k, d);
  s.lineTo(a + k, d);
  s.quadraticCurveTo(a, d, a, d - k);
  s.lineTo(a, b + k);
  s.quadraticCurveTo(a, b, a + k, b);
  return s;
}

/** Buildings farther than this from the camera keep still (m). */
const ANIMATE_M = 90;
/** Closer than this, a building counts as in view whichever way the camera faces (m). */
const BESIDE_M = 14;
/** Extra angle past the edge of the view in which a footprint centre still counts (rad). */
const VIEW_MARGIN = 0.35;

export class CityMesh {
  readonly group = new Group();
  /** Building roots by building id, for picking (userData.buildingId). */
  private readonly roots: Object3D[] = [];
  private readonly ticks: { x: number; z: number; tick: (t: number) => void }[] = [];
  private readonly built: BuiltBuilding[] = [];
  /** Buildings whose other theme is modelled. */
  private prepared = 0;
  private readonly paving: MeshStandardMaterial;

  constructor(
    plan: CityPlan,
    private readonly palette: Palette,
    private readonly builtTheme: BuildingTheme,
    disposer: Disposer,
    anisotropy: number,
  ) {
    const place = (built: BuiltBuilding, x: number, z: number, rotation: number) => {
      built.object.position.set(x, SLAB_H, z);
      built.object.rotation.y = rotation;
      this.group.add(built.object);
      disposer.add(() => built.dispose());
      this.built.push(built);
      if (built.tick) this.ticks.push({ x, z, tick: built.tick.bind(built) });
    };

    for (const b of plan.buildings) {
      const width = b.x1 - b.x0;
      const built = buildBuilding({ ...b.design, width, depth: b.depth }, builtTheme);
      built.object.userData.buildingId = b.id;
      place(built, (b.x0 + b.x1) / 2, b.zFront - b.depth / 2, 0);
      this.roots.push(built.object);
    }
    for (const lot of outskirtLots(plan)) {
      const built = buildBuilding(
        {
          archetype: lot.archetype,
          width: lot.width,
          depth: lot.depth,
          name: '',
          seed: lot.seed,
          storeys: 1 + (lot.seed % 3),
        },
        builtTheme,
      );
      place(built, lot.x, lot.z, lot.rotation);
    }

    this.group.add(shadowCaster(this.built, disposer));

    const slabs = [...cityBlocks(plan), ...outskirtsStrip(plan)].map((r) => roundedRect(r, 0.6));
    const geometry = disposer.track(
      // The bevel adds its thickness at both ends, so the top lands on SLAB_H.
      new ExtrudeGeometry(slabs, {
        depth: SLAB_H - 0.06,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.03,
        bevelSegments: 1,
        curveSegments: 4,
      }),
    );
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 0.03, 0);
    const paving = disposer.track(pavingTexture(palette.paving, anisotropy));
    paving.repeat.set(1 / 2.4, 1 / 2.4);
    this.paving = disposer.track(new MeshStandardMaterial({ map: paving, roughness: 0.95 }));
    const ground = new Mesh(geometry, this.paving);
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  /**
   * Models the other theme of buildings for about `budgetMs`; true once all
   * are ready (call again on later frames until then).
   */
  prepareTheme(budgetMs: number): boolean {
    const end = performance.now() + budgetMs;
    while (this.prepared < this.built.length) {
      this.built[this.prepared++].prepareTheme();
      if (performance.now() > end) break;
    }
    return this.prepared >= this.built.length;
  }

  /** Shows the town `t` of the way from day (0) to dusk (1); needs prepareTheme() done for any t off the built theme. */
  theme(t: number, themes: Themes) {
    const alt = this.builtTheme.mode === 'dusk' ? 1 - t : t;
    themeBuildings(this.builtTheme.mode, alt);
    // Signs cannot blend: they change over halfway.
    for (const b of this.built) b.showTheme(alt > 0.5);
    retint(this.paving.color, this.palette.paving, themes.day.paving, themes.dusk.paving, t);
  }

  /** Building roots, for picking; hits resolve to a building through userData.buildingId up the parents. */
  get pickables(): Object3D[] {
    return this.roots;
  }

  /** Whether any building has moving parts (tickers, domes, fans, blinking lights). */
  get animated(): boolean {
    return this.ticks.length > 0;
  }

  /**
   * Advances the animations of buildings in view from (x, z) looking along
   * `yaw` with horizontal field of view `hfov`: within ANIMATE_M, and inside
   * the view (with a margin for wide footprints) or right beside the viewer.
   * t is seconds since the session started. True when any ran.
   */
  tick(t: number, x: number, z: number, yaw: number, hfov: number): boolean {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const cosLimit = Math.cos(Math.min(Math.PI, hfov / 2 + VIEW_MARGIN));
    let ran = false;
    for (const b of this.ticks) {
      const dx = b.x - x;
      const dz = b.z - z;
      const d = Math.hypot(dx, dz);
      if (d > ANIMATE_M) continue;
      if (d > BESIDE_M && (dx * fx + dz * fz) / d < cosLimit) continue;
      b.tick(t);
      ran = true;
    }
    return ran;
  }

  /** Poses every animated part at time t (once, under reduced motion). */
  tickAll(t: number) {
    for (const b of this.ticks) b.tick(t);
  }
}

/**
 * One shadow-only mesh for every building's still body, so the shadow map
 * costs one draw call for them rather than one per building (the street
 * camera still draws, and culls, each body on its own). Moving parts keep
 * casting their own shadows.
 */
function shadowCaster(built: BuiltBuilding[], disposer: Disposer): Mesh {
  const parts: { geometry: BufferGeometry; matrix: Matrix4 }[] = [];
  let vertices = 0;
  let indices = 0;
  for (const b of built) {
    b.object.updateMatrixWorld(true);
    b.object.traverse((o) => {
      if (!(o instanceof Mesh) || o.name !== 'body' || !o.castShadow) return;
      o.castShadow = false;
      const g = o.geometry as BufferGeometry;
      parts.push({ geometry: g, matrix: o.matrixWorld });
      const n = g.getAttribute('position').count;
      vertices += n;
      indices += g.index ? g.index.count : n;
    });
  }
  const position = new Float32Array(vertices * 3);
  const index = new Uint32Array(indices);
  let v = 0;
  let i = 0;
  const e = new Float32Array(16);
  for (const { geometry, matrix } of parts) {
    const from = geometry.getAttribute('position');
    matrix.toArray(e);
    for (let k = 0; k < from.count; k++) {
      const x = from.getX(k);
      const y = from.getY(k);
      const z = from.getZ(k);
      const o = (v + k) * 3;
      position[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      position[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      position[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    if (geometry.index) {
      const src = geometry.index.array;
      for (let k = 0; k < src.length; k++) index[i + k] = src[k] + v;
      i += src.length;
    } else {
      for (let k = 0; k < from.count; k++) index[i + k] = v + k;
      i += from.count;
    }
    v += from.count;
  }
  const geometry = disposer.track(new BufferGeometry());
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  const material = disposer.track(new MeshBasicMaterial());
  const mesh = new Mesh(geometry, material);
  mesh.name = 'shadow-caster';
  mesh.castShadow = true;
  mesh.layers.set(SHADOW_LAYER);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** The building a picked object belongs to, if any. */
export function buildingIdOf(object: Object3D | null): number | null {
  for (let o = object; o; o = o.parent) {
    const id: unknown = o.userData.buildingId;
    if (typeof id === 'number') return id;
  }
  return null;
}

/** A sign that links to a page, as picked: where it leads and its face, for an outline. */
export interface SignLink {
  href: string;
  label: string;
  face: SignFace;
  /** The sign mesh the face belongs to (its matrixWorld places the face). */
  mesh: Object3D;
}

/** The link sign a ray hit, if the hit is on one. */
export function signLinkOf(hit: Intersection): SignLink | null {
  const faces = hit.object.userData.signFaces as SignFace[] | undefined;
  if (!faces || hit.faceIndex == null) return null;
  const face = faces[Math.floor(hit.faceIndex / 2)];
  return face?.link ? { href: face.link, label: face.text, face, mesh: hit.object } : null;
}
