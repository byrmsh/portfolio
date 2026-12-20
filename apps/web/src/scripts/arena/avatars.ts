// Remote players, drawn as researchers (models/researcher.ts) with
// procedural animation computed every frame from the interpolated view:
// walk, crouch, air, crowbar swing, gauss charge and recoil, and a shimmer
// while spawn protection lasts. A death hands the body to a ragdoll
// (ragdoll.ts) pushed by what killed it, while the glasses fly off on their own;
// on a respawn the body stays behind as a corpse and lives out its time.
// Every player shares one InstancedMesh per part geometry (plus one per
// weapon piece), so the whole room costs a fixed handful of draw calls; each
// mesh draws only as many instances as are in use this frame.

import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  type Scene,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import {
  wrapAngle,
  type Aabb,
  type CollisionWorld,
  type PlayerView,
  type Vec3,
} from '@portfolio/arena-core';
import type { Disposer } from '../explorer/scene/disposer';
import { crowbarGeometry } from './models/crowbar';
import { shotgunBody } from './models/shotgun';
import { CORE_COLOR, gaussBody, gaussCore, gaussVane, VANE_SPIN, vaneMatrix } from './models/gauss';
import { FLASH, HAIR } from './models/palette';
import {
  newPosed,
  Part,
  PART_COUNT,
  PART_INSTANCES,
  poseResearcher,
  researcherParts,
  restPose,
  RIG,
  soleDepth,
  type Pose,
} from './models/researcher';
import { NO_PUSH, poseRagdoll, RAGDOLL, Ragdolls, type DeathPush } from './ragdoll';

const DEG = Math.PI / 180;

/** Timings in seconds (client research section 8). */
export const ANIM = {
  swingDown: 0.12,
  swingBack: 0.2,
  recoil: 0.2,
  recoilM: 0.08,
  flash: 0.12,
  fall: 0.6,
  bounce: 0.2,
  lieS: 4,
  sinkS: 0.5,
  sinkM: 0.5,
  glassesFade: 3,
  shimmerHz: 4,
  /** A fresh spawn shimmers at least this long, protected or not. */
  spawnShimmer: 0.6,
} as const;

interface AvatarState {
  phase: number;
  speed: number;
  x: number;
  z: number;
  /** Smoothed velocity from the sampled positions (m/s), which a ragdoll starts with. */
  vel: Vec3;
  air: number;
  duck: number;
  hold: number;
  swingAt: number;
  flashAt: number;
  deadAt: number;
  /** The push waiting for this death's ragdoll, which starts at the next draw. */
  push: DeathPush | null;
  spawnAt: number;
  alive: boolean;
  /** Hair colour index, which a corpse keeps after its player respawns. */
  hair: number;
  glasses: {
    p: Vector3;
    v: Vector3;
    spin: Vector3;
    q: Quaternion;
    bounced: boolean;
    rest: boolean;
    ground: number;
  };
  /** The head's last drawn frame and centre. */
  headM: Matrix4;
  head: Vector3;
  yaw: number;
  ground: number;
  seen: number;
}

/** Body yaw smoothing rate (1/s). */
const YAW_RATE = 20;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The animation pose for one player; pure apart from `out`. Exported for tests and the gallery. */
export function animate(
  v: PlayerView,
  s: Pick<AvatarState, 'phase' | 'speed' | 'air' | 'duck' | 'hold'>,
  o: { swingT: number | null; deadT: number | null },
  out: Pose,
): Pose {
  const rest = restPose();
  Object.assign(out, rest);
  out.armL = { ...rest.armL };
  out.armR = { ...rest.armR };
  out.legL = { ...rest.legL };
  out.legR = { ...rest.legR };
  out.x = v.x;
  out.y = v.y;
  out.z = v.z;
  out.yaw = v.yaw;

  // Walk: one cycle per stride, both legs swinging ±30 degrees.
  const walk = clamp(s.speed / 3, 0, 1) * (1 - s.air);
  const sw = Math.sin(s.phase);
  const fwd = Math.cos(s.phase);
  out.legL.pitch = 30 * DEG * sw * walk;
  out.legR.pitch = -30 * DEG * sw * walk;
  // The knee bends on the leg that is swinging forward.
  out.legL.bend = -45 * DEG * Math.max(0, fwd) * walk;
  out.legR.bend = -45 * DEG * Math.max(0, -fwd) * walk;
  out.armL.pitch += -20 * DEG * sw * walk;
  out.armR.pitch += 20 * DEG * sw * walk;
  out.pelvisY = -0.04 * (0.5 - 0.5 * Math.cos(2 * s.phase)) * walk;

  // Crouch: thighs forward, shins back, the hips lowered so the feet stay on the ground.
  const d = s.duck;
  if (d > 0) {
    const th = 80 * DEG * d;
    const kn = -130 * DEG * d;
    out.legL.pitch += th;
    out.legR.pitch += th;
    out.legL.bend += kn;
    out.legR.bend += kn;
    const hip = RIG.thigh * Math.cos(th) + soleDepth(th + kn);
    out.pelvisY += hip - (RIG.thigh + soleDepth(0));
    out.torsoPitch -= 35 * DEG * d;
    out.headPitch += 30 * DEG * d;
  }

  // Air: legs tucked, arms out.
  if (s.air > 0) {
    out.legL.pitch += 25 * DEG * s.air;
    out.legR.pitch += 10 * DEG * s.air;
    out.legL.bend -= 50 * DEG * s.air;
    out.legR.bend -= 30 * DEG * s.air;
    out.armL.roll += 30 * DEG * s.air;
    out.armR.roll += 30 * DEG * s.air;
  }

  // The view pitch: the head takes two thirds, the torso a third.
  const pitch = clamp(v.pitch, -60 * DEG, 60 * DEG);
  out.torsoPitch += pitch / 3;
  out.headPitch += (pitch * 2) / 3;

  if (v.weapon === 2 || v.weapon === 3) {
    // Both hands forward on the gauss gun or the shotgun.
    const h = 1;
    out.armR.pitch = 1.05 * h + pitch / 3;
    out.armR.bend = 0.45;
    out.armR.roll = -0.1;
    out.armL.pitch = 1.15 + pitch / 3;
    out.armL.bend = 0.6;
    out.armL.roll = -0.45;
  } else {
    // Crowbar at the ready, forearm up.
    out.armR.pitch = 0.3 + 0.1 * sw * walk;
    out.armR.bend = 0.95;
    if (o.swingT !== null && o.swingT < ANIM.swingDown + ANIM.swingBack) {
      const t = o.swingT;
      const raised = 2.1;
      const struck = 0.55;
      let a: number;
      if (t < ANIM.swingDown) {
        const k = t / ANIM.swingDown;
        a = raised + (struck - raised) * k * k;
      } else {
        a = struck + (0.3 - struck) * smooth((t - ANIM.swingDown) / ANIM.swingBack);
      }
      const twist =
        t < ANIM.swingDown ? t / ANIM.swingDown : 1 - (t - ANIM.swingDown) / ANIM.swingBack;
      out.armR.pitch = a;
      out.armR.bend = 0.95 - 0.6 * twist;
      out.torsoTwist = 15 * DEG * twist;
    }
  }

  // Death: a scripted fall backwards with a small bounce, arms flung out.
  if (o.deadT !== null) {
    const t = o.deadT;
    const k = clamp(t / ANIM.fall, 0, 1);
    let fall = 90 * DEG * k * k;
    if (t > ANIM.fall && t < ANIM.fall + ANIM.bounce)
      fall -= 7 * DEG * Math.sin((Math.PI * (t - ANIM.fall)) / ANIM.bounce);
    out.fall = fall;
    // Arms thrown out to the sides, flat on the ground once down.
    out.armL.pitch = 0.5 * k;
    out.armR.pitch = 0.3 * k;
    out.armL.roll = 1.25 * k;
    out.armR.roll = 1.4 * k;
    out.armL.bend = out.armR.bend = 0.2;
    out.legL.pitch = 0.25 * k;
    out.legR.pitch = 0.05 * k;
    out.legL.bend = -0.4 * k;
    out.headPitch = 0.3 * k;
    out.torsoPitch = 0;
    out.torsoTwist = 0;
    const lie = t - ANIM.fall - ANIM.lieS;
    out.sink = lie > 0 ? ANIM.sinkM * clamp(lie / ANIM.sinkS, 0, 1) : 0;
  }
  return out;
}

/** Where the gauss gun sits in the torso frame, and how its barrel tilts with the view. */
const GRABBER_IN_TORSO = new Vector3(0.12, 0.17, -0.42);

export class Avatars {
  private readonly parts: InstancedMesh[] = [];
  private readonly crowbars: InstancedMesh;
  private readonly shotguns: InstancedMesh;
  private readonly bodies: InstancedMesh;
  private readonly prongs: InstancedMesh;
  private readonly cores: InstancedMesh;
  private readonly states = new Map<number, AvatarState>();
  /** Dead players' bodies. */
  readonly ragdolls: Ragdolls;
  /** Hair colour index of each corpse (a body whose player respawned or left), by corpse key. */
  private readonly corpseHair = new Map<number, number>();
  /** The player tracked but not drawn while alive (the local player); -1 for none. */
  private hidden = -1;
  private readonly pose = restPose();
  /** The view drawn this frame: the sample with the smoothed body yaw. */
  private readonly drawn = {} as PlayerView;
  private readonly posed = newPosed();
  private now = 0;
  private readonly m = new Matrix4();
  private readonly m2 = new Matrix4();
  private readonly color = new Color();
  private readonly white = new Color(1, 1, 1);
  private readonly flashColor = new Color(FLASH);
  private readonly shimmer = new Color(1.5, 2.0, 1.7);
  private readonly hair = HAIR.map((h) => new Color(h));
  private readonly coreIdle = new Color(1, 1, 1);
  private readonly coreHold = new Color(2.2, 2.2, 2.2);

  constructor(
    scene: Scene,
    disposer: Disposer,
    private readonly max: number,
    /** What ragdolls collide with: the statics (null: the ground only) and extra boxes such as props. */
    world: CollisionWorld | null = null,
    solids: readonly Aabb[] = [],
  ) {
    this.ragdolls = new Ragdolls(world, solids);
    const flat = disposer.track(
      new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 }),
    );
    const satin = disposer.track(
      new MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        roughness: 0.5,
        metalness: 0.25,
      }),
    );
    const glow = disposer.track(new MeshBasicMaterial({ color: CORE_COLOR }));
    const make = (g: BufferGeometry, mat: Material, n: number) => {
      const mesh = disposer.track(new InstancedMesh(disposer.track(g), mat, n));
      // Matrices change every frame; culling against a stale bounding sphere would drop players.
      mesh.frustumCulled = false;
      mesh.count = 0;
      for (let i = 0; i < n; i++) mesh.setColorAt(i, this.white);
      scene.add(mesh);
      disposer.add(() => scene.remove(mesh));
      return mesh;
    };
    // Room for every player plus every corpse (the ragdoll cap counts all bodies).
    researcherParts().forEach((g, i) =>
      this.parts.push(make(g, flat, (max + RAGDOLL.cap) * PART_INSTANCES[i])),
    );
    this.crowbars = make(crowbarGeometry(), satin, max);
    this.bodies = make(gaussBody(), flat, max);
    this.shotguns = make(shotgunBody(), flat, max);
    this.prongs = make(gaussVane(), satin, max * 3);
    this.cores = make(gaussCore(), glow, max);
  }

  /**
   * Draws `views` as they are at `nowMs`; `logins` gives each player's hair colour index.
   * The `hidden` player (the local one) is tracked but only drawn once dead, as a ragdoll.
   */
  sync(
    views: readonly PlayerView[],
    logins: ReadonlyMap<number, { hair: number }>,
    nowMs: number,
    hidden = -1,
  ): void {
    this.hidden = hidden;
    const dt = this.now ? clamp((nowMs - this.now) / 1000, 0, 0.1) : 0;
    this.now = nowMs;
    const counts = new Array<number>(PART_COUNT).fill(0);
    let crowbars = 0;
    let shotguns = 0;
    let bodies = 0;
    let prongs = 0;
    let drawn = 0;
    this.ragdolls.advance(dt);
    for (const key of this.corpseHair.keys())
      if (!this.ragdolls.get(key)) this.corpseHair.delete(key);
    for (const v of views) {
      if (drawn >= this.max) break;
      const s = this.state(v);
      s.seen = nowMs;
      s.hair = logins.get(v.id)?.hair ?? 0;
      this.advance(s, v, dt);
      const deadT = s.deadAt ? (nowMs - s.deadAt) / 1000 : null;
      const swingT = s.swingAt ? (nowMs - s.swingAt) / 1000 : null;
      Object.assign(this.drawn, v, { yaw: s.yaw });
      if (deadT === null) {
        poseResearcher(animate(this.drawn, s, { swingT, deadT }, this.pose), this.posed);
      } else {
        let body = this.ragdolls.get(v.id);
        if (!body && s.push) {
          // The body starts from the last living pose, moving as the player was, plus the push.
          poseResearcher(animate(this.drawn, s, { swingT, deadT: null }, this.pose), this.posed);
          body = this.ragdolls.spawn(v.id).fromPose(this.posed, s.vel, s.push);
        }
        s.push = null;
        if (!body) continue;
        poseRagdoll(body, this.posed, Ragdolls.sink(body));
      }
      if (deadT === null && v.id === hidden) {
        // Not drawn, but the head frame is where the glasses start on a death.
        s.headM.copy(this.posed.head);
        continue;
      }
      drawn++;

      // Instance colour: hair, then the hit flash and the spawn shimmer over everything.
      const flashK = s.flashAt ? 1 - (nowMs - s.flashAt) / 1000 / ANIM.flash : 0;
      const sinceSpawn = s.spawnAt ? (nowMs - s.spawnAt) / 1000 : Infinity;
      const shimmerK =
        v.alive && (v.protected || sinceSpawn < ANIM.spawnShimmer)
          ? 0.5 + 0.5 * Math.sin((nowMs / 1000) * ANIM.shimmerHz * 2 * Math.PI)
          : 0;
      const tint = (base: Color) => {
        this.color.copy(base);
        if (shimmerK > 0) this.color.lerp(this.shimmer, 0.55 * shimmerK);
        if (flashK > 0) this.color.lerp(this.flashColor, flashK);
        return this.color;
      };
      const put = (part: number, matrix: Matrix4, base: Color = this.white) => {
        const mesh = this.parts[part];
        const i = counts[part]++;
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, tint(base));
      };
      const p = this.posed;
      put(Part.Pelvis, p.pelvis);
      put(Part.Torso, p.torso);
      put(Part.Head, p.head);
      put(Part.Hair, p.head, this.hair[s.hair % this.hair.length]);
      put(Part.Glasses, deadT !== null ? this.glassesMatrix(s, deadT, dt) : p.head);
      put(Part.UpperArmL, p.upperArmL);
      put(Part.UpperArmR, p.upperArmR);
      put(Part.Forearm, p.forearmL);
      put(Part.Forearm, p.forearmR);
      put(Part.Thigh, p.thighL);
      put(Part.Thigh, p.thighR);
      put(Part.Shin, p.shinL);
      put(Part.Shin, p.shinR);
      if (deadT === null) s.headM.copy(p.head);
      s.head.set(0, RIG.headY, 0).applyMatrix4(p.head);
      if (deadT !== null) continue;

      if (v.weapon === 2) {
        // The gauss gun rides in front of the chest, tilted with the head's share of the pitch.
        const pitch = clamp(v.pitch, -60 * DEG, 60 * DEG);
        const recoil =
          swingT !== null && swingT < ANIM.recoil ? ANIM.recoilM * (1 - swingT / ANIM.recoil) : 0;
        this.m2.makeRotationX((pitch * 2) / 3);
        this.m2.setPosition(GRABBER_IN_TORSO.x, GRABBER_IN_TORSO.y, GRABBER_IN_TORSO.z + recoil);
        this.m.multiplyMatrices(p.torso, this.m2);
        this.bodies.setMatrixAt(bodies, this.m);
        this.bodies.setColorAt(bodies, tint(this.white));
        this.cores.setMatrixAt(bodies, this.m);
        this.cores.setColorAt(bodies, this.color.copy(this.coreIdle).lerp(this.coreHold, s.hold));
        bodies++;
        for (let k = 0; k < 3; k++) {
          vaneMatrix(this.m2, this.m, k, ((VANE_SPIN * nowMs) / 1000) * s.hold);
          this.prongs.setMatrixAt(prongs, this.m2);
          this.prongs.setColorAt(prongs, tint(this.white));
          prongs++;
        }
      } else if (v.weapon === 3) {
        // The shotgun rides where the gauss gun does, kicking back on a shot.
        const pitch = clamp(v.pitch, -60 * DEG, 60 * DEG);
        const recoil =
          swingT !== null && swingT < ANIM.recoil ? ANIM.recoilM * (1 - swingT / ANIM.recoil) : 0;
        this.m2.makeRotationX((pitch * 2) / 3);
        this.m2.setPosition(GRABBER_IN_TORSO.x, GRABBER_IN_TORSO.y, GRABBER_IN_TORSO.z + recoil);
        this.m.multiplyMatrices(p.torso, this.m2);
        this.shotguns.setMatrixAt(shotguns, this.m);
        this.shotguns.setColorAt(shotguns, tint(this.white));
        shotguns++;
      } else {
        this.crowbars.setMatrixAt(crowbars, p.gripR);
        this.crowbars.setColorAt(crowbars, tint(this.white));
        crowbars++;
      }
    }
    // Corpses: bodies whose players respawned or left, untinted and without glasses.
    for (const r of this.ragdolls.corpses()) {
      poseRagdoll(r, this.posed, Ragdolls.sink(r));
      const p = this.posed;
      const hair = this.hair[(this.corpseHair.get(r.id) ?? 0) % this.hair.length];
      const put = (part: number, matrix: Matrix4, base: Color = this.white) => {
        const mesh = this.parts[part];
        const i = counts[part]++;
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, base);
      };
      put(Part.Pelvis, p.pelvis);
      put(Part.Torso, p.torso);
      put(Part.Head, p.head);
      put(Part.Hair, p.head, hair);
      put(Part.UpperArmL, p.upperArmL);
      put(Part.UpperArmR, p.upperArmR);
      put(Part.Forearm, p.forearmL);
      put(Part.Forearm, p.forearmR);
      put(Part.Thigh, p.thighL);
      put(Part.Thigh, p.thighR);
      put(Part.Shin, p.shinL);
      put(Part.Shin, p.shinR);
    }
    // Forget players gone for a while (left, or out of the snapshot); their body stays as a corpse.
    for (const [id, s] of this.states)
      if (nowMs - s.seen > 5000) {
        this.states.delete(id);
        this.detach(id, s);
      }

    this.parts.forEach((mesh, i) => this.finish(mesh, counts[i]));
    this.finish(this.crowbars, crowbars);
    this.finish(this.shotguns, shotguns);
    this.finish(this.bodies, bodies);
    this.finish(this.cores, bodies);
    this.finish(this.prongs, prongs);
  }

  /** A swing (crowbar) or shot (gauss gun) by player `id` starts now. */
  swing(id: number): void {
    const s = this.states.get(id);
    if (s) s.swingAt = this.now || performance.now();
  }

  /** Player `id` was hit: a white-red flash for 120 ms. */
  flash(id: number): void {
    const s = this.states.get(id);
    if (s) s.flashAt = this.now || performance.now();
  }

  /** Player `id` died: their ragdoll starts at the next draw, given `push` (also started by `alive` going false). */
  die(id: number, push: DeathPush = NO_PUSH): void {
    const s = this.states.get(id);
    if (s && !s.deadAt) {
      this.startDeath(s, this.now || performance.now());
      s.push = push;
    }
  }

  /** A blast at `at`: bodies within `radius` are thrown away from it, up to `speed` m/s. */
  blast(at: Vec3, radius: number, speed: number): void {
    this.ragdolls.blast(at, radius, speed);
  }

  /** A beam segment: bodies it passes through are pushed along it at `speed` m/s. */
  beam(from: Vec3, to: Vec3, speed: number): void {
    this.ragdolls.beam(from, to, speed);
  }

  /** The centre of player `id`'s ragdoll while they lie dead, or null. */
  bodyCentre(id: number, out: Vec3): Vec3 | null {
    const r = this.ragdolls.get(id);
    return r ? r.centre(out) : null;
  }

  /** The head centre of every drawn player, for name tags. */
  heads(out: Map<number, Vec3>): void {
    for (const id of out.keys()) if (!this.states.has(id)) out.delete(id);
    for (const [id, s] of this.states) {
      if (s.deadAt || id === this.hidden) {
        out.delete(id);
        continue;
      }
      const h = out.get(id);
      if (h) {
        h.x = s.head.x;
        h.y = s.head.y;
        h.z = s.head.z;
      } else out.set(id, { x: s.head.x, y: s.head.y, z: s.head.z });
    }
  }

  private finish(mesh: InstancedMesh, n: number) {
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private state(v: PlayerView): AvatarState {
    let s = this.states.get(v.id);
    if (!s) {
      s = {
        phase: 0,
        speed: 0,
        x: v.x,
        z: v.z,
        vel: { x: 0, y: 0, z: 0 },
        air: v.onGround ? 0 : 1,
        duck: v.duck,
        hold: v.charging ? 1 : 0,
        swingAt: 0,
        flashAt: 0,
        deadAt: 0,
        push: null,
        spawnAt: 0,
        alive: v.alive,
        hair: 0,
        glasses: {
          p: new Vector3(),
          v: new Vector3(),
          spin: new Vector3(),
          q: new Quaternion(),
          bounced: false,
          rest: false,
          ground: 0,
        },
        headM: new Matrix4().makeTranslation(v.x, v.y + RIG.hipY + RIG.waistY + RIG.neckY, v.z),
        head: new Vector3(v.x, v.y + 1.67, v.z),
        yaw: v.yaw,
        ground: v.y,
        seen: 0,
      };
      if (!v.alive) s.deadAt = this.now - 60_000;
      this.states.set(v.id, s);
    }
    return s;
  }

  private advance(s: AvatarState, v: PlayerView, dt: number) {
    if (dt > 0 && v.alive) {
      // Velocity for a ragdoll's start; a respawn or a snap teleports, so ignore jumps past 30 m/s.
      const k = Math.min(1, dt * 15);
      const vx = (v.x - s.x) / dt;
      const vy = (v.y - s.ground) / dt;
      const vz = (v.z - s.z) / dt;
      if (Math.hypot(vx, vy, vz) < 30) {
        s.vel.x += (vx - s.vel.x) * k;
        s.vel.y += (vy - s.vel.y) * k;
        s.vel.z += (vz - s.vel.z) * k;
      }
    }
    if (dt > 0) {
      const speed = Math.hypot(v.x - s.x, v.z - s.z) / dt;
      // A respawn or a snap teleports: ignore jumps above a sprint.
      if (speed < 20) s.speed += (speed - s.speed) * Math.min(1, dt * 12);
      // Stride grows from 1 m at a walk to 1.6 m at a run, without a step that would jerk the legs.
      const stride = 1 + 0.6 * smooth(clamp((s.speed - 3.5) / 3, 0, 1));
      s.phase = (s.phase + ((s.speed * dt) / stride) * 2 * Math.PI) % (Math.PI * 2);
    }
    // Body yaw eases toward the sampled yaw (time constant 50 ms), so the 30 Hz yaw
    // steps do not twitch the body; a respawn or a teleport snaps it.
    const jumped = Math.hypot(v.x - s.x, v.z - s.z) > 4 || s.alive !== v.alive;
    s.yaw = jumped ? v.yaw : s.yaw + wrapAngle(v.yaw - s.yaw) * Math.min(1, dt * YAW_RATE);
    s.x = v.x;
    s.z = v.z;
    s.ground = v.y;
    const ease = (from: number, to: number, rate: number) =>
      from + (to - from) * Math.min(1, dt * rate);
    s.air = ease(s.air, v.onGround ? 0 : 1, 8);
    s.duck = v.duck;
    s.hold = ease(s.hold, v.charging ? 1 : 0, 10);
    if (s.alive && !v.alive && !s.deadAt) {
      this.startDeath(s, this.now);
      s.push = NO_PUSH;
    }
    if (!s.alive && v.alive) {
      // A respawn: the old body stays where it lies as a corpse.
      this.detach(v.id, s);
      s.deadAt = 0;
      s.push = null;
      s.spawnAt = this.now;
      s.speed = 0;
    }
    s.alive = v.alive;
  }

  private detach(id: number, s: AvatarState) {
    const key = this.ragdolls.detach(id);
    if (key !== null) this.corpseHair.set(key, s.hair);
  }

  private startDeath(s: AvatarState, at: number) {
    s.deadAt = at;
    const g = s.glasses;
    // From where the glasses sit now, up and forward, tumbling.
    g.p.set(0, RIG.headY, -0.178).applyMatrix4(s.headM);
    g.v.set(-Math.sin(s.yaw) * 1.4, 2.6, -Math.cos(s.yaw) * 1.4);
    g.spin.set(7, 3, 2);
    g.q.setFromRotationMatrix(s.headM);
    g.ground = s.ground;
    g.bounced = false;
    g.rest = false;
  }

  private readonly gq = new Quaternion();
  private readonly gs = new Vector3();
  private readonly gp = new Vector3();

  /** The glasses' own flight after a death: one bounce, then lying still, then fading. */
  private glassesMatrix(s: AvatarState, t: number, dt: number): Matrix4 {
    const g = s.glasses;
    if (!g.rest && dt > 0) {
      g.v.y -= 9.8 * dt;
      g.p.addScaledVector(g.v, dt);
      this.gq.setFromAxisAngle(this.gs.copy(g.spin).normalize(), g.spin.length() * dt);
      g.q.premultiply(this.gq);
      const floor = g.ground + 0.02;
      if (g.p.y < floor) {
        g.p.y = floor;
        if (!g.bounced) {
          g.bounced = true;
          g.v.set(g.v.x * 0.4, -g.v.y * 0.35, g.v.z * 0.4);
          g.spin.multiplyScalar(0.4);
        } else {
          g.rest = true;
        }
      }
    }
    const fade = clamp(1 - (t - ANIM.glassesFade) / 0.3, 0, 1);
    // The glasses geometry sits in the head frame; move that frame so the frames' centre is at g.p.
    this.gp.set(0, -RIG.headY, 0.178).applyQuaternion(g.q).multiplyScalar(fade).add(g.p);
    return this.m.compose(this.gp, g.q, this.gs.setScalar(Math.max(fade, 1e-4)));
  }
}
