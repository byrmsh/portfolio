import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ARCHETYPES,
  FRONT_REACH_M,
  buildBuilding,
  disposeBuildingCache,
  type BuildingSpec,
} from './index';

// Every archetype builds without a DOM (signs fall back to plain colour), stays
// inside its footprint plus the street furniture reach, and is deterministic.
const SIZES = [
  { width: 6, depth: 5 },
  { width: 3, depth: 3 },
  { width: 12, depth: 9 },
  { width: 40, depth: 12 },
];

function fingerprint(spec: BuildingSpec, mode: 'day' | 'dusk') {
  const built = buildBuilding(spec, { mode, accent: '#10b981' });
  let vertices = 0;
  let meshes = 0;
  built.object.traverse((o) => {
    if (o instanceof Mesh) {
      meshes++;
      vertices += o.geometry.getAttribute('position').count;
    }
  });
  const box = new Box3().setFromObject(built.object);
  return { built, vertices, meshes, box };
}

describe('buildBuilding', () => {
  for (const archetype of ARCHETYPES) {
    it(`builds ${archetype} at every size`, () => {
      for (const size of SIZES) {
        const spec: BuildingSpec = {
          archetype,
          ...size,
          name: 'A Fairly Long Building Name',
          signs: ['One', 'Two', 'Three', 'Four', 'Five'],
          seed: 7,
        };
        const a = fingerprint(spec, 'day');
        const b = fingerprint(spec, 'day');
        const dusk = fingerprint(spec, 'dusk');
        expect(a.vertices).toBeGreaterThan(0);
        expect(a.vertices).toBe(b.vertices);
        expect(dusk.vertices).toBe(a.vertices);
        expect(a.built.height).toBeGreaterThan(0.5);
        // Body + signs + a few moving parts at most.
        expect(a.meshes).toBeLessThanOrEqual(5);
        const slack = 0.03;
        expect(a.box.min.x).toBeGreaterThanOrEqual(-size.width / 2 - slack);
        expect(a.box.max.x).toBeLessThanOrEqual(size.width / 2 + slack);
        expect(a.box.min.z).toBeGreaterThanOrEqual(-size.depth / 2 - slack);
        expect(a.box.max.z).toBeLessThanOrEqual(size.depth / 2 + FRONT_REACH_M + 0.05);
        expect(a.box.min.y).toBeGreaterThanOrEqual(-0.05);
        a.built.tick?.(1.5);
        for (const x of [a, b, dusk]) x.built.dispose();
      }
    });
  }
  it('falls back to a shop for an unknown archetype and clamps tiny footprints', () => {
    const built = buildBuilding(
      { archetype: 'nope' as never, width: 1, depth: 0, name: '', seed: 1 },
      { mode: 'day', accent: '' },
    );
    expect(built.height).toBeGreaterThan(0);
    built.dispose();
    disposeBuildingCache();
  });
});
