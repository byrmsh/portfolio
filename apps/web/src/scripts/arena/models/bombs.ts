// The three thrown bombs on slot 4, at real scale (7 to 12 cm tall), each one
// geometry used both in the first-person hand and as the thrown object.
// Grenade: an olive egg-shaped frag body with two raised ribs, a dark fuze
// on top, the spoon lever down one side and the pin's ring beside it.
// Smoke: a grey cylindrical canister with a blue band and the same fuze.
// Flash: a slimmer dark canister with a bright yellow band and vent slots.
// Origin is the body's centre; the fuze points along +Y and the lever lies
// on the +X side, so the ring sits forward of it at +X, -Z.

import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import { model, piece, prism } from './kit';
import {
  BAND,
  FLASH_BODY,
  GRABBER_DARK,
  OLIVE,
  OLIVE_DARK,
  SMOKE_BAND,
  SMOKE_GREY,
  STEEL,
} from './palette';

/** The frag's body radius and its egg stretch along y. */
const FRAG_R = 0.031;
const FRAG_SY = 1.22;
/** Heights of the top of each body (where the fuze sits). */
export const GRENADE_TOP = FRAG_R * FRAG_SY;
const SMOKE_R = 0.03;
const SMOKE_H = 0.1;
export const SMOKE_TOP = SMOKE_H / 2;
const FLASH_R = 0.022;
const FLASH_H = 0.105;
export const FLASH_TOP = FLASH_H / 2;

/** The fuze head, the spoon lever down the +X side and the pin ring, for a body whose top is at `top` and side at `side`. */
function fuze(top: number, side: number): BufferGeometry[] {
  const leverLen = top * 1.5;
  return [
    piece(prism(0.011, 0.018, 6), GRABBER_DARK, { y: top + 0.007 }),
    // The spoon: across the fuze top, then down the side, leaning in.
    piece(new BoxGeometry(0.022, 0.004, 0.012), STEEL, { x: 0.008, y: top + 0.017 }),
    piece(new BoxGeometry(0.004, leverLen, 0.011), STEEL, {
      x: side + 0.003,
      y: top + 0.012 - leverLen / 2,
      rz: 0.08,
    }),
    // The pin ring, standing upright beside the fuze, forward of the lever.
    piece(new TorusGeometry(0.009, 0.0016, 3, 6), STEEL, {
      x: 0.014,
      y: top + 0.009,
      z: -0.014,
      ry: Math.PI / 4,
    }),
  ];
}

export function grenadeBody(): BufferGeometry {
  return model([
    piece(new SphereGeometry(FRAG_R, 8, 5), OLIVE, { sy: FRAG_SY }),
    // Two raised ribs round the middle, and a collar under the fuze.
    ...[-0.012, 0.012].map((y) =>
      piece(new CylinderGeometry(FRAG_R * 1.02, FRAG_R * 1.02, 0.005, 8, 1, true), OLIVE_DARK, {
        y,
      }),
    ),
    piece(prism(0.014, 0.006, 6, true), OLIVE_DARK, { y: GRENADE_TOP - 0.003 }),
    ...fuze(GRENADE_TOP, FRAG_R * 0.55),
  ]);
}

export function smokeBody(): BufferGeometry {
  return model([
    piece(prism(SMOKE_R, SMOKE_H, 10), SMOKE_GREY),
    piece(new CylinderGeometry(SMOKE_R * 1.03, SMOKE_R * 1.03, 0.022, 10, 1, true), SMOKE_BAND, {
      y: 0.012,
    }),
    // The emission holes ringing the base: a dark rim.
    piece(new CylinderGeometry(SMOKE_R * 1.02, SMOKE_R * 1.02, 0.006, 10, 1, true), GRABBER_DARK, {
      y: -SMOKE_H / 2 + 0.008,
    }),
    ...fuze(SMOKE_TOP, SMOKE_R),
  ]);
}

export function flashBody(): BufferGeometry {
  return model([
    piece(prism(FLASH_R, FLASH_H, 8), FLASH_BODY),
    piece(new CylinderGeometry(FLASH_R * 1.04, FLASH_R * 1.04, 0.026, 8, 1, true), BAND, {
      y: 0.01,
    }),
    // Vent slots down the lower body, front and back.
    ...[0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((a) =>
      piece(new BoxGeometry(0.004, 0.026, 0.006), GRABBER_DARK, {
        x: Math.cos(a) * FLASH_R,
        y: -0.026,
        z: Math.sin(a) * FLASH_R,
        ry: -a,
      }),
    ),
    ...fuze(FLASH_TOP, FLASH_R),
  ]);
}
