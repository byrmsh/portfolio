import { Color, InstancedMesh, Matrix4, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Disposer } from '../explorer/scene/disposer';
import { BOMBS } from '@portfolio/arena-core';
import { DEBRIS_LIFE_S, Explosions, rampAt, SHAPE, SHOCK } from './explosions';

/** The x scale of instance 0 of the scene's nth instanced mesh: 0 the fireballs, 1 the shock rings. */
const ballScale = (scene: Scene, nth = 0) => {
  const mesh = scene.children.filter((c) => c instanceof InstancedMesh)[nth] as InstancedMesh;
  const m = new Matrix4();
  mesh.getMatrixAt(0, m);
  return new Vector3().setFromMatrixScale(m).x;
};

describe('Explosions', () => {
  it('swells a fireball, then clears everything', () => {
    const scene = new Scene();
    const disposer = new Disposer();
    const fx = new Explosions(scene, disposer);
    expect(fx.frame(0.016)).toBe(false);
    fx.blast({ x: 1, y: 0.1, z: 2 });
    fx.frame(0.05);
    const early = ballScale(scene);
    fx.frame(0.15);
    expect(ballScale(scene)).toBeGreaterThan(early);
    let t = 0.2;
    while (fx.frame(0.05)) t += 0.05;
    expect(t).toBeGreaterThanOrEqual(DEBRIS_LIFE_S - 0.1);
    expect(t).toBeLessThan(DEBRIS_LIFE_S + 0.2);
    expect(ballScale(scene)).toBe(0);
    disposer.dispose();
    expect(scene.children.length).toBe(0);
  });

  it('sizes a frag from its damage radius: a big fireball and a ground ring out to the radius', () => {
    const scene = new Scene();
    const disposer = new Disposer();
    const fx = new Explosions(scene, disposer);
    fx.blast({ x: 0, y: 0.1, z: 0 }, 'frag');
    fx.frame(SHAPE.frag.grow);
    expect(ballScale(scene)).toBeGreaterThan(BOMBS.grenade.radius * 0.25);
    fx.frame(SHOCK.grow - SHAPE.frag.grow + 0.001);
    expect(ballScale(scene, 1)).toBeCloseTo(BOMBS.grenade.radius, 1);
    // A flash bomb's pop is small and leaves no ring.
    const scene2 = new Scene();
    const fx2 = new Explosions(scene2, disposer);
    fx2.blast({ x: 0, y: 0.1, z: 0 }, 'flash');
    fx2.frame(0.1);
    expect(ballScale(scene2)).toBeLessThan(SHAPE.frag.radius / 2);
    expect(ballScale(scene2, 1)).toBe(0);
    disposer.dispose();
  });

  it('ramps colour from its first stop to its last', () => {
    const ramp = [new Color(1, 1, 1), new Color(1, 0.5, 0), new Color(0, 0, 0)];
    expect(rampAt(ramp, 0, new Color()).equals(ramp[0])).toBe(true);
    expect(rampAt(ramp, 1, new Color()).equals(ramp[2])).toBe(true);
    expect(rampAt(ramp, 0.5, new Color()).equals(ramp[1])).toBe(true);
  });
});
