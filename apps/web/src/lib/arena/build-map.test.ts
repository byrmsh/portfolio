import { describe, expect, it } from 'vitest';
import { MATCH, PROPS, canonicalJson, parseArenaMap } from '@portfolio/arena-core';
import { SLAB_H } from '../explorer/constants';
import { furnish } from '../explorer/furniture';
import { planCity } from '../explorer/city';
import { cityBlocks, outskirtLots, outskirtsStrip } from '../explorer/townscape';
import type { BlockSpec } from '../explorer/types';
import { ARENA_PAGE, buildArenaMap, overlaps, pickupBox, propBox, spawnBox } from './build-map';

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

  it('has one static per building, slab, furniture base and wall, with the gate split in three', () => {
    const f = furnish(plan);
    const gates = plan.buildings.filter((b) => b.design.archetype === 'gate');
    expect(gates).toHaveLength(1);
    const expected =
      plan.buildings.length -
      gates.length +
      3 * gates.length +
      outskirtLots(plan).length +
      cityBlocks(plan).length +
      outskirtsStrip(plan).length +
      f.lamps.length +
      f.bollards.length +
      f.trees.length +
      f.woods.length +
      f.conifers.length +
      4;
    expect(map.statics).toHaveLength(expected);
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
    expect(inside.filter((s) => s.minY === SLAB_H && s.maxX < cx)).toHaveLength(1);
    expect(inside.filter((s) => s.minY === SLAB_H && s.minX > cx)).toHaveLength(1);
    expect(inside.filter((s) => s.minY > SLAB_H + 2 && s.minX < cx && s.maxX > cx)).toHaveLength(1);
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

  it('places 6 health and 6 armour, none inside a static or a prop', () => {
    expect(map.pickups.filter((p) => p.kind === 'health')).toHaveLength(6);
    expect(map.pickups.filter((p) => p.kind === 'armour')).toHaveLength(6);
    const props = map.props.map(propBox);
    for (const p of map.pickups) {
      expect(solids.some((s) => overlaps(pickupBox(p), s))).toBe(false);
      expect(props.some((s) => overlaps(pickupBox(p), s))).toBe(false);
    }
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
