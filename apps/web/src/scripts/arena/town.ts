// The arena's town: the street's own CityMesh and environment built from the
// baked map's plan (as Session.buildTown does it, without navigation, the
// minimap or link signs), with the benches and bins movable, plus stand-in
// boxes for players and props until the models land (lane L5).

import { MOVE, PROPS, type ArenaMap, type PlayerView, type PropView } from '@portfolio/arena-core';
import { BoxGeometry, Mesh, MeshStandardMaterial, type Scene } from 'three';
import type { CityPlan } from '../../lib/explorer/types';
import { disposeBuildingCache } from '../explorer/scene/building-kit';
import { CityMesh } from '../explorer/scene/city-mesh';
import type { Disposer } from '../explorer/scene/disposer';
import { buildEnvironment, type Environment } from '../explorer/scene/environment';
import type { Quality } from '../explorer/scene/quality';
import type { Stage } from '../explorer/scene/stage';
import { buildingTheme, readPalette, readThemes } from '../explorer/scene/theme';

export interface ArenaTown {
  city: CityMesh;
  env: Environment;
}

export function buildArenaTown(
  stage: Stage,
  map: ArenaMap,
  disposer: Disposer,
  quality: Quality,
): ArenaTown {
  // Runs last: whatever the town put in the scene goes with it.
  disposer.add(() => {
    stage.scene.clear();
    stage.scene.fog = null;
    stage.scene.background = null;
  });
  const plan = map.plan as CityPlan;
  const palette = readPalette();
  const anisotropy = Math.min(8, stage.maxAnisotropy);
  disposer.add(() => disposeBuildingCache());
  const city = new CityMesh(plan, palette, buildingTheme(palette), disposer, anisotropy);
  stage.scene.add(city.group);
  const env = buildEnvironment({
    scene: stage.scene,
    renderer: stage.renderer,
    plan,
    palette,
    themes: readThemes(),
    quality,
    disposer,
    anisotropy,
    dynamicProps: true,
  });
  stage.renderer.toneMappingExposure = palette.exposure;
  city.tickAll(0);
  return { city, env };
}

const HAIR_COLOURS = [0xd9822b, 0x3d7dd8, 0x4aa36c, 0xb04fc4, 0xd8c13d, 0xd84a4a];

/** Players as hull-sized boxes, coloured by hair; the stand-in for Avatars (lane L5). */
export class PlayerBoxes {
  private readonly geo: BoxGeometry;
  private readonly mats: MeshStandardMaterial[];
  private readonly meshes = new Map<number, Mesh>();

  constructor(
    private readonly scene: Scene,
    disposer: Disposer,
  ) {
    const w = MOVE.hullHalf * 2;
    this.geo = disposer.track(new BoxGeometry(w, MOVE.hullStand, w));
    this.geo.translate(0, MOVE.hullStand / 2, 0);
    this.mats = HAIR_COLOURS.map((color) =>
      disposer.track(new MeshStandardMaterial({ color, roughness: 0.7 })),
    );
  }

  sync(views: readonly PlayerView[], hairOf: (id: number) => number): void {
    const seen = new Set<number>();
    for (const v of views) {
      seen.add(v.id);
      let m = this.meshes.get(v.id);
      if (!m) {
        m = new Mesh(this.geo, this.mats[hairOf(v.id) % this.mats.length]);
        m.castShadow = true;
        this.meshes.set(v.id, m);
        this.scene.add(m);
      }
      const h = MOVE.hullStand - (MOVE.hullStand - MOVE.hullDuck) * v.duck;
      m.position.set(v.x, v.y, v.z);
      m.rotation.set(0, v.yaw, v.alive ? 0 : Math.PI / 2);
      m.scale.set(1, h / MOVE.hullStand, 1);
      m.visible = true;
    }
    for (const [id, m] of this.meshes) {
      if (seen.has(id)) continue;
      this.scene.remove(m);
      this.meshes.delete(id);
    }
  }

  /** World position of each drawn player's head, for name tags. */
  heads(out: Map<number, { x: number; y: number; z: number }>): void {
    out.clear();
    for (const [id, m] of this.meshes)
      out.set(id, {
        x: m.position.x,
        y: m.position.y + MOVE.hullStand * m.scale.y + 0.25,
        z: m.position.z,
      });
  }
}

/** Map props as plain boxes at their latest pose; the stand-in for PropsView (lane L5). */
export class PropBoxes {
  private readonly meshes = new Map<number, Mesh>();

  constructor(scene: Scene, disposer: Disposer, map: ArenaMap) {
    const mat = disposer.track(new MeshStandardMaterial({ color: 0x8a6a46, roughness: 0.8 }));
    for (const p of map.props) {
      const [hx, hy, hz] = PROPS[p.kind].half;
      const geo = disposer.track(new BoxGeometry(hx * 2, hy * 2, hz * 2));
      const m = new Mesh(geo, mat);
      m.castShadow = true;
      m.position.set(p.x, p.y, p.z);
      m.rotation.set(0, p.yaw, 0);
      scene.add(m);
      this.meshes.set(p.id, m);
    }
  }

  sync(props: readonly PropView[]): void {
    for (const p of props) {
      const m = this.meshes.get(p.id);
      if (!m) continue;
      m.position.set(p.x, p.y, p.z);
      m.quaternion.set(p.q[0], p.q[1], p.q[2], p.q[3]);
    }
  }
}
