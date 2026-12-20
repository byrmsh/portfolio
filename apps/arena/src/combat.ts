// Combat on the server (plan section 2.3, steps 2, 4 and 5): the crowbar with
// lag compensation, damage and armour, falls, deaths and frags, respawns,
// spawn protection and pickups.

import {
  applyDamage,
  Buttons,
  CROWBAR,
  crowbarTrace,
  eyeHeight,
  fallDamage,
  LIMITS,
  MATCH,
  PICKUPS,
  pickupGain,
  PROPS,
  playerBox,
  viewDir,
  type Aabb,
  type DamageKind,
  type InputMsg,
  type KillWeapon,
  type Target,
} from '@portfolio/arena-core';
import { grabberAttack } from './grabber.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';

/** World yaw looking from (fx, fz) towards (tx, tz); forward is (-sin yaw, -cos yaw). */
export function yawTowards(fx: number, fz: number, tx: number, tz: number): number {
  const a = Math.atan2(-(tx - fx), -(tz - fz));
  return a < 0 ? a + 2 * Math.PI : a;
}

/** Tick step 5: every player's box for this tick, kept LIMITS.historyTicks back. */
export function recordHistory(room: Room): void {
  for (const p of room.each()) p.record(room.tick, playerBox(p.state), p.alive);
}

/** The players' boxes as they were at `tick` (their current box where the ring has none). */
function rewound(room: Room, tick: number, except: Player): Target[] {
  const out: Target[] = [];
  for (const q of room.each()) {
    if (q === except) continue;
    const h = q.boxAt(tick);
    const alive = h ? h.alive : q.alive;
    if (!alive || !q.alive) continue;
    out.push({ id: q.id, box: h ? h.box : playerBox(q.state) });
  }
  return out;
}

/** The tick a client saw when it fired, clamped to LIMITS.lagCompTicks back. */
export function rewindTick(room: Room, viewTick: number): number {
  return Math.min(room.tick, Math.max(room.tick - LIMITS.lagCompTicks, viewTick));
}

/** Tick step 2, attacks: a crowbar swing when Fire is held and the cooldown has run out. */
export function attack(room: Room, p: Player, input: InputMsg): void {
  if (!p.alive) return;
  // Firing gives up spawn protection.
  if (input.buttons & Buttons.Fire) p.protectUntil = 0;
  if (p.weapon === 2) {
    grabberAttack(room, p, input);
    return;
  }
  if (!(input.buttons & Buttons.Fire) || room.tick < p.attackReadyTick) return;
  const s = p.state;
  const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
  const dir = viewDir(p.yaw, p.pitch);
  const props: Target[] = room.props.map((q, i) => ({ id: q.id, box: room.propBoxes[i] }));
  const hit = crowbarTrace(
    eye,
    dir,
    rewound(room, rewindTick(room, input.viewTick), p),
    props,
    room.world,
  );
  room.raise({ kind: 'swing', tick: room.tick, player: p.id, result: hit ? hit.kind : 'miss' });
  p.attackReadyTick = room.tick + (hit ? CROWBAR.hitCooldown : CROWBAR.missCooldown);
  if (hit?.kind === 'player') {
    const victim = room.players[hit.id];
    if (victim) damage(room, victim, CROWBAR.damage, 'crowbar', p);
  } else if (hit?.kind === 'prop') {
    // A knock along the swing, smaller for heavier props.
    const i = room.props.findIndex((q) => q.id === hit.id);
    const prop = room.props[i];
    if (prop && prop.heldBy < 0) {
      const k = (CROWBAR.propImpulse * PROPS.bin.mass) / PROPS[prop.kind].mass;
      const v = room.physics.velocity(i);
      room.physics.setVelocity(i, { x: v.x + dir.x * k, y: v.y + dir.y * k, z: v.z + dir.z * k });
      prop.thrower = p.id;
      prop.thrownTick = room.tick;
    }
  }
}

/** Tick step 2, after the move: fall damage and the land event. */
export function landed(room: Room, p: Player, landingSpeed: number): void {
  if (!p.alive || landingSpeed <= 0) return;
  const amount = fallDamage(landingSpeed);
  if (amount > 0 || landingSpeed > LAND_EVENT_SPEED)
    room.raise({ kind: 'land', tick: room.tick, player: p.id, damage: amount });
  if (amount > 0) damage(room, p, amount, 'fall', null);
}

/** A landing faster than this is heard by others (m/s). */
const LAND_EVENT_SPEED = 6;

const WEAPON_OF: Record<DamageKind, KillWeapon> = {
  crowbar: 'crowbar',
  prop: 'prop',
  fall: 'fall',
  world: 'world',
};

/** Applies damage unless the victim is protected; kills at 0 health. */
export function damage(
  room: Room,
  victim: Player,
  amount: number,
  kind: DamageKind,
  attacker: Player | null,
): void {
  if (!victim.alive || victim.protectUntil > room.tick) return;
  const r = applyDamage({ health: victim.health, armour: victim.armour }, amount, kind);
  victim.health = r.vitals.health;
  victim.armour = r.vitals.armour;
  if (attacker && attacker !== victim) {
    victim.lastHitBy = attacker.id;
    victim.lastHitTick = room.tick;
  }
  const from = attacker && attacker !== victim ? attacker.state : victim.state;
  room.raise({
    kind: 'hit',
    tick: room.tick,
    attacker: attacker?.id ?? victim.id,
    victim: victim.id,
    amount: r.healthLost + r.armourLost,
    fromYaw: yawTowards(victim.state.x, victim.state.z, from.x, from.z),
    weapon: WEAPON_OF[kind],
  });
  if (victim.health <= 0) kill(room, victim, kind, attacker);
}

function kill(room: Room, victim: Player, kind: DamageKind, attacker: Player | null): void {
  // A fall or the world within killCreditTicks of a hit is credited to whoever hit last.
  let killer = attacker && attacker !== victim ? attacker : null;
  if (
    !killer &&
    victim.lastHitBy !== null &&
    room.tick - victim.lastHitTick <= MATCH.killCreditTicks
  )
    killer = room.players[victim.lastHitBy] ?? null;
  room.releaseHeld(victim);
  victim.alive = false;
  victim.health = 0;
  victim.diedAt = room.tick;
  victim.deaths++;
  victim.lastHitBy = null;
  let fragDelta: number;
  if (killer) {
    killer.frags++;
    fragDelta = 1;
  } else {
    victim.frags--;
    fragDelta = -1;
  }
  room.raise({
    kind: 'kill',
    tick: room.tick,
    killer: killer?.id ?? null,
    victim: victim.id,
    weapon: WEAPON_OF[kind],
    suicide: !killer,
    fragDelta,
  });
  room.scoreChanged = true;
}

/** RESPAWN from the client: honoured only when dead for at least MATCH.respawnMin ticks. */
export function requestRespawn(room: Room, p: Player): void {
  if (!p.alive && room.tick - p.diedAt >= MATCH.respawnMin) room.spawn(p);
}

/** Tick step 4: forced respawns and pickups. */
export function afterMoves(room: Room): void {
  for (const p of room.each()) {
    if (!p.alive && room.tick - p.diedAt >= MATCH.respawnForce) room.spawn(p);
    // Bots respawn as soon as they may.
    else if (!p.alive && !p.conn) requestRespawn(room, p);
  }
  pickups(room);
}

function pickups(room: Room): void {
  const h = PICKUPS.half;
  room.map.pickups.forEach((item, i) => {
    const bit = 1 << item.id;
    if (!(room.pickupMask & bit)) {
      if (room.tick >= room.pickupBackAt[i]) room.pickupMask |= bit;
      else return;
    }
    const box: Aabb = {
      minX: item.x - h,
      minY: item.y - h,
      minZ: item.z - h,
      maxX: item.x + h,
      maxY: item.y + h,
      maxZ: item.z + h,
    };
    for (const p of room.each()) {
      if (!p.alive || !overlaps(playerBox(p.state), box)) continue;
      const vitals = { health: p.health, armour: p.armour };
      const gain = pickupGain(item.kind, vitals);
      if (gain <= 0) continue;
      if (item.kind === 'health') p.health += gain;
      else p.armour += gain;
      room.pickupMask &= ~bit;
      room.pickupBackAt[i] = room.tick + PICKUPS[item.kind].respawn;
      room.raise({ kind: 'pickup', tick: room.tick, player: p.id, pickup: item.id, amount: gain });
      break;
    }
  });
}

function overlaps(a: Aabb, b: Aabb): boolean {
  return (
    a.minX < b.maxX &&
    a.maxX > b.minX &&
    a.minY < b.maxY &&
    a.maxY > b.minY &&
    a.minZ < b.maxZ &&
    a.maxZ > b.minZ
  );
}
