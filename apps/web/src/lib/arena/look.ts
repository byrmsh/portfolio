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

/** Pointer-lock moves are dropped for this long (ms) after the lock is taken or lost. */
export const LOCK_SETTLE_MS = 80;
/** A move this large (counts on either axis) or smaller is never a spike. */
export const SPIKE_MIN = 250;
/** A larger move is a spike when it is this many times the recent ones. */
export const SPIKE_RATIO = 8;
/** The recent size a spike is measured against never drops below this (counts). */
const SPIKE_FLOOR = 20;
/** How fast the recent size fades while the mouse rests (ms). */
const RECENT_TAU_MS = 120;

/**
 * Drops pointer-lock mouse moves no hand made. Chrome (Windows especially,
 * and right after the lock is taken) now and then reports one mousemove with
 * a movementX or movementY of hundreds or thousands of counts between small
 * ones, which turns the view by tens of degrees in one event: a flick nobody
 * made. A real fast flick builds up over several events, so a move is dropped
 * when it is over SPIKE_MIN and over SPIKE_RATIO times the recent moves (a
 * size that fades while the mouse rests). Every move in the first
 * LOCK_SETTLE_MS after the lock changes is dropped too.
 */
export class LookFilter {
  private recent = 0;
  private at = -Infinity;
  private settleUntil = -Infinity;
  /** Moves dropped in the settle window and as spikes, and the largest dropped (counts), for telemetry. */
  readonly dropped = { settle: 0, spikes: 0, max: 0 };

  /** The pointer lock was taken or lost at `now` (ms, the events' clock). */
  lockChanged(now: number): void {
    this.settleUntil = now + LOCK_SETTLE_MS;
    this.recent = 0;
    this.at = now;
  }

  /** Whether a move of (dx, dy) counts at `now` should turn the view. */
  accept(dx: number, dy: number, now: number): boolean {
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    if (now < this.settleUntil) return this.drop('settle', m);
    if (!Number.isFinite(m)) return this.drop('spikes', 0);
    const recent = this.recent * Math.exp(-Math.max(0, now - this.at) / RECENT_TAU_MS);
    if (m > SPIKE_MIN && m > SPIKE_RATIO * Math.max(recent, SPIKE_FLOOR))
      return this.drop('spikes', m);
    this.recent = recent + (m - recent) * 0.5;
    this.at = now;
    return true;
  }

  private drop(kind: 'settle' | 'spikes', m: number): false {
    this.dropped[kind]++;
    if (Number.isFinite(m) && m > this.dropped.max) this.dropped.max = m;
    return false;
  }
}

/** Applies held look keys (-1 to 1 per axis, + right and + down) over dt seconds. */
export function applyKeyLook(view: View, x: number, y: number, dt: number, s: LookSettings): View {
  const turn = KEY_TURN_RATE * s.sensitivity * dt;
  return {
    yaw: wrapAngle(view.yaw - x * turn),
    pitch: clamp(view.pitch - y * turn * (s.invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT),
  };
}
