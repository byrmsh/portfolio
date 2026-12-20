// The eye-level camera: heading (yaw), pitch and field of view, look-drag
// with inertia, smooth turns and glides between checkpoints. Orientation is
// Euler YXZ, so it never rolls.

import { clamp } from '../../../lib/explorer/math';
import { CatmullRomCurve3, Vector3, type PerspectiveCamera } from 'three';
import { EYE_HEIGHT_M, FOV_MAX, FOV_MIN } from '../../../lib/explorer/constants';
import {
  clampPitch,
  easeGlide,
  easeInOutCubic,
  easeOutCubic,
  glideDuration,
  glidePush,
  lerp,
  lensSplit,
  lerpAngle,
  lookDelta,
  type Pose,
} from '../../../lib/explorer/camera';

interface Glide {
  curve: CatmullRomCurve3 | null;
  from: Vector3;
  to: Vector3;
  duration: number;
  t: number;
  turn: { yaw0: number; pitch0: number; yaw1: number; pitch1: number } | null;
  /** The fov when the glide started; it narrows slightly on the way and comes back. */
  fov0: number;
  resolve: () => void;
}

/** Offsets from the eye pose that ease away to nothing (the arrival settle). */
interface Settle {
  dy: number;
  dpitch: number;
  dfov: number;
  duration: number;
  t: number;
  /** The share of the offsets still applied. */
  left: number;
}

interface Turn {
  yaw0: number;
  pitch0: number;
  yaw1: number;
  pitch1: number;
  duration: number;
  t: number;
}

export class CameraRig {
  pose: Pose;
  private velocity = { yaw: 0, pitch: 0 };
  private glide: Glide | null = null;
  private turn: Turn | null = null;
  private settling: Settle | null = null;
  private readonly fovRange: [number, number];

  constructor(
    pose: Pose,
    private readonly reducedMotion: boolean,
  ) {
    this.pose = { ...pose };
    this.fovRange = [FOV_MIN, Math.max(FOV_MAX, pose.fov)];
  }

  apply(camera: PerspectiveCamera) {
    camera.position.set(this.pose.x, this.pose.y, this.pose.z);
    camera.rotation.order = 'YXZ';
    const { tilt, shift } = lensSplit(this.pose.pitch, this.pose.fov);
    camera.rotation.set(tilt, this.pose.yaw, 0);
    // Vertical lens shift: the projection's y-offset term (zero after updateProjectionMatrix).
    const m = camera.projectionMatrix.elements;
    if (camera.fov !== this.pose.fov || m[9] !== shift) {
      camera.fov = this.pose.fov;
      camera.updateProjectionMatrix();
      m[9] = shift;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
  }

  /** Drag-to-look by a pointer delta in CSS px. */
  look(dx: number, dy: number, viewHeight: number) {
    this.turn = null;
    const d = lookDelta(dx, dy, viewHeight, this.pose.fov);
    this.pose.yaw += d.yaw;
    this.pose.pitch = clampPitch(this.pose.pitch + d.pitch);
  }

  /** Lets go of a look-drag moving at (vx, vy) px/s. */
  release(vx: number, vy: number, viewHeight: number) {
    if (this.reducedMotion) return;
    const d = lookDelta(vx, vy, viewHeight, this.pose.fov);
    this.velocity = { yaw: d.yaw, pitch: d.pitch };
  }

  stop() {
    this.velocity = { yaw: 0, pitch: 0 };
  }

  /** Drops every glide, turn and look inertia where it is, so the pose is the caller's again. */
  halt() {
    const glide = this.glide;
    this.glide = null;
    if (glide) this.pose.fov = glide.fov0;
    this.turn = null;
    this.endSettle();
    this.stop();
    glide?.resolve();
  }

  /**
   * Arriving in the street: the view starts a little above eye level and
   * tipped down, and settles into the eye pose over about a second. Look and
   * zoom input during it adds on top. Nothing under reduced motion.
   */
  settle() {
    if (this.reducedMotion) return;
    this.endSettle();
    const s: Settle = { dy: 0.45, dpitch: -0.06, dfov: 4, duration: 1.3, t: 0, left: 1 };
    this.pose.y += s.dy;
    this.pose.pitch += s.dpitch;
    this.pose.fov += s.dfov;
    this.settling = s;
  }

  private stepSettle(dt: number) {
    const s = this.settling;
    if (!s) return;
    s.t = Math.min(1, s.t + dt / s.duration);
    const left = 1 - easeOutCubic(s.t);
    const d = s.left - left;
    s.left = left;
    this.pose.y -= s.dy * d;
    this.pose.pitch -= s.dpitch * d;
    this.pose.fov -= s.dfov * d;
    if (s.t >= 1) this.settling = null;
  }

  /** Removes what is left of the settle at once. */
  private endSettle() {
    const s = this.settling;
    if (!s) return;
    s.t = 1;
    this.stepSettle(0);
  }

  zoom(factor: number) {
    this.pose.fov = clamp(this.pose.fov * factor, this.fovRange[0], this.fovRange[1]);
  }

  turnTo(yaw: number, pitch = this.pose.pitch, duration = 0.6) {
    this.stop();
    this.turn = {
      yaw0: this.pose.yaw,
      pitch0: this.pose.pitch,
      yaw1: yaw,
      pitch1: clampPitch(pitch),
      duration: this.reducedMotion ? 0.001 : duration,
      t: 0,
    };
  }

  /** Glides through ground points (x, z) at eye height; optionally turns to a heading on the way. */
  glideThrough(
    points: { x: number; z: number }[],
    look?: { yaw: number; pitch: number },
  ): Promise<void> {
    const previous = this.glide;
    this.glide = null;
    if (previous) this.pose.fov = previous.fov0;
    previous?.resolve();
    this.endSettle();
    this.stop();
    this.turn = null;
    const path = points.map((p) => new Vector3(p.x, EYE_HEIGHT_M, p.z));
    path.unshift(new Vector3(this.pose.x, EYE_HEIGHT_M, this.pose.z));
    const curve = path.length > 2 ? new CatmullRomCurve3(path, false, 'centripetal') : null;
    const from = path[0];
    const to = path[path.length - 1];
    const length = curve ? curve.getLength() : from.distanceTo(to);
    return new Promise((resolve) => {
      this.glide = {
        curve,
        from,
        to,
        duration: this.reducedMotion ? 0.001 : glideDuration(length),
        t: 0,
        turn: look
          ? { yaw0: this.pose.yaw, pitch0: this.pose.pitch, yaw1: look.yaw, pitch1: look.pitch }
          : null,
        fov0: this.pose.fov,
        resolve,
      };
    });
  }

  /** Advances inertia, turns and glides; returns true while anything moves. */
  update(dt: number): boolean {
    let moving = false;
    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + dt / g.duration);
      const k = easeGlide(g.t);
      const p = g.curve ? g.curve.getPointAt(k) : g.from.clone().lerp(g.to, k);
      this.pose.x = p.x;
      this.pose.z = p.z;
      this.pose.y = EYE_HEIGHT_M;
      this.pose.fov = g.fov0 * glidePush(g.t);
      if (g.turn) {
        this.pose.yaw = lerpAngle(g.turn.yaw0, g.turn.yaw1, k);
        this.pose.pitch = lerp(g.turn.pitch0, g.turn.pitch1, k);
      }
      if (g.t >= 1) {
        this.glide = null;
        g.resolve();
      }
      moving = true;
    }
    if (this.turn) {
      const tr = this.turn;
      tr.t = Math.min(1, tr.t + dt / tr.duration);
      const k = easeInOutCubic(tr.t);
      this.pose.yaw = lerpAngle(tr.yaw0, tr.yaw1, k);
      this.pose.pitch = lerp(tr.pitch0, tr.pitch1, k);
      if (tr.t >= 1) this.turn = null;
      moving = true;
    }
    if (this.settling) {
      this.stepSettle(dt);
      moving = true;
    }
    const speed = Math.abs(this.velocity.yaw) + Math.abs(this.velocity.pitch);
    if (speed > 1e-3) {
      this.pose.yaw += this.velocity.yaw * dt;
      this.pose.pitch = clampPitch(this.pose.pitch + this.velocity.pitch * dt);
      const decay = Math.exp(-8 * dt);
      this.velocity.yaw *= decay;
      this.velocity.pitch *= decay;
      moving = true;
    }
    return moving;
  }
}
