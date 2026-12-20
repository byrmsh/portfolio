// Server-side prop physics (plan section 2.3, tick step 3) on Rapier: the
// statics, the floor, the ceiling and the edge walls as fixed boxes, every
// prop as a dynamic box, and every living player as a kinematic box that props
// rest on and bounce off. Players are never moved by Rapier; their movement is
// arena-core's stepPlayer, and a prop under a player's feet carries the player
// afterwards (the room's carry step), the way a moving platform does.

import RAPIER from '@dimforge/rapier3d-compat';
import {
  MOVE,
  PROPS,
  TICK_DT,
  type CollisionWorld,
  type PlayerState,
  type PropKind,
} from '@portfolio/arena-core';

await RAPIER.init();

export interface Vel {
  x: number;
  y: number;
  z: number;
}

export class Physics {
  private readonly world: RAPIER.World;
  private readonly props: RAPIER.RigidBody[] = [];
  private readonly players: (RAPIER.RigidBody | null)[];
  private readonly playerColliders: (RAPIER.Collider | null)[];

  constructor(
    world: CollisionWorld,
    props: readonly { kind: PropKind; x: number; y: number; z: number; q: readonly number[] }[],
    maxPlayers: number,
  ) {
    this.world = new RAPIER.World({ x: 0, y: -MOVE.gravity, z: 0 });
    this.world.timestep = TICK_DT;
    for (const s of world.statics) {
      const hx = (s.maxX - s.minX) / 2;
      const hy = (s.maxY - s.minY) / 2;
      const hz = (s.maxZ - s.minZ) / 2;
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(s.minX + hx, s.minY + hy, s.minZ + hz)
          .setFriction(PROPS.friction),
      );
    }
    props.forEach((p, i) => {
      const [hx, hy, hz] = PROPS[p.kind].half;
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(p.x, p.y, p.z)
          .setRotation({ x: p.q[0], y: p.q[1], z: p.q[2], w: p.q[3] })
          .setAngularDamping(0.8)
          .setLinearDamping(0.05)
          .setCanSleep(true),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setMass(PROPS[p.kind].mass)
          .setRestitution(PROPS.restitution)
          .setFriction(PROPS.friction),
        body,
      );
      body.sleep();
      this.props.push(body);
    });
    this.players = new Array(maxPlayers).fill(null);
    this.playerColliders = new Array(maxPlayers).fill(null);
  }

  /**
   * Puts player `id`'s kinematic box where the movement step left it, or removes it (dead,
   * gone). A player standing on a prop sits this step out, so the prop can rise into the
   * feet and carry them (the room moves the player after the step).
   */
  setPlayer(id: number, s: PlayerState | null, onProp: boolean): void {
    let body = this.players[id];
    if (!s) {
      if (body) {
        this.world.removeRigidBody(body);
        this.players[id] = null;
        this.playerColliders[id] = null;
      }
      return;
    }
    const hh = (s.ducked ? MOVE.hullDuck : MOVE.hullStand) / 2;
    if (!body) {
      body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(s.x, s.y + hh, s.z),
      );
      const c = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(MOVE.hullHalf, hh, MOVE.hullHalf).setFriction(PROPS.friction),
        body,
      );
      this.players[id] = body;
      this.playerColliders[id] = c;
    } else {
      this.playerColliders[id]!.setHalfExtents({ x: MOVE.hullHalf, y: hh, z: MOVE.hullHalf });
      body.setNextKinematicTranslation({ x: s.x, y: s.y + hh, z: s.z });
    }
    this.playerColliders[id]!.setEnabled(!onProp);
  }

  step(): void {
    this.world.step();
  }

  get count(): number {
    return this.props.length;
  }

  position(i: number): Vel {
    return this.props[i].translation();
  }

  rotation(i: number): [number, number, number, number] {
    const r = this.props[i].rotation();
    return [r.x, r.y, r.z, r.w];
  }

  velocity(i: number): Vel {
    return this.props[i].linvel();
  }

  sleeping(i: number): boolean {
    return this.props[i].isSleeping();
  }

  setVelocity(i: number, v: Vel, spin?: Vel): void {
    const b = this.props[i];
    b.setLinvel(v, true);
    if (spin) b.setAngvel(spin, true);
  }

  /** Holds prop i upright at yaw, spinning none (a held prop keeps its yaw relative to the holder). */
  setUpright(i: number, yaw: number): void {
    const b = this.props[i];
    b.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /** Puts a prop back at rest (tests). */
  place(i: number, x: number, y: number, z: number): void {
    const b = this.props[i];
    b.setTranslation({ x, y, z }, true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
}
