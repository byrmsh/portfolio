import { describe, expect, it } from 'vitest';
import { InstancedMesh, Scene } from 'three';
import type { PlayerView } from '@portfolio/arena-core';
import { Disposer } from '../explorer/scene/disposer';
import { Avatars } from './avatars';
import type { DeathPush } from './ragdoll';

const shove: DeathPush = { dir: { x: 0, y: 0, z: 1 }, speed: 4, up: 1, kind: 'shot' };

/** The pelvis mesh (the first researcher part, so the first InstancedMesh added). */
function pelvis(avatars: Avatars): InstancedMesh {
  return (avatars as unknown as { parts: InstancedMesh[] }).parts[0];
}

describe('Avatars ragdolls', () => {
  const view = (alive: boolean): PlayerView => ({
    id: 7,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    duck: 0,
    alive,
    protected: false,
    onGround: true,
    weapon: 1,
    charging: false,
  });

  it('starts a body on a kill and leaves it as a corpse on respawn', () => {
    const disposer = new Disposer();
    const avatars = new Avatars(new Scene(), disposer, 4);
    const logins = new Map([[7, { hair: 0 }]]);
    avatars.sync([view(true)], logins, 1000);
    avatars.die(7, shove);
    avatars.sync([view(true)], logins, 1016);
    expect(avatars.ragdolls.get(7)).toBeDefined();
    avatars.sync([view(false)], logins, 1500);
    expect(avatars.ragdolls.get(7)).toBeDefined();
    const body = avatars.ragdolls.get(7);
    avatars.sync([view(true)], logins, 3000);
    expect(avatars.ragdolls.get(7)).toBeUndefined();
    expect([...avatars.ragdolls.corpses()]).toEqual([body]);
    // The corpse is drawn beside the living player: two pelvises.
    expect(pelvis(avatars).count).toBe(2);
    disposer.dispose();
  });

  it('hides the local player while alive and draws their ragdoll once dead', () => {
    const disposer = new Disposer();
    const avatars = new Avatars(new Scene(), disposer, 4);
    const logins = new Map([[7, { hair: 0 }]]);
    const heads = new Map();
    avatars.sync([view(true)], logins, 1000, 7);
    expect(pelvis(avatars).count).toBe(0);
    avatars.heads(heads);
    expect(heads.has(7)).toBe(false);
    avatars.die(7, shove);
    avatars.sync([view(false)], logins, 1016, 7);
    expect(pelvis(avatars).count).toBe(1);
    expect(avatars.bodyCentre(7, { x: 0, y: 0, z: 0 })).not.toBeNull();
    avatars.heads(heads);
    expect(heads.has(7)).toBe(false);
    disposer.dispose();
  });

  it('starts a body when the view goes dead without a kill event', () => {
    const disposer = new Disposer();
    const avatars = new Avatars(new Scene(), disposer, 4);
    const logins = new Map([[7, { hair: 0 }]]);
    avatars.sync([view(true)], logins, 1000);
    avatars.sync([view(false)], logins, 1016);
    expect(avatars.ragdolls.get(7)).toBeDefined();
    disposer.dispose();
  });
});
