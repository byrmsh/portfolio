// The gravity grabber and the props (plan section 2.3, steps 2 to 4; client
// research section 4; Revision 3): punt, launch, grab, pull and hold on the
// player's side, then one Rapier step for every prop, the players carried by
// the props under their feet, and props hurting the players they hit.

import {
  Buttons,
  eyeHeight,
  GRABBER,
  IMPACT,
  impactDamage,
  inCone,
  knockback,
  launchSpeed,
  MATCH,
  MOVE,
  overlaps,
  playerBox,
  PROPS,
  rayBox,
  sweepAabb,
  TICK_DT,
  viewDir,
  type Aabb,
  type InputMsg,
  type Vec3,
} from '@portfolio/arena-core';
import { damage } from './combat.ts';
import type { Player } from './player.ts';
import type { PropState, Room } from './room.ts';

/** Ticks a held prop may carry its holder before the grabber lets go. */
export const STAND_DROP_TICKS = Math.round(GRABBER.standDropMs / (1000 * TICK_DT));
/** Feet within this of a prop's top stand on it (m). */
const SUPPORT_GAP = 0.06;
/** Ticks a fresh grab has to bring the prop within holdLagDrop of the hold point. */
const HOLD_SETTLE_TICKS = 15;
/** A prop whose velocity changes by more than this in a step makes an impact sound (m/s). */
const IMPACT_SOUND_DV = 4;
const IMPACT_SOUND_TICKS = 5;
const SURFACE = { bin: 'metal', crate: 'wood', bench: 'wood' } as const;
const losScratch: number[] = [];

function eyeOf(p: Player): Vec3 {
  return { x: p.state.x, y: p.state.y + eyeHeight(p.state), z: p.state.z };
}

function radiusOf(prop: PropState): number {
  const [a, b, c] = PROPS[prop.kind].half;
  return Math.hypot(a, b, c);
}

function yawOf(q: readonly number[]): number {
  const [x, y, z, w] = q;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
}

/** Whether a thin ray from `from` to `to` passes no static. */
function clearLine(room: Room, from: Vec3, to: Vec3): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  const region: Aabb = {
    minX: Math.min(from.x, to.x),
    minY: Math.min(from.y, to.y),
    minZ: Math.min(from.z, to.z),
    maxX: Math.max(from.x, to.x),
    maxY: Math.max(from.y, to.y),
    maxZ: Math.max(from.z, to.z),
  };
  for (const i of room.world.query(region, losScratch)) {
    const t = rayBox(from, d, len, room.world.statics[i], 0);
    if (t >= 0 && t < len - 0.05) return false;
  }
  return true;
}

/** The prop nearest the view axis within range and cone, light enough, in sight and not held by someone else; -1 if none. */
function aimed(room: Room, p: Player, range: number, coneDeg: number): number {
  const eye = eyeOf(p);
  const dir = viewDir(p.yaw, p.pitch);
  let best = -1;
  let bestCos = -2;
  room.props.forEach((prop, i) => {
    if (prop.heldBy >= 0 && prop.heldBy !== p.id) return;
    if (PROPS[prop.kind].mass > GRABBER.maxMass) return;
    if (!inCone(eye, dir, prop, range, coneDeg)) return;
    const dist = Math.hypot(prop.x - eye.x, prop.y - eye.y, prop.z - eye.z);
    const cos =
      dist < 1e-6
        ? 1
        : ((prop.x - eye.x) * dir.x + (prop.y - eye.y) * dir.y + (prop.z - eye.z) * dir.z) / dist;
    if (cos > bestCos && clearLine(room, eye, prop)) {
      best = i;
      bestCos = cos;
    }
  });
  return best;
}

function grab(room: Room, p: Player, i: number): void {
  const prop = room.props[i];
  prop.heldBy = p.id;
  p.held = i;
  p.standTicks = 0;
  p.holdSettled = false;
  p.grabTick = room.tick;
  p.heldYaw = yawOf(prop.q) - p.yaw;
  room.raise({ kind: 'grab', tick: room.tick, player: p.id, prop: prop.id });
}

/** Tick step 2, the grabber's attacks: Fire punts or launches, Alt grabs, pulls or drops. */
export function grabberAttack(room: Room, p: Player, input: InputMsg): void {
  const fresh = input.buttons & ~p.prevButtons;
  const dir = viewDir(p.yaw, p.pitch);
  if (input.buttons & Buttons.Fire && room.tick >= p.attackReadyTick) {
    if (p.held >= 0) {
      const i = p.held;
      const prop = room.props[i];
      const speed = launchSpeed(PROPS[prop.kind].mass, true);
      room.releaseHeld(p, true);
      room.physics.setVelocity(i, { x: dir.x * speed, y: dir.y * speed, z: dir.z * speed });
      room.raise({
        kind: 'punt',
        tick: room.tick,
        player: p.id,
        prop: prop.id,
        launched: true,
        speed,
      });
      p.attackReadyTick = room.tick + GRABBER.cooldown;
    } else {
      const i = aimed(room, p, GRABBER.puntRange, GRABBER.puntConeDeg);
      if (i >= 0) {
        const prop = room.props[i];
        const speed = launchSpeed(PROPS[prop.kind].mass, false);
        const a = Math.random() * Math.PI * 2;
        room.physics.setVelocity(
          i,
          { x: dir.x * speed, y: dir.y * speed, z: dir.z * speed },
          { x: Math.cos(a) * GRABBER.puntSpin, y: 0, z: Math.sin(a) * GRABBER.puntSpin },
        );
        prop.thrower = p.id;
        prop.thrownTick = room.tick;
        room.raise({
          kind: 'punt',
          tick: room.tick,
          player: p.id,
          prop: prop.id,
          launched: false,
          speed,
        });
        p.attackReadyTick = room.tick + GRABBER.cooldown;
      } else if (fresh & Buttons.Fire) {
        room.raise({ kind: 'dry', tick: room.tick, player: p.id });
        p.attackReadyTick = room.tick + GRABBER.dryCooldown;
      }
    }
  }
  if (!(input.buttons & Buttons.Alt) || room.tick < p.altReadyTick) return;
  if (p.held >= 0) {
    if (fresh & Buttons.Alt) {
      room.releaseHeld(p);
      p.altReadyTick = room.tick + GRABBER.cooldown;
    }
    return;
  }
  const near = aimed(room, p, GRABBER.grabRange, GRABBER.grabConeDeg);
  if (near >= 0) {
    grab(room, p, near);
    p.altReadyTick = room.tick + GRABBER.cooldown;
    return;
  }
  const far = aimed(room, p, GRABBER.pullRange, GRABBER.grabConeDeg);
  if (far >= 0) {
    // Pulled in at pullSpeed; caught by the grab above once within grabRange.
    const prop = room.props[far];
    const eye = eyeOf(p);
    const d = Math.hypot(eye.x - prop.x, eye.y - prop.y, eye.z - prop.z);
    const k = GRABBER.pullSpeed / d;
    room.physics.setVelocity(far, {
      x: (eye.x - prop.x) * k,
      y: (eye.y - prop.y) * k + MOVE.gravity * TICK_DT,
      z: (eye.z - prop.z) * k,
    });
    return;
  }
  if (fresh & Buttons.Alt) {
    room.raise({ kind: 'dry', tick: room.tick, player: p.id });
    p.altReadyTick = room.tick + GRABBER.altDryCooldown;
  }
}

/** The prop index under p's feet, or -1. */
function supportOf(room: Room, p: Player): number {
  if (!p.alive || !p.state.onGround) return -1;
  const s = p.state;
  const h = MOVE.hullHalf;
  let best = -1;
  let top = -Infinity;
  room.propBoxes.forEach((b, i) => {
    if (b.minX >= s.x + h || b.maxX <= s.x - h || b.minZ >= s.z + h || b.maxZ <= s.z - h) return;
    if (Math.abs(b.maxY - s.y) > SUPPORT_GAP || b.maxY <= top) return;
    best = i;
    top = b.maxY;
  });
  return best;
}

/** The hold spring: a critically damped pull towards the point in front of the eye. */
function hold(room: Room, p: Player): void {
  const i = p.held;
  const prop = room.props[i];
  if (!p.alive) {
    room.releaseHeld(p);
    return;
  }
  const eye = eyeOf(p);
  const dir = viewDir(p.yaw, p.pitch);
  const reach = GRABBER.holdGap + radiusOf(prop);
  const tx = eye.x + dir.x * reach;
  const ty = eye.y + dir.y * reach - GRABBER.holdDrop;
  const tz = eye.z + dir.z * reach;
  const ex = tx - prop.x;
  const ey = ty - prop.y;
  const ez = tz - prop.z;
  // A prop is dropped when it lags too far behind, but only once it has reached the hold
  // point: a grab from the edge of grabRange starts further away than holdLagDrop.
  const err = Math.hypot(ex, ey, ez);
  if (err <= GRABBER.holdLagDrop) p.holdSettled = true;
  else if (p.holdSettled || room.tick - p.grabTick > HOLD_SETTLE_TICKS) {
    room.releaseHeld(p);
    return;
  }
  const w = GRABBER.holdOmega;
  const v = room.physics.velocity(i);
  const ax = w * w * ex - 2 * w * v.x;
  const ay = w * w * ey - 2 * w * v.y;
  const az = w * w * ez - 2 * w * v.z;
  room.physics.setVelocity(i, {
    x: v.x + ax * TICK_DT,
    // Rapier takes gravity off in the step; the spring holds against it.
    y: v.y + ay * TICK_DT + MOVE.gravity * TICK_DT,
    z: v.z + az * TICK_DT,
  });
  room.physics.setUpright(i, p.yaw + p.heldYaw);
}

/** Tick steps 3 and 4: holds, one physics step, players carried by their props, and impacts. */
export function propStep(room: Room): void {
  for (const p of room.each()) p.support = supportOf(room, p);
  for (let id = 0; id < room.players.length; id++) {
    const p = room.players[id];
    room.physics.setPlayer(id, p?.alive ? p.state : null, (p?.support ?? -1) >= 0);
  }
  for (const p of room.each()) if (p.held >= 0) hold(room, p);

  const n = room.props.length;
  const before = room.props.map((prop, i) => {
    const v = room.physics.velocity(i);
    prop.vx = v.x;
    prop.vy = v.y;
    prop.vz = v.z;
    return { x: prop.x, y: prop.y, z: prop.z };
  });
  room.physics.step();
  for (let i = 0; i < n; i++) {
    const prop = room.props[i];
    const t = room.physics.position(i);
    prop.x = t.x;
    prop.y = t.y;
    prop.z = t.z;
    prop.q = room.physics.rotation(i);
    const awake = !room.physics.sleeping(i);
    if (prop.awake && !awake) prop.sleptAt = room.tick;
    prop.awake = awake;
  }
  room.refreshPropBoxes();

  // Players ride the prop under their feet as it rises or slides; one that falls away leaves them to fall.
  for (const p of room.each()) {
    if (p.support < 0 || !p.alive) continue;
    const prop = room.props[p.support];
    const b0 = before[p.support];
    const dx = prop.x - b0.x;
    const dz = prop.z - b0.z;
    const dy = Math.max(0, room.propBoxes[p.support].maxY - p.state.y);
    if (dx === 0 && dy === 0 && dz === 0) continue;
    // Carried into a wall, another prop or another player, the ride stops at contact.
    const others = [...room.propBoxes.filter((_, i) => i !== p.support), ...room.playerSolids(p)];
    const box = playerBox(p.state);
    const hit = sweepAabb(room.world, others, box, dx, dy, dz);
    const t = hit ? hit.t : 1;
    p.state = { ...p.state, x: p.state.x + dx * t, y: p.state.y + dy * t, z: p.state.z + dz * t };
  }

  impacts(room, before);

  // Revision 3: a held prop that has carried its holder for standDropMs is let go.
  for (const p of room.each()) {
    if (p.held < 0) continue;
    if (p.support === p.held) {
      if (++p.standTicks > STAND_DROP_TICKS) room.releaseHeld(p);
    } else p.standTicks = 0;
  }
}

function impacts(room: Room, before: readonly Vec3[]): void {
  room.props.forEach((prop, i) => {
    const mass = PROPS[prop.kind].mass;
    const speed = Math.hypot(prop.vx, prop.vy, prop.vz);
    if (speed < IMPACT.minSpeedEq) return;
    const b = room.propBoxes[i];
    const near: Aabb = {
      minX: b.minX - 0.05,
      minY: b.minY - 0.05,
      minZ: b.minZ - 0.05,
      maxX: b.maxX + 0.05,
      maxY: b.maxY + 0.05,
      maxZ: b.maxZ + 0.05,
    };
    let hitPlayer = false;
    for (const q of room.each()) {
      if (!q.alive || q.support === i || prop.heldBy === q.id) continue;
      const box = playerBox(q.state);
      if (!overlaps(box, near)) continue;
      const cx = q.state.x - before[i].x;
      const cy = (box.minY + box.maxY) / 2 - before[i].y;
      const cz = q.state.z - before[i].z;
      const len = Math.hypot(cx, cy, cz) || 1;
      const nx = cx / len;
      const ny = cy / len;
      const nz = cz / len;
      const rel = prop.vx * nx + prop.vy * ny + prop.vz * nz;
      let amount = impactDamage(mass, rel);
      if (amount <= 0 || room.tick - prop.hitAt[q.id] < IMPACT.cooldown) continue;
      prop.hitAt[q.id] = room.tick;
      hitPlayer = true;
      const credited = prop.thrower >= 0 && room.tick - prop.thrownTick <= MATCH.killCreditTicks;
      const attacker = credited ? room.players[prop.thrower] : null;
      if (attacker === q) amount = Math.max(1, Math.round(amount * IMPACT.selfFactor));
      const push = knockback(mass, rel);
      q.state = {
        ...q.state,
        vx: q.state.vx + nx * push,
        vy: q.state.vy + Math.max(ny, 0.25) * push,
        vz: q.state.vz + nz * push,
        onGround: false,
      };
      room.raise({ kind: 'impact', tick: room.tick, prop: prop.id, surface: 'flesh', speed: rel });
      damage(room, q, amount, 'prop', attacker);
    }
    if (hitPlayer) return;
    const v = room.physics.velocity(i);
    const dv = Math.hypot(v.x - prop.vx, v.y - prop.vy, v.z - prop.vz);
    if (dv > IMPACT_SOUND_DV && room.tick - prop.soundAt >= IMPACT_SOUND_TICKS) {
      prop.soundAt = room.tick;
      room.raise({
        kind: 'impact',
        tick: room.tick,
        prop: prop.id,
        surface: SURFACE[prop.kind],
        speed: dv,
      });
    }
  });
}
