// The first-person view model: the suited arms holding the current weapon,
// drawn in Stage's overlay scene (after a depth clear, so it never clips into
// walls). The overlay camera sits at the origin looking down -Z
// (`viewmodelCamera`); everything here is placed in that camera's space.
// Animations: an idle sway and a walk bob (both off when the bob setting is
// off), lowering and raising on a weapon switch, the crowbar swing, the
// gauss gun's kick on a shot (harder for a charged one), its coil drum
// spinning up and its core heating while it charges, the shotgun's kick and
// its pump, the left hand racking the fore-end back and forth, its muzzle
// flash (a star and a flame lit by a point light on the arms) and the spent
// shells the pump throws out, and for the bombs the
// arm drawing back while the pin is out, the throw (or an underhand lob), and
// the next bomb coming up into the empty hand.

import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  type Scene,
  Vector2,
  Vector3,
} from 'three';
import { SHOTGUN, TICK_HZ, type BombKind, type WeaponSlot } from '@portfolio/arena-core';
import { flashBody, grenadeBody, smokeBody } from './models/bombs';
import type { Disposer } from '../explorer/scene/disposer';
import { crowbarGeometry } from './models/crowbar';
import {
  CORE_COLOR,
  CORE_HOT,
  gaussBody,
  gaussCore,
  gaussVane,
  VANE_SPIN,
  vaneMatrix,
} from './models/gauss';
import { model, piece } from './models/kit';
import { SHOTGUN_MUZZLE, SHOTGUN_PORT, shotgunBody, shotgunShell } from './models/shotgun';
import { flashTexture } from './shot-fx';
import { EMERALD, GLOVE, SUIT, SUIT_SHADOW } from './models/palette';

/** Seconds. */
export const VIEW_ANIM = {
  lower: 0.15,
  raise: 0.2,
  windup: 0.06,
  strike: 0.09,
  recover: 0.22,
  recoil: 0.28,
  /** The shotgun's pump: the fore-end back, then forward. */
  pump: 0.3,
  /** The throwing arm's swing forward, and the empty hand before the next bomb comes up. */
  toss: 0.22,
  empty: 0.35,
  /** Seconds the arm takes to draw fully back with the pin out. */
  draw: 0.4,
  /** The shotgun's muzzle flash, single and double. */
  flash: 0.05,
  doubleFlash: 0.075,
  /** A spent shell's flight before it is gone below the screen. */
  shell: 0.9,
} as const;

/** The muzzle light's peak (candela) on a single and a double blast. */
const FLASH_LIGHT = { single: 0.5, double: 0.9 } as const;
const SHELLS = 4;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const FOV = 54;
/** Half the visible height at 1 m in front of the overlay camera. */
const TAN = Math.tan((FOV / 2) * (Math.PI / 180));

/**
 * Where the crowbar's grip lands on screen, in normalised device coordinates
 * (-1 left or bottom, +1 right or top), and how much the arms are shrunk about
 * it. Wide screens keep the weapon low in the bottom-right quarter; a portrait
 * phone keeps it left of the touch buttons (bottom right, about 160 px wide)
 * and below the crosshair. Aspects in between blend the two. Either way the
 * grip then moves left, if it must, until the hand clears the HUD's weapons
 * panel (PANEL).
 */
const LAYOUT = {
  wide: { aspect: 16 / 9, x: 0.62, y: -0.95, scale: 0.56 },
  tall: { aspect: 9 / 19.5, x: 0.07, y: -1.0, scale: 0.4 },
} as const;
/**
 * The HUD's weapons panel in CSS px (hud/hud.css `.arena-weapons`): its size
 * and its offsets from the right and bottom edges, above and below the HUD's
 * 640 px breakpoint.
 */
const PANEL = {
  wide: { w: 440, h: 74, right: 18, bottom: 18 },
  narrow: { w: 294, h: 56, right: 10, bottom: 12 },
} as const;
/** The glove's reach right of the grip, as a share of the screen height per unit of scale. */
const GLOVE_REACH = 0.1;
/** The weapon-1 right hand's rest, which LAYOUT places. */
const ANCHOR = { x: 0.3, y: -0.29, z: -0.6 } as const;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The overlay camera the view model is placed for: at the origin, looking down -Z. */
export function viewmodelCamera(aspect = 1): PerspectiveCamera {
  return new PerspectiveCamera(FOV, aspect, 0.01, 10);
}

/** A forearm in the hand's frame: the glove at the origin, the sleeve reaching back along +Z. */
function armGeometry(patch: boolean): BufferGeometry {
  const pieces = [
    piece(new BoxGeometry(0.085, 0.1, 0.1), GLOVE),
    // Fingers curled round the grip, and the thumb over them.
    piece(new BoxGeometry(0.08, 0.05, 0.07), GLOVE, { y: -0.045, z: -0.04, rx: 0.6 }),
    piece(new BoxGeometry(0.03, 0.03, 0.07), GLOVE, { x: -0.045, y: 0.02, z: -0.04, ry: 0.3 }),
    piece(new BoxGeometry(0.11, 0.12, 0.06), SUIT_SHADOW, { z: 0.08 }),
    piece(new BoxGeometry(0.1, 0.11, 0.5), SUIT, { z: 0.35, sx: 1.05 }),
  ];
  if (patch) pieces.push(piece(new BoxGeometry(0.012, 0.06, 0.07), EMERALD, { x: -0.056, z: 0.5 }));
  return model(pieces);
}

interface Rest {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

/**
 * Where each hand rests, per weapon, in camera space. `wrist` pitches the right
 * forearm down and back from the glove (radians), so it hangs below the gun
 * rather than running straight back along it and hiding the glove from the eye.
 */
const HANDS: Partial<Record<WeaponSlot, { right: Rest; left: Rest | null; wrist?: number }>> = {
  1: { right: { x: 0.3, y: -0.29, z: -0.6, rx: 0.15, ry: 0.25, rz: 0.3 }, left: null },
  2: {
    right: { x: 0.26, y: -0.25, z: -0.62, rx: 0.1, ry: 0.4, rz: -0.15 },
    left: { x: 0.115, y: -0.235, z: -0.78, rx: 0.4, ry: -0.75, rz: -0.4 },
    wrist: 0.7,
  },
  3: {
    right: { x: 0.26, y: -0.31, z: -0.64, rx: 0.12, ry: 0.42, rz: 0.08 },
    left: { x: 0.1, y: -0.26, z: -0.8, rx: 0.4, ry: -0.75, rz: -0.4 },
    wrist: 0.7,
  },
  4: { right: { x: 0.28, y: -0.27, z: -0.58, rx: 0.25, ry: 0.2, rz: 0.15 }, left: null },
};
const hands = (slot: WeaponSlot) => HANDS[slot] ?? HANDS[1]!;

export class Viewmodel {
  /** The whole view model; L1 may hide it (death, pause). */
  readonly root = new Group();
  /** Shrinks the arms about the grip and puts the grip at LAYOUT's spot for the screen's aspect. */
  private readonly place = new Group();
  private readonly sway = new Group();
  private readonly right = new Group();
  private readonly left = new Group();
  private readonly rightArm: Mesh;
  private readonly crowbar: Mesh;
  private readonly gun = new Group();
  private readonly shotgun: Mesh;
  /** The muzzle flash: a star facing the eye and two crossed flame planes along the barrel. */
  private readonly flash = new Group();
  private readonly flashLight = new PointLight('#ffcf7a', 0, 0, 2);
  private flashLife: number = VIEW_ANIM.flash;
  private flashBig = 1;
  private readonly shellMeshes: Mesh[] = [];
  private readonly shellState: { v: Vector3; spin: Vector3; t: number }[] = [];
  private nextShell = 0;
  private shellsDue = 0;
  private readonly tmp = new Vector3();
  private readonly tmpQ = new Quaternion();
  /** One bomb mesh per kind, held in the fist. */
  private readonly bombs: Mesh[] = [];
  private bombKind: BombKind = 0;
  private bombHeld = true;
  private pinned = false;
  private drawK = 0;
  private tossT = Infinity;
  private lob = false;
  private readonly vanes: InstancedMesh;
  private readonly coreMaterial: MeshBasicMaterial;
  private readonly hemi: HemisphereLight;
  private readonly sun: DirectionalLight;
  private readonly vaneM = new Matrix4();
  private readonly identity = new Matrix4();
  private readonly coreBase = new Color(CORE_COLOR);
  private readonly coreHot = new Color(CORE_HOT);

  private weapon: WeaponSlot = 1;
  private pending: WeaponSlot | null = null;
  private switchT = Infinity;
  private swingT = Infinity;
  private shotT = Infinity;
  /** Seconds since the shotgun's pump started; the pump starts `pumpIn` after a shot. */
  private pumpT = Infinity;
  private pumpIn = Infinity;
  /** The last shot's kick: 1 for a full charge, less for a primary. */
  private kick = 0.4;
  private hold = 0;
  private holdTarget = 0;
  private spin = 0;
  private phase = 0;
  private time = 0;
  private bobAmp = 0;
  private readonly screen = new Vector2();
  private width = 0;
  private height = 0;

  constructor(overlay: Scene, disposer: Disposer) {
    const flat = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8 }),
    );
    const satin = disposer.track(
      new MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        roughness: 0.5,
        metalness: 0.1,
      }),
    );
    this.coreMaterial = disposer.track(new MeshBasicMaterial({ color: CORE_COLOR }));
    const mesh = (g: BufferGeometry, m: MeshStandardMaterial | MeshBasicMaterial) =>
      new Mesh(disposer.track(g), m);

    const rightArm = mesh(armGeometry(false), flat);
    this.rightArm = rightArm;
    // The canvas size, read as the arm is drawn: the layout follows a resize
    // from the next frame, with no call needed from the session.
    rightArm.frustumCulled = false;
    rightArm.onBeforeRender = (renderer) => {
      renderer.getSize(this.screen);
      if (this.screen.x !== this.width || this.screen.y !== this.height) {
        this.layout(this.screen.x, this.screen.y);
      }
    };
    this.right.add(rightArm);
    this.left.add(mesh(armGeometry(true), flat));

    // The bar rises out of the top of the fist, the hook curling to the left.
    this.crowbar = mesh(crowbarGeometry(), flat);
    this.crowbar.rotation.set(1.25, 0, -Math.PI / 2);
    this.right.add(this.crowbar);

    this.gun.add(mesh(gaussBody(), flat));
    this.gun.add(mesh(gaussCore(), this.coreMaterial));
    this.vanes = disposer.track(new InstancedMesh(disposer.track(gaussVane()), satin, 3));
    this.vanes.frustumCulled = false;
    this.gun.add(this.vanes);
    this.gun.position.set(0, -0.01, 0);
    this.right.add(this.gun);

    this.shotgun = mesh(shotgunBody(), flat);
    this.shotgun.position.set(0, -0.01, 0);
    this.right.add(this.shotgun);
    const flashMat = disposer.track(
      new MeshBasicMaterial({
        map: disposer.track(flashTexture()),
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const star = new Mesh(disposer.track(new PlaneGeometry(0.34, 0.34)), flashMat);
    this.flash.add(star);
    for (const rz of [0, Math.PI / 2]) {
      // A flame plane lying along the barrel, reaching forward from the muzzle.
      const flame = new Mesh(disposer.track(new PlaneGeometry(0.16, 0.42)), flashMat);
      flame.rotation.set(-Math.PI / 2, 0, 0);
      const holder = new Group();
      holder.rotation.z = rz;
      flame.position.z = -0.17;
      holder.add(flame);
      this.flash.add(holder);
    }
    this.flash.position.set(0, SHOTGUN_MUZZLE.y, SHOTGUN_MUZZLE.z - 0.01);
    this.flash.visible = false;
    this.shotgun.add(this.flash);
    // The light hangs off the hand, not the gun, so it stays in the scene (at zero when unlit)
    // whatever weapon is out, and the overlay's shaders never recompile for it.
    this.flashLight.position.set(0, SHOTGUN_MUZZLE.y + 0.02, SHOTGUN_MUZZLE.z + 0.05);
    this.right.add(this.flashLight);
    for (const g of [grenadeBody(), smokeBody(), flashBody()]) {
      const m = mesh(g, flat);
      // Real size is 7 to 12 cm; the fist is drawn a little large, so the bomb is too.
      m.scale.setScalar(1.15);
      m.position.set(0, 0.04, -0.03);
      m.rotation.set(0.2, 0, 0);
      m.visible = false;
      this.bombs.push(m);
      this.right.add(m);
    }

    this.sway.add(this.right, this.left);
    this.place.add(this.sway);
    const shellGeometry = disposer.track(shotgunShell());
    for (let i = 0; i < SHELLS; i++) {
      const m = new Mesh(shellGeometry, flat);
      m.visible = false;
      m.frustumCulled = false;
      this.shellMeshes.push(m);
      this.shellState.push({ v: new Vector3(), spin: new Vector3(), t: Infinity });
      this.place.add(m);
    }
    this.root.add(this.place);
    this.layout(1280, 720);
    // The overlay has no light of its own: a soft sky fill and a key from above right.
    this.hemi = new HemisphereLight('#ffffff', '#78716c', 2.2);
    this.sun = new DirectionalLight('#fff1dc', 2.0);
    this.sun.position.set(0.3, 0.8, 1);
    this.root.add(this.hemi, this.sun);
    overlay.add(this.root);
    disposer.add(() => overlay.remove(this.root));
    this.show(1);
    this.frame(0, 0, true);
  }

  setWeapon(slot: WeaponSlot): void {
    if (slot === (this.pending ?? this.weapon)) return;
    this.pending = slot;
    // Lower from wherever the current raise has got to.
    this.switchT = 0;
  }

  /** Slot 4: the selected kind, whether any of it is left, and whether its pin is out. */
  bomb(kind: BombKind, held: boolean, pinned: boolean): void {
    this.bombKind = kind;
    this.bombHeld = held;
    this.pinned = pinned;
  }

  /** The arm throws (or lobs underhand); the hand stays empty a moment. */
  toss(lob: boolean): void {
    this.tossT = 0;
    this.lob = lob;
    this.pinned = false;
  }

  swing(): void {
    if (this.weapon === 1) this.swingT = 0;
  }

  /** A gauss shot: `charged` kicks the full amount, a primary less. */
  shot(charged: boolean): void {
    if (this.weapon !== 2) return;
    this.shotT = 0;
    this.kick = charged ? 1 : 0.35;
  }

  /** A shotgun blast: the double kicks harder; the pump racks after HL's delay. */
  shotgunShot(double: boolean): void {
    if (this.weapon !== 3) return;
    this.shotT = 0;
    this.kick = double ? 1 : 0.75;
    this.pumpT = Infinity;
    this.pumpIn = (double ? SHOTGUN.doublePumpAfter : SHOTGUN.pumpAfter) / TICK_HZ;
    this.flashLife = double ? VIEW_ANIM.doubleFlash : VIEW_ANIM.flash;
    this.flashBig = double ? 1.45 : 1;
    this.flash.rotation.z = Math.random() * Math.PI * 2;
    this.shellsDue = double ? 2 : 1;
  }

  /** The gun's charge, 0 idle to 1 full: spins the drum and heats the core. */
  charge(k: number): void {
    this.holdTarget = clamp(k, 0, 1);
  }

  /** Dims the overlay's lights with the street's dusk (0 day, 1 dusk). */
  theme(t: number): void {
    this.hemi.intensity = 2.2 - 0.7 * t;
    this.sun.intensity = 2.0 - 0.9 * t;
  }

  /** Per frame: `speed` is the horizontal speed in m/s; `bob` false keeps the arms still. */
  frame(dt: number, speed: number, bob: boolean): void {
    this.time += dt;
    this.swingT += dt;
    this.shotT += dt;
    this.pumpT += dt;
    if (this.pumpIn !== Infinity) {
      this.pumpIn -= dt;
      if (this.pumpIn <= 0) {
        this.pumpIn = Infinity;
        this.pumpT = 0;
      }
    }
    // The pump throws the spent shells out a little after it starts back.
    if (
      this.shellsDue > 0 &&
      this.pumpT !== Infinity &&
      this.pumpT >= VIEW_ANIM.pump * 0.35 &&
      this.weapon === 3
    ) {
      for (let i = 0; i < this.shellsDue; i++) this.ejectShell(i);
      this.shellsDue = 0;
    }
    this.tossT += dt;
    this.frameShells(dt);
    this.drawK = clamp(this.drawK + (this.pinned ? dt / VIEW_ANIM.draw : -dt * 8), 0, 1);
    this.hold += (this.holdTarget - this.hold) * Math.min(1, dt * 12);
    this.spin = (this.spin + dt * VANE_SPIN * this.hold) % (Math.PI * 2);

    // Weapon switch: lower, swap, raise.
    let drop = 0;
    if (this.switchT < VIEW_ANIM.lower + VIEW_ANIM.raise) {
      this.switchT += dt;
      if (this.switchT < VIEW_ANIM.lower) drop = smooth(this.switchT / VIEW_ANIM.lower);
      else {
        if (this.pending !== null) {
          this.show(this.pending);
          this.pending = null;
        }
        drop = 1 - smooth(clamp((this.switchT - VIEW_ANIM.lower) / VIEW_ANIM.raise, 0, 1));
      }
    }

    // Bob: one sway per stride, scaled by speed; a slow breathing sway at rest.
    const amp = bob ? clamp(speed / 8.13, 0, 1) : 0;
    this.bobAmp += (amp - this.bobAmp) * Math.min(1, dt * 8);
    this.phase = (this.phase + dt * (speed / 1.6) * Math.PI * 2) % (Math.PI * 2);
    const breathe = bob ? 0.004 * Math.sin(this.time * 1.7) : 0;
    this.sway.position.set(
      Math.sin(this.phase) * 0.014 * this.bobAmp,
      -Math.abs(Math.cos(this.phase)) * 0.012 * this.bobAmp + breathe - drop * 0.32,
      0,
    );
    this.sway.rotation.set(-drop * 0.5, 0, Math.sin(this.phase) * 0.01 * this.bobAmp);

    const r = hands(this.weapon).right;
    this.right.position.set(r.x, r.y, r.z);
    this.right.rotation.set(r.rx, r.ry, r.rz);
    if (this.weapon === 1) this.animateSwing();
    else if (this.weapon === 3) this.animateShotgun();
    else if (this.weapon === 4) this.animateBomb();
    else this.animateGun();
    const l = hands(this.weapon).left;
    if (l) {
      this.left.position.set(l.x, l.y, l.z);
      this.left.rotation.set(l.rx, l.ry, l.rz);
      if (this.weapon === 2) this.left.position.z += this.recoil() * 0.6;
      if (this.weapon === 3) this.left.position.z += this.recoil() * 0.12 + this.pump() * 0.09;
    }
  }

  /** Places the arms for a canvas of `width` x `height` CSS px. */
  private layout(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (!width || !height) return;
    const aspect = width / height;
    const { wide, tall } = LAYOUT;
    // Blend on the log of the aspect, so a square screen sits halfway.
    const k = clamp(Math.log(wide.aspect / aspect) / Math.log(wide.aspect / tall.aspect), 0, 1);
    const mix = (a: number, b: number) => a + (b - a) * k;
    const scale = mix(wide.scale, tall.scale);
    // Keep the hand left of the weapons panel.
    const panel = width > 640 ? PANEL.wide : PANEL.narrow;
    const maxPx = width - panel.right - panel.w - GLOVE_REACH * height * scale;
    const x = Math.min(mix(wide.x, tall.x), (maxPx / width) * 2 - 1);
    // Shrinking about the camera would change nothing on screen, so the arms
    // shrink about the grip, which stays at its depth and moves to its spot.
    const depth = -ANCHOR.z;
    const gx = x * TAN * depth * aspect;
    const gy = mix(wide.y, tall.y) * TAN * depth;
    this.place.scale.setScalar(scale);
    this.place.position.set(gx - ANCHOR.x * scale, gy - ANCHOR.y * scale, ANCHOR.z * (1 - scale));
  }

  private show(slot: WeaponSlot) {
    this.weapon = slot;
    this.crowbar.visible = slot === 1;
    this.gun.visible = slot === 2;
    this.shotgun.visible = slot === 3;
    this.pumpIn = Infinity;
    this.pumpT = Infinity;
    this.shellsDue = 0;
    this.left.visible = hands(slot).left !== null;
    this.rightArm.rotation.x = hands(slot).wrist ?? 0;
    if (slot !== 4) for (const m of this.bombs) m.visible = false;
  }

  private animateBomb() {
    const { toss, empty } = VIEW_ANIM;
    const t = this.tossT;
    // Out of the hand from the release until the next one comes up.
    const gone = t < toss + empty;
    this.bombs.forEach((m, i) => (m.visible = i === this.bombKind && this.bombHeld && !gone));
    const d = smooth(this.drawK);
    // Pin out: the arm draws back and up, ready to throw.
    this.right.position.x += d * 0.04;
    this.right.position.y += d * 0.08;
    this.right.position.z += d * 0.12;
    this.right.rotation.x -= d * 0.7;
    if (t < toss) {
      // The throw: forward and down from the drawn-back pose (low and up for a lob).
      const k = Math.sin((t / toss) * Math.PI);
      const s = this.lob ? -1 : 1;
      this.right.position.z -= k * 0.22;
      this.right.position.y += s * k * 0.04 - (this.lob ? 0.08 * k : 0);
      this.right.rotation.x += s * k * 0.9;
    } else if (gone) {
      // The empty hand drops, then the next bomb rises with it.
      const k = clamp((t - toss) / empty, 0, 1);
      this.right.position.y -= (1 - smooth(k)) * 0.18;
    }
  }

  private animateSwing() {
    const t = this.swingT;
    const { windup, strike, recover } = VIEW_ANIM;
    let k = 0;
    let pull = 0;
    if (t < windup) pull = smooth(t / windup);
    else if (t < windup + strike) {
      pull = 1 - smooth((t - windup) / strike);
      k = smooth((t - windup) / strike);
    } else if (t < windup + strike + recover) k = 1 - smooth((t - windup - strike) / recover);
    // Wind up: up and back to the right. Strike: across and down to the left.
    this.right.position.x += pull * 0.05 - k * 0.2;
    this.right.position.y += pull * 0.06 - k * 0.04;
    this.right.position.z += pull * 0.05 - k * 0.12;
    this.right.rotation.x += pull * 0.4 - k * 1.1;
    this.right.rotation.y += k * 0.5;
    this.right.rotation.z += pull * -0.3 + k * 0.7;
  }

  private recoil(): number {
    const t = this.shotT;
    if (t >= VIEW_ANIM.recoil) return 0;
    // A sharp kick that eases back, scaled by the shot.
    const k =
      t < 0.04
        ? t / 0.04
        : Math.exp(-(t - 0.04) * 14) * (1 - (t - 0.04) / (VIEW_ANIM.recoil - 0.04));
    return k * this.kick;
  }

  /** 0 to 1 and back over VIEW_ANIM.pump: how far the fore-end is racked. */
  private pump(): number {
    const t = this.pumpT / VIEW_ANIM.pump;
    if (t >= 1) return 0;
    return t < 0.45 ? smooth(t / 0.45) : 1 - smooth((t - 0.45) / 0.55);
  }

  private animateShotgun() {
    const k = this.recoil();
    // A shot slams the gun back into the shoulder and throws its muzzle up and a
    // little right; the pump tips it a little.
    this.right.position.z += k * 0.13;
    this.right.position.y += k * 0.035;
    this.right.position.x += k * 0.012;
    this.right.rotation.x += k * 0.55 + this.pump() * 0.06;
    this.right.rotation.z -= k * 0.06;
    // The flash: full at the shot, shrinking and fading out over its life.
    const f = this.shotT < this.flashLife ? 1 - this.shotT / this.flashLife : 0;
    this.flash.visible = f > 0;
    this.flash.scale.setScalar(this.flashBig * (0.7 + 0.3 * f));
    this.flashLight.intensity = f * (this.flashBig > 1 ? FLASH_LIGHT.double : FLASH_LIGHT.single);
  }

  /** A spent shell from the ejection port, thrown right, up and a little back in the view. */
  private ejectShell(i: number) {
    const n = this.nextShell;
    this.nextShell = (n + 1) % SHELLS;
    const m = this.shellMeshes[n];
    const s = this.shellState[n];
    this.root.updateMatrixWorld(true);
    this.shotgun.localToWorld(this.tmp.set(SHOTGUN_PORT.x, SHOTGUN_PORT.y, SHOTGUN_PORT.z));
    this.place.worldToLocal(this.tmp);
    m.position.copy(this.tmp);
    this.shotgun.getWorldQuaternion(m.quaternion);
    m.quaternion.premultiply(this.place.getWorldQuaternion(this.tmpQ).invert());
    s.v.set(1.1 + Math.random() * 0.3 - i * 0.25, 1.3 + Math.random() * 0.3 + i * 0.2, 0.25);
    s.spin.set(Math.random() * 6 - 3, 14 + Math.random() * 6, Math.random() * 6 - 3);
    s.t = 0;
    m.visible = true;
  }

  private frameShells(dt: number) {
    for (let i = 0; i < SHELLS; i++) {
      const s = this.shellState[i];
      const m = this.shellMeshes[i];
      if (s.t === Infinity) continue;
      s.t += dt;
      if (s.t >= VIEW_ANIM.shell) {
        s.t = Infinity;
        m.visible = false;
        continue;
      }
      s.v.y -= 6 * dt;
      m.position.addScaledVector(s.v, dt);
      m.rotation.x += s.spin.x * dt;
      m.rotation.y += s.spin.y * dt;
      m.rotation.z += s.spin.z * dt;
    }
  }

  private animateGun() {
    const k = this.recoil();
    // A charge shivers the gun a little; a shot kicks it back and up.
    const shiver = this.hold > 0.05 ? Math.sin(this.time * 90) * 0.0025 * this.hold : 0;
    this.right.position.x += shiver;
    this.right.position.z += k * 0.07;
    this.right.position.y += k * 0.015;
    this.right.rotation.x += k * 0.2;
    for (let i = 0; i < 3; i++)
      this.vanes.setMatrixAt(i, vaneMatrix(this.vaneM, this.identity, i, this.spin));
    this.vanes.instanceMatrix.needsUpdate = true;
    const glow = 1 + 0.8 * this.hold + 1.5 * k;
    this.coreMaterial.color.copy(this.coreBase).lerp(this.coreHot, this.hold).multiplyScalar(glow);
  }
}
