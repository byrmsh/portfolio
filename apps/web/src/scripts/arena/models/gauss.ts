// The gauss gun: a long grey receiver over a pistol grip, a copper coil drum
// round the barrel's root, a ribbed barrel shroud with a dark muzzle, and a
// glowing core inside the drum. Three geometries, so the drum's vanes can spin
// while the gun charges and the core can glow on its own material: the body,
// one vane (drawn three times, rolled round the barrel), the core.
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
import { BAND, GRABBER_DARK, GRABBER_GREY, GRABBER_ORANGE, INK, STEEL, WHITE } from './palette';

/** Where the barrel's axis runs (y) and where its muzzle ends (z). */
export const MUZZLE = { y: 0.085, z: -0.36 } as const;
/** The coil drum round the barrel: its centre along z and its vanes' radius. */
export const DRUM_Z = -0.05;
export const VANE_RADIUS = 0.07;
export const VANE_ANGLES = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3] as const;
/** A full charge spins the drum this fast (radians per second). */
export const VANE_SPIN = 40;

export function gaussBody(): BufferGeometry {
  const sideX = 0.05;
  return model([
    // Pistol grip, raked back, and a trigger guard.
    piece(new BoxGeometry(0.045, 0.13, 0.065), GRABBER_GREY, { y: -0.02, rx: 0.25 }),
    piece(new BoxGeometry(0.02, 0.02, 0.07), GRABBER_DARK, { y: 0.0, z: -0.06 }),
    // The receiver: a long grey box with a darker spine, and a stock block behind.
    piece(new BoxGeometry(0.09, 0.08, 0.26), GRABBER_GREY, { y: 0.075, z: 0.02 }),
    piece(new BoxGeometry(0.05, 0.02, 0.24), GRABBER_DARK, { y: 0.125, z: 0.02 }),
    piece(new BoxGeometry(0.1, 0.11, 0.06), GRABBER_DARK, { y: 0.08, z: 0.17 }),
    // The coil drum: an open copper cylinder round the barrel's root, with steel end rings.
    piece(new CylinderGeometry(0.085, 0.085, 0.12, 12, 1, true), GRABBER_ORANGE, {
      y: MUZZLE.y,
      z: DRUM_Z,
      rx: Math.PI / 2,
    }),
    piece(new CylinderGeometry(0.092, 0.092, 0.015, 12, 1, true), STEEL, {
      y: MUZZLE.y,
      z: DRUM_Z + 0.065,
      rx: Math.PI / 2,
    }),
    piece(new CylinderGeometry(0.092, 0.092, 0.015, 12, 1, true), STEEL, {
      y: MUZZLE.y,
      z: DRUM_Z - 0.065,
      rx: Math.PI / 2,
    }),
    // The barrel shroud with three ribs, and its dark mouth.
    piece(new CylinderGeometry(0.035, 0.04, 0.24, 8, 1, true), GRABBER_GREY, {
      y: MUZZLE.y,
      z: MUZZLE.z + 0.12,
      rx: Math.PI / 2,
    }),
    ...[0.04, 0.1, 0.16].map((dz) =>
      piece(new CylinderGeometry(0.045, 0.045, 0.012, 8, 1, true), GRABBER_DARK, {
        y: MUZZLE.y,
        z: MUZZLE.z + dz,
        rx: Math.PI / 2,
      }),
    ),
    piece(new CircleGeometry(0.03, 8), INK, { y: MUZZLE.y, z: MUZZLE.z - 0.001, ry: Math.PI }),
    // A yellow warning stripe on the stock.
    piece(new BoxGeometry(0.102, 0.015, 0.04), BAND, { y: 0.11, z: 0.17 }),
    // The π emblem on the right side of the receiver.
    piece(new CircleGeometry(0.025, 10), WHITE, { x: sideX, y: 0.075, z: 0.06, ry: Math.PI / 2 }),
    piece(new PlaneGeometry(0.03, 0.005), INK, {
      x: sideX + 0.001,
      y: 0.083,
      z: 0.06,
      ry: Math.PI / 2,
    }),
    piece(new PlaneGeometry(0.005, 0.024), INK, {
      x: sideX + 0.001,
      y: 0.071,
      z: 0.067,
      ry: Math.PI / 2,
    }),
    piece(new PlaneGeometry(0.005, 0.024), INK, {
      x: sideX + 0.001,
      y: 0.071,
      z: 0.053,
      ry: Math.PI / 2,
    }),
  ]);
}

/** One drum vane: a flat steel blade at the origin, along -Z, its outside towards +Y. */
export function gaussVane(): BufferGeometry {
  return model([piece(new BoxGeometry(0.012, 0.03, 0.11), STEEL, { y: 0, z: 0 })]);
}

export function gaussCore(): BufferGeometry {
  // White: the material (or the instance colour) gives it its glow.
  return model([piece(new IcosahedronGeometry(0.045, 0), WHITE, { y: MUZZLE.y, z: DRUM_Z })]);
}

/** The core's colour at rest; a charge brightens it towards CORE_HOT. */
export const CORE_COLOR = '#fb923c';
export const CORE_HOT = '#fff7ed';

const roll = new Matrix4();

/** out = gun frame · vane slot `i`, the drum turned by `spin` radians round the barrel. */
export function vaneMatrix(out: Matrix4, gun: Matrix4, i: number, spin: number): Matrix4 {
  const a = VANE_ANGLES[i] + spin;
  roll.makeRotationZ(a);
  roll.setPosition(-Math.sin(a) * VANE_RADIUS, MUZZLE.y + Math.cos(a) * VANE_RADIUS, DRUM_Z);
  return out.multiplyMatrices(gun, roll);
}
