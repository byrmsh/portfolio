// The hazard-suit researcher: everyone's player model. About a dozen rigid
// parts, each its own geometry with its joint at the origin, posed by
// matrices (no skinning), so every player in the room draws as one instanced
// mesh per part. Proportions follow the movement hull: 1.83 m tall, the
// shoulders about 0.55 m wide, a head 1.15 times human size behind big round
// glasses. It faces -Z (yaw 0) with its right hand on +X.
//
// Parts that come in pairs (forearms, thighs, shins) are symmetric about
// their own x = 0, so both sides share one geometry without mirroring. The
// upper arms are two geometries because only the left sleeve carries the
// emerald patch.

import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  Euler,
  DodecahedronGeometry,
  IcosahedronGeometry,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';
import { model, piece } from './kit';
import {
  BAND,
  BOOT,
  EMERALD,
  FRAME,
  GLOVE,
  GRABBER_GREY,
  INK,
  LENS,
  SKIN,
  SKIN_SHADOW,
  SUIT,
  SUIT_SHADOW,
  WHITE,
} from './palette';

export const Part = {
  Pelvis: 0,
  Torso: 1,
  Head: 2,
  Hair: 3,
  Glasses: 4,
  UpperArmL: 5,
  UpperArmR: 6,
  Forearm: 7,
  Thigh: 8,
  Shin: 9,
} as const;
export const PART_COUNT = 10;
/** Instances of each part per player (the paired parts draw twice). */
export const PART_INSTANCES = [1, 1, 1, 1, 1, 1, 1, 2, 2, 2] as const;

/** Joint positions in metres, each relative to its parent joint. */
export const RIG = {
  hipY: 0.95,
  hipX: 0.1,
  hipDrop: 0.03,
  thigh: 0.44,
  shin: 0.48,
  waistY: 0.06,
  shoulderX: 0.29,
  shoulderY: 0.43,
  upperArm: 0.29,
  forearm: 0.27,
  neckY: 0.46,
  /** The grip in the forearm's frame. */
  grip: 0.33,
  /** The head's centre in the neck frame (name tags sit above it). */
  headY: 0.2,
} as const;

/**
 * A box whose top and bottom faces have their own size: a tapered torso or
 * limb in 12 triangles. Height h, centred on y = 0.
 */
function frustum(
  wTop: number,
  dTop: number,
  wBot: number,
  dBot: number,
  h: number,
): BufferGeometry {
  const g = new BoxGeometry(1, 1, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0;
    p.setXYZ(i, p.getX(i) * (top ? wTop : wBot), p.getY(i) * h, p.getZ(i) * (top ? dTop : dBot));
  }
  return g;
}

/** A wedge: a triangular prism lying along x, apex up. */
const wedge = (len: number, r: number) =>
  new CylinderGeometry(r, r, len, 3, 1).rotateZ(Math.PI / 2);

function pelvis(): BufferGeometry {
  return model([
    piece(frustum(0.38, 0.25, 0.34, 0.24, 0.2), SUIT, { y: -0.02 }),
    // Belt.
    piece(new BoxGeometry(0.4, 0.05, 0.27), SUIT_SHADOW, { y: 0.06 }),
    // The air-filter canister on the right hip.
    piece(new CylinderGeometry(0.045, 0.045, 0.12, 6), GRABBER_GREY, { x: 0.215, y: 0.0, z: 0.02 }),
  ]);
}

function torso(): BufferGeometry {
  const h = 0.46;
  return model([
    piece(frustum(0.52, 0.28, 0.42, 0.25, h), SUIT, { y: h / 2 }),
    // The reflective chest band.
    piece(frustum(0.505, 0.285, 0.495, 0.28, 0.055), BAND, { y: 0.27 }),
    // Collar.
    piece(new CylinderGeometry(0.1, 0.12, 0.05, 8, 1, true), SUIT_SHADOW, { y: h }),
    // The π emblem, centred on the chest above the band: a white disc and three dark strokes.
    piece(new CircleGeometry(0.068, 12), WHITE, { y: 0.375, z: -0.141, ry: Math.PI }),
    piece(new PlaneGeometry(0.09, 0.016), INK, { y: 0.4, z: -0.143, ry: Math.PI }),
    piece(new PlaneGeometry(0.015, 0.075), INK, {
      x: -0.021,
      y: 0.36,
      z: -0.143,
      ry: Math.PI,
      rz: 0.06,
    }),
    piece(new PlaneGeometry(0.015, 0.075), INK, {
      x: 0.021,
      y: 0.36,
      z: -0.143,
      ry: Math.PI,
      rz: -0.12,
    }),
    // The radio clipped to the left shoulder strap.
    piece(new BoxGeometry(0.06, 0.09, 0.035), INK, { x: -0.185, y: 0.4, z: -0.142 }),
    piece(new BoxGeometry(0.012, 0.07, 0.012), INK, { x: -0.2, y: 0.47, z: -0.142 }),
    piece(new PlaneGeometry(0.035, 0.012), EMERALD, {
      x: -0.185,
      y: 0.425,
      z: -0.161,
      ry: Math.PI,
    }),
  ]);
}

function head(): BufferGeometry {
  const big = 1.15;
  return model([
    piece(new CylinderGeometry(0.055, 0.06, 0.09, 6, 1, true), SKIN_SHADOW, { y: 0.04 }),
    piece(new DodecahedronGeometry(1, 0), SKIN, {
      y: RIG.headY,
      sx: 0.125 * big,
      sy: 0.15 * big,
      sz: 0.14 * big,
    }),
    // Nose and ears.
    piece(new BoxGeometry(0.04, 0.05, 0.05), SKIN_SHADOW, { y: 0.17, z: -0.16 }),
    piece(new BoxGeometry(0.03, 0.06, 0.04), SKIN_SHADOW, { x: 0.142, y: 0.19 }),
    piece(new BoxGeometry(0.03, 0.06, 0.04), SKIN_SHADOW, { x: -0.142, y: 0.19 }),
    // A small lopsided grin.
    piece(new BoxGeometry(0.07, 0.012, 0.01), INK, { x: 0.01, y: 0.105, z: -0.145, rz: -0.12 }),
  ]);
}

function hair(): BufferGeometry {
  // White, so each player's instance colour is their hair colour.
  return model([
    piece(new IcosahedronGeometry(1, 0), WHITE, {
      y: 0.245,
      z: 0.03,
      sx: 0.158,
      sy: 0.15,
      sz: 0.155,
    }),
    piece(wedge(0.16, 0.05), WHITE, { y: 0.365, z: -0.07, rx: -0.5 }),
    piece(wedge(0.14, 0.05), WHITE, { x: 0.03, y: 0.385, z: 0.0, rx: -0.2, ry: 0.3 }),
    piece(wedge(0.12, 0.045), WHITE, { x: -0.06, y: 0.375, z: 0.06, rx: 0.3, ry: -0.4 }),
  ]);
}

function glasses(): BufferGeometry {
  const y = 0.205;
  const z = -0.178;
  const ring = (x: number) => [
    // The rim: a short open tube round the lens.
    piece(new CylinderGeometry(0.058, 0.058, 0.018, 8, 1, true), FRAME, {
      x,
      y,
      z,
      rx: Math.PI / 2,
    }),
    piece(new CircleGeometry(0.05, 8), LENS, { x, y, z: z + 0.004, ry: Math.PI }),
    // The eye behind the lens, drawn on it: comic, and readable from afar.
    piece(new PlaneGeometry(0.02, 0.026), INK, {
      x: x * 0.85,
      y: y - 0.005,
      z: z - 0.002,
      ry: Math.PI,
    }),
  ];
  return model([
    ...ring(0.068),
    ...ring(-0.068),
    piece(new BoxGeometry(0.03, 0.012, 0.012), FRAME, { y: y + 0.01, z }),
  ]);
}

function upperArm(left: boolean): BufferGeometry {
  const len = RIG.upperArm;
  const pieces = [
    piece(new BoxGeometry(0.15, 0.1, 0.16), SUIT, { y: -0.03 }),
    piece(frustum(0.13, 0.135, 0.115, 0.12, len), SUIT, { y: -len / 2 }),
  ];
  // The emerald site-accent patch on the outside of the left sleeve (-x).
  if (left) pieces.push(piece(new BoxGeometry(0.012, 0.07, 0.07), EMERALD, { x: -0.068, y: -0.1 }));
  return model(pieces);
}

function forearm(): BufferGeometry {
  const len = RIG.forearm;
  return model([
    piece(frustum(0.115, 0.12, 0.1, 0.105, len), SUIT, { y: -len / 2 }),
    // Cuff.
    piece(new BoxGeometry(0.125, 0.05, 0.13), SUIT_SHADOW, { y: -len + 0.03 }),
    // Glove: palm and a chunky row of fingers bent forward.
    piece(new BoxGeometry(0.09, 0.09, 0.1), GLOVE, { y: -len - 0.04 }),
    piece(new BoxGeometry(0.085, 0.05, 0.08), GLOVE, { y: -len - 0.1, z: -0.025, rx: 0.5 }),
  ]);
}

function thigh(): BufferGeometry {
  const len = RIG.thigh;
  return model([piece(frustum(0.17, 0.18, 0.145, 0.15, len + 0.04), SUIT, { y: -len / 2 })]);
}

function shin(): BufferGeometry {
  const len = RIG.shin;
  return model([
    piece(frustum(0.14, 0.145, 0.125, 0.13, 0.36), SUIT, { y: -0.17 }),
    // Knee pad.
    piece(new BoxGeometry(0.13, 0.11, 0.04), SUIT_SHADOW, { y: -0.04, z: -0.08 }),
    // The reflective shin band.
    piece(frustum(0.145, 0.15, 0.143, 0.148, 0.045), BAND, { y: -0.22 }),
    // A chunky boot: the shaft and toe box as one tapered block.
    piece(frustum(0.16, 0.2, 0.17, 0.29, 0.13), BOOT, { y: -len + 0.065, z: -0.05 }),
  ]);
}

/**
 * How far below the knee the boot's lowest corner sits with the shin tilted
 * `a` radians (+ forward), from the sole's heel and toe edges above.
 */
export function soleDepth(a: number): number {
  const sole = RIG.shin;
  const heel = -0.05 + 0.145;
  const toe = -0.05 - 0.145;
  return sole * Math.cos(a) + Math.max(heel * Math.sin(a), toe * Math.sin(a));
}

/** Every part's geometry, indexed by Part. The caller owns (and disposes) them. */
export function researcherParts(): BufferGeometry[] {
  return [
    pelvis(),
    torso(),
    head(),
    hair(),
    glasses(),
    upperArm(true),
    upperArm(false),
    forearm(),
    thigh(),
    shin(),
  ];
}

export interface LimbPose {
  /** Forward swing about the side axis, radians (+ forward). */
  pitch: number;
  /** Outward swing, radians (+ away from the body). */
  roll: number;
  /** The second joint (elbow + forward, knee - backward). */
  bend: number;
}

export interface Pose {
  /** Root on the ground: feet centre and facing. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Death: the whole body tips about the heels (+ backwards), then sinks by `sink`. */
  fall: number;
  sink: number;
  /** Added to the rest hip height (bob, crouch). */
  pelvisY: number;
  /** Pelvis and torso tilt, + leaning back (the view-pitch convention). */
  pelvisPitch: number;
  torsoPitch: number;
  torsoTwist: number;
  headPitch: number;
  armL: LimbPose;
  armR: LimbPose;
  legL: LimbPose;
  legR: LimbPose;
}

export function restPose(): Pose {
  const limb = (): LimbPose => ({ pitch: 0, roll: 0, bend: 0 });
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    fall: 0,
    sink: 0,
    pelvisY: 0,
    pelvisPitch: 0,
    torsoPitch: 0,
    torsoTwist: 0,
    headPitch: 0,
    armL: { pitch: 0.05, roll: 0.12, bend: 0.15 },
    armR: { pitch: 0.05, roll: 0.12, bend: 0.15 },
    legL: limb(),
    legR: limb(),
  };
}

/** World matrices of a posed researcher. */
export interface Posed {
  pelvis: Matrix4;
  torso: Matrix4;
  head: Matrix4;
  upperArmL: Matrix4;
  upperArmR: Matrix4;
  forearmL: Matrix4;
  forearmR: Matrix4;
  thighL: Matrix4;
  thighR: Matrix4;
  shinL: Matrix4;
  shinR: Matrix4;
  /** The right hand's grip frame (the crowbar hangs here). */
  gripR: Matrix4;
}

export function newPosed(): Posed {
  const m = () => new Matrix4();
  return {
    pelvis: m(),
    torso: m(),
    head: m(),
    upperArmL: m(),
    upperArmR: m(),
    forearmL: m(),
    forearmR: m(),
    thighL: m(),
    thighR: m(),
    shinL: m(),
    shinR: m(),
    gripR: m(),
  };
}

const tmp = new Matrix4();
const euler = new Euler();
const quat = new Quaternion();
const pos = new Vector3();
const one = new Vector3(1, 1, 1);

/** out = parent · T(x, y, z) · R, with R from Euler angles in YXZ order (twist outermost). */
function joint(
  out: Matrix4,
  parent: Matrix4,
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
): Matrix4 {
  tmp.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz, 'YXZ')), one);
  return out.multiplyMatrices(parent, tmp);
}

const root = new Matrix4();
const heel = new Matrix4();

/** Sets every matrix in `out` from `p`. */
export function poseResearcher(p: Pose, out: Posed): Posed {
  // Root: position and yaw, then the death fall about the heels (0.12 m behind the feet centre).
  root.compose(pos.set(p.x, p.y - p.sink, p.z), quat.setFromEuler(euler.set(0, p.yaw, 0)), one);
  if (p.fall !== 0) {
    joint(heel, root, 0, 0, 0.12, p.fall, 0, 0);
    root.multiplyMatrices(heel, tmp.makeTranslation(0, 0, -0.12));
  }
  joint(out.pelvis, root, 0, RIG.hipY + p.pelvisY, 0, p.pelvisPitch, 0, 0);
  joint(out.torso, out.pelvis, 0, RIG.waistY, 0, p.torsoPitch, p.torsoTwist, 0);
  joint(out.head, out.torso, 0, RIG.neckY, 0, p.headPitch, 0, 0);
  const arm = (side: 1 | -1, l: LimbPose, upper: Matrix4, fore: Matrix4) => {
    joint(upper, out.torso, side * RIG.shoulderX, RIG.shoulderY, 0, l.pitch, 0, side * l.roll);
    joint(fore, upper, 0, -RIG.upperArm, 0, l.bend, 0, 0);
  };
  arm(-1, p.armL, out.upperArmL, out.forearmL);
  arm(1, p.armR, out.upperArmR, out.forearmR);
  joint(out.gripR, out.forearmR, 0, -RIG.grip, -0.02, 0, 0, 0);
  // Legs hang from the root (not the pelvis), so pelvis tilt leaves the feet planted.
  const leg = (side: 1 | -1, l: LimbPose, thighM: Matrix4, shinM: Matrix4) => {
    joint(
      thighM,
      root,
      side * RIG.hipX,
      RIG.hipY + p.pelvisY - RIG.hipDrop,
      0,
      l.pitch,
      0,
      side * l.roll,
    );
    joint(shinM, thighM, 0, -RIG.thigh, 0, l.bend, 0, 0);
  };
  leg(-1, p.legL, out.thighL, out.shinL);
  leg(1, p.legR, out.thighR, out.shinR);
  return out;
}
