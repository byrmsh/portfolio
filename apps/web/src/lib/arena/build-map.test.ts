import { describe, expect, it } from 'vitest';
import { MATCH, PICKUPS, PROPS, canonicalJson, parseArenaMap } from '@portfolio/arena-core';
import { SLAB_H } from '../explorer/constants';
import { furnish } from '../explorer/furniture';
import { planCity } from '../explorer/city';
import { cityBlocks, outskirtLots, outskirtsStrip } from '../explorer/townscape';
import type { BlockSpec, CityPlan } from '../explorer/types';
import {
  buildBuilding,
  buildingSpecOf,
  lotSpecOf,
} from '../../scripts/explorer/scene/building-kit';
import {
  ARENA_PAGE,
  buildArenaMap,
  buildingColliders,
  overlaps,
  pickupBox,
  propBox,
  spawnBox,
} from './build-map';
import { arenaClimbs } from './climbs';

/** A home page in miniature: a fixed nav with links (the gate), a heading, cards in rows and a footer. */
function page(): BlockSpec[] {
  const card = (id: string, x: number, y: number, w: number, h: number): BlockSpec => ({
    id,
    kind: 'content',
    nodeId: id.length * 100 + x + y,
    rect: { x, y, w, h },
    label: id,
  });
  return [
    {
      id: 'nav',
      kind: 'nav',
      nodeId: 0,
      rect: { x: 0, y: 0, w: 1440, h: 57 },
      label: 'site',
      fixed: true,
      features: {
        tag: 'nav',
        hints: 'site-nav',
        headingLevel: 0,
        h2s: [],
        links: ['Projects', 'Blog', 'Playlist', 'Contact'],
        hrefs: ['/projects', '/blog', '/playlist', '/contact'],
        linkCount: 4,
        listItems: 0,
        images: 0,
        code: 0,
        fields: 0,
        graphics: 0,
        textLength: 40,
      },
    },
    {
      id: 'hero',
      kind: 'text',
      nodeId: 1,
      rect: { x: 208, y: 112, w: 1024, h: 108 },
      label: 'Hero',
    },
    card('a', 208, 260, 676, 154),
    card('b', 904, 260, 328, 154),
    card('c', 208, 434, 328, 242),
    card('d', 556, 434, 328, 242),
    card('e', 904, 434, 328, 242),
    card('f', 208, 696, 1024, 188),
    {
      id: 'footer',
      kind: 'footer',
      nodeId: 2,
      rect: { x: 208, y: 940, w: 1024, h: 99 },
      label: 'Footer',
    },
  ];
}

const map = buildArenaMap(page());
const plan = planCity(page(), ARENA_PAGE);
const solids = map.statics.filter((s) => s.maxY > SLAB_H + 1e-6 || s.minY > 0);

describe('buildArenaMap', () => {
  it('passes parseArenaMap and stays deterministic', () => {
    expect(() => parseArenaMap(JSON.parse(canonicalJson(map)))).not.toThrow();
    expect(canonicalJson(buildArenaMap(page()))).toBe(canonicalJson(map));
    expect(map.version).toMatch(/^[0-9a-f]{8}$/);
  });

  it("has each building's and lot's colliders, then one static per slab, furniture base and wall, then the climbs", () => {
    const f = furnish(plan);
    const gates = plan.buildings.filter((b) => b.design.archetype === 'gate');
    expect(gates).toHaveLength(1);
    const perBuilding = plan.buildings.map(
      (b) =>
        buildingColliders(buildingSpecOf(b), (b.x0 + b.x1) / 2, b.zFront - b.depth / 2, 0).length,
    );
    const perLot = outskirtLots(plan).map(
      (l) => buildingColliders(lotSpecOf(l), l.x, l.z, l.rotation).length,
    );
    // Tens of boxes each, not a voxel soup: the recorded walls plus the stepped roof (a dome or a terrace of gables takes the most).
    for (const n of [...perBuilding, ...perLot]) expect(n).toBeGreaterThan(0);
    for (const n of [...perBuilding, ...perLot]) expect(n).toBeLessThanOrEqual(200);
    const expected =
      perBuilding.reduce((a, b) => a + b, 0) +
      perLot.reduce((a, b) => a + b, 0) +
      cityBlocks(plan).length +
      outskirtsStrip(plan).length +
      f.lamps.length +
      f.bollards.length +
      f.trees.length +
      f.woods.length +
      f.conifers.length +
      4 +
      arenaClimbs(plan, map.statics).boxes.length;
    expect(map.statics).toHaveLength(expected);
  });

  it('tops every building at its modelled roof, so a jumper lands on it', () => {
    // The park has no roof: its tree crowns stay open.
    for (const b of plan.buildings.filter((b) => b.design.archetype !== 'park')) {
      const spec = buildingSpecOf(b);
      const built = buildBuilding(spec, { mode: 'day', accent: '#10b981' });
      const height = built.height;
      built.dispose();
      const boxes = buildingColliders(spec, (b.x0 + b.x1) / 2, b.zFront - b.depth / 2, 0);
      const top = Math.max(...boxes.map((s) => s.maxY)) - SLAB_H;
      // No column to the sky, and the roof itself is solid: within a metre of the model's top (a spire tip is too thin for a box).
      expect(top).toBeLessThanOrEqual(height + 0.01);
      expect(top).toBeGreaterThan(height - 1);
    }
  });

  it('leaves the gate open between its piers, under the lintel', () => {
    const g = plan.buildings.find((b) => b.design.archetype === 'gate')!;
    const cx = (g.x0 + g.x1) / 2;
    const cz = g.zFront - g.depth / 2;
    // A walker through the middle of the gate meets nothing below the lintel.
    const walker = {
      minX: cx - 0.4,
      maxX: cx + 0.4,
      minY: SLAB_H,
      maxY: SLAB_H + 1.83,
      minZ: cz - 3,
      maxZ: cz + 3,
    };
    expect(solids.some((s) => overlaps(walker, s))).toBe(false);
    // Nothing low spans the whole footprint (the world-edge walls lie outside it), and a pier stands at each side of the opening.
    const front = {
      minX: g.x0,
      maxX: g.x1,
      minY: SLAB_H,
      maxY: SLAB_H + 2,
      minZ: g.zFront - g.depth,
      maxZ: g.zFront,
    };
    expect(solids.some((s) => overlaps(front, s) && s.minX <= g.x0 && s.maxX >= g.x1)).toBe(false);
    const inside = solids.filter(
      (s) =>
        s.minX >= g.x0 - 1e-6 &&
        s.maxX <= g.x1 + 1e-6 &&
        s.minZ >= g.zFront - g.depth - 1e-6 &&
        s.maxZ <= g.zFront + 1e-6,
    );
    // A pier shaft at each side of the opening.
    const tall = inside.filter((s) => s.minY === SLAB_H && s.maxY > SLAB_H + 2);
    expect(tall.some((s) => s.maxX < cx && s.maxX > cx - 4)).toBe(true);
    expect(tall.some((s) => s.minX > cx && s.minX < cx + 4)).toBe(true);
    // The lintel and what is modelled on it, all over the opening and none lower than 2 m.
    expect(
      inside.filter((s) => s.minY > SLAB_H + 2 && s.minX < cx && s.maxX > cx).length,
    ).toBeGreaterThan(0);
  });

  it('lets a player reach the walls: the strip behind every back wall that the old whole-plot box filled is clear', () => {
    // The models stand inside their plot less a 0.4 m back margin (scene/buildings/index.ts),
    // so a thin probe at body height in the back 0.3 m of every plot met the old collider
    // (the whole plot from the slab to 30 m) and meets nothing now.
    const probes = [
      ...plan.buildings.map((b) => ({
        x: (b.x0 + b.x1) / 2,
        z: b.zFront - b.depth / 2,
        d: b.depth,
        r: 0,
      })),
      ...outskirtLots(plan).map((l) => ({ x: l.x, z: l.z, d: l.depth, r: l.rotation })),
    ];
    for (const p of probes) {
      // Local (0, -d/2 + 0.15) turned by r (three's rotation.y).
      const lz = -p.d / 2 + 0.15;
      const px = p.x + lz * Math.sin(p.r);
      const pz = p.z + lz * Math.cos(p.r);
      const probe = {
        minX: px - 0.1,
        maxX: px + 0.1,
        minY: SLAB_H + 0.6,
        maxY: SLAB_H + 1.6,
        minZ: pz - 0.1,
        maxZ: pz + 0.1,
      };
      const old = {
        minX: p.x - 50,
        maxX: p.x + 50,
        minY: SLAB_H,
        maxY: 30,
        minZ: p.z - p.d / 2,
        maxZ: p.z + p.d / 2,
      };
      if (p.r === 0) expect(overlaps(probe, old)).toBe(true);
      expect(solids.filter((s) => overlaps(probe, s))).toEqual([]);
    }
  });

  it('spawns at least 16 players at least 6 m apart, clear of every static', () => {
    expect(map.spawns.length).toBeGreaterThanOrEqual(MATCH.minSpawns);
    for (const [i, a] of map.spawns.entries()) {
      for (const b of map.spawns.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(MATCH.spawnClear);
      }
      expect(solids.some((s) => overlaps(spawnBox(a), s))).toBe(false);
    }
  });

  it('places 6 health, 6 armour and one power battery, none inside a static or a prop', () => {
    expect(map.pickups.filter((p) => p.kind === 'health')).toHaveLength(6);
    expect(map.pickups.filter((p) => p.kind === 'armour')).toHaveLength(6);
    expect(map.pickups.filter((p) => p.kind === 'power')).toHaveLength(1);
    expect(map.pickups.map((p) => p.id)).toEqual(map.pickups.map((_, i) => i));
    const props = map.props.map(propBox);
    for (const p of map.pickups) {
      expect(solids.some((s) => overlaps(pickupBox(p), s))).toBe(false);
      expect(props.some((s) => overlaps(pickupBox(p), s))).toBe(false);
    }
  });

  it('puts the power battery on the road in the middle of the town', () => {
    const power = map.pickups.find((p) => p.kind === 'power')!;
    expect(power.y).toBeCloseTo(PICKUPS.half);
    const b = (map.plan as CityPlan).bounds;
    const dist = Math.hypot(power.x - (b.minX + b.maxX) / 2, power.z - (b.minZ + b.maxZ) / 2);
    expect(dist).toBeLessThan(12);
  });

  it('puts every prop on the ground, a slab or another prop, overlapping nothing', () => {
    expect(map.props.length).toBeLessThanOrEqual(PROPS.maxDynamic);
    const spotted = map.props.filter((p) => p.spot);
    expect(spotted.length).toBeGreaterThan(0);
    expect(spotted.length).toBeLessThanOrEqual(24);
    for (const p of spotted) expect(p.spot!.layer).toBe(p.kind);
    expect(map.props.filter((p) => p.kind === 'crate').length).toBeGreaterThan(0);
    const boxes = map.props.map(propBox);
    boxes.forEach((b, i) => {
      expect(solids.some((s) => overlaps(b, s))).toBe(false);
      expect(boxes.some((o, j) => j !== i && overlaps(b, o))).toBe(false);
      const below = [
        0,
        SLAB_H,
        ...boxes
          .filter(
            (o, j) =>
              j !== i && o.minX < b.maxX && o.maxX > b.minX && o.minZ < b.maxZ && o.maxZ > b.minZ,
          )
          .map((o) => o.maxY),
      ];
      expect(below.some((y) => Math.abs(y - b.minY) < 1e-9)).toBe(true);
    });
    expect(new Set(map.props.map((p) => p.id)).size).toBe(map.props.length);
  });
});
