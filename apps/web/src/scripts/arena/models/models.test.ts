import type { ArenaMap, PlayerView } from '@portfolio/arena-core';
import {
  Box3,
  Color,
  type BufferGeometry,
  type InstancedMesh,
  Matrix4,
  Scene,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { Disposer } from '../../explorer/scene/disposer';
import { animate } from '../avatars';
import { PickupsView } from '../pickups-view';
import { crateGeometry } from './crate';
import { flashBody, grenadeBody, smokeBody } from './bombs';
import { crowbarGeometry } from './crowbar';
import { gaussBody, gaussCore, gaussVane } from './gauss';
import { triangles } from './kit';
import { AID_GREEN, HAIR, hairIndex } from './palette';
import { shotgunBody } from './shotgun';
import { batteryGeometry, batteryGlowGeometry, healthPackGeometry } from './pickups';
import {
  newPosed,
  PART_INSTANCES,
  Part,
  poseResearcher,
  researcherParts,
  restPose,
} from './researcher';

describe('triangle budgets', () => {
  it('keeps the researcher near 700 triangles', () => {
    const body = researcherParts()
      .map(triangles)
      .reduce((sum, t, i) => sum + t * PART_INSTANCES[i], 0);
    expect(body).toBeGreaterThan(500);
    expect(body).toBeLessThanOrEqual(720);
  });

  it('keeps the weapons, crate and pickups small', () => {
    expect(triangles(crowbarGeometry())).toBeLessThanOrEqual(160);
    expect(
      triangles(gaussBody()) + 3 * triangles(gaussVane()) + triangles(gaussCore()),
    ).toBeLessThanOrEqual(320);
    expect(triangles(shotgunBody())).toBeLessThanOrEqual(320);
    expect(triangles(crateGeometry())).toBeLessThanOrEqual(120);
    for (const bomb of [grenadeBody, smokeBody, flashBody])
      expect(triangles(bomb())).toBeLessThanOrEqual(200);
    expect(triangles(healthPackGeometry())).toBeLessThanOrEqual(160);
    expect(triangles(batteryGeometry()) + triangles(batteryGlowGeometry())).toBeLessThanOrEqual(
      140,
    );
  });
});

/** The distinct vertex colours of a geometry, as hex strings. */
function colours(g: BufferGeometry): Set<string> {
  const c = g.getAttribute('color');
  const out = new Set<string>();
  const col = new Color();
  for (let i = 0; i < c.count; i++)
    out.add(col.setRGB(c.getX(i), c.getY(i), c.getZ(i)).getHexString());
  return out;
}

describe('bombs', () => {
  it('are hand-sized, 6 to 13 cm in every direction at most', () => {
    for (const bomb of [grenadeBody, smokeBody, flashBody]) {
      const g = bomb();
      g.computeBoundingBox();
      const size = g.boundingBox!.getSize(new Vector3());
      expect(Math.max(size.x, size.y, size.z)).toBeGreaterThanOrEqual(0.06);
      expect(Math.max(size.x, size.y, size.z)).toBeLessThanOrEqual(0.13);
    }
  });

  it('look different from one another', () => {
    const [g, s, f] = [grenadeBody, smokeBody, flashBody].map((b) =>
      [...colours(b())].sort().join(),
    );
    expect(new Set([g, s, f]).size).toBe(3);
  });
});

describe('health pack', () => {
  it('carries a green plus and nothing red', () => {
    const seen = colours(healthPackGeometry());
    expect(seen.has(new Color(AID_GREEN).getHexString())).toBe(true);
    for (const hex of seen) {
      const c = new Color(`#${hex}`);
      expect(c.r > 0.5 && c.g < 0.3 && c.b < 0.3, `red-ish colour #${hex}`).toBe(false);
    }
  });
});

describe('hairIndex', () => {
  it('is stable and in range', () => {
    expect(hairIndex('octocat')).toBe(hairIndex('octocat'));
    for (const login of ['a', 'byrmsh', 'linus', 'grace', '']) {
      const i = hairIndex(login);
      expect(Number.isInteger(i) && i >= 0 && i < HAIR.length).toBe(true);
    }
  });
});

const view = (over: Partial<PlayerView> = {}): PlayerView => ({
  id: 1,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  duck: 0,
  alive: true,
  protected: false,
  onGround: true,
  weapon: 1,
  charging: false,
  ...over,
});

/** The lowest point of either shin (the boots) once posed. */
function lowestFoot(
  v: PlayerView,
  s: { phase: number; speed: number; air: number; duck: number },
): number {
  const pose = animate(v, { ...s, hold: 0 }, { swingT: null, deadT: null }, restPose());
  const posed = poseResearcher(pose, newPosed());
  const shin = researcherParts()[Part.Shin];
  shin.computeBoundingBox();
  let low = Infinity;
  for (const m of [posed.shinL, posed.shinR]) {
    low = Math.min(low, new Box3().copy(shin.boundingBox!).applyMatrix4(m).min.y);
  }
  return low;
}

describe('animate', () => {
  it('stands with the boots on the ground', () => {
    expect(lowestFoot(view(), { phase: 0, speed: 0, air: 0, duck: 0 })).toBeCloseTo(0, 2);
  });

  it('keeps a boot near the ground through the walk cycle', () => {
    for (let phase = 0; phase < Math.PI * 2; phase += 0.4) {
      expect(lowestFoot(view(), { phase, speed: 5, air: 0, duck: 0 })).toBeLessThan(0.12);
      expect(lowestFoot(view(), { phase, speed: 5, air: 0, duck: 0 })).toBeGreaterThan(-0.12);
    }
  });

  it('keeps the boots planted while crouched', () => {
    const low = lowestFoot(view({ duck: 1 }), { phase: 0, speed: 0, air: 0, duck: 1 });
    expect(low).toBeCloseTo(0, 2);
  });

  it('is pure apart from its output', () => {
    const v = view({ yaw: 1 });
    const a = animate(
      v,
      { phase: 1, speed: 4, air: 0, duck: 0, hold: 0 },
      { swingT: 0.1, deadT: null },
      restPose(),
    );
    const b = animate(
      v,
      { phase: 1, speed: 4, air: 0, duck: 0, hold: 0 },
      { swingT: 0.1, deadT: null },
      restPose(),
    );
    expect(a).toEqual(b);
  });
});

describe('PickupsView', () => {
  const map: ArenaMap = {
    format: 1,
    version: '00000000',
    plan: null,
    bounds: { minX: -10, minY: 0, minZ: -10, maxX: 10, maxY: 10, maxZ: 10 },
    statics: [],
    spawns: [],
    props: [],
    pickups: [
      { id: 0, kind: 'health', x: 0, y: 0.3, z: 0 },
      { id: 1, kind: 'armour', x: 2, y: 0.3, z: 0 },
    ],
  } as unknown as ArenaMap;

  const matrixAt = (scene: Scene) => {
    const meshes = scene.children as InstancedMesh[];
    return meshes.map((mesh) => {
      const m = new Matrix4();
      mesh.getMatrixAt(0, m);
      return m.toArray();
    });
  };

  it('spins and bobs items', () => {
    const scene = new Scene();
    const view = new PickupsView(scene, new Disposer(), map, false);
    view.sync(0b11, 0.3);
    const a = matrixAt(scene);
    view.sync(0b11, 0.9);
    expect(matrixAt(scene)).not.toEqual(a);
  });

  it('holds items still under reduced motion', () => {
    const scene = new Scene();
    const view = new PickupsView(scene, new Disposer(), map, true);
    view.sync(0b11, 0.3);
    const a = matrixAt(scene);
    view.sync(0b11, 0.9);
    expect(matrixAt(scene)).toEqual(a);
    const p = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(a[0]));
    expect(p.y).toBeCloseTo(0.3, 5);
  });

  it('hides taken items and removes its meshes on dispose', () => {
    const scene = new Scene();
    const disposer = new Disposer();
    const view = new PickupsView(scene, disposer, map, true);
    view.sync(0b10, 0);
    const [health] = scene.children as InstancedMesh[];
    expect(health.visible).toBe(false);
    disposer.dispose();
    expect(scene.children.length).toBe(0);
  });
});
