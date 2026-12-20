// The pump shotgun: a dark steel receiver over a trigger guard, a wooden
// stock sloping down behind it from the wrist the hand holds, and out front a
// long dark barrel over a tube magazine, tied by a band near the muzzle, with
// a ridged wooden pump riding on the tube. One geometry. Origin is the grip;
// the barrel points along -Z.

import { BoxGeometry, type BufferGeometry, CircleGeometry, CylinderGeometry } from 'three';
import { model, piece } from './kit';
import { BRASS, GRABBER_DARK, INK, SHELL_RED, STEEL, WOOD, WOOD_DARK } from './palette';

/** Where the barrel's axis runs (y) and where its muzzle ends (z). */
export const SHOTGUN_MUZZLE = { y: 0.105, z: -0.46 } as const;
/** The ejection port on the receiver's right side, where a spent shell leaves. */
export const SHOTGUN_PORT = { x: 0.028, y: 0.098, z: -0.01 } as const;
/** The tube magazine's axis height, under the barrel. */
const TUBE_Y = 0.07;
/** Where the receiver ends and the barrel and tube begin. */
const FRONT = -0.08;

const alongZ = { rx: Math.PI / 2 } as const;

export function shotgunBody(): BufferGeometry {
  const barrelLen = FRONT - SHOTGUN_MUZZLE.z;
  const tubeEnd = SHOTGUN_MUZZLE.z + 0.05;
  const tubeLen = FRONT - tubeEnd;
  const pumpZ = -0.2;
  return model([
    // The receiver: a dark steel box, an ejection port on its right side.
    piece(new BoxGeometry(0.052, 0.07, 0.17), GRABBER_DARK, { y: 0.085, z: 0.005 }),
    piece(new BoxGeometry(0.002, 0.022, 0.06), INK, {
      x: 0.027,
      y: SHOTGUN_PORT.y,
      z: SHOTGUN_PORT.z,
    }),
    // The trigger guard and trigger.
    piece(new BoxGeometry(0.016, 0.012, 0.06), INK, { y: 0.032, z: 0.02 }),
    piece(new BoxGeometry(0.008, 0.03, 0.008), STEEL, { y: 0.045, z: 0.01 }),
    // The stock: the wrist the hand holds, sloping down to the butt.
    piece(new BoxGeometry(0.042, 0.05, 0.12), WOOD, { y: 0.045, z: 0.13, rx: 0.32 }),
    piece(new BoxGeometry(0.046, 0.115, 0.12), WOOD, { y: 0.015, z: 0.24, rx: 0.12 }),
    piece(new BoxGeometry(0.048, 0.12, 0.014), INK, { y: 0.008, z: 0.305, rx: 0.12 }),
    // The barrel, and its dark mouth.
    piece(new CylinderGeometry(0.017, 0.017, barrelLen, 8, 1, true), GRABBER_DARK, {
      y: SHOTGUN_MUZZLE.y,
      z: (FRONT + SHOTGUN_MUZZLE.z) / 2,
      ...alongZ,
    }),
    piece(new CircleGeometry(0.017, 8), INK, {
      y: SHOTGUN_MUZZLE.y,
      z: SHOTGUN_MUZZLE.z - 0.001,
      ry: Math.PI,
    }),
    // The front bead.
    piece(new BoxGeometry(0.008, 0.01, 0.01), STEEL, {
      y: SHOTGUN_MUZZLE.y + 0.02,
      z: SHOTGUN_MUZZLE.z + 0.015,
    }),
    // The tube magazine under it, its cap, and the band tying the two.
    piece(new CylinderGeometry(0.014, 0.014, tubeLen, 8, 1, true), GRABBER_DARK, {
      y: TUBE_Y,
      z: (FRONT + tubeEnd) / 2,
      ...alongZ,
    }),
    piece(new CylinderGeometry(0.016, 0.016, 0.02, 8), STEEL, {
      y: TUBE_Y,
      z: tubeEnd - 0.01,
      ...alongZ,
    }),
    piece(new BoxGeometry(0.038, 0.06, 0.018), INK, {
      y: (SHOTGUN_MUZZLE.y + TUBE_Y) / 2,
      z: tubeEnd + 0.03,
    }),
    // The pump: a wooden forend round the tube, with three dark grip ridges.
    piece(new BoxGeometry(0.05, 0.046, 0.15), WOOD, { y: TUBE_Y - 0.003, z: pumpZ }),
    ...[-0.045, 0, 0.045].map((dz) =>
      piece(new BoxGeometry(0.054, 0.008, 0.012), WOOD_DARK, {
        y: TUBE_Y - 0.018,
        z: pumpZ + dz,
      }),
    ),
  ]);
}

/** A spent 12-gauge shell, 7 cm long along Z, centred: a red hull on a brass head. */
export function shotgunShell(): BufferGeometry {
  return model([
    piece(new CylinderGeometry(0.0105, 0.0105, 0.052, 6), SHELL_RED, { z: -0.009, ...alongZ }),
    piece(new CylinderGeometry(0.0115, 0.0115, 0.018, 6), BRASS, { z: 0.026, ...alongZ }),
  ]);
}
