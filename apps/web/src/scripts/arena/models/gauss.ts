// The gauss gun: a long dull-grey receiver over a pistol grip, a big rotor
// drum riding on top towards the rear (its axis along the barrel, so it spins
// up like a capacitor wheel), a side handle on the left, and a slim barrel
// wound with three coil rings out to a dark muzzle. Three geometries, so the
// rotor's vanes can spin while the gun charges and the glowing parts can heat
// on their own material: the body, one vane (drawn three times, rolled round
// the rotor's axis), and the glow (the rotor's core and the barrel's coils).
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
import { BAND, GRABBER_DARK, GRABBER_GREY, INK, STEEL, WHITE } from './palette';

/** Where the barrel's axis runs (y) and where its muzzle ends (z). */
export const MUZZLE = { y: 0.085, z: -0.36 } as const;
/** The rotor drum on top: its axis height, its centre along z and its vanes' radius. */
export const ROTOR_Y = 0.2;
export const DRUM_Z = 0.07;
const ROTOR_R = 0.08;
const ROTOR_LEN = 0.14;
export const VANE_RADIUS = 0.066;
export const VANE_ANGLES = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3] as const;
/** A full charge spins the rotor this fast (radians per second). */
export const VANE_SPIN = 40;
/** The barrel's coil rings, as offsets behind the muzzle. */
const COILS = [0.05, 0.11, 0.17] as const;

const alongZ = { rx: Math.PI / 2 } as const;

export function gaussBody(): BufferGeometry {
  const sideX = 0.05;
  return model([
    // Pistol grip, raked back, and a trigger guard.
    piece(new BoxGeometry(0.045, 0.13, 0.065), GRABBER_GREY, { y: -0.02, rx: 0.25 }),
    piece(new BoxGeometry(0.02, 0.02, 0.07), GRABBER_DARK, { y: 0.0, z: -0.06 }),
    // The receiver: a long grey box, and a stock block behind.
    piece(new BoxGeometry(0.09, 0.08, 0.3), GRABBER_GREY, { y: 0.075, z: 0.0 }),
    piece(new BoxGeometry(0.1, 0.11, 0.07), GRABBER_DARK, { y: 0.08, z: 0.18 }),
    // The rotor's cradle: two uprights from the receiver to the drum's end caps.
    piece(new BoxGeometry(0.03, 0.08, 0.02), GRABBER_DARK, {
      y: 0.15,
      z: DRUM_Z + ROTOR_LEN / 2 + 0.01,
    }),
    piece(new BoxGeometry(0.03, 0.08, 0.02), GRABBER_DARK, {
      y: 0.15,
      z: DRUM_Z - ROTOR_LEN / 2 - 0.01,
    }),
    // The rotor drum: an open cage of two thick end plates on a steel axle,
    // so the spinning vanes (its outside) and the glowing core show between them.
    ...[1, -1].map((side) =>
      piece(new CylinderGeometry(ROTOR_R, ROTOR_R, 0.014, 8), GRABBER_GREY, {
        y: ROTOR_Y,
        z: DRUM_Z + side * (ROTOR_LEN / 2),
        ...alongZ,
      }),
    ),
    piece(new CylinderGeometry(0.016, 0.016, ROTOR_LEN + 0.03, 6, 1, true), STEEL, {
      y: ROTOR_Y,
      z: DRUM_Z,
      ...alongZ,
    }),
    // The side handle on the left, forward of the grip.
    piece(new BoxGeometry(0.04, 0.02, 0.02), GRABBER_DARK, { x: -0.065, y: 0.085, z: -0.1 }),
    piece(new BoxGeometry(0.022, 0.11, 0.026), GRABBER_GREY, {
      x: -0.09,
      y: 0.05,
      z: -0.1,
      rx: 0.2,
    }),
    // The barrel: a slim steel tube under the coils, and its dark mouth.
    piece(new CylinderGeometry(0.026, 0.03, 0.24, 8, 1, true), STEEL, {
      y: MUZZLE.y,
      z: MUZZLE.z + 0.12,
      ...alongZ,
    }),
    piece(new CircleGeometry(0.026, 8), INK, { y: MUZZLE.y, z: MUZZLE.z - 0.001, ry: Math.PI }),
    // A yellow warning stripe on the stock.
    piece(new BoxGeometry(0.102, 0.015, 0.04), BAND, { y: 0.11, z: 0.18 }),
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

/** One rotor vane: a flat steel slat at the origin, along -Z, its face towards +Y. */
export function gaussVane(): BufferGeometry {
  return model([piece(new BoxGeometry(0.03, 0.016, ROTOR_LEN - 0.01), STEEL)]);
}

/** What glows: the core inside the rotor and the coil rings round the barrel. */
export function gaussCore(): BufferGeometry {
  // White: the material (or the instance colour) gives it its amber glow.
  return model([
    piece(new IcosahedronGeometry(0.04, 0), WHITE, { y: ROTOR_Y, z: DRUM_Z }),
    ...COILS.map((dz) =>
      piece(new CylinderGeometry(0.042, 0.042, 0.03, 6, 1, true), WHITE, {
        y: MUZZLE.y,
        z: MUZZLE.z + dz,
        ...alongZ,
      }),
    ),
  ]);
}

/** The glow's colour at rest; a charge brightens it towards CORE_HOT. */
export const CORE_COLOR = '#fb923c';
export const CORE_HOT = '#fff7ed';

const roll = new Matrix4();

/** out = gun frame · vane slot `i`, the rotor turned by `spin` radians round its axis. */
export function vaneMatrix(out: Matrix4, gun: Matrix4, i: number, spin: number): Matrix4 {
  const a = VANE_ANGLES[i] + spin;
  roll.makeRotationZ(a);
  roll.setPosition(-Math.sin(a) * VANE_RADIUS, ROTOR_Y + Math.cos(a) * VANE_RADIUS, DRUM_Z);
  return out.multiplyMatrices(gun, roll);
}
