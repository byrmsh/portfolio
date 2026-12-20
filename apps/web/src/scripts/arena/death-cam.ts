// The local player's death camera: from the eye it pulls back and up over
// DEATH_CAM.easeS to watch the player's own ragdoll, orbiting with the view
// yaw (the mouse still turns it) and kept out of walls by a ray against the
// statics near the body.

import { rayBox, type CollisionWorld, type Vec3 } from '@portfolio/arena-core';

export const DEATH_CAM = {
  /** Time (s) from the eye to the orbit. */
  easeS: 0.7,
  /** Distance (m) from the body at the orbit. */
  distance: 3.2,
  /**
   * The camera aims this far above the body per metre of distance (about 17 degrees), so the
   * body sits in the lower part of the screen, below the death card in the middle.
   */
  lookAbove: 0.3,
  /** Elevation of the orbit above the body (rad): the view pitch, held between these. */
  minElevation: 0.35,
  maxElevation: 1.2,
  /** The camera keeps this far (m) from any static, and at least this high above the ground. */
  clearance: 0.25,
  floor: 0.3,
} as const;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

export interface DeathCamera {
  /** Where the camera sits. */
  pos: Vec3;
  /** The point it looks at (above the body, see DEATH_CAM.lookAbove). */
  look: Vec3;
  /** 0 at the moment of death (first person), 1 once at the orbit. */
  k: number;
}

const scratch: number[] = [];

/**
 * The camera `t` seconds after death, easing from `eye` to an orbit around `body` behind
 * the view (`yaw`, `pitch`), pulled in to the first static between the body and the orbit.
 */
export function deathCamera(
  eye: Vec3,
  body: Vec3,
  yaw: number,
  pitch: number,
  t: number,
  world: CollisionWorld | null,
): DeathCamera {
  const k = smooth(clamp(t / DEATH_CAM.easeS, 0, 1));
  // Looking down at the body: a view pitched further down puts the camera higher.
  const e = clamp(-pitch, DEATH_CAM.minElevation, DEATH_CAM.maxElevation);
  // Yaw 0 looks along -Z, so behind the view is +Z.
  const dir = { x: Math.sin(yaw) * Math.cos(e), y: Math.sin(e), z: Math.cos(yaw) * Math.cos(e) };
  let dist: number = DEATH_CAM.distance;
  if (world) {
    const end = {
      x: body.x + dir.x * dist,
      y: body.y + dir.y * dist,
      z: body.z + dir.z * dist,
    };
    const pad = DEATH_CAM.clearance;
    const region = {
      minX: Math.min(body.x, end.x) - pad,
      minY: Math.min(body.y, end.y) - pad,
      minZ: Math.min(body.z, end.z) - pad,
      maxX: Math.max(body.x, end.x) + pad,
      maxY: Math.max(body.y, end.y) + pad,
      maxZ: Math.max(body.z, end.z) + pad,
    };
    for (const i of world.query(region, scratch)) {
      const hit = rayBox(body, dir, dist, world.statics[i], pad);
      // A body lying against a wall starts inside its padded box (hit 0): ignore that box.
      if (hit > 0 && hit < dist) dist = hit;
    }
  }
  const orbit = {
    x: body.x + dir.x * dist,
    y: Math.max(DEATH_CAM.floor, body.y + dir.y * dist),
    z: body.z + dir.z * dist,
  };
  return {
    pos: {
      x: eye.x + (orbit.x - eye.x) * k,
      y: eye.y + (orbit.y - eye.y) * k,
      z: eye.z + (orbit.z - eye.z) * k,
    },
    look: { x: body.x, y: body.y + dist * DEATH_CAM.lookAbove, z: body.z },
    k,
  };
}
