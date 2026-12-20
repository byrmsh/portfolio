// Bombs on the server: the throw from a player's hand, every live bomb's flight
// each tick (bouncing off the statics, the props and the living players), and
// the pop at the fuse: the grenade's radius damage and push, the smoke cloud
// that stays in the room's bomb list for its life (so a late joiner sees it
// too), and the flash, whose blinding each client works out from the event.

import {
  BOMB_NAMES,
  BOMBS,
  blastTargets,
  bombInput,
  eyeHeight,
  playerBox,
  PROPS,
  stepBomb,
  throwBomb,
  TICK_DT,
  type Aabb,
  type BombBody,
  type BombKind,
  type BombThrow,
  type BombView,
  type InputMsg,
  type Target,
  type Vec3,
} from '@portfolio/arena-core';
import { hurt } from './combat.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';

export interface LiveBomb {
  id: number;
  kind: BombKind;
  /** The thrower; credit only while they are still in the room. */
  owner: Player;
  body: BombBody;
  thrownTick: number;
  /** The tick it pops. */
  popAt: number;
  /** Smoke only: the tick the cloud is gone, 0 while the canister is live. */
  smokeUntil: number;
  /** The tick it last raised a bounce event. */
  bounceAt: number;
}

/** Ticks between two bounce events of one bomb. */
const BOUNCE_EVENT_GAP = 4;

/** Tick step 2, slot 4: the hand's timers, and a throw when one comes out. */
export function bombAttack(room: Room, p: Player, input: InputMsg, neutral: boolean): void {
  const step = bombInput(
    p.bombs,
    input.buttons,
    p.prevButtons,
    input.weapon,
    input.bomb ?? 0,
    neutral,
  );
  if (step.throw && room.bombs.length >= BOMBS.maxLive) {
    // The room is full of bombs: the pin goes back and nothing is spent.
    p.bombs = { ...p.bombs, hold: 0 };
    return;
  }
  p.bombs = step.next;
  if (step.pinned) p.protectUntil = 0;
  if (step.throw) throwOne(room, p, step.throw);
}

function freeId(room: Room): number {
  const used = new Set(room.bombs.map((b) => b.id));
  for (let k = 0; k < 256; k++) {
    const id = (room.nextBombId + k) & 0xff;
    if (!used.has(id)) {
      room.nextBombId = (id + 1) & 0xff;
      return id;
    }
  }
  return -1;
}

function throwOne(room: Room, p: Player, t: BombThrow): void {
  const id = freeId(room);
  if (id < 0) return;
  p.protectUntil = 0;
  const s = p.state;
  const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
  const body = throwBomb(eye, p.yaw, p.pitch, t, { x: s.vx, y: s.vy, z: s.vz });
  room.bombs.push({
    id,
    kind: t.kind,
    owner: p,
    body,
    thrownTick: room.tick,
    popAt: room.tick + BOMBS.fuse,
    smokeUntil: 0,
    bounceAt: -1e9,
  });
  room.raise({
    kind: 'throw',
    tick: room.tick,
    player: p.id,
    bomb: BOMB_NAMES[t.kind],
    lob: t.lob,
  });
}

/** Tick step 3, before the props: every live bomb flies one tick, pops at its fuse, and spent smoke clouds go. */
export function bombStep(room: Room): void {
  if (!room.bombs.length) return;
  const keep: LiveBomb[] = [];
  for (const b of room.bombs) {
    if (b.smokeUntil) {
      if (room.tick < b.smokeUntil) keep.push(b);
      continue;
    }
    const dynamic: Aabb[] = [...room.propBoxes];
    const grace = room.tick - b.thrownTick < BOMBS.ownerGrace;
    for (const q of room.each())
      if (q.alive && !(grace && q === b.owner)) dynamic.push(playerBox(q.state));
    const r = stepBomb(b.body, room.world, dynamic, TICK_DT);
    b.body = r.body;
    if (r.impact >= BOMBS.bounceEventSpeed && room.tick - b.bounceAt >= BOUNCE_EVENT_GAP) {
      b.bounceAt = room.tick;
      room.raise({ kind: 'bounce', tick: room.tick, id: b.id, speed: r.impact });
    }
    if (room.tick < b.popAt) {
      keep.push(b);
      continue;
    }
    pop(room, b);
    if (b.kind === 1) {
      b.smokeUntil = room.tick + BOMBS.smoke.life;
      b.body = { ...b.body, vx: 0, vy: 0, vz: 0, resting: true };
      keep.push(b);
    }
  }
  room.bombs = keep;
}

function pop(room: Room, b: LiveBomb): void {
  const at: Vec3 = { x: b.body.x, y: b.body.y, z: b.body.z };
  const owner = room.players[b.owner.id] === b.owner ? b.owner : null;
  room.raise({
    kind: 'detonate',
    tick: room.tick,
    player: b.owner.id,
    id: b.id,
    bomb: BOMB_NAMES[b.kind],
    ...at,
  });
  if (b.kind === 0) grenadeBlast(room, at, owner);
}

/** HL's RadiusDamage for the frag grenade: everyone alive the blast sees, by distance to their box; the thrower at selfFactor; the push away from the blast; and props in reach knocked away. */
export function grenadeBlast(room: Room, at: Vec3, owner: Player | null): void {
  const G = BOMBS.grenade;
  const props: Target[] = room.props.map((q, i) => ({ id: q.id, box: room.propBoxes[i] }));
  const alive: Target[] = [];
  for (const q of room.each()) if (q.alive) alive.push({ id: q.id, box: playerBox(q.state) });
  for (const h of blastTargets(room.world, props, alive, at, G.damage, G.radius)) {
    const victim = room.players[h.id];
    if (!victim) continue;
    const amount = victim === owner ? h.damage * G.selfFactor : h.damage;
    hurt(room, victim, amount, 'grenade', owner, at);
  }
  for (const h of blastTargets(room.world, [], props, at, G.damage, G.radius)) {
    const i = room.props.findIndex((q) => q.id === h.id);
    const prop = room.props[i];
    if (!prop) continue;
    const c = room.propBoxes[i];
    const dx = (c.minX + c.maxX) / 2 - at.x;
    const dy = (c.minY + c.maxY) / 2 - at.y;
    const dz = (c.minZ + c.maxZ) / 2 - at.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const k = (h.damage * G.propPush * PROPS.bin.mass) / PROPS[prop.kind].mass / len;
    const v = room.physics.velocity(i);
    room.physics.setVelocity(i, { x: v.x + dx * k, y: v.y + dy * k, z: v.z + dz * k });
    if (owner) {
      prop.thrower = owner.id;
      prop.thrownTick = room.tick;
    }
  }
}

/** Every live bomb and smoke cloud for the snapshot. */
export function bombViews(room: Room): BombView[] {
  return room.bombs.map((b) => ({
    id: b.id,
    kind: b.kind,
    smoking: b.smokeUntil > 0,
    x: b.body.x,
    y: b.body.y,
    z: b.body.z,
    age: b.smokeUntil ? room.tick - (b.smokeUntil - BOMBS.smoke.life) : 0,
  }));
}
