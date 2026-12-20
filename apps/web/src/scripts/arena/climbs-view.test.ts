import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import { parseArenaMap } from '@portfolio/arena-core';
import town from '@portfolio/arena-core/map/town.json' with { type: 'json' };
import { arenaClimbs } from '../../lib/arena/climbs';
import type { CityPlan } from '../../lib/explorer/types';
import { Disposer } from '../explorer/scene/disposer';
import { buildClimbs } from './climbs-view';

describe('buildClimbs', () => {
  it('draws one box per collider, every vertex on a collider face', () => {
    const map = parseArenaMap(town);
    const { boxes } = arenaClimbs(map.plan as CityPlan, map.statics);
    const disposer = new Disposer();
    const mesh = buildClimbs(map, { mode: 'day', accent: '#10b981' }, disposer)!;
    const pos = mesh.geometry.getAttribute('position');
    expect(pos.count).toBe(boxes.length * 36);
    for (let i = 0; i < boxes.length; i++) {
      const b = new Box3();
      for (let v = i * 36; v < (i + 1) * 36; v++)
        b.expandByPoint({ x: pos.getX(v), y: pos.getY(v), z: pos.getZ(v) } as never);
      const c = boxes[i];
      expect(b.min.x).toBeCloseTo(c.minX, 4);
      expect(b.min.y).toBeCloseTo(c.minY, 4);
      expect(b.min.z).toBeCloseTo(c.minZ, 4);
      expect(b.max.x).toBeCloseTo(c.maxX, 4);
      expect(b.max.y).toBeCloseTo(c.maxY, 4);
      expect(b.max.z).toBeCloseTo(c.maxZ, 4);
    }
    disposer.dispose();
  });
});
