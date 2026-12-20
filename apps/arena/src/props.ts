// The props (plan section 2.3, steps 3 and 4): one Rapier step for every
// prop, the players carried by the props under their feet, and props hurting
// the players they hit.

import {
  IMPACT,
  impactDamage,
  knockback,
  MATCH,
  MOVE,
  overlaps,
  playerBox,
  PROPS,
  sweepAabb,
  type Aabb,
  type Vec3,
} from '@portfolio/arena-core';
import { damage } from './combat.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';

/** Feet within this of a prop's top stand on it (m). */
const SUPPORT_GAP = 0.06;
/** A prop whose velocity changes by more than this in a step makes an impact sound (m/s). */
const IMPACT_SOUND_DV = 4;
const IMPACT_SOUND_TICKS = 5;
const SURFACE = { bin: 'metal', crate: 'wood', bench: 'wood' } as const;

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

/** Tick steps 3 and 4: one physics step, players carried by their props, and impacts. */
export function propStep(room: Room): void {
  for (const p of room.each()) p.support = supportOf(room, p);
  for (let id = 0; id < room.players.length; id++) {
    const p = room.players[id];
    room.physics.setPlayer(id, p?.alive ? p.state : null, (p?.support ?? -1) >= 0);
  }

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
      if (!q.alive || q.support === i) continue;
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
      q.pushed = true;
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
