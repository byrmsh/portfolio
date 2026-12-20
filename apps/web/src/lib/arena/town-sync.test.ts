// The committed arena map must be what the explorer would build today. The
// client draws the town from `plan` with the explorer's CityMesh while the
// server collides against `statics`; if planCity, furnish, gateLayout,
// SLAB_H or the furniture spots change without a rebake, the two drift
// apart. This test recomputes everything from town-blocks.json and fails
// until someone reruns the bake.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson, parseArenaMap } from '@portfolio/arena-core';
import town from '@portfolio/arena-core/map/town.json' with { type: 'json' };
import { planCity } from '../explorer/city';
import type { BlockSpec } from '../explorer/types';
import blocks from './town-blocks.json' with { type: 'json' };
import { ARENA_PAGE, buildArenaMap } from './build-map';

const REBAKE =
  'The arena map is out of date with the explorer. Rebake it from the repo root with ' +
  '`pnpm exec tsx apps/web/scripts/bake-arena-map.ts` and commit packages/arena-core/src/map/town.json.';

/** The committed file holds numbers rounded to 1 mm, so compare in that form. */
const rounded = (value: unknown) => JSON.parse(canonicalJson(value)) as unknown;

describe('town.json', () => {
  const fresh = buildArenaMap(blocks as BlockSpec[]);

  it('is a valid map well under the size budget', () => {
    expect(() => parseArenaMap(town)).not.toThrow();
    const bytes = readFileSync(
      new URL('../../../../../packages/arena-core/src/map/town.json', import.meta.url),
    ).length;
    // Stepped roof boxes (roof-solids.ts) took it past 120 KB; about 30 KB gzipped.
    expect(bytes).toBeLessThan(256 * 1024);
  });

  it('matches the town the explorer plans from town-blocks.json', () => {
    expect(rounded(town.plan), REBAKE).toEqual(
      rounded(planCity(blocks as BlockSpec[], ARENA_PAGE)),
    );
  });

  for (const key of ['bounds', 'statics', 'spawns', 'pickups', 'props', 'version'] as const) {
    it(`has the ${key} a fresh bake gives`, () => {
      expect(rounded(town[key]), REBAKE).toEqual(rounded(fresh[key]));
    });
  }
});
