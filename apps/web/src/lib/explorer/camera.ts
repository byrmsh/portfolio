// Eye-level camera maths: poses, look-drag, glides and the lens shift that
// keeps verticals upright. Pure functions; scene/camera-rig.ts applies them.
//
// Camera orientation is Euler YXZ (yaw about Y, then pitch about X), so the
// camera never rolls. Yaw 0 looks north (-Z) and positive yaw turns left.

import { EYE_HEIGHT_M, PITCH_LIMIT } from './constants';
import { clamp } from './math';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Pose extends Vec3 {
  yaw: number;
  pitch: number;
  /** Vertical field of view, degrees. */
  fov: number;
}

const DEG = Math.PI / 180;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Shortest-way interpolation between two angles (radians). */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** Eye-level field of view: wider on portrait screens so a street front still fits across. */
export function eyeFov(aspect: number, base: number, max: number): number {
  const minHorizontal = 58 * DEG;
  const forWidth = (2 * Math.atan(Math.tan(minHorizontal / 2) / aspect)) / DEG;
  return clamp(Math.max(base, forWidth), base, max);
}

/** Eye-level pose at a checkpoint, looking along `yaw` with a slight upward tilt towards the signs. */
export function eyePose(at: { x: number; z: number }, yaw: number, fov: number): Pose {
  return { x: at.x, y: EYE_HEIGHT_M, z: at.z, yaw, pitch: 6 * DEG, fov };
}

export function glideDuration(length: number): number {
  return clamp(0.45 + length / 22, 0.5, 1.5);
}

/** Look-drag: the scene follows the finger, scaled so a drag across the screen turns about one fov. */
export function lookDelta(dx: number, dy: number, viewHeight: number, fov: number) {
  const perPx = (fov * DEG) / Math.max(1, viewHeight);
  return { yaw: dx * perPx, pitch: dy * perPx };
}

/** Pitch (radians) shown by lens shift rather than tilt, fully up to this angle. */
export const LENS_SHIFT_FULL = 24 * DEG;

/**
 * Splits a pitch into a camera tilt and a vertical lens shift, as an
 * architectural camera does: near level the camera stays upright and the image
 * slides, so building verticals stay vertical and signs never read as slanted.
 * The shift fades out between LENS_SHIFT_FULL and twice that, so steep views
 * are plain tilts. `shift` is in NDC units: the offset that puts a point
 * `shiftAngle` above the horizon at the centre of the image.
 */
export function lensSplit(pitch: number, fov: number): { tilt: number; shift: number } {
  const a = Math.abs(pitch);
  const shifted =
    Math.sign(pitch) * (a <= LENS_SHIFT_FULL ? a : Math.max(0, 2 * LENS_SHIFT_FULL - a));
  return { tilt: pitch - shifted, shift: Math.tan(shifted) / Math.tan((fov * DEG) / 2) };
}

export const clampPitch = (pitch: number) => clamp(pitch, -PITCH_LIMIT * DEG, PITCH_LIMIT * DEG);
