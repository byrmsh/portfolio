// Buildings, their content panels and sidewalks, and the pop-up-book
// animation between the flat page and the street (plan R2.5).
//
// Each building is a merged, vertex-coloured shell (plinth, walls, cornice,
// panel frame and sill) plus a content panel that carries the block's raster.
// At u = 0 the panel lies flat on the ground exactly where the block is on
// the page and the shell is flattened; as u grows the panel slides to its
// street position and hinges up from its bottom edge onto the front wall
// while the shell rises behind it.

import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CORNICE_M, PLINTH_M, SIDEWALK_M } from '../../../lib/explorer/constants';
import {
  pageToWorld,
  tileDelay,
  tileState,
  timeline,
  type PageMap,
} from '../../../lib/explorer/transition';
import {
  blockPageRect,
  type BlockSpec,
  type Building,
  type CityPlan,
} from '../../../lib/explorer/types';
import type { Disposer } from './disposer';
import { pavingTexture } from './textures';
import type { Palette } from './theme';

const FLAT_Y = 0.03;
const PANEL_GAP = 0.018;
const FRAME_T = 0.07;
const FRAME_DEPTH = 0.06;
const SLAB_H = 0.15;

export interface BuildingView {
  building: Building;
  block: BlockSpec;
  body: Mesh;
  pivot: Group;
  panel: Mesh<PlaneGeometry, MeshBasicMaterial>;
  delay: number;
}

function colored(geometry: BufferGeometry, color: Color): BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) data.set([color.r, color.g, color.b], i * 3);
  geometry.setAttribute('color', new Float32BufferAttribute(data, 3));
  return geometry;
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: Color,
): BufferGeometry {
  return colored(new BoxGeometry(w, h, d).translate(x, y, z), color);
}

/** The shell in building-local space: front wall at z = 0, floor at y = 0, centred on x. */
function shellGeometry(b: Building, wall: Color, frame: Color, roof: Color): BufferGeometry {
  const w = b.x1 - b.x0;
  const d = b.depth;
  const wallH = b.height - PLINTH_M - CORNICE_M;
  const fw = b.facade.w;
  const fh = b.facade.h;
  const plinth = wall.clone().multiplyScalar(0.8);
  const ledge = wall.clone().multiplyScalar(0.9);
  const top = PLINTH_M + fh;
  const parts = [
    box(w, PLINTH_M, d, 0, PLINTH_M / 2, -d / 2, plinth),
    box(w, wallH, d, 0, PLINTH_M + wallH / 2, -d / 2, wall),
    box(w + 0.24, CORNICE_M, d + 0.24, 0, b.height - CORNICE_M / 2, -d / 2, roof),
    // Panel frame: jambs, lintel and a sill ledge that catches a little light.
    box(FRAME_T, fh, FRAME_DEPTH, -fw / 2 - FRAME_T / 2, PLINTH_M + fh / 2, FRAME_DEPTH / 2, frame),
    box(FRAME_T, fh, FRAME_DEPTH, fw / 2 + FRAME_T / 2, PLINTH_M + fh / 2, FRAME_DEPTH / 2, frame),
    box(fw + 2 * FRAME_T, FRAME_T, FRAME_DEPTH, 0, top + FRAME_T / 2, FRAME_DEPTH / 2, frame),
    box(fw + 2 * FRAME_T + 0.08, 0.08, 0.16, 0, PLINTH_M - 0.04, 0.08, frame),
    // A string course between the panel and the storey above.
    box(w, 0.12, 0.1, 0, top + 0.32, 0.05, ledge),
  ];
  for (const window of upperWindows(b)) {
    if (window.side === 0)
      parts.push(box(WIN_W + 0.16, 0.06, 0.12, window.x, window.y - WIN_H / 2 - 0.03, 0.06, ledge));
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged!;
}

const WIN_W = 0.95;
const WIN_H = 1.25;
const WIN_PITCH = 1.9;

/** Windows of the storey above the panel: a front row, and side rows seen from the lanes. */
function upperWindows(b: Building): { x: number; y: number; z: number; side: -1 | 0 | 1 }[] {
  const w = b.x1 - b.x0;
  const top = PLINTH_M + b.facade.h;
  const y = top + 0.55 + (b.height - CORNICE_M - top - 0.55) / 2;
  const out: { x: number; y: number; z: number; side: -1 | 0 | 1 }[] = [];
  const count = Math.max(1, Math.floor((w - 0.8) / WIN_PITCH));
  for (let i = 0; i < count; i++)
    out.push({ x: (i - (count - 1) / 2) * WIN_PITCH, y, z: 0.005, side: 0 });
  const sideCount = Math.max(0, Math.floor((b.depth - 1) / WIN_PITCH));
  for (let i = 0; i < sideCount; i++) {
    const z = -b.depth / 2 + (i - (sideCount - 1) / 2) * WIN_PITCH;
    for (const side of [-1, 1] as const) out.push({ x: side * (w / 2 + 0.005), y, z, side });
  }
  return out;
}

/**
 * Window panes, separate from the shell so they can glow: lit by the sun in
 * daylight, self-lit (most of them, warm) at night.
 */
function windowGeometry(b: Building, palette: Palette): BufferGeometry {
  const random = seeded(b.id * 7919 + 13);
  const glass = new Color(palette.glass);
  const dark = new Color(palette.glassDark);
  const parts = upperWindows(b).map((w) => {
    const color =
      palette.night && random() < 0.28
        ? dark
        : glass.clone().multiplyScalar(palette.night ? 0.8 + random() * 0.25 : 1);
    return w.side === 0
      ? box(WIN_W, WIN_H, 0.04, w.x, w.y, w.z, color)
      : box(0.04, WIN_H, WIN_W, w.x, w.y, w.z, color);
  });
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged!;
}

function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

/** A CSS colour as an opaque three.js colour, compositing translucent ones over the page. */
function solid(css: string, under: string): Color {
  const match = /rgba?\(([^)]+)\)/.exec(css);
  const color = new Color();
  if (!match) return color.setStyle(css, SRGBColorSpace);
  const [r, g, b, a = 1] = match[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  color.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
  return a >= 1 ? color : new Color().setStyle(under, SRGBColorSpace).lerp(color, a);
}

function roundedRect(x0: number, z0: number, x1: number, z1: number, r: number): Shape {
  // Shape space is (x, -z) so that rotating the extrusion by -90 degrees about X lays it on the ground.
  const s = new Shape();
  const [a, b, c, d] = [x0, -z1, x1, -z0];
  s.moveTo(a + r, b);
  s.lineTo(c - r, b);
  s.quadraticCurveTo(c, b, c, b + r);
  s.lineTo(c, d - r);
  s.quadraticCurveTo(c, d, c - r, d);
  s.lineTo(a + r, d);
  s.quadraticCurveTo(a, d, a, d - r);
  s.lineTo(a, b + r);
  s.quadraticCurveTo(a, b, a + r, b);
  return s;
}

export class CityMesh {
  readonly group = new Group();
  readonly views: BuildingView[] = [];
  private readonly slabs: Mesh;
  private readonly pagePlane: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private scrollY = 0;

  constructor(
    plan: CityPlan,
    private readonly map: PageMap,
    palette: Palette,
    private readonly disposer: Disposer,
    private readonly anisotropy: number,
    dropBuildingId: number,
  ) {
    const blocks = new Map(plan.blocks.map((b) => [b.id, b]));
    const shellMaterial = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
    );
    const windowMaterial = disposer.track(
      palette.night
        ? new MeshBasicMaterial({ vertexColors: true })
        : new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.2 }),
    );
    const frame = new Color(palette.frame);
    const roof = new Color(palette.roof);
    const drop = plan.buildings[dropBuildingId];
    const dropCentre = { x: (drop.x0 + drop.x1) / 2, z: drop.zFront };

    for (const building of plan.buildings) {
      const block = blocks.get(building.blockId)!;
      // A muted architectural tone, nudged towards the block's own colour.
      const wall = new Color(palette.walls[building.id % palette.walls.length]);
      if (block.bg) wall.lerp(solid(block.bg, palette.pageBg), 0.25);
      const body = new Mesh(
        disposer.track(shellGeometry(building, wall, frame, roof)),
        shellMaterial,
      );
      const panes = new Mesh(disposer.track(windowGeometry(building, palette)), windowMaterial);
      panes.castShadow = false;
      panes.receiveShadow = !palette.night;
      body.add(panes);
      body.position.set((building.x0 + building.x1) / 2, 0, building.zFront);
      body.castShadow = true;
      body.receiveShadow = true;
      body.userData.buildingId = building.id;

      const geometry = disposer.track(new PlaneGeometry(building.facade.w, building.facade.h));
      geometry.translate(0, building.facade.h / 2, 0);
      const fill = solid(block.bg ?? palette.pageBg, palette.pageBg);
      const material = disposer.track(
        new MeshBasicMaterial({
          color: fill,
          toneMapped: false,
          transparent: true,
          side: DoubleSide,
        }),
      );
      const panel = new Mesh(geometry, material);
      panel.renderOrder = 2;
      panel.userData.buildingId = building.id;
      const pivot = new Group();
      pivot.add(panel);

      const cx = (building.x0 + building.x1) / 2;
      const delay = tileDelay(Math.hypot(cx - dropCentre.x, building.zFront - dropCentre.z));
      this.views.push({ building, block, body, pivot, panel, delay });
      this.group.add(body, pivot);
    }

    const slabShapes = plan.buildings.map((b) =>
      roundedRect(
        b.x0 - SIDEWALK_M,
        b.zFront - b.depth - SIDEWALK_M,
        b.x1 + SIDEWALK_M,
        b.zFront + SIDEWALK_M,
        0.6,
      ),
    );
    const slabGeometry = disposer.track(
      new ExtrudeGeometry(slabShapes, {
        depth: SLAB_H - 0.03,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.03,
        bevelSegments: 1,
        curveSegments: 4,
      }),
    );
    slabGeometry.rotateX(-Math.PI / 2);
    slabGeometry.translate(0, 0.03, 0);
    const paving = disposer.track(pavingTexture(palette.paving, anisotropy));
    paving.repeat.set(1 / 2.4, 1 / 2.4);
    this.slabs = new Mesh(
      slabGeometry,
      disposer.track(new MeshStandardMaterial({ map: paving, roughness: 0.95 })),
    );
    this.slabs.receiveShadow = true;
    this.group.add(this.slabs);

    // The page itself: its background colour under the flat tiles, fading as the street appears.
    const pageGeometry = disposer.track(new PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2));
    this.pagePlane = new Mesh(
      pageGeometry,
      disposer.track(
        new MeshBasicMaterial({
          color: solid(palette.pageBg, '#ffffff'),
          toneMapped: false,
          transparent: true,
          depthWrite: false,
          fog: false,
        }),
      ),
    );
    this.pagePlane.position.y = 0.02;
    this.pagePlane.renderOrder = 1;
    this.group.add(this.pagePlane);
  }

  /** Scroll position the flat page is shown at; the fixed nav's tile follows it. */
  setPageScroll(scrollY: number) {
    this.scrollY = scrollY;
  }

  /** Swaps a panel's placeholder colour for its raster. */
  setRaster(buildingId: number, canvas: HTMLCanvasElement) {
    const view = this.views.find((v) => v.building.id === buildingId);
    if (!view || this.disposer.isDisposed) {
      canvas.width = canvas.height = 0;
      return;
    }
    const texture: Texture = this.disposer.track(new CanvasTexture(canvas));
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    texture.minFilter = LinearMipmapLinearFilter;
    // Once on the GPU, the canvas pixels are not needed any more.
    texture.onUpdate = () => {
      canvas.width = canvas.height = 0;
    };
    const material = view.panel.material;
    material.map = texture;
    material.color.set(0xffffff);
    material.needsUpdate = true;
  }

  /** Buildings and panels, for picking. */
  get pickables(): Mesh[] {
    return this.views.flatMap((v) => [v.body, v.panel]);
  }

  /** Lays everything out for transition progress u (0 = page, 1 = street). */
  applyTransition(u: number) {
    const t = timeline(u);
    for (const view of this.views) {
      const { building: b, block, body, pivot, delay } = view;
      const s = tileState(u, delay);
      const page = blockPageRect(block);
      const pageY = page.y + (block.fixed ? this.scrollY : 0);
      const flat = pageToWorld(this.map, page.x + page.w / 2, pageY + page.h);
      const cx = (b.x0 + b.x1) / 2;
      const rise = Math.max(1e-4, s.rise);
      pivot.position.set(
        flat.x + (cx - flat.x) * s.slide,
        FLAT_Y + (PLINTH_M - FLAT_Y) * s.rise,
        flat.z + (b.zFront + PANEL_GAP - flat.z) * s.slide,
      );
      pivot.rotation.x = -(Math.PI / 2) * (1 - s.hinge);
      body.scale.y = rise;
      body.visible = s.rise > 0.002;
    }
    this.slabs.scale.y = Math.max(1e-4, t.ground);
    this.slabs.visible = t.ground > 0.002;
    this.pagePlane.material.opacity = t.page;
    this.pagePlane.visible = t.page > 0.002;
  }
}
