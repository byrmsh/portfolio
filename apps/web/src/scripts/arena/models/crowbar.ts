// The red crowbar: a hex-section bar 0.6 m long with a hook curling down at
// the far end (five segments) and a flattened chisel at the near end, worn
// steel at both tips. Its origin is the grip, about a hand's width from the
// chisel end; the bar runs along -Z (forward out of the fist) and the hook
// curls towards -Y.

import {
  BoxGeometry,
  type BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { model, piece, prism } from './kit';
import { CROWBAR_RED, STEEL } from './palette';

export const CROWBAR_LEN = 0.6;
const R = 0.016;
const NEAR = 0.11;
const FAR = -(CROWBAR_LEN - NEAR - 0.1);

export function crowbarGeometry(): BufferGeometry {
  const straight = NEAR - FAR;
  // The hook: a half turn and a bit, radius 6 cm, ending in a curled claw.
  const hookR = 0.06;
  const arc: Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI * 1.15;
    arc.push(new Vector3(0, -hookR + Math.cos(a) * hookR, FAR - Math.sin(a) * hookR));
  }
  const end = arc[arc.length - 1];
  // The direction the hook is heading at its tip, where the claw continues it.
  const last = Math.PI * 1.15;
  const tip = new Vector3(0, -Math.sin(last), -Math.cos(last));
  return model([
    piece(prism(R, straight, 6), CROWBAR_RED, { z: (NEAR + FAR) / 2, rx: Math.PI / 2 }),
    piece(new TubeGeometry(new CatmullRomCurve3(arc), 5, R, 6, false), CROWBAR_RED),
    // The nail claw at the hook's tip, worn bare.
    piece(new CylinderGeometry(0.004, R * 1.1, 0.05, 4), STEEL, {
      y: end.y + tip.y * 0.022,
      z: end.z + tip.z * 0.022,
      rx: Math.atan2(tip.z, tip.y),
      sx: 1.6,
    }),
    // The chisel: a flattened, tapering tip.
    piece(new CylinderGeometry(0.003, R * 1.05, 0.07, 4), STEEL, {
      z: NEAR + 0.034,
      rx: Math.PI / 2,
      sx: 1.7,
      sz: 0.45,
    }),
    // A worn ring where the paint stops.
    piece(new BoxGeometry(R * 2.2, R * 2.2, 0.01), STEEL, { z: NEAR - 0.005 }),
  ]);
}
