import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import type { PlayerView } from '@portfolio/arena-core';
import { Disposer } from '../explorer/scene/disposer';
import { Avatars } from './avatars';
import type { DeathPush } from './ragdoll';

const shove: DeathPush = { dir: { x: 0, y: 0, z: 1 }, speed: 4, up: 1, kind: 'shot' };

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

  it('starts a body on a kill and drops it at once on respawn', () => {
    const disposer = new Disposer();
    const avatars = new Avatars(new Scene(), disposer, 4);
    const logins = new Map([[7, { hair: 0 }]]);
    avatars.sync([view(true)], logins, 1000);
    avatars.die(7, shove);
    avatars.sync([view(true)], logins, 1016);
    expect(avatars.ragdolls.get(7)).toBeDefined();
    avatars.sync([view(false)], logins, 1500);
    expect(avatars.ragdolls.get(7)).toBeDefined();
    avatars.sync([view(true)], logins, 3000);
    expect(avatars.ragdolls.get(7)).toBeUndefined();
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
