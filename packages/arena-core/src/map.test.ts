import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MATCH } from './constants.ts';
import { canonicalJson, mapHash, parseArenaMap } from './map.ts';
import fixture from './map/fixture-small.json' with { type: 'json' };
import town from './map/town.json' with { type: 'json' };

const versionOf = (m: Record<string, unknown>) => {
  const rest = { ...m };
  delete rest.version;
  return createHash('sha256').update(canonicalJson(rest)).digest('hex').slice(0, 8);
};

describe('the baked map', () => {
  it('parses the fixture and the town, whose versions match their content', () => {
    for (const m of [fixture, town]) {
      const map = parseArenaMap(m);
      expect(map.version).toBe(versionOf(m as Record<string, unknown>));
      expect(mapHash(map)).toBe(parseInt(map.version, 16) >>> 0);
    }
  });

  it('gives the fixture 16 spawns at least 6 m apart', () => {
    const { spawns } = parseArenaMap(fixture);
    expect(spawns.length).toBeGreaterThanOrEqual(MATCH.minSpawns);
    for (let i = 0; i < spawns.length; i++)
      for (let j = i + 1; j < spawns.length; j++)
        expect(
          Math.hypot(spawns[i].x - spawns[j].x, spawns[i].z - spawns[j].z),
        ).toBeGreaterThanOrEqual(6);
  });

  it('rejects bad input', () => {
    const bad = (patch: Record<string, unknown>) => () => parseArenaMap({ ...fixture, ...patch });
    expect(() => parseArenaMap(null)).toThrow();
    expect(bad({ format: 2 })).toThrow(/format/);
    expect(bad({ version: 'xyz' })).toThrow(/version/);
    expect(bad({ bounds: { ...fixture.bounds, maxX: 600 } })).toThrow(/500/);
    expect(bad({ statics: [{ minX: 1, minY: 0, minZ: 0, maxX: 0, maxY: 1, maxZ: 1 }] })).toThrow(
      /inverted/,
    );
    expect(bad({ spawns: [] })).toThrow(/spawns/);
    expect(bad({ props: [{ id: 0, kind: 'piano', x: 0, y: 0, z: 0, yaw: 0 }] })).toThrow(/kind/);
    expect(bad({ pickups: [...fixture.pickups, { ...fixture.pickups[0] }] })).toThrow(/unique/);
    expect(bad({ pickups: [{ ...fixture.pickups[0], id: 16 }] })).toThrow(/id/);
  });

  it('writes canonical JSON with sorted keys and 1 mm numbers', () => {
    expect(canonicalJson({ b: [1.23456, -0.0001], a: { d: true, c: 'x' }, u: undefined })).toBe(
      '{"a":{"c":"x","d":true},"b":[1.235,0]}',
    );
    expect(() => canonicalJson({ a: NaN })).toThrow();
  });
});
