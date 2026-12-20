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

export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** A CSS-style cubic-bezier(x1, y1, x2, y2) timing function on [0, 1]. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  const slope = (a: number, b: number, s: number) =>
    3 * a * (1 - s) ** 2 + 6 * (b - a) * s * (1 - s) + 3 * (1 - b) * s * s;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // Newton steps for the curve parameter whose x is t, then its y.
    let s = t;
    for (let i = 0; i < 6; i++) {
      const d = slope(x1, x2, s);
      if (Math.abs(d) < 1e-6) break;
      s = clamp(s - (at(x1, x2, s) - t) / d, 0, 1);
    }
    return at(y1, y2, s);
  };
}

/**
 * The move between checkpoints: under way quickly but without a jolt, then a
 * long, soft arrival, the way Street View glides.
 */
export const easeGlide = cubicBezier(0.3, 0, 0.12, 1);

/** How much narrower the view gets halfway through a glide (a slight push in), as a fraction of the fov. */
export const GLIDE_PUSH = 0.05;

/** The fov factor at glide progress t: 1 at both ends, 1 - GLIDE_PUSH halfway. */
export const glidePush = (t: number) => 1 - GLIDE_PUSH * Math.sin(Math.PI * clamp(t, 0, 1));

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

/** Seconds for a glide of `length` metres: about 0.6 s for one checkpoint, at most 1.1 s. */
export function glideDuration(length: number): number {
  return clamp(0.3 + length / 28, 0.42, 1.1);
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
