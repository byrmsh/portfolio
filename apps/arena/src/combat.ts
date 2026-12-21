// Combat on the server (plan section 2.3, steps 2, 4 and 5): the crowbar, the
// gauss gun and the shotgun with lag compensation, damage and armour, falls, deaths and frags, respawns,
// spawn protection and pickups.

import {
  applyDamage,
  applyRecoil,
  blastTargets,
  Buttons,
  CROWBAR,
  crowbarTrace,
  deployButtons,
  deployInput,
  deploySwitch,
  eyeHeight,
  FALL,
  fallDamage,
  GAUSS,
  gaussInput,
  LIMITS,
  MATCH,
  PICKUPS,
  pickupGain,
  PROPS,
  playerBox,
  pushPlayer,
  seqNewer,
  SHOTGUN,
  shotgunInput,
  traceShotgun,
  traceGauss,
  victimPush,
  viewDir,
  type Aabb,
  type DamageKind,
  type InputMsg,
  type KillWeapon,
  type ShotgunFire,
  type Target,
  type Vec3,
} from '@portfolio/arena-core';
import { bombAttack } from './bombs.ts';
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

/** One input's gauss step: the charge, an overcharge zap, and a shot fired with this input's aim. */
function gaussTick(room: Room, p: Player, input: InputMsg, neutral: boolean): boolean {
  // The gun's timers count inputs; a holstered gun still runs down its lockout.
  const step = gaussInput(p.gauss, input.buttons, input.weapon, neutral);
  p.gauss = step.next;
  if (step.overcharge) {
    room.raise({ kind: 'overcharge', tick: room.tick, player: p.id });
    damage(room, p, GAUSS.overchargeDamage, 'shock', null);
  }
  if (step.fire) gaussFire(room, p, input, step.fire.damage, step.fire.charged);
  return step.fire !== null || step.overcharge;
}

/**
 * The gauss step of an input the jitter buffer dropped unsimulated (Player.drop), or of a
 * repeat's stand-in: no move, but the gun steps on its buttons and fires along its aim, so
 * the server's charge and shots stay those the client predicted for every input it sent.
 * Returns whether the gun fired or zapped.
 */
export function gaussStep(room: Room, p: Player, input: InputMsg): boolean {
  if (!p.alive) return false;
  p.yaw = input.yaw;
  p.pitch = input.pitch;
  // A switch in a dropped input still restarts the draw, so a quick switch cannot slip through jitter.
  p.deploy = deploySwitch(p.deploy, input.weapon);
  const buttons = deployButtons(p.deploy, input.buttons);
  return gaussTick(room, p, buttons === input.buttons ? input : { ...input, buttons }, false);
}

/** Tick step 2, attacks: the weapon draw, the gauss gun's and the shotgun's timers every input, then a crowbar swing when Fire is held and the cooldown has run out. */
export function attack(room: Room, p: Player, raw: InputMsg, neutral = false): void {
  if (!p.alive) return;
  // Every weapon acts on the buttons the draw leaves it: none start an attack within DEPLOY.lockout of a switch.
  const dep = deployInput(p.deploy, raw.buttons, raw.weapon, neutral);
  p.deploy = dep.next;
  const input = dep.buttons === raw.buttons ? raw : { ...raw, buttons: dep.buttons };
  gaussTick(room, p, input, neutral);
  const pump = shotgunInput(p.shotgun, input.buttons, input.weapon, neutral);
  p.shotgun = pump.next;
  if (pump.fire) shotgunFire(room, p, input, pump.fire);
  // The bomb hand's timers run every input too, so a switch away puts the pin back.
  bombAttack(room, p, input, neutral);
  if (p.weapon !== 1) return;
  // Firing gives up spawn protection.
  if (input.buttons & Buttons.Fire) p.protectUntil = 0;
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
    if (prop) {
      const k = (CROWBAR.propImpulse * PROPS.bin.mass) / PROPS[prop.kind].mass;
      const v = room.physics.velocity(i);
      room.physics.setVelocity(i, { x: v.x + dir.x * k, y: v.y + dir.y * k, z: v.z + dir.z * k });
      prop.thrower = p.id;
      prop.thrownTick = room.tick;
    }
  }
}

/** One gauss shot: the shooter's recoil, then the beam through rewound players, its blasts and the props it strikes. */
function gaussFire(room: Room, p: Player, input: InputMsg, amount: number, charged: boolean): void {
  p.protectUntil = 0;
  const s = p.state;
  const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
  const dir = viewDir(p.yaw, p.pitch);
  const props: Target[] = room.props.map((q, i) => ({ id: q.id, box: room.propBoxes[i] }));
  const players = rewound(room, rewindTick(room, input.viewTick), p);
  const shooter = { id: p.id, box: playerBox(s) };
  const t = traceGauss({
    world: room.world,
    props,
    players,
    shooter,
    origin: eye,
    dir,
    damage: amount,
    charged,
  });
  room.raise({
    kind: 'beam',
    tick: room.tick,
    player: p.id,
    charged,
    damage: amount,
    x: eye.x,
    y: eye.y,
    z: eye.z,
    yaw: p.yaw,
    pitch: p.pitch,
  });
  // HL multiplayer: only the charged shot pushes the shooter, along the reverse of the aim.
  // The client predicts this push, so it does not set `pushed`.
  if (charged) {
    const vy = p.state.vy;
    p.state = applyRecoil(p.state, p.yaw, p.pitch, amount);
    // Fired down within the grace of a hard landing, the push brakes that landing.
    if (p.fall) p.fall.speed -= Math.max(0, p.state.vy - vy);
  }
  const centre = boxCentre(shooter.box);
  const pushFrom = { x: centre.x, y: centre.y - GAUSS.inflictorDrop, z: centre.z };
  for (const h of t.hits) {
    const victim = room.players[h.id];
    if (victim) hurt(room, victim, h.damage, 'gauss', p, pushFrom);
  }
  // Blasts reach everyone alive, the shooter too, at their current boxes.
  const alive: Target[] = [];
  for (const q of room.each()) if (q.alive) alive.push({ id: q.id, box: playerBox(q.state) });
  for (const b of t.blasts)
    for (const h of blastTargets(room.world, props, alive, b.at, b.damage, b.radius)) {
      const victim = room.players[h.id];
      if (victim) hurt(room, victim, h.damage, 'gauss', p, b.at);
    }
  for (const h of t.propHits) {
    const i = room.props.findIndex((q) => q.id === h.id);
    const prop = room.props[i];
    if (!prop) continue;
    const k = (h.damage * GAUSS.propPush * PROPS.bin.mass) / PROPS[prop.kind].mass;
    const v = room.physics.velocity(i);
    room.physics.setVelocity(i, {
      x: v.x + h.dir.x * k,
      y: v.y + h.dir.y * k,
      z: v.z + h.dir.z * k,
    });
    prop.thrower = p.id;
    prop.thrownTick = room.tick;
  }
}

/** One shotgun blast: every pellet through rewound players, props and the world; each victim takes its pellets' sum as one hit with HL's knockback from the eye, and each struck prop one push. */
function shotgunFire(room: Room, p: Player, input: InputMsg, fire: ShotgunFire): void {
  p.protectUntil = 0;
  const s = p.state;
  const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
  const props: Target[] = room.props.map((q, i) => ({ id: q.id, box: room.propBoxes[i] }));
  const seed = input.seq & 0xff;
  const t = traceShotgun({
    eye,
    yaw: p.yaw,
    pitch: p.pitch,
    fire,
    seed,
    players: rewound(room, rewindTick(room, input.viewTick), p),
    props,
    world: room.world,
  });
  room.raise({
    kind: 'shotgun',
    tick: room.tick,
    player: p.id,
    double: fire === 'double',
    seed,
    x: eye.x,
    y: eye.y,
    z: eye.z,
    yaw: p.yaw,
    pitch: p.pitch,
  });
  for (const h of t.hits) {
    const victim = room.players[h.id];
    if (victim) hurt(room, victim, h.damage, 'shotgun', p, eye);
  }
  for (const h of t.propHits) {
    const i = room.props.findIndex((q) => q.id === h.id);
    const prop = room.props[i];
    if (!prop) continue;
    const k = (h.damage * SHOTGUN.propPush * PROPS.bin.mass) / PROPS[prop.kind].mass;
    const v = room.physics.velocity(i);
    room.physics.setVelocity(i, {
      x: v.x + h.dir.x * k,
      y: v.y + h.dir.y * k,
      z: v.z + h.dir.z * k,
    });
    prop.thrower = p.id;
    prop.thrownTick = room.tick;
  }
}

function boxCentre(b: Aabb): Vec3 {
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z: (b.minZ + b.maxZ) / 2 };
}

/** Damage with HL's knockback: 0.127 m/s per point that reached health, away from `from`. */
export function hurt(
  room: Room,
  victim: Player,
  amount: number,
  kind: DamageKind,
  attacker: Player | null,
  from: Vec3,
): void {
  const toHealth = damage(room, victim, amount, kind, attacker);
  if (toHealth <= 0 || !victim.alive) return;
  const v = victimPush(boxCentre(playerBox(victim.state)), from, toHealth);
  victim.state = pushPlayer(victim.state, v.x, v.y, v.z);
  victim.pushed = true;
}

/**
 * Tick step 2, after the move: a landing. One too slow to hurt raises its land event now;
 * a damaging one waits in p.fall for the shooter's next FALL.graceTicks inputs, where a
 * gauss brake can still soften it. The grace counts inputs by seq, not server ticks: a
 * jitter stall that holds the release back a tick or two must not end the grace early.
 */
export function landed(room: Room, p: Player, landingSpeed: number, seq: number): void {
  if (!p.alive || landingSpeed <= 0) return;
  if (p.fall) settleFall(room, p);
  if (fallDamage(landingSpeed) > 0) {
    p.fall = { speed: landingSpeed, seq, ticks: 0 };
    return;
  }
  if (landingSpeed > LAND_EVENT_SPEED)
    room.raise({ kind: 'land', tick: room.tick, player: p.id, damage: 0 });
}

/** Before each input the player steps (simulated or dropped): one past the grace settles a pending landing first, so its shot no longer brakes it. */
export function fallGrace(room: Room, p: Player, seq: number): void {
  if (p.fall && seqNewer(seq, (p.fall.seq + FALL.graceTicks) & 0xffff)) settleFall(room, p);
}

/** Once a tick: a pending landing whose shooter has sent nothing for FALL_WAIT_TICKS takes its damage anyway. */
export function fallWait(room: Room, p: Player): void {
  if (p.fall && ++p.fall.ticks > FALL_WAIT_TICKS) settleFall(room, p);
}

/** A pending landing takes its fall damage now. */
export function settleFall(room: Room, p: Player): void {
  const f = p.fall;
  if (!f) return;
  p.fall = null;
  if (!p.alive) return;
  const amount = fallDamage(f.speed);
  if (amount > 0 || f.speed > LAND_EVENT_SPEED)
    room.raise({ kind: 'land', tick: room.tick, player: p.id, damage: amount });
  if (amount > 0) damage(room, p, amount, 'fall', null);
}

/**
 * Ticks a pending landing waits for inputs before it lands anyway: past the jitter buffer's
 * deepest hold, and past LIMITS.neutralAfter, after which a silent player steps neutral
 * inputs (those carry no new seq, so they settle it here).
 */
const FALL_WAIT_TICKS = LIMITS.neutralAfter + FALL.graceTicks;

/** A landing faster than this raises a land event (m/s). */
const LAND_EVENT_SPEED = FALL.landSound;

const WEAPON_OF: Record<DamageKind, KillWeapon> = {
  crowbar: 'crowbar',
  prop: 'prop',
  fall: 'fall',
  world: 'world',
  gauss: 'gauss',
  shock: 'world',
  shotgun: 'shotgun',
  grenade: 'grenade',
};

/** Applies damage unless the victim is protected; kills at 0 health. Returns the damage that reached health, before the clamp at 0. */
export function damage(
  room: Room,
  victim: Player,
  amount: number,
  kind: DamageKind,
  attacker: Player | null,
): number {
  if (!victim.alive || victim.protectUntil > room.tick) return 0;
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
  return r.toHealth;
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
