// Zoom and pan on the guess map, as plain math: a zoom `z` and a pan (x, y)
// applied on top of the whole-world fit, so a point at screen position `s`
// in the fitted map sits at `s * z + (x, y)` once zoomed. `content` is the
// map's drawn extent at z = 1 in screen px; the pan is clamped so that
// extent always covers the box (or is centred in it while it is smaller).

export interface Zoom {
  z: number;
  x: number;
  y: number;
}

export type Rect = [number, number, number, number];

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 12;
export const NO_ZOOM: Zoom = { z: 1, x: 0, y: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function axis(t: number, z: number, a0: number, a1: number, size: number): number {
  const c0 = a0 * z;
  const c1 = a1 * z;
  if (c1 - c0 <= size) return (size - (c0 + c1)) / 2;
  return clamp(t, size - c1, -c0);
}

/** The zoom with its pan pulled back so the map covers a w x h box. */
export function clampPan(zoom: Zoom, w: number, h: number, content: Rect): Zoom {
  const z = clamp(zoom.z, MIN_ZOOM, MAX_ZOOM);
  return {
    z,
    x: axis(zoom.x, z, content[0], content[2], w),
    y: axis(zoom.y, z, content[1], content[3], h),
  };
}

/** Zooms by `factor` keeping the screen point (px, py) still. */
export function zoomAt(
  zoom: Zoom,
  factor: number,
  px: number,
  py: number,
  w: number,
  h: number,
  content: Rect,
): Zoom {
  const z = clamp(zoom.z * factor, MIN_ZOOM, MAX_ZOOM);
  const f = z / zoom.z;
  return clampPan({ z, x: px - (px - zoom.x) * f, y: py - (py - zoom.y) * f }, w, h, content);
}

export function panBy(
  zoom: Zoom,
  dx: number,
  dy: number,
  w: number,
  h: number,
  content: Rect,
): Zoom {
  return clampPan({ z: zoom.z, x: zoom.x + dx, y: zoom.y + dy }, w, h, content);
}

/**
 * A two-finger step: the zoom follows the change in the fingers' distance
 * around their old midpoint, and the map follows the midpoint's move.
 */
export function pinch(
  zoom: Zoom,
  from: [{ x: number; y: number }, { x: number; y: number }],
  to: [{ x: number; y: number }, { x: number; y: number }],
  w: number,
  h: number,
  content: Rect,
): Zoom {
  const d0 = Math.hypot(from[1].x - from[0].x, from[1].y - from[0].y);
  const d1 = Math.hypot(to[1].x - to[0].x, to[1].y - to[0].y);
  const m0 = { x: (from[0].x + from[1].x) / 2, y: (from[0].y + from[1].y) / 2 };
  const m1 = { x: (to[0].x + to[1].x) / 2, y: (to[0].y + to[1].y) / 2 };
  const scaled = zoomAt(zoom, d0 > 0 ? d1 / d0 : 1, m0.x, m0.y, w, h, content);
  return panBy(scaled, m1.x - m0.x, m1.y - m0.y, w, h, content);
}

/** A point in the fitted (z = 1) map to the screen, through the zoom. */
export const toScreen = (zoom: Zoom, x: number, y: number) =>
  [x * zoom.z + zoom.x, y * zoom.z + zoom.y] as const;

/** Linear blend of two zooms, for the short animated steps of the buttons and keys. */
export function mixZoom(a: Zoom, b: Zoom, t: number): Zoom {
  // Interpolating the scale in log space keeps the zoom feeling even.
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * t);
  return { z, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
