// GoldSrc-feel player movement in metres (plan section 3.3, client research 2.2).
// Yaw 0 faces -Z (north) and positive yaw turns left, as a three.js camera does.

import { boxFree, SKIN, sweepAabb, type Aabb, type CollisionWorld } from './collision.ts';
import { Buttons, MOVE, TICK_DT } from './constants.ts';

/** Position is the centre of the feet. */
export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  ducked: boolean;
  duckTicks: number;
  /** Ticks crouch has been held, 0 when released, capped at 255; a press while already ducked starts at the cap (no long jump window). */
  crouchTicks: number;
  jumpHeld: boolean;
}

export interface MoveCmd {
  /** -1 to 1 (i8 / 127). */
  forward: number;
  /** -1 to 1, + is right. */
  side: number;
  /** Radians, already quantised with dequantYaw(quantYaw(v)). */
  yaw: number;
  /** Buttons bits. */
  buttons: number;
  /** 1, or MOVE.heavyPropSpeedFactor. */
  speedFactor: number;
}

export interface StepResult {
  state: PlayerState;
  /** Downward m/s on the tick it landed, else 0. */
  landingSpeed: number;
  /** The sweep hit a dynamic box (a prop or another player) this step (prediction metrics skip these ticks). */
  touchedDynamic: boolean;
  /** This step took off with the long jump module. */
  longJump: boolean;
}

/** How far the feet rise when ducking in the air (the box shrinks about its centre). */
const AIR_DUCK_RAISE = (MOVE.hullStand - MOVE.hullDuck) / 2;

/** The player hull with its feet at (x, y, z), standing or ducked. */
export function hullBox(x: number, y: number, z: number, ducked: boolean): Aabb {
  const h = MOVE.hullHalf;
  return {
    minX: x - h,
    minY: y,
    minZ: z - h,
    maxX: x + h,
    maxY: y + (ducked ? MOVE.hullDuck : MOVE.hullStand),
    maxZ: z + h,
  };
}

export function playerBox(s: PlayerState): Aabb {
  return hullBox(s.x, s.y, s.z, s.ducked);
}

/** Eye height above the feet, eased from duckTicks. */
export function eyeHeight(s: PlayerState): number {
  if (s.ducked) return MOVE.eyeDuck;
  const t = Math.min(1, s.duckTicks / MOVE.duckTicks);
  const eased = 1 - (1 - t) * (1 - t);
  return MOVE.eyeStand - (MOVE.eyeStand - MOVE.eyeDuck) * eased;
}

/** Rounds every number field with Math.fround; the server stores state this way so a client replay from float32 snapshot data starts from the same bits. */
export function roundState(s: PlayerState): PlayerState {
  const f = Math.fround;
  return {
    x: f(s.x),
    y: f(s.y),
    z: f(s.z),
    vx: f(s.vx),
    vy: f(s.vy),
    vz: f(s.vz),
    onGround: s.onGround,
    ducked: s.ducked,
    duckTicks: s.duckTicks,
    crouchTicks: s.crouchTicks,
    jumpHeld: s.jumpHeld,
  };
}

export function spawnState(x: number, z: number, groundY: number): PlayerState {
  return roundState({
    x,
    y: groundY + SKIN,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    onGround: true,
    ducked: false,
    duckTicks: 0,
    crouchTicks: 0,
    jumpHeld: false,
  });
}

interface Body {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ducked: boolean;
}

interface MoveOut {
  /** A clip against a vertical face happened. */
  blockedWall: boolean;
  touchedDynamic: boolean;
}

/** Quake's fly-move: move, clip velocity against the first plane hit, repeat. Mutates b. */
function slideMove(b: Body, world: CollisionWorld, dynamic: readonly Aabb[], out: MoveOut): void {
  let remaining = TICK_DT;
  const planes: [number, number, number][] = [];
  for (let i = 0; i < MOVE.maxClips && remaining > 0; i++) {
    const dx = b.vx * remaining;
    const dy = b.vy * remaining;
    const dz = b.vz * remaining;
    if (dx === 0 && dy === 0 && dz === 0) break;
    const hit = sweepAabb(world, dynamic, hullBox(b.x, b.y, b.z, b.ducked), dx, dy, dz);
    if (!hit) {
      b.x += dx;
      b.y += dy;
      b.z += dz;
      return;
    }
    if (hit.index < 0) out.touchedDynamic = true;
    if (hit.ny === 0) out.blockedWall = true;
    const len = Math.hypot(dx, dy, dz);
    const t = Math.max(0, hit.t - SKIN / len);
    b.x += dx * t;
    b.y += dy * t;
    b.z += dz * t;
    remaining *= 1 - hit.t;
    planes.push([hit.nx, hit.ny, hit.nz]);
    // Axis-aligned planes: clipping removes the velocity component into each one touched.
    for (const [nx, ny, nz] of planes) {
      if (nx !== 0 && b.vx * nx < 0) b.vx = 0;
      if (ny !== 0 && b.vy * ny < 0) b.vy = 0;
      if (nz !== 0 && b.vz * nz < 0) b.vz = 0;
    }
  }
}

/** Moves b straight down by up to dist; returns whether it landed on something. */
function traceDown(
  b: Body,
  dist: number,
  world: CollisionWorld,
  dynamic: readonly Aabb[],
  out: MoveOut,
): boolean {
  const hit = sweepAabb(world, dynamic, hullBox(b.x, b.y, b.z, b.ducked), 0, -dist, 0);
  if (!hit) {
    b.y -= dist;
    return false;
  }
  if (hit.index < 0) out.touchedDynamic = true;
  b.y -= Math.max(0, hit.t * dist - SKIN);
  return true;
}

/** Ground move with GoldSrc's step-up: retry the move from stepHeight higher, trace down, keep the farther. */
function walkMove(b: Body, world: CollisionWorld, dynamic: readonly Aabb[], out: MoveOut): void {
  const start = { ...b };
  const direct: MoveOut = { blockedWall: false, touchedDynamic: false };
  slideMove(b, world, dynamic, direct);
  out.touchedDynamic ||= direct.touchedDynamic;
  if (!direct.blockedWall) return;

  const up: Body = { ...start };
  const stepOut: MoveOut = { blockedWall: false, touchedDynamic: false };
  const upHit = sweepAabb(
    world,
    dynamic,
    hullBox(up.x, up.y, up.z, up.ducked),
    0,
    MOVE.stepHeight,
    0,
  );
  if (upHit && upHit.index < 0) stepOut.touchedDynamic = true;
  const rise = upHit ? Math.max(0, upHit.t * MOVE.stepHeight - SKIN) : MOVE.stepHeight;
  up.y += rise;
  slideMove(up, world, dynamic, stepOut);
  const landed = traceDown(up, rise, world, dynamic, stepOut);
  out.touchedDynamic ||= stepOut.touchedDynamic;
  if (!landed) return; // the stepped move ends in the air: keep the plain slide
  const dDirect = (b.x - start.x) ** 2 + (b.z - start.z) ** 2;
  const dStep = (up.x - start.x) ** 2 + (up.z - start.z) ** 2;
  if (dStep > dDirect) {
    b.x = up.x;
    b.y = up.y;
    b.z = up.z;
    b.vx = up.vx;
    b.vz = up.vz;
  }
}

function accelerate(
  b: Body,
  wx: number,
  wz: number,
  wishSpeed: number,
  cap: number,
  accel: number,
): void {
  const current = b.vx * wx + b.vz * wz;
  const add = Math.min(cap, wishSpeed) - current;
  if (add <= 0) return;
  const amount = Math.min(accel * wishSpeed * TICK_DT, add);
  b.vx += amount * wx;
  b.vz += amount * wz;
}

const clampV = (v: number) => Math.max(-MOVE.maxVelocity, Math.min(MOVE.maxVelocity, v));

/** One 1/30 s step: duck, friction, accelerate or air-accelerate, half gravity, slide-move with step-up, half gravity, ground probe. Pure. */
export function stepPlayer(
  s: PlayerState,
  cmd: MoveCmd,
  world: CollisionWorld,
  dynamic: readonly Aabb[],
): StepResult {
  const out: MoveOut = { blockedWall: false, touchedDynamic: false };
  const b: Body = { x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, ducked: s.ducked };
  let onGround = s.onGround;
  let duckTicks = s.duckTicks;
  const crouch = (cmd.buttons & Buttons.Crouch) !== 0;
  const jump = (cmd.buttons & Buttons.Jump) !== 0;
  const crouchTicks = !crouch
    ? 0
    : s.crouchTicks > 0
      ? Math.min(255, s.crouchTicks + 1)
      : s.ducked
        ? 255
        : 1;

  // Duck.
  if (crouch) {
    if (!b.ducked) {
      if (onGround) {
        duckTicks = Math.min(MOVE.duckTicks, duckTicks + 1);
        if (duckTicks >= MOVE.duckTicks) b.ducked = true;
      } else {
        b.ducked = true;
        b.y += AIR_DUCK_RAISE;
        duckTicks = MOVE.duckTicks;
      }
    }
  } else if (b.ducked) {
    // Stand up if there is room: on the ground the feet stay; in the air the box grows about its centre.
    const tries = onGround ? [0] : [-AIR_DUCK_RAISE, 0];
    for (const dy of tries) {
      if (b.y + dy < 0) continue;
      if (boxFree(world, dynamic, hullBox(b.x, b.y + dy, b.z, false))) {
        b.y += dy;
        b.ducked = false;
        duckTicks = 0;
        break;
      }
    }
  } else {
    duckTicks = 0;
  }

  // Jump whenever it is held on the ground (auto bunny hop), keeping the speed it lands with.
  // Moving with walk held, or crouched within the window of the crouch press (HL's crouch then jump),
  // it is a long jump instead: HL sets the velocity outright, here never below the speed carried in.
  // The speed test reads the velocity carried into this tick, before friction and the walk slowdown,
  // so a runner who presses walk and jump together still long jumps, and walk held chains on landing.
  let longJump = false;
  if (jump && onGround) {
    const hs = Math.hypot(b.vx, b.vz);
    const walk = (cmd.buttons & Buttons.Walk) !== 0;
    if (
      (walk || (crouch && crouchTicks <= MOVE.longJumpWindow)) &&
      Math.hypot(b.vx, b.vy, b.vz) > MOVE.longJumpMinSpeed
    ) {
      // Carrying more than a long jump's speed (a gauss boost), it keeps that speed and its
      // direction: a flyer looks back to shoot, and turning the speed to the view would throw
      // them backwards. Slower, it is HL's long jump along the view.
      if (hs < MOVE.longJumpSpeed) {
        b.vx = -Math.sin(cmd.yaw) * MOVE.longJumpSpeed;
        b.vz = -Math.cos(cmd.yaw) * MOVE.longJumpSpeed;
      }
      b.vy = MOVE.longJumpUp;
      longJump = true;
    } else {
      // No bunny-hop cap: a jump keeps all the speed it lands with (old HLDM), so gauss boosts chain.
      b.vy = MOVE.jumpSpeed;
    }
    onGround = false;
  }

  // Friction.
  if (onGround) {
    b.vy = 0;
    const speed = Math.hypot(b.vx, b.vz);
    if (speed < MOVE.stopEpsilon) {
      b.vx = 0;
      b.vz = 0;
    } else {
      const control = Math.max(speed, MOVE.stopSpeed);
      const k = Math.max(0, speed - control * MOVE.friction * TICK_DT) / speed;
      b.vx *= k;
      b.vz *= k;
    }
  }

  // Wish direction in the yaw plane.
  const sin = Math.sin(cmd.yaw);
  const cos = Math.cos(cmd.yaw);
  let wx = -sin * cmd.forward + cos * cmd.side;
  let wz = -cos * cmd.forward - sin * cmd.side;
  const mag = Math.hypot(wx, wz);
  let wishSpeed = 0;
  if (mag > 1e-6) {
    wx /= mag;
    wz /= mag;
    wishSpeed = MOVE.maxSpeed * Math.min(1, mag) * cmd.speedFactor;
    if (cmd.buttons & Buttons.Walk) wishSpeed *= MOVE.walkFactor;
    if (b.ducked || (crouch && onGround)) wishSpeed *= MOVE.duckSpeedFactor;
  }

  let fallSpeed = 0;
  if (onGround) {
    if (wishSpeed > 0) accelerate(b, wx, wz, wishSpeed, Infinity, MOVE.accelerate);
    b.vx = clampV(b.vx);
    b.vz = clampV(b.vz);
    walkMove(b, world, dynamic, out);
    // Step down: a walker whose move ends over a drop no deeper than a step stays on the
    // ground below it. HL has none, and its maps lay clip ramps over stairs instead; the
    // town's stairs are bare boxes, and a runner leaving the top of a 45 degree flight
    // would fly over it and land hard at its foot.
    const down: Body = { ...b };
    if (traceDown(down, MOVE.stepHeight, world, dynamic, out)) b.y = down.y;
  } else {
    if (wishSpeed > 0) accelerate(b, wx, wz, wishSpeed, MOVE.airWishCap, MOVE.airAccelerate);
    b.vy -= (MOVE.gravity * TICK_DT) / 2;
    b.vx = clampV(b.vx);
    b.vy = clampV(b.vy);
    b.vz = clampV(b.vz);
    fallSpeed = -b.vy;
    slideMove(b, world, dynamic, out);
    b.vy -= (MOVE.gravity * TICK_DT) / 2;
  }

  // Ground probe.
  let landingSpeed = 0;
  let grounded = false;
  if (b.vy <= 0) {
    const probe: Body = { ...b };
    if (traceDown(probe, MOVE.groundProbe, world, dynamic, out)) {
      grounded = true;
      b.y = probe.y;
    }
  }
  if (grounded) {
    if (!onGround) landingSpeed = Math.max(0, fallSpeed);
    b.vy = 0;
  }

  return {
    state: {
      x: b.x,
      y: b.y,
      z: b.z,
      vx: b.vx,
      vy: b.vy,
      vz: b.vz,
      onGround: grounded,
      ducked: b.ducked,
      duckTicks,
      crouchTicks,
      jumpHeld: jump,
    },
    landingSpeed,
    touchedDynamic: out.touchedDynamic,
    longJump,
  };
}

/** The MoveCmd for one INPUT, identical on the server and in the client's predictor: wire axes over 127, Paused presses nothing. yaw must already be quantised (dequantYaw(quantYaw(v))). */
export function moveCmdOf(
  input: { buttons: number; forward: number; side: number; yaw: number },
  speedFactor = 1,
): MoveCmd {
  if (input.buttons & Buttons.Paused)
    return { forward: 0, side: 0, yaw: input.yaw, buttons: 0, speedFactor };
  return {
    forward: input.forward / 127,
    side: input.side / 127,
    yaw: input.yaw,
    buttons: input.buttons,
    speedFactor,
  };
}
