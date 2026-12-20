// The three pickups. The health pack is a white case with the green first-aid
// plus (ISO 7010) on its lid and sides, never a red cross. The armour battery
// is our own cell: a grey and orange octagonal canister with an emerald band
// that glows, drawn as its own geometry so it can use an unlit material.
// The power battery is the same idea half again as big: a dark steel cell
// with two sky-blue glowing bands, so it reads apart from across the square.
// Origins at the item's centre (PICKUPS.half above the ground).

import { BoxGeometry, type BufferGeometry, CylinderGeometry } from 'three';
import { model, piece } from './kit';
import {
  AID_GREEN,
  FRAME,
  GRABBER_DARK,
  GRABBER_GREY,
  GRABBER_ORANGE,
  STEEL,
  WHITE,
} from './palette';

const W = 0.44;
const H = 0.24;
const D = 0.3;

/** A plus centred at the origin in the xy plane, facing +Z, `t` thick. */
const plus = (size: number, bar: number, t: number, at: Parameters<typeof piece>[2]) => [
  piece(new BoxGeometry(size, bar, t), AID_GREEN, at),
  piece(new BoxGeometry(bar, size, t), AID_GREEN, at),
];

export function healthPackGeometry(): BufferGeometry {
  return model([
    piece(new BoxGeometry(W, H, D), WHITE),
    // Lid seam and the carry handle.
    piece(new BoxGeometry(W + 0.01, 0.02, D + 0.01), '#d4d4d8', { y: H * 0.18 }),
    piece(new BoxGeometry(0.16, 0.025, 0.035), GRABBER_GREY, { y: H / 2 + 0.045 }),
    piece(new BoxGeometry(0.025, 0.045, 0.035), GRABBER_GREY, { x: 0.07, y: H / 2 + 0.02 }),
    piece(new BoxGeometry(0.025, 0.045, 0.035), GRABBER_GREY, { x: -0.07, y: H / 2 + 0.02 }),
    ...plus(0.15, 0.05, 0.006, { y: -0.01, z: D / 2 + 0.003 }),
    ...plus(0.15, 0.05, 0.006, { y: -0.01, z: -D / 2 - 0.003 }),
    ...plus(0.16, 0.055, 0.006, { x: -0.11, y: H / 2 + 0.003, rx: -Math.PI / 2 }),
  ]);
}

const BR = 0.1;
const BH = 0.38;

export function batteryGeometry(): BufferGeometry {
  return model([
    piece(new CylinderGeometry(BR, BR, BH * 0.32, 8), GRABBER_GREY, { y: -BH * 0.34 }),
    piece(new CylinderGeometry(BR * 0.97, BR * 0.97, BH * 0.4, 8, 1, true), GRABBER_ORANGE, {
      y: 0.02,
    }),
    piece(new CylinderGeometry(BR, BR * 0.92, BH * 0.14, 8), GRABBER_GREY, { y: BH * 0.29 }),
    // Two terminals on the cap.
    piece(new CylinderGeometry(0.022, 0.022, 0.04, 5, 1, true), GRABBER_DARK, {
      x: 0.04,
      y: BH / 2 + 0.02,
    }),
    piece(new CylinderGeometry(0.022, 0.022, 0.04, 5, 1, true), GRABBER_DARK, {
      x: -0.04,
      y: BH / 2 + 0.02,
    }),
  ]);
}

/** The battery's glowing band (white; the material makes it emerald). */
export function batteryGlowGeometry(): BufferGeometry {
  return model([
    piece(new CylinderGeometry(BR + 0.008, BR + 0.008, 0.05, 8, 1, true), WHITE, { y: -BH * 0.16 }),
  ]);
}

const PR = 0.16;
const PH = 0.56;

export function powerBatteryGeometry(): BufferGeometry {
  return model([
    piece(new CylinderGeometry(PR, PR, PH * 0.16, 8), STEEL, { y: -PH * 0.42 }),
    piece(new CylinderGeometry(PR * 0.96, PR * 0.96, PH * 0.68, 8, 1, true), FRAME, { y: 0 }),
    piece(new CylinderGeometry(PR, PR * 0.9, PH * 0.16, 8), STEEL, { y: PH * 0.42 }),
    // Three terminals on the cap.
    ...[-0.06, 0, 0.06].map((x) =>
      piece(new CylinderGeometry(0.028, 0.028, 0.05, 5, 1, true), GRABBER_DARK, {
        x,
        y: PH / 2 + 0.025,
      }),
    ),
  ]);
}

/** The power battery's two glowing bands (white; the material makes them sky blue). */
export function powerBatteryGlowGeometry(): BufferGeometry {
  const band = (y: number) =>
    piece(new CylinderGeometry(PR + 0.01, PR + 0.01, 0.06, 8, 1, true), WHITE, { y });
  return model([band(-PH * 0.16), band(PH * 0.16)]);
}
