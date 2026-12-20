// Pure interpolation helpers for remote players and props (plan section 3.11, interp.ts).

import { MAX_EXTRAP_MS, TICK_HZ, wrapAngle } from '@portfolio/arena-core';

export const TICK_MS = 1000 / TICK_HZ;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Shortest-way angle blend. */
export const lerpAngle = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;

/** Normalised lerp of two [x, y, z, w] quaternions, flipping b to the same hemisphere. */
export function nlerpQuat(
  a: readonly number[],
  b: readonly number[],
  t: number,
  out: [number, number, number, number],
): [number, number, number, number] {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = dot < 0 ? -1 : 1;
  let len = 0;
  for (let i = 0; i < 4; i++) {
    out[i] = lerp(a[i], b[i] * s, t);
    len += out[i] * out[i];
  }
  len = Math.sqrt(len) || 1;
  for (let i = 0; i < 4; i++) out[i] /= len;
  return out;
}

/** Beyond the newest sample, extrapolation runs at most this many ticks. */
export const MAX_EXTRAP_TICKS = MAX_EXTRAP_MS / TICK_MS;
/** Two samples farther apart than this are a teleport (a respawn): no blend between them. */
export const TELEPORT_M = 4;

export interface Bracket {
  /** Index of the sample at or before the render tick. */
  i: number;
  /** Index of the next sample, or -1 when extrapolating or holding. */
  j: number;
  /** Blend from i to j; beyond the last sample, ticks past it (capped). */
  t: number;
}

/**
 * Where renderTick falls among ascending sample ticks: between two (t in 0..1),
 * before the first (hold the first), or after the last (t = ticks past it, at most MAX_EXTRAP_TICKS).
 */
export function bracket(ticks: readonly number[], renderTick: number): Bracket {
  const n = ticks.length;
  if (n === 0) return { i: -1, j: -1, t: 0 };
  if (renderTick <= ticks[0]) return { i: 0, j: -1, t: 0 };
  for (let k = n - 1; k >= 0; k--) {
    if (ticks[k] <= renderTick) {
      if (k === n - 1) return { i: k, j: -1, t: Math.min(renderTick - ticks[k], MAX_EXTRAP_TICKS) };
      return { i: k, j: k + 1, t: (renderTick - ticks[k]) / (ticks[k + 1] - ticks[k]) };
    }
  }
  return { i: 0, j: -1, t: 0 };
}
