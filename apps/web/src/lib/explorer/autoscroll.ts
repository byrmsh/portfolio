// Edge auto-scroll while the figure is carried: holding it near the top or
// bottom of the viewport scrolls the page, faster the closer to the edge.

export interface AutoscrollOptions {
  /** Coarse pointers (touch) get a gentler top speed. */
  coarse?: boolean;
}

export function edgeZone(viewHeight: number): number {
  return Math.min(120, Math.max(48, 0.15 * viewHeight));
}

/** Scroll speed in px/s for a pointer at viewport y: negative scrolls up, 0 outside the zones. */
export function edgeSpeed(y: number, viewHeight: number, options: AutoscrollOptions = {}): number {
  const zone = edgeZone(viewHeight);
  const vmax = options.coarse ? 1400 : 1800;
  const ramp = (d: number) => vmax * ((zone - Math.max(0, d)) / zone) ** 2;
  if (y < zone) return -ramp(y);
  if (y > viewHeight - zone) return ramp(viewHeight - y);
  return 0;
}
