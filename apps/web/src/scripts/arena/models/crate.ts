// The wooden crate, an arena-only prop (25 kg, PROPS.crate): a 0.7 m box,
// each face a panel inside a darker frame, split by a diagonal brace line.
// Origin at the centre of the box, which is where the map and the
// snapshots put a prop.

import { BoxGeometry, type BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { PROPS } from '@portfolio/arena-core';
import { WOOD, WOOD_DARK, WOOD_FRAME } from './palette';

/** Where each face's grid lines fall, as fractions of the side: a 6 cm frame round a panel. */
const FRAME = 0.06 / 0.7;

export function crateGeometry(): BufferGeometry {
  const side = PROPS.crate.half[0] * 2;
  // Three cells across each face: frame, panel, frame.
  const g = new BoxGeometry(1, 1, 1, 3, 3, 3).toNonIndexed();
  g.deleteAttribute('uv');
  const p = g.getAttribute('position');
  // Pull the inner grid lines out to the frame width.
  const remap = (u: number) => (Math.abs(u) > 0.49 ? u : Math.sign(u) * (0.5 - FRAME));
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, remap(p.getX(i)) * side, remap(p.getY(i)) * side, remap(p.getZ(i)) * side);
  }
  const n = g.getAttribute('normal');
  const colors = new Float32Array(p.count * 3);
  const frame = new Color(WOOD_FRAME);
  const plank = [new Color(WOOD), new Color(WOOD_DARK).lerp(new Color(WOOD), 0.55)];
  const edge = side / 2 - FRAME * side - 1e-4;
  for (let t = 0; t < p.count; t += 3) {
    // The triangle's centre, in the two axes across its face.
    const cx = (p.getX(t) + p.getX(t + 1) + p.getX(t + 2)) / 3;
    const cy = (p.getY(t) + p.getY(t + 1) + p.getY(t + 2)) / 3;
    const cz = (p.getZ(t) + p.getZ(t + 1) + p.getZ(t + 2)) / 3;
    const ax = Math.abs(n.getX(t));
    const ay = Math.abs(n.getY(t));
    const [u, v] = ax > 0.5 ? [cz, cy] : ay > 0.5 ? [cx, cz] : [cx, cy];
    const inner = Math.abs(u) < edge && Math.abs(v) < edge;
    // Inside the frame, the panel's two triangles in two tones: a diagonal brace line.
    const c = !inner ? frame : ay > 0.5 ? plank[0] : plank[(t / 3) % 2];
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (t + k) * 3);
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return g;
}
