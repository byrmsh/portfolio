// The gauss gun (plan Revision 4), after HL1 deathmatch: the charge state
// machine, the shooter's knockback (the gauss jump), the beam's path with
// reflections and one wall punch, and the radius blasts. Pure, so the server
// and the client's predictor run the same code.

import { rayBox, type Aabb, type CollisionWorld } from './collision.ts';
import { Buttons, GAUSS, WORLD, type WeaponSlot } from './constants.ts';
import type { Vec3 } from './math.ts';
import { roundState, type PlayerState } from './movement.ts';
import type { Target } from './combat.ts';

export interface GaussState {
  /** 0 idle, 1 charging, 2 released during the spin-up (it fires when the spin-up ends). */
  phase: 0 | 1 | 2;
  /** Charging inputs so far. */
  charge: number;
  /** Inputs before the gun may act again. */
  readyIn: number;
  /** The uranium reserve, 0 to GAUSS.ammoMax. */
  ammo: number;
  /** Inputs until the reserve regains a unit (0 when full). */
  regenIn: number;
}

/** A freshly spawned gun: idle, with a full reserve. */
export const GAUSS_IDLE: GaussState = {
  phase: 0,
  charge: 0,
  readyIn: 0,
  ammo: GAUSS.ammoMax,
  regenIn: 0,
};

export interface GaussFire {
  damage: number;
  charged: boolean;
}

export interface GaussStep {
  next: GaussState;
  fire: GaussFire | null;
  overcharge: boolean;
  /** A charge began on this input. */
  started: boolean;
  /** The trigger was pulled with too little uranium (HL's dry-fire click). */
  dry: boolean;
}

/** Damage of a charged shot after `charge` charging inputs: 200 × charge / 45, capped at 200. */
export function chargedDamage(charge: number): number {
  return (GAUSS.chargedMaxDamage * Math.min(charge, GAUSS.chargeFull)) / GAUSS.chargeFull;
}

/**
 * One consumed input of a living player. A neutral (server stand-in) input freezes the gun.
 *
 * Uranium, after HL's multiplayer CGauss: a primary shot needs and takes GAUSS.primaryCost; a
 * charge takes 1 to start, then 1 on the first charging input past the spin-up and every
 * GAUSS.burnEvery after it up to and including full charge (12 for a full charge). A charge
 * that runs dry past the spin-up fires what it has and locks the gun for GAUSS.emptyLockout.
 * Too little uranium to start clicks (dry) and locks for GAUSS.dryLockout. The reserve regains
 * a unit every GAUSS.regenEvery inputs once GAUSS.regenDelay inputs pass with the gun idle and
 * nothing spent (HL has no regeneration; this is the arena's own).
 */
export function gaussInput(
  g: GaussState,
  buttons: number,
  weapon: WeaponSlot,
  neutral = false,
): GaussStep {
  const out: GaussStep = { next: g, fire: null, overcharge: false, started: false, dry: false };
  if (neutral) return out;
  let { phase, charge, readyIn, ammo, regenIn } = g;
  let spent = false;
  if (readyIn > 0) readyIn--;
  const done = () => {
    if (spent || phase !== 0 || g.phase !== 0) regenIn = GAUSS.regenDelay;
    else if (ammo >= GAUSS.ammoMax) regenIn = 0;
    else if (--regenIn <= 0) {
      ammo++;
      regenIn = ammo >= GAUSS.ammoMax ? 0 : GAUSS.regenEvery;
    }
    out.next = { phase, charge, readyIn, ammo, regenIn };
    return out;
  };
  if (weapon !== 2) {
    if (phase !== 0) {
      phase = 0;
      charge = 0;
      readyIn = Math.max(readyIn, GAUSS.holsterLockout);
    }
    return done();
  }
  if (buttons & Buttons.Paused) {
    phase = 0;
    charge = 0;
    return done();
  }
  const alt = (buttons & Buttons.Alt) !== 0;
  const fire = (buttons & Buttons.Fire) !== 0;
  const shoot = (lockout: number = GAUSS.chargedCooldown) => {
    out.fire = { damage: chargedDamage(charge), charged: true };
    phase = 0;
    charge = 0;
    readyIn = lockout;
  };
  const dry = () => {
    out.dry = true;
    readyIn = GAUSS.dryLockout;
  };
  if (phase === 0) {
    if (readyIn > 0) return done();
    if (alt) {
      if (ammo < 1) {
        dry();
        return done();
      }
      ammo--;
      spent = true;
      phase = 1;
      charge = 0;
      out.started = true;
    } else if (fire) {
      if (ammo < GAUSS.primaryCost) {
        dry();
        return done();
      }
      ammo -= GAUSS.primaryCost;
      spent = true;
      out.fire = { damage: GAUSS.primaryDamage, charged: false };
      readyIn = GAUSS.primaryRefire;
    }
    return done();
  }
  charge++;
  if (phase === 1) {
    if (alt && charge >= GAUSS.chargeMin) {
      // Past the spin-up the charge eats uranium until it is full; run dry, it fires.
      if (charge <= GAUSS.chargeFull && (charge - GAUSS.chargeMin) % GAUSS.burnEvery === 0) {
        ammo = Math.max(0, ammo - 1);
        spent = true;
      }
      if (ammo <= 0) {
        shoot(GAUSS.emptyLockout);
        return done();
      }
    }
    if (charge >= GAUSS.overcharge) {
      out.overcharge = true;
      phase = 0;
      charge = 0;
      readyIn = GAUSS.overchargeLockout;
    } else if (!alt) {
      if (charge >= GAUSS.chargeMin) shoot();
      else phase = 2;
    }
    return done();
  }
  // Phase 2: the button came up during the spin-up.
  if (alt) phase = 1;
  else if (charge >= GAUSS.chargeMin) shoot();
  return done();
}

/** Unit view direction (the same as combat's viewDir; repeated to keep this module's imports one way). */
function aim(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

/** Adds a push to a player; one with enough upward speed leaves the ground. */
export function pushPlayer(s: PlayerState, dx: number, dy: number, dz: number): PlayerState {
  const vy = s.vy + dy;
  return roundState({
    ...s,
    vx: s.vx + dx,
    vy,
    vz: s.vz + dz,
    onGround: s.onGround && vy <= GAUSS.airborneVy,
  });
}

/** The charged shot's push on its shooter: 0.127 m/s per point against the aim, stacked on the current velocity. */
export function applyRecoil(
  s: PlayerState,
  yaw: number,
  pitch: number,
  damage: number,
): PlayerState {
  const d = aim(yaw, pitch);
  const k = GAUSS.pushPerDamage * damage;
  return pushPlayer(s, -d.x * k, -d.y * k, -d.z * k);
}

/** The push a victim's centre takes from a damage instance (post-armour amount), away from just under the shooter's centre. */
export function victimPush(victim: Vec3, shooter: Vec3, amount: number): Vec3 {
  const dx = victim.x - shooter.x;
  const dy = victim.y - (shooter.y - GAUSS.inflictorDrop);
  const dz = victim.z - shooter.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const k = Math.min(GAUSS.pushPerDamage * Math.max(0, amount), GAUSS.victimPushMax) / len;
  return { x: dx * k, y: dy * k, z: dz * k };
}

/** Entry distance and outward face normal of a thin ray against a box; inside: the origin is in the box. */
export function rayBoxFace(
  o: Vec3,
  d: Vec3,
  len: number,
  b: Aabb,
): { t: number; normal: Vec3; inside: boolean } | null {
  let tmin = 0;
  let tmax = len;
  let axis = -1;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  const mins = [b.minX, b.minY, b.minZ];
  const maxs = [b.maxX, b.maxY, b.maxZ];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ds[k]) < 1e-12) {
      if (os[k] < mins[k] || os[k] > maxs[k]) return null;
      continue;
    }
    let t1 = (mins[k] - os[k]) / ds[k];
    let t2 = (maxs[k] - os[k]) / ds[k];
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) {
      tmin = t1;
      axis = k;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  const normal = { x: 0, y: 0, z: 0 };
  if (axis === 0) normal.x = ds[0] > 0 ? -1 : 1;
  else if (axis === 1) normal.y = ds[1] > 0 ? -1 : 1;
  else if (axis === 2) normal.z = ds[2] > 0 ? -1 : 1;
  return { t: tmin, normal, inside: axis === -1 };
}

/** Distance along d at which a ray from o inside b leaves it. */
function exitOf(o: Vec3, d: Vec3, b: Aabb): number {
  let tmax = Infinity;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  const mins = [b.minX, b.minY, b.minZ];
  const maxs = [b.maxX, b.maxY, b.maxZ];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ds[k]) < 1e-12) continue;
    const t = ((ds[k] > 0 ? maxs[k] : mins[k]) - os[k]) / ds[k];
    if (t < tmax) tmax = t;
  }
  return Math.max(0, tmax);
}

const contains = (b: Aabb, p: Vec3, e = 1e-6) =>
  p.x > b.minX - e &&
  p.x < b.maxX + e &&
  p.y > b.minY - e &&
  p.y < b.maxY + e &&
  p.z > b.minZ - e &&
  p.z < b.maxZ + e;

/** The floor, ceiling and four shell walls that buildCollisionWorld appends last: never punched. */
const SHELL_BOXES = 6;

const along = (o: Vec3, d: Vec3, t: number): Vec3 => ({
  x: o.x + d.x * t,
  y: o.y + d.y * t,
  z: o.z + d.z * t,
});

/** Thickness of solid along d from a point just inside a wall, or null when the far side is the shell or outside the world. */
function thickness(
  world: CollisionWorld,
  props: readonly Target[],
  entry: Vec3,
  d: Vec3,
): number | null {
  const shellFrom = world.statics.length - SHELL_BOXES;
  const b = world.bounds;
  let total = 1e-4;
  for (let guard = 0; guard < 32 && total < GAUSS.range; guard++) {
    const p = along(entry, d, total);
    if (
      p.x < b.minX ||
      p.x > b.maxX ||
      p.z < b.minZ ||
      p.z > b.maxZ ||
      p.y < 0 ||
      p.y > WORLD.ceiling
    )
      return null;
    let step = -1;
    for (let i = 0; i < world.statics.length; i++) {
      const s = world.statics[i];
      if (!contains(s, p)) continue;
      if (i >= shellFrom) return null;
      step = Math.max(step, exitOf(p, d, s));
    }
    for (const q of props) if (contains(q.box, p)) step = Math.max(step, exitOf(p, d, q.box));
    if (step < 0) return total;
    total += step + 1e-4;
  }
  return null;
}

export interface GaussTraceIn {
  world: CollisionWorld;
  /** Prop boxes; Target.id is the prop id. */
  props: readonly Target[];
  /** Other players (rewound on the server; empty on the client, since players never bend the beam). */
  players: readonly Target[];
  /** The shooter's box: hit only by a beam that has reflected. */
  shooter: Target | null;
  origin: Vec3;
  dir: Vec3;
  damage: number;
  charged: boolean;
}

export interface GaussMark {
  at: Vec3;
  normal: Vec3;
  kind: 'reflect' | 'stop' | 'exit';
  damage: number;
  /** Cosine to the normal at a reflection, else 1. */
  n: number;
}

export interface GaussTrace {
  segments: { from: Vec3; to: Vec3; damage: number }[];
  marks: GaussMark[];
  hits: { id: number; damage: number }[];
  blasts: { at: Vec3; damage: number; radius: number }[];
  propHits: { id: number; damage: number; dir: Vec3 }[];
}

/** HL's CGauss::Fire on the arena's boxes: players are passed through at full damage; a surface reflects the beam at a grazing angle, else a charged beam punches one wall. */
export function traceGauss(t: GaussTraceIn): GaussTrace {
  const out: GaussTrace = { segments: [], marks: [], hits: [], blasts: [], propHits: [] };
  const { world, props } = t;
  const shellFrom = world.statics.length - SHELL_BOXES;
  let src = t.origin;
  let d = t.dir;
  let dmg = t.damage;
  let hits = GAUSS.maxHits;
  let punched = false;
  let reflected = false;
  while (dmg > GAUSS.minDamage && hits > 0) {
    const sel = {
      best: GAUSS.range as number,
      normal: null as Vec3 | null,
      index: -1,
      prop: -1,
      solid: false,
    };
    const consider = (b: Aabb, i: number, p: number) => {
      const r = rayBoxFace(src, d, sel.best, b);
      if (!r) return;
      if (r.inside) sel.solid = true;
      else if (r.t < sel.best || !sel.normal) {
        sel.best = r.t;
        sel.normal = r.normal;
        sel.index = i;
        sel.prop = p;
      }
    };
    for (let i = 0; i < world.statics.length; i++) consider(world.statics[i], i, -1);
    for (const q of props) consider(q.box, -1, q.id);
    if (sel.solid) break;
    const { best, index, prop } = sel;
    const people: { id: number; t: number }[] = [];
    const tryPlayer = (q: Target) => {
      const pt = rayBox(src, d, best, q.box, GAUSS.playerRadius);
      if (pt >= 0) people.push({ id: q.id, t: pt });
    };
    for (const q of t.players) tryPlayer(q);
    if (reflected && t.shooter) tryPlayer(t.shooter);
    people.sort((a, b) => a.t - b.t);
    for (const h of people) {
      if (hits <= 0) break;
      hits--;
      out.hits.push({ id: h.id, damage: dmg });
    }
    const end = along(src, d, best);
    out.segments.push({ from: src, to: end, damage: dmg });
    if (!sel.normal || hits <= 0) break;
    hits--;
    const nrm = sel.normal;
    if (prop >= 0) out.propHits.push({ id: prop, damage: dmg, dir: d });
    const n = -(nrm.x * d.x + nrm.y * d.y + nrm.z * d.z);
    if (n < GAUSS.reflectBelow) {
      // Reflect, with a small blast at the hit point (pulled off the surface so its sight lines start in the open).
      const blast = dmg * n;
      if (blast > 0)
        out.blasts.push({
          at: along(end, nrm, 0.01),
          damage: blast,
          radius: GAUSS.reflectBlastRadius * blast,
        });
      out.marks.push({ at: end, normal: nrm, kind: 'reflect', damage: dmg, n });
      const r = { x: d.x + 2 * n * nrm.x, y: d.y + 2 * n * nrm.y, z: d.z + 2 * n * nrm.z };
      const len = Math.hypot(r.x, r.y, r.z) || 1;
      d = { x: r.x / len, y: r.y / len, z: r.z / len };
      src = along(end, d, GAUSS.restart);
      dmg *= 1 - (n === 0 ? 0.1 : n);
      reflected = true;
      continue;
    }
    out.marks.push({ at: end, normal: nrm, kind: 'stop', damage: dmg, n: 1 });
    if (punched || !t.charged || (index >= 0 && index >= shellFrom)) break;
    punched = true;
    const w = thickness(world, props, end, d);
    if (w === null) break;
    const loss = Math.max(1, w * GAUSS.punchPerMetre);
    if (loss >= dmg) break;
    dmg -= loss;
    const exit = along(end, d, w);
    out.marks.push({
      at: exit,
      normal: { x: d.x, y: d.y, z: d.z },
      kind: 'exit',
      damage: dmg,
      n: 1,
    });
    out.blasts.push({
      at: along(exit, d, GAUSS.restart),
      damage: dmg,
      radius: GAUSS.exitBlastRadius * dmg,
    });
    src = along(exit, d, GAUSS.nudge);
  }
  return out;
}

/** HL's RadiusDamage: each target within radius whose box the blast point sees takes damage × (1 − distance / radius). */
export function blastTargets(
  world: CollisionWorld,
  props: readonly Target[],
  targets: readonly Target[],
  at: Vec3,
  damage: number,
  radius: number,
): { id: number; damage: number }[] {
  const out: { id: number; damage: number }[] = [];
  if (radius <= 0 || damage <= 0) return out;
  const src = { x: at.x, y: at.y + 0.0254, z: at.z };
  for (const q of targets) {
    const b = q.box;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const dx = cx - src.x;
    const dy = cy - src.y;
    const dz = cz - src.z;
    const len = Math.hypot(dx, dy, dz);
    const d = len > 1e-9 ? { x: dx / len, y: dy / len, z: dz / len } : { x: 0, y: 1, z: 0 };
    const enter = len > 1e-9 ? Math.max(0, rayBox(src, d, len, b, 0)) : 0;
    if (enter > radius) continue;
    let blocked = false;
    for (const s of world.statics) {
      const h = rayBox(src, d, enter, s, 0);
      if (h >= 0 && h < enter) {
        blocked = true;
        break;
      }
    }
    if (!blocked)
      for (const p of props) {
        const h = rayBox(src, d, enter, p.box, 0);
        if (h >= 0 && h < enter) {
          blocked = true;
          break;
        }
      }
    if (blocked) continue;
    const amount = damage * (1 - enter / radius);
    if (amount > 0) out.push({ id: q.id, damage: amount });
  }
  return out;
}
