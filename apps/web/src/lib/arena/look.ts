// Mouse and keyboard look for the arena, pure so vitest runs it in node.
// Yaw follows three.js: positive turns left, so moving the mouse right lowers it.

import { clamp, wrapAngle } from '@portfolio/arena-core';

/** Pitch stops 1 degree short of straight up or down. */
export const PITCH_LIMIT = (89 * Math.PI) / 180;
/** Radians per mouse count at sensitivity 1 (0.022 degrees per count times 3, the old default). */
export const RAD_PER_COUNT = (0.022 * 3 * Math.PI) / 180;
/** Keyboard look turns this fast at sensitivity 1 (radians per second). */
export const KEY_TURN_RATE = 2.4;

export interface LookSettings {
  sensitivity: number;
  invertY: boolean;
}

export interface View {
  yaw: number;
  pitch: number;
}

/** Applies a mouse movement (pixels, + right and + down) to the view. */
export function applyLook(view: View, dx: number, dy: number, s: LookSettings): View {
  const k = RAD_PER_COUNT * s.sensitivity;
  return {
    yaw: wrapAngle(view.yaw - dx * k),
    pitch: clamp(view.pitch - dy * k * (s.invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT),
  };
}

/** Applies held look keys (-1 to 1 per axis, + right and + down) over dt seconds. */
export function applyKeyLook(view: View, x: number, y: number, dt: number, s: LookSettings): View {
  const turn = KEY_TURN_RATE * s.sensitivity * dt;
  return {
    yaw: wrapAngle(view.yaw - x * turn),
    pitch: clamp(view.pitch - y * turn * (s.invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT),
  };
}

const DEG = Math.PI / 180;
/** The narrowest horizontal view a portrait screen is cut down to, in degrees. */
export const MIN_HFOV = 60;

const vertical = (hfovDeg: number, aspect: number) =>
  (2 * Math.atan(Math.tan((hfovDeg * DEG) / 2) / aspect)) / DEG;

/**
 * The camera's vertical field of view, in degrees, for the field-of-view
 * setting `hfovDeg` (the horizontal view on a 4:3 or wider screen) on a canvas
 * of `aspect` (width / height). On 4:3 and wider it keeps the setting across.
 * Narrower than 4:3 (a window snapped to half the screen, a portrait phone),
 * keeping the setting across would stretch the view into a fisheye, so the
 * vertical view stays at the 4:3 one and the horizontal view narrows, but not
 * below MIN_HFOV.
 */
export function viewFov(hfovDeg: number, aspect: number): number {
  const across = vertical(hfovDeg, aspect);
  const cap = Math.max(vertical(hfovDeg, 4 / 3), vertical(MIN_HFOV, aspect));
  return Math.min(across, cap);
}
