// Camera and timeline maths for the pop-up-book transition (plan R2.5) and
// for eye-level movement. Pure functions; the scene applies the results.
//
// Camera orientation is Euler YXZ (yaw about Y, then pitch about X), so the
// camera never rolls. Yaw 0 looks north (-Z); pitch -PI/2 looks straight
// down, where screen-up is north, i.e. the top of the page.

import {
  EYE_HEIGHT_M,
  PAGE_FOV,
  PITCH_LIMIT,
  PLINTH_M,
  PX_TO_M,
  SIDEWALK_M,
  ROAD_M,
} from './constants';
import type { Building, Rect } from './types';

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

export interface Viewport {
  scrollX: number;
  scrollY: number;
  vw: number;
  vh: number;
}

/** Where the page lies on the ground: world = page px * PX_TO_M + offset. */
export interface PageMap {
  ox: number;
  oz: number;
}

const DEG = Math.PI / 180;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeInOutSine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;
export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** Ease out with a small overshoot past 1 before settling, for the hinge. */
export function easeOutBack(t: number, overshoot = 1.15): number {
  const c3 = overshoot + 1;
  return 1 + c3 * (t - 1) ** 3 + overshoot * (t - 1) ** 2;
}

/** Shortest-way interpolation between two angles (radians). */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

export function pageToWorld(map: PageMap, x: number, y: number): { x: number; z: number } {
  return { x: x * PX_TO_M + map.ox, z: y * PX_TO_M + map.oz };
}

/**
 * Places the page so the dropped block's bottom edge lies exactly where its
 * facade will stand: that tile only hinges up, and everything else slides.
 */
export function pageMapFor(blockRect: Rect, building: Building): PageMap {
  return {
    ox: (building.x0 + building.x1) / 2 - (blockRect.x + blockRect.w / 2) * PX_TO_M,
    oz: building.zFront - (blockRect.y + blockRect.h) * PX_TO_M,
  };
}

/** Camera looking straight down at the viewport, framing it exactly at `fov`. */
export function pagePose(view: Viewport, map: PageMap, fov = PAGE_FOV): Pose {
  const centre = pageToWorld(map, view.scrollX + view.vw / 2, view.scrollY + view.vh / 2);
  const height = (view.vh * PX_TO_M) / 2 / Math.tan((fov * DEG) / 2);
  return { x: centre.x, y: height, z: centre.z, yaw: 0, pitch: -Math.PI / 2, fov };
}

/** Eye-level field of view: wider on portrait screens so a facade still fits across. */
export function eyeFov(aspect: number, base: number, max: number): number {
  const minHorizontal = 58 * DEG;
  const forWidth = (2 * Math.atan(Math.tan(minHorizontal / 2) / aspect)) / DEG;
  return clamp(Math.max(base, forWidth), base, max);
}

/**
 * Field of view (vertical, degrees) that fits a facade's whole width, with a
 * small margin, seen square-on from `eye`; never narrower than `base`.
 */
export function facadeFov(
  b: Building,
  eye: { x: number; z: number },
  aspect: number,
  base: number,
  max: number,
): number {
  const distance = Math.max(1, Math.abs(eye.z - b.zFront));
  const half = (b.facade.w / 2) * 1.08 + 0.15;
  const horizontal = 2 * Math.atan(half / distance);
  const vertical = (2 * Math.atan(Math.tan(horizontal / 2) / aspect)) / DEG;
  return clamp(Math.max(base, vertical), base, max);
}

/** Eye-level pose at a checkpoint, looking at a point. */
export function lookAtPose(eye: { x: number; z: number }, target: Vec3, fov: number): Pose {
  const dx = target.x - eye.x;
  const dz = target.z - eye.z;
  const flat = Math.hypot(dx, dz);
  const pitch = clamp(Math.atan2(target.y - EYE_HEIGHT_M, flat || 1e-6), -10 * DEG, 24 * DEG);
  return {
    x: eye.x,
    y: EYE_HEIGHT_M,
    z: eye.z,
    yaw: flat > 1e-6 ? Math.atan2(-dx, -dz) : 0,
    pitch,
    fov,
  };
}

/** The point on a facade worth looking at first: the upper part of tall panels, where the heading is. */
export function facadeFocus(b: Building): Vec3 {
  const focusY = PLINTH_M + Math.max(b.facade.h / 2, b.facade.h - 2.2);
  return {
    x: (b.x0 + b.x1) / 2,
    y: Math.min(focusY, PLINTH_M + b.facade.h * 0.62 + 0.8),
    z: b.zFront,
  };
}

/** Distance from a facade to its checkpoint on the avenue centreline. */
export const FACADE_STANDOFF = SIDEWALK_M + ROAD_M / 2;

function bezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const s = 1 - t;
  return s * s * s * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t * p3;
}

/** Height the dive climbs to, so the whole street is seen popping up before the swoop. */
export function overviewHeight(top: Pose): number {
  return Math.max(top.y * 1.7, 24);
}

/**
 * The dive between the top-down page shot (c = 0) and eye level (c = 1).
 * The camera first pulls up and back so the cards are seen standing up
 * across the street, then swoops down and arrives from slightly behind and
 * above the eye, so the last moment reads as stepping forward. It looks at a
 * point that glides from the page centre to the eye's own view target, so
 * it never rolls and never spins; the final stretch settles onto the eye pose.
 */
export function divePose(top: Pose, eye: Pose, c: number): Pose {
  if (c <= 0) return { ...top };
  const back = 9;
  const fx = -Math.sin(eye.yaw);
  const fz = -Math.cos(eye.yaw);
  const p1 = {
    x: lerp(top.x, eye.x, 0.4),
    y: overviewHeight(top),
    z: lerp(top.z, eye.z, 0.4) + 14,
  };
  const p2 = { x: eye.x - fx * back, y: eye.y + 5, z: eye.z - fz * back };
  const position = {
    x: bezier(top.x, p1.x, p2.x, eye.x, c),
    y: bezier(top.y, p1.y, p2.y, eye.y, c),
    z: bezier(top.z, p1.z, p2.z, eye.z, c),
  };
  // The look target: from the ground under the page shot to a point 10 m along the eye's view.
  const reach = 10;
  const k = easeInOutSine(c);
  const target = {
    x: lerp(top.x, eye.x + fx * Math.cos(eye.pitch) * reach, k),
    y: lerp(0, eye.y + Math.sin(eye.pitch) * reach, k),
    z: lerp(top.z, eye.z + fz * Math.cos(eye.pitch) * reach, k),
  };
  const dx = target.x - position.x;
  const dz = target.z - position.z;
  const flat = Math.hypot(dx, dz);
  const lookYaw = flat > 1e-3 ? Math.atan2(-dx, -dz) : top.yaw;
  const lookPitch = Math.atan2(target.y - position.y, flat);
  const settle = smoothstep(0.85, 1, c);
  return {
    ...position,
    yaw: lerpAngle(lookYaw, eye.yaw, settle),
    pitch: lerp(lookPitch, eye.pitch, settle),
    fov: lerp(top.fov, eye.fov, c),
  };
}

/** Per-building animation state at transition progress u (0 = page, 1 = street). */
export interface TileState {
  /** 0 at the page position, 1 at the street position. */
  slide: number;
  /** 0 lying flat, 1 standing; overshoots slightly. */
  hinge: number;
  /** Building body height factor. */
  rise: number;
}

export function tileState(u: number, delay: number): TileState {
  return {
    slide: easeInOutCubic(smoothstep(0.04 + delay, 0.42 + delay, u)),
    hinge: easeOutBack(smoothstep(0.28 + delay, 0.6 + delay, u)),
    // The shell rises once its card mostly stands, so its roof never covers the card.
    rise: easeOutCubic(smoothstep(0.48 + delay, 0.82 + delay, u)),
  };
}

/** Global timeline values at transition progress u. */
export function timeline(u: number) {
  return {
    /** Opacity of the flat page background plane. */
    page: 1 - smoothstep(0.08, 0.34, u),
    /** Sidewalks and kerbs rising out of the ground. */
    ground: easeOutCubic(smoothstep(0.22, 0.6, u)),
    /** Camera progress along the dive. */
    camera: easeInOutSine(smoothstep(0.06, 1, u)),
    /** Sky and fog visibility. */
    sky: smoothstep(0.35, 0.8, u),
  };
}

/** Stagger so tiles near the drop move first and far ones follow (0 to 0.14). */
export function tileDelay(distance: number): number {
  return clamp(distance / 260, 0, 0.14);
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
 * slides, so facade verticals stay vertical and text never reads as slanted.
 * The shift fades out between LENS_SHIFT_FULL and twice that, so steep views
 * (the top-down page) are plain tilts. `shift` is in NDC units: the offset that
 * puts a point `shiftAngle` above the horizon at the centre of the image.
 */
export function lensSplit(pitch: number, fov: number): { tilt: number; shift: number } {
  const a = Math.abs(pitch);
  const shifted =
    Math.sign(pitch) * (a <= LENS_SHIFT_FULL ? a : Math.max(0, 2 * LENS_SHIFT_FULL - a));
  return { tilt: pitch - shifted, shift: Math.tan(shifted) / Math.tan((fov * DEG) / 2) };
}

export const clampPitch = (pitch: number) => clamp(pitch, -PITCH_LIMIT * DEG, PITCH_LIMIT * DEG);

/**
 * Projects a world point through a pose to normalised device coordinates
 * (x right, y up, both -1..1 across the screen). Used by tests to prove the
 * top-down shot frames the viewport exactly.
 */
export function projectToNdc(pose: Pose, aspect: number, p: Vec3): { x: number; y: number } {
  // World to camera: translate, then inverse yaw (about Y), then inverse pitch (about X).
  let x = p.x - pose.x;
  let y = p.y - pose.y;
  let z = p.z - pose.z;
  const cy = Math.cos(-pose.yaw);
  const sy = Math.sin(-pose.yaw);
  [x, z] = [cy * x + sy * z, -sy * x + cy * z];
  const cp = Math.cos(-pose.pitch);
  const sp = Math.sin(-pose.pitch);
  [y, z] = [cp * y - sp * z, sp * y + cp * z];
  const f = 1 / Math.tan((pose.fov * DEG) / 2);
  return { x: (f / aspect) * (x / -z), y: f * (y / -z) };
}
