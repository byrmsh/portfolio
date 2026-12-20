// The gravity grabber: a chunky physics gun of bevelled boxes in orange and
// grey, a stubby barrel ring, three claw prongs on hinges round the muzzle
// and a glowing emerald core. Three geometries, so the prongs can open (25
// degrees while holding a prop) and the core can glow on its own material:
// the body, one prong (drawn three times, rolled round the barrel), the core.
// Origin is the grip; the barrel points along -Z.

import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  PlaneGeometry,
  IcosahedronGeometry,
  Matrix4,
} from 'three';
import { model, piece } from './kit';
import { EMERALD, GRABBER_DARK, GRABBER_GREY, GRABBER_ORANGE, INK, WHITE } from './palette';

/** Where the barrel's axis runs (y) and where its muzzle ends (z). */
export const MUZZLE = { y: 0.085, z: -0.3 } as const;
/** Each prong's hinge: on the muzzle rim at this radius, at these angles round the axis. */
export const PRONG_RADIUS = 0.066;
export const PRONG_ANGLES = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3] as const;
export const PRONG_OPEN = (25 * Math.PI) / 180;

export function grabberBody(): BufferGeometry {
  const sideX = 0.066;
  return model([
    // Pistol grip, raked back, and a trigger guard.
    piece(new BoxGeometry(0.045, 0.13, 0.065), GRABBER_GREY, { y: -0.02, rx: 0.25 }),
    piece(new BoxGeometry(0.02, 0.02, 0.07), GRABBER_DARK, { y: 0.0, z: -0.06 }),
    // The body: an orange box with a bevelled top layer.
    piece(new BoxGeometry(0.13, 0.1, 0.3), GRABBER_ORANGE, { y: 0.09, z: -0.08 }),
    piece(new BoxGeometry(0.11, 0.025, 0.27), GRABBER_ORANGE, { y: 0.15, z: -0.08 }),
    // Grey side rails and a grey rear block.
    piece(new BoxGeometry(0.012, 0.03, 0.28), GRABBER_GREY, { x: sideX, y: 0.085, z: -0.08 }),
    piece(new BoxGeometry(0.012, 0.03, 0.28), GRABBER_GREY, { x: -sideX, y: 0.085, z: -0.08 }),
    piece(new BoxGeometry(0.145, 0.13, 0.08), GRABBER_GREY, { y: 0.085, z: 0.1 }),
    piece(new BoxGeometry(0.1, 0.05, 0.02), GRABBER_DARK, { y: 0.09, z: 0.145 }),
    // Carry handle on top.
    piece(new BoxGeometry(0.025, 0.05, 0.025), GRABBER_GREY, { y: 0.185, z: 0.02 }),
    piece(new BoxGeometry(0.025, 0.05, 0.025), GRABBER_GREY, { y: 0.185, z: -0.16 }),
    piece(new BoxGeometry(0.03, 0.025, 0.23), GRABBER_GREY, { y: 0.22, z: -0.07 }),
    // The barrel ring and its dark mouth.
    piece(new CylinderGeometry(0.075, 0.08, 0.07, 10, 1, true), GRABBER_GREY, {
      y: MUZZLE.y,
      z: MUZZLE.z + 0.035,
      rx: Math.PI / 2,
    }),
    piece(new CircleGeometry(0.076, 10), INK, { y: MUZZLE.y, z: MUZZLE.z + 0.02, ry: Math.PI }),
    // The π emblem on the right side.
    piece(new CircleGeometry(0.03, 10), WHITE, { x: sideX + 0.002, y: 0.1, ry: Math.PI / 2 }),
    piece(new PlaneGeometry(0.036, 0.006), INK, { x: sideX + 0.003, y: 0.11, ry: Math.PI / 2 }),
    piece(new PlaneGeometry(0.006, 0.03), INK, {
      x: sideX + 0.003,
      y: 0.095,
      z: 0.009,
      ry: Math.PI / 2,
    }),
    piece(new PlaneGeometry(0.006, 0.03), INK, {
      x: sideX + 0.003,
      y: 0.095,
      z: -0.009,
      ry: Math.PI / 2,
    }),
  ]);
}

/** One prong: hinge at the origin, reaching along -Z, its outside towards +Y; two wedges with a knuckle. */
export function grabberProng(): BufferGeometry {
  return model([
    piece(new CylinderGeometry(0.014, 0.02, 0.1, 3), GRABBER_GREY, {
      y: 0.004,
      z: -0.05,
      rx: -Math.PI / 2,
    }),
    piece(new CylinderGeometry(0.006, 0.014, 0.075, 3), GRABBER_DARK, {
      y: -0.012,
      z: -0.125,
      rx: -Math.PI / 2 - 0.45,
    }),
  ]);
}

export function grabberCore(): BufferGeometry {
  // White: the material (or the instance colour) gives it its emerald glow.
  return model([
    piece(new IcosahedronGeometry(0.036, 0), WHITE, { y: MUZZLE.y, z: MUZZLE.z + 0.012 }),
  ]);
}

export const CORE_COLOR = EMERALD;

const roll = new Matrix4();
const open = new Matrix4();

/** out = grabber frame · the prong's hinge slot `i`, opened by `angle` radians. */
export function prongMatrix(out: Matrix4, grabber: Matrix4, i: number, angle: number): Matrix4 {
  const a = PRONG_ANGLES[i];
  roll.makeRotationZ(a);
  roll.setPosition(-Math.sin(a) * PRONG_RADIUS, MUZZLE.y + Math.cos(a) * PRONG_RADIUS, MUZZLE.z);
  open.makeRotationX(angle);
  return out.multiplyMatrices(grabber, roll).multiply(open);
}
