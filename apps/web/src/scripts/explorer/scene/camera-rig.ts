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
    this.stop();
    glide?.resolve();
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
