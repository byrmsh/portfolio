// The town's buildings and paved ground (plan R3.1, R3.2): one designed
// building per block, placed with its front on the avenue south of its row,
// a raised paved slab under every city block, and an outskirts ring of plain
// houses and shops beyond the ring roads. Buildings come from the building
// kit (scene/building-kit.ts); this file only places them.

import { ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, Shape, type Object3D } from 'three';
import {
  cityBlocks,
  outskirtLots,
  outskirtsStrip,
  type GroundRect,
} from '../../../lib/explorer/townscape';
import type { CityPlan } from '../../../lib/explorer/types';
import { buildBuilding, type BuildingTheme, type BuiltBuilding } from './building-kit';
import type { Disposer } from './disposer';
import { pavingTexture } from './textures';
import type { Palette } from './theme';

/** Height of the paved slabs (sidewalk kerb height), which buildings stand on (m). */
export const SLAB_H = 0.15;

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

export class CityMesh {
  readonly group = new Group();
  /** Building roots by building id, for picking (userData.buildingId). */
  private readonly roots: Object3D[] = [];
  private readonly ticks: { x: number; z: number; tick: (t: number) => void }[] = [];

  constructor(
    plan: CityPlan,
    palette: Palette,
    theme: BuildingTheme,
    disposer: Disposer,
    anisotropy: number,
  ) {
    const place = (built: BuiltBuilding, x: number, z: number, rotation: number) => {
      built.object.position.set(x, SLAB_H, z);
      built.object.rotation.y = rotation;
      this.group.add(built.object);
      disposer.add(() => built.dispose());
      if (built.tick) this.ticks.push({ x, z, tick: built.tick.bind(built) });
    };

    for (const b of plan.buildings) {
      const width = b.x1 - b.x0;
      const built = buildBuilding({ ...b.design, width, depth: b.depth }, theme);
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
        theme,
      );
      place(built, lot.x, lot.z, lot.rotation);
    }

    const slabs = [...cityBlocks(plan), ...outskirtsStrip(plan)].map((r) => roundedRect(r, 0.6));
    const geometry = disposer.track(
      new ExtrudeGeometry(slabs, {
        depth: SLAB_H - 0.03,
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
    const ground = new Mesh(
      geometry,
      disposer.track(new MeshStandardMaterial({ map: paving, roughness: 0.95 })),
    );
    ground.receiveShadow = true;
    this.group.add(ground);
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
   * Advances the animations of buildings within ANIMATE_M of (x, z), or of all
   * of them with `all`; t is seconds since the session started. True when any
   * ran, so the render loop keeps drawing.
   */
  tick(t: number, x: number, z: number, all = false): boolean {
    let ran = false;
    for (const b of this.ticks) {
      if (!all && Math.hypot(b.x - x, b.z - z) > ANIMATE_M) continue;
      b.tick(t);
      ran = true;
    }
    return ran;
  }
}

/** The building a picked object belongs to, if any. */
export function buildingIdOf(object: Object3D | null): number | null {
  for (let o = object; o; o = o.parent) {
    const id: unknown = o.userData.buildingId;
    if (typeof id === 'number') return id;
  }
  return null;
}
