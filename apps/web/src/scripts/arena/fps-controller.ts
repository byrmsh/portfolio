// First-person input: pointer lock and mouse look, keys, touch, and the
// camera at eye height over the predicted feet. Look applies every frame;
// movement and buttons are sampled once per 30 Hz tick into the INPUT the
// server will simulate, so prediction and server see the same command. An
// input carrying a fresh click aims with the view at the click.

import {
  Buttons,
  dequantYaw,
  eyeHeight,
  moveCmdOf,
  quantPitch,
  dequantPitch,
  quantYaw,
  type MoveCmd,
  type PlayerState,
  type WeaponSlot,
} from '@portfolio/arena-core';
import {
  applyKeyLook,
  applyLook,
  LookFilter,
  type LookDrops,
  type View,
} from '../../lib/arena/look';
import { PressLatch } from '../../lib/arena/press';
import { viewDeltaDeg } from '../../lib/arena/telemetry';
import type { Stage } from '../explorer/scene/stage';
import type { ArenaSettings } from './settings';
import { TouchControls } from './touch';

export interface Sample {
  cmd: MoveCmd;
  buttons: number;
  /** Radians, quantised as the wire carries them. */
  yaw: number;
  pitch: number;
  /** -127 to 127. */
  forward: number;
  side: number;
}

export interface FpsOptions {
  stage: Stage;
  settings: ArenaSettings;
  touch: boolean;
  reducedMotion: boolean;
  signal: AbortSignal;
  /** Pointer lock was lost while playing (Escape, or the window lost focus). */
  onPause(): void;
  /** A weapon key: 1 to 4, a wheel step (0 = next), or Q (-1 = the last weapon held). */
  onWeapon(slot: WeaponSlot | 0 | -1): void;
}

/** Weapon keys: slots 1 to 4 (4 again cycles the bomb kind), and Q for the next weapon. */
const WEAPON_KEYS: Record<string, WeaponSlot | 0 | -1> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
  KeyQ: -1,
};

const KEYS: Record<string, string> = {
  KeyW: 'f',
  KeyS: 'b',
  KeyA: 'l',
  KeyD: 'r',
  Space: 'jump',
  ControlLeft: 'crouch',
  KeyC: 'crouch',
  // Walk; walk held with jump is the long jump (crouch then jump, C then Space, works too).
  ShiftLeft: 'walk',
  ShiftRight: 'walk',
  KeyE: 'use',
  // Trackpad-friendly attacks: hold R to fire, hold F for alt-fire (charge the gauss gun).
  KeyR: 'fire',
  KeyF: 'alt',
  ArrowUp: 'lu',
  ArrowDown: 'ld',
  ArrowLeft: 'll',
  ArrowRight: 'lr',
};

interface Injected {
  forward?: number;
  side?: number;
  yaw?: number;
  pitch?: number;
  buttons?: number;
  until: number;
}

export class FpsController {
  view: View = { yaw: 0, pitch: 0 };
  settings: ArenaSettings;
  private readonly held = new Set<string>();
  private readonly mouse = new PressLatch();
  private touch: TouchControls | null = null;
  private injected: Injected | null = null;
  /** Pause marks inputs Paused (neutral on the server, no idle reset). */
  paused = true;
  private locking = false;
  private readonly look = new LookFilter();
  /**
   * Whether the last lock took unadjustedMovement, for telemetry: null before
   * one, and when requestPointerLock returned no Promise (Safari before 18.4
   * and other older engines), so success is unknown.
   */
  unadjusted: boolean | null = null;
  /**
   * The platform refused unadjustedMovement (NotSupportedError, and a plain
   * lock then worked: Chrome and Firefox on Linux, which have no raw deltas on
   * X11, Mozilla bug 2040261), so
   * later locks ask for a plain one straight away instead of firing a
   * pointerlockerror and asking twice each time.
   */
  private rawRefused = false;
  /** The largest turn between a click and the input that carries it (degrees), for telemetry, which zeroes it. */
  clickTurnMax = 0;
  /** Whether the last requestPointerLock returned a Promise (null before one), for telemetry. */
  lockPromise: boolean | null = null;
  /** How many times setView has set the view, so telemetry can leave those frames out of its turn stats. */
  viewResets = 0;

  constructor(private readonly o: FpsOptions) {
    this.settings = o.settings;
    const { signal } = o;
    const canvas = o.stage.canvas;
    window.addEventListener('keydown', (e) => this.key(e, true), { signal });
    window.addEventListener('keyup', (e) => this.key(e, false), { signal });
    window.addEventListener('blur', () => this.held.clear(), { signal });
    // Firefox recentres a locked cursor against the whole window, so the look
    // filter needs the window's outer size to tell its warp junk.
    const sizeLook = () =>
      this.look.setWindow(window.outerWidth, window.outerHeight, window.devicePixelRatio);
    sizeLook();
    window.addEventListener('resize', sizeLook, { signal });
    document.addEventListener(
      'mousemove',
      (e) => {
        if (!this.locked) return;
        const d = this.look.take(e.movementX, e.movementY, e.timeStamp);
        if (d) this.view = applyLook(this.view, d[0], d[1], this.settings);
      },
      { signal },
    );
    const mouseBit = (b: number) => (b === 0 ? Buttons.Fire : b === 2 ? Buttons.Alt : 0);
    document.addEventListener(
      'mousedown',
      (e) => {
        if (this.locked) this.mouse.down(mouseBit(e.button), this.view);
      },
      { signal },
    );
    document.addEventListener('mouseup', (e) => this.mouse.up(mouseBit(e.button)), { signal });
    document.addEventListener('contextmenu', (e) => this.locked && e.preventDefault(), { signal });
    document.addEventListener(
      'wheel',
      (e) => {
        if (this.locked && e.deltaY !== 0) o.onWeapon(0);
      },
      { signal, passive: true },
    );
    document.addEventListener(
      'pointerlockchange',
      (e) => {
        sizeLook();
        this.look.lockChanged(e.timeStamp);
        if (!this.locked && !this.paused && !o.touch) {
          this.held.clear();
          this.mouse.clear();
          o.onPause();
        }
      },
      { signal },
    );
    if (o.touch) {
      this.touch = new TouchControls((dx, dy) => {
        if (!this.paused) this.view = applyLook(this.view, dx, dy, this.settings);
      }, signal);
      signal.addEventListener('abort', () => this.touch?.dispose());
    }
    void canvas;
  }

  /** The look filter's drop counters, for telemetry. */
  get lookDrops(): LookDrops {
    return this.look.dropped;
  }

  /** The look filter's last raw moves and its lock-change count, for telemetry. */
  get lookFilter(): LookFilter {
    return this.look;
  }

  /** Sets the view from outside the mouse (spawn, respawn). */
  setView(v: View): void {
    this.view = v;
    this.viewResets++;
  }

  get locked(): boolean {
    return document.pointerLockElement === this.o.stage.canvas;
  }

  /** requestPointerLock({ unadjustedMovement: true }), falling back to plain; touch needs no lock. */
  async lock(): Promise<boolean> {
    if (this.o.touch) {
      this.paused = false;
      if (this.touch) this.touch.el.hidden = false;
      return true;
    }
    if (this.locked) {
      this.paused = false;
      return true;
    }
    if (this.locking) return false;
    this.locking = true;
    const canvas = this.o.stage.canvas as HTMLCanvasElement & {
      requestPointerLock(o?: { unadjustedMovement?: boolean }): Promise<void> | void;
    };
    try {
      if (this.rawRefused) {
        this.unadjusted = false;
        await canvas.requestPointerLock();
      } else {
        try {
          const r = canvas.requestPointerLock({ unadjustedMovement: true });
          this.lockPromise = r instanceof Promise;
          this.unadjusted = this.lockPromise ? true : null;
          await r;
        } catch (e) {
          const notSupported = (e as { name?: unknown } | null)?.name === 'NotSupportedError';
          this.unadjusted = false;
          await canvas.requestPointerLock();
          // Only a plain lock that then works shows the refusal was the option, not the moment.
          if (notSupported) this.rawRefused = true;
        }
      }
    } catch {
      // refused (no user gesture, or too soon after an unlock)
    } finally {
      this.locking = false;
    }
    if (this.locked || this.injected) this.paused = false;
    return !this.paused;
  }

  unlock(): void {
    this.paused = true;
    if (this.touch) this.touch.el.hidden = true;
    this.held.clear();
    this.mouse.clear();
    if (this.locked) document.exitPointerLock();
  }

  private key(e: KeyboardEvent, down: boolean) {
    if (this.paused && down) return;
    const slot = WEAPON_KEYS[e.code];
    if (down && !e.repeat && slot !== undefined) {
      this.o.onWeapon(slot);
      return;
    }
    const k = KEYS[e.code];
    if (!k) return;
    if (k === 'crouch' || k === 'jump' || k === 'walk') e.preventDefault();
    if (down) this.held.add(k);
    else this.held.delete(k);
  }

  private axis(pos: string, neg: string): number {
    return (this.held.has(pos) ? 1 : 0) - (this.held.has(neg) ? 1 : 0);
  }

  /** Called once per 30 Hz tick: the command for this tick (yaw quantised). */
  sample(weapon: WeaponSlot): Sample {
    void weapon;
    const now = performance.now();
    const inj = this.injected && this.injected.until > now ? this.injected : null;
    if (!inj) this.injected = null;
    if (inj?.yaw !== undefined) this.view.yaw = inj.yaw;
    if (inj?.pitch !== undefined) this.view.pitch = inj.pitch;
    let forward = this.axis('f', 'b');
    let side = this.axis('r', 'l');
    const press = this.mouse.take();
    let buttons = press.buttons;
    if (this.held.has('jump')) buttons |= Buttons.Jump;
    if (this.held.has('crouch')) buttons |= Buttons.Crouch;
    if (this.held.has('walk')) buttons |= Buttons.Walk;
    if (this.held.has('use')) buttons |= Buttons.Use;
    if (this.held.has('fire')) buttons |= Buttons.Fire;
    if (this.held.has('alt')) buttons |= Buttons.Alt;
    if (this.touch) {
      forward = forward || this.touch.state.forward;
      side = side || this.touch.state.side;
      buttons |= this.touch.state.buttons;
    }
    if (inj) {
      forward = inj.forward ?? forward;
      side = inj.side ?? side;
      buttons = inj.buttons ?? buttons;
    }
    if (this.paused && !inj) buttons = Buttons.Paused;
    const len = Math.hypot(forward, side);
    if (len > 1) {
      forward /= len;
      side /= len;
    }
    const f = Math.round(forward * 127);
    const s = Math.round(side * 127);
    // An input that carries a fresh click aims where the click was, not where a flick went on to.
    const aim = (!inj && !this.paused && press.aim) || this.view;
    if (aim !== this.view) {
      const turn = viewDeltaDeg(aim.yaw, aim.pitch, this.view.yaw, this.view.pitch);
      this.clickTurnMax = Math.max(this.clickTurnMax, turn);
    }
    const qYaw = dequantYaw(quantYaw(aim.yaw));
    const qPitch = dequantPitch(quantPitch(aim.pitch));
    return {
      cmd: moveCmdOf({ buttons, forward: f, side: s, yaw: qYaw }),
      buttons,
      yaw: qYaw,
      pitch: qPitch,
      forward: f,
      side: s,
    };
  }

  /** Called per frame: applies look at frame rate and sets the camera from the predicted state. */
  frame(
    dt: number,
    state: PlayerState,
    effects: { punch: number; kick: number; deadT: number | null },
  ): void {
    if (this.settings.keyboardLook && !this.paused) {
      const x = this.axis('lr', 'll');
      const y = this.axis('ld', 'lu');
      if (x || y) this.view = applyKeyLook(this.view, x, y, dt, this.settings);
    }
    const cam = this.o.stage.camera;
    const dead = effects.deadT !== null;
    const eye = dead
      ? 0.25 + (eyeHeight(state) - 0.25) * Math.max(0, 1 - effects.deadT! * 3)
      : eyeHeight(state);
    cam.position.set(state.x, state.y + eye, state.z);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(this.view.pitch + effects.punch + effects.kick, this.view.yaw, dead ? 0.3 : 0);
    const hfov = (this.settings.fov * Math.PI) / 180;
    const vfov = (2 * Math.atan(Math.tan(hfov / 2) / cam.aspect) * 180) / Math.PI;
    if (Math.abs(cam.fov - vfov) > 0.01) {
      cam.fov = vfov;
      cam.updateProjectionMatrix();
    }
  }

  /** Test seam, only with import.meta.env.DEV or ?explorer-debug: window.__arena.input(...) */
  inject(
    input: Partial<{ forward: number; side: number; yaw: number; pitch: number; buttons: number }>,
    ms: number,
  ): void {
    this.injected = { ...input, until: performance.now() + ms };
    this.paused = false;
  }
}
