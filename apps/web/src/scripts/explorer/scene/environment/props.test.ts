import {
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  StaticDrawUsage,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { planCity } from '../../../../lib/explorer/city';
import { furnish, type Spot } from '../../../../lib/explorer/furniture';
import type { BlockSpec } from '../../../../lib/explorer/types';
import { propHandles } from './props';

const block = (id: number, x: number, y: number, w: number, h: number): BlockSpec => ({
  id: `b${id}`,
  kind: 'content',
  nodeId: id,
  rect: { x, y, w, h },
  label: '',
});

const plan = planCity(
  [
    block(1, 0, 0, 1280, 64),
    block(2, 64, 120, 1152, 300),
    block(3, 64, 460, 360, 900),
    block(4, 460, 460, 360, 240),
    block(5, 856, 460, 360, 240),
    block(6, 64, 1400, 700, 200),
  ],
  { pageWidth: 1280 },
);
const f = furnish(plan);

/** One instance per spot, placed as the props layer places them. */
function mesh(spots: Spot[]): InstancedMesh {
  const m = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), spots.length);
  spots.forEach((s, i) => m.setMatrixAt(i, new Matrix4().makeTranslation(s.x, 0, s.z)));
  m.castShadow = true;
  return m;
}

const at = (m: InstancedMesh, i: number) => {
  const out = new Matrix4();
  m.getMatrixAt(i, out);
  return out;
};

describe('prop handles', () => {
  it('has the fake plan furnished with benches and bins', () => {
    expect(f.benches.length).toBeGreaterThan(0);
    expect(f.bins.length).toBeGreaterThan(0);
  });

  it('gives one handle per bench and bin spot, in furnish() order', () => {
    const bench = mesh(f.benches);
    const bin = mesh(f.bins);
    const { handles } = propHandles({ bench, bin }, true);
    expect(handles).toHaveLength(f.benches.length + f.bins.length);
    const benches = handles.filter((h) => h.kind === 'bench');
    const bins = handles.filter((h) => h.kind === 'bin');
    expect(benches.map((h) => h.index)).toEqual(f.benches.map((_, i) => i));
    expect(bins.map((h) => h.index)).toEqual(f.bins.map((_, i) => i));
    for (const h of handles) {
      const spot = (h.kind === 'bench' ? f.benches : f.bins)[h.index];
      expect(h.mesh).toBe(h.kind === 'bench' ? bench : bin);
      const p = new Vector3().setFromMatrixPosition(at(h.mesh, h.instance));
      expect(p.x).toBeCloseTo(spot.x, 4);
      expect(p.z).toBeCloseTo(spot.z, 4);
    }
  });

  it('moves and hides only the handled instance, and commits only changed meshes', () => {
    const bench = mesh(f.benches);
    const bin = mesh(f.bins);
    const props = propHandles({ bench, bin }, true);
    const h = props.handles.find((x) => x.kind === 'bench' && x.index === f.benches.length - 1)!;
    const other = at(bench, 0);
    const v0 = bench.instanceMatrix.version;
    const vBin = bin.instanceMatrix.version;

    const m = new Matrix4().makeTranslation(1, 2, 3);
    props.setMatrix(h, m);
    expect(at(bench, h.instance).equals(m)).toBe(true);
    if (h.instance !== 0) expect(at(bench, 0).equals(other)).toBe(true);
    props.commit();
    expect(bench.instanceMatrix.version).toBe(v0 + 1);
    expect(bin.instanceMatrix.version).toBe(vBin);

    // Nothing changed since: a second commit uploads nothing.
    props.commit();
    expect(bench.instanceMatrix.version).toBe(v0 + 1);

    const b = props.handles.find((x) => x.kind === 'bin')!;
    props.hide(b);
    expect(at(bin, b.instance).determinant()).toBe(0);
    props.commit();
    expect(bin.instanceMatrix.version).toBe(vBin + 1);
    expect(bench.instanceMatrix.version).toBe(v0 + 1);
  });

  it('sets the meshes up for per-frame writes with dynamicProps', () => {
    const bench = mesh(f.benches);
    const bin = mesh(f.bins);
    propHandles({ bench, bin }, true);
    for (const m of [bench, bin]) {
      expect(m.castShadow).toBe(false);
      expect(m.frustumCulled).toBe(false);
      expect(m.instanceMatrix.usage).not.toBe(StaticDrawUsage);
    }
  });

  it('leaves the street meshes untouched without dynamicProps', () => {
    const bench = mesh(f.benches);
    const bin = mesh(f.bins);
    const before = [bench, bin].map((m) => ({
      cast: m.castShadow,
      culled: m.frustumCulled,
      usage: m.instanceMatrix.usage,
      version: m.instanceMatrix.version,
      array: [...m.instanceMatrix.array],
    }));
    const props = propHandles({ bench, bin }, false);
    expect(props.handles).toHaveLength(f.benches.length + f.bins.length);
    [bench, bin].forEach((m, i) => {
      expect(m.castShadow).toBe(before[i].cast);
      expect(m.frustumCulled).toBe(before[i].culled);
      expect(m.instanceMatrix.usage).toBe(StaticDrawUsage);
      expect(m.instanceMatrix.usage).toBe(before[i].usage);
      expect(m.instanceMatrix.version).toBe(before[i].version);
      expect([...m.instanceMatrix.array]).toEqual(before[i].array);
    });
  });

  it('has no handles when a kind has no spots', () => {
    expect(propHandles({ bench: null, bin: null }, true).handles).toEqual([]);
  });
});
