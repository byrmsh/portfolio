// Every tunable of the arena, shared by the browser and the server.
// Lengths in metres, speeds in m/s, times in ticks unless named _MS or _S.
// Values come from docs/arena-research-client.md sections 2 to 4 and
// docs/arena-research-backend.md section 5.3; "tune" marks a design guess.

export const PROTOCOL = 'arena.v1';
/** Bump on any wire or gameplay change the other side must match. */
export const PROTOCOL_MINOR = 6;
export const TICK_HZ = 30;
export const TICK_DT = 1 / 30;
export const SNAPSHOT_EVERY = 1;
export const INTERP_DELAY_MS = 100;
export const MAX_EXTRAP_MS = 100;
/** Client: simulation ticks per rendered frame; leftover time is dropped. */
export const MAX_CATCHUP_TICKS = 3;

export const MOVE = {
  maxSpeed: 8.13,
  accelerate: 10,
  airAccelerate: 10,
  airWishCap: 0.76,
  friction: 4,
  stopSpeed: 2.54,
  gravity: 20.32,
  maxVelocity: 50.8,
  stepHeight: 0.457,
  jumpSpeed: 6.82,
  stopEpsilon: 0.0025,
  hullHalf: 0.405,
  hullStand: 1.83,
  hullDuck: 0.91,
  eyeStand: 1.63,
  eyeDuck: 0.76,
  duckTicks: 12,
  duckSpeedFactor: 0.333,
  walkFactor: 0.4, // tune
  /** The long jump module everyone carries (HLSDK pm_shared.c PM_Jump): 350 * 1.6 = 560 units/s along the view, flattened. */
  longJumpSpeed: 14.224,
  /** sqrt(2 * 800 * 56) = 299.3 units/s up, for a 56 unit (1.42 m) apex. */
  longJumpUp: 7.6031,
  /** The player must move faster than 50 units/s to long jump. */
  longJumpMinSpeed: 1.27,
  /** Ticks after the crouch press within which a crouched jump is a long jump (HL's 1 s flDuckTime). Walk held needs no window. */
  longJumpWindow: 30,
  /** The view kicks this far up on a long jump (HL punchangle -5). */
  longJumpPunchDeg: 5,
  groundProbe: 0.05,
  maxClips: 4,
} as const;

/** The closed box every map plays in: a ceiling (m above the floor) and the thickness (m) of it and of the edge walls. */
export const WORLD = { ceiling: 40, shell: 1 } as const;

/**
 * HL deathmatch's fixed fall damage (HLSDK multiplay_gamerules.cpp FlPlayerFallDamage with
 * mp_falldamage at its default 0, player.cpp PostThink): a landing faster than 580 units/s
 * down takes a flat 10, however far the fall; armour takes none of it (DMG_FALL).
 */
export const FALL = {
  /** 580 units/s (m/s): only the vertical speed counts, as HL's m_flFallVelocity. */
  safe: 14.732,
  damage: 10,
  /** A landing faster than this (m/s down) thuds: the lander hears it predicted, others from the server's land event. */
  landSound: 6,
  /**
   * Inputs after the landing input a charged gauss shot still brakes a damaging landing (design).
   * The landing input's move runs before its shot and the shooter's view trails the predicted
   * tick by up to one; within this window the shot's upward push is taken off the landing speed
   * before damage is decided. Counted in the shooter's input seqs, so the server's jitter buffer
   * running a release a tick or two late does not shorten it.
   */
  graceTicks: 2,
  kickFrom: 8.9,
  kickDegPerMs: 0.51,
  kickMaxDeg: 8,
} as const;

/** armourMax caps the normal battery; only the power battery takes armour up to powerMax. */
export const VITALS = {
  health: 100,
  armourMax: 100,
  powerMax: 200,
  armourRatio: 0.2,
  armourBonus: 0.5,
} as const;

export const CROWBAR = {
  damage: 15, // tune
  reach: 1.0, // tune
  radius: 0.25, // tune
  hitCooldown: 8,
  missCooldown: 15,
  propImpulse: 3,
} as const;

/**
 * Drawing a weapon, after HL1's DefaultDeploy, which holds every attack for 0.5 s after a switch
 * (m_flNextAttack): no shot, swing, charge or throw starts until the drawn weapon is ready, so a
 * quick switch cannot chain one weapon's shot into another's. Counted in consumed inputs.
 */
export const DEPLOY = {
  /** Inputs after a switch before any attack may start (0.5 s). */
  lockout: 15,
} as const;

/**
 * The gauss gun, after HL1 deathmatch (HLSDK dlls/gauss.cpp, multiplayer branch; one HL unit
 * is 0.0254 m). Ammo is infinite, so these timers are the only rate limit. Every timer counts
 * consumed inputs: the server times the charge itself and the client predicts it exactly.
 */
export const GAUSS = {
  primaryDamage: 20,
  /** Inputs from a primary shot to the next action (0.2 s). */
  primaryRefire: 6,
  /** The spin-up: a release before this many charging inputs fires on this one (0.5 s). */
  chargeMin: 15,
  /** Full charge (1.5 s in multiplayer). */
  chargeFull: 45,
  chargedMaxDamage: 200,
  /** Charging inputs at which the gun zaps its holder instead of firing (10 s). */
  overcharge: 300,
  overchargeDamage: 50,
  /** Inputs locked after an overcharge (1 s). */
  overchargeLockout: 30,
  /** Inputs locked after switching away mid-charge (0.5 s). */
  holsterLockout: 15,
  /** Inputs locked after a charged shot; HL has none. */
  chargedCooldown: 0,
  /** 8192 units. */
  range: 208.1,
  maxHits: 10,
  /** The beam goes on while its damage is above this. */
  minDamage: 10,
  /** Reflect when n = -dot(normal, dir) is below this (more than 60 degrees off the normal). */
  reflectBelow: 0.5,
  /** 8 units: the restart past a reflection, and the inset of a punch. */
  restart: 0.2032,
  /** 1 unit: the step past a player hit or a punch exit. */
  nudge: 0.0254,
  /** Damage a punch loses per metre of wall (1 per unit). */
  punchPerMetre: 39.37,
  /** The most one punch loses, however thick the wall (design): the town's houses are solid boxes 6 to 9 m deep, where HL's are hollow. */
  punchMaxLoss: 100,
  /** Blast radius per point of blast damage: 2.5 units at a reflection, 1.75 at a punch exit. */
  reflectBlastRadius: 0.0635,
  exitBlastRadius: 0.04445,
  /** 5 units/s per point: the shooter's charged push and every victim's damage push. */
  pushPerDamage: 0.127,
  /** 1000 units/s: the cap on one victim push. */
  victimPushMax: 25.4,
  /** 10 units: victims are pushed away from this far below the shooter's hull centre. */
  inflictorDrop: 0.254,
  /** A push leaving more upward speed than this lifts the player off the ground (180 units/s). */
  airborneVy: 4.572,
  /** Players are hit by the beam swept as a sphere of this radius (tune). */
  playerRadius: 0.05,
  /** A prop the beam hits gains this many m/s per point of damage, times 15 kg / its mass (design). */
  propPush: 0.05,
} as const;

/**
 * The shotgun, after HL1 (HLSDK dlls/shotgun.cpp). HL's multiplayer branch fires 4 pellets in
 * VECTOR_CONE_DM_SHOTGUN (sin 5 deg wide by sin 2.5 deg tall) and 8 in VECTOR_CONE_DM_DOUBLESHOTGUN
 * (sin 10 deg wide), each of 20 damage (multiplay_gamerules.cpp RefreshSkillData overrides
 * skill.cfg's sk_plr_buckshot 5), so 80 and 160 point blank, over 2048 units; it refires after
 * 0.75 s and 1.5 s and pumps 0.5 s and 0.95 s after the shot. Here the pellet counts are HL's
 * single-player 6 and 12 on the multiplayer cones, and a pellet does 8 (tune), so a point-blank
 * primary is 48 and a point-blank double 96, while the spread thins both out past mid range.
 * Ammo is infinite like the gauss gun's: the cycle is the only rate limit, counted in consumed inputs.
 */
export const SHOTGUN = {
  pellets: 6,
  doublePellets: 12,
  /** Per pellet, HL multiplayer's 20 (single player: 5): 120 point blank, 240 for the double. */
  pelletDamage: 20,
  /** Half-widths of the cone as tangents along the view's right and up (HL's VECTOR_CONE_*). */
  spread: { x: 0.08716, y: 0.04362 },
  doubleSpread: { x: 0.17365, y: 0.04362 },
  /** Inputs from a primary shot to the next shot (0.75 s). */
  cycle: 23,
  /** Inputs from a double shot to the next shot (1.5 s). */
  doubleCycle: 45,
  /** Inputs from a shot to the pump sound and animation (0.5 s, 0.95 s). */
  pumpAfter: 15,
  doublePumpAfter: 29,
  /** 2048 units. */
  range: 52.02,
  /** A prop a pellet hits gains this many m/s per point of damage, times 15 kg / its mass (design, as the gauss gun's). */
  propPush: 0.05,
} as const;

/**
 * Thrown bombs on slot 4 (after HL1's hand grenade, HLSDK dlls/handgrenade.cpp and
 * ggrenade.cpp). Ammo is finite and refills on respawn. Timers count ticks.
 */
export const BOMBS = {
  /** Carried at spawn: grenades, smoke, flash. */
  ammo: [5, 3, 3] as readonly [number, number, number],
  /** Ticks from the throw to the pop (3 s, HL's fuse). */
  fuse: 90,
  /** Inputs after a throw before the next pin (0.5 s). */
  refire: 15,
  /** Inputs of holding Fire for the farthest throw (1 s). */
  holdFull: 30,
  /** A tap throws at this (m/s; HL's level throw is 400 units/s, 10.2 m/s). */
  throwMin: 9,
  /** A full hold throws at this (m/s; HL's cap is 500 units/s, 12.7 m/s; tune). */
  throwMax: 15,
  /** Alt lobs underhand at this; looking down, that rolls it along the floor (tune). */
  lobSpeed: 5,
  /** The throw leaves this far above the view. */
  throwUpDeg: 10,
  /** Half gravity, as HL's grenades (m/s²). */
  gravity: 10.16,
  /** Half the bomb's box (m). */
  half: 0.06,
  /** Share of the speed into a surface a bounce keeps (tune). */
  restitution: 0.45,
  /** Share of the speed along a surface a bounce keeps (HL's 0.8 friction on a bounce, tune). */
  bounceFriction: 0.75,
  /** Below this speed into a surface (m/s) there is no bounce, it stays in contact. */
  stickSpeed: 1.2,
  /** Rolling deceleration on a floor (m/s²). */
  rollFriction: 6,
  /** Slower than this along a floor it comes to rest (m/s). */
  settleSpeed: 0.25,
  /** A resting bomb looks this far down for support (m). */
  restProbe: 0.02,
  /** Its thrower does not collide with it for this many ticks after the throw. */
  ownerGrace: 10,
  /** Live bombs and smoke clouds the room holds at once; a throw past this is refused. */
  maxLive: 48,
  /** A bounce at least this fast (m/s) raises a bounce event. */
  bounceEventSpeed: 1.5,
  /** HL hand grenade: 100 damage, radius 2.5 × damage = 250 units. */
  grenade: {
    // Ten times HL's 100 over about eight times its radius (owner's call): a kill across a street.
    damage: 1000,
    radius: 20,
    /** The thrower takes this share of their own blast, at most 50 standing on it (design). */
    selfFactor: 0.05,
    /** A prop in the blast gains this many m/s per point of damage, times 15 kg / its mass (design). */
    propPush: 0.08,
  },
  smoke: {
    /** Ticks the cloud lasts after the pop (50 s). */
    life: 1500,
    /** Full radius of the cloud (m). */
    radius: 20,
    /** Seconds it takes to billow to full size. */
    growS: 3,
    /** Seconds it thins out over at the end. */
    fadeS: 5,
  },
  flash: {
    /** No effect past this (m). */
    range: 100,
    /** Full strength within this (m). */
    near: 20,
    /** Strength seen side-on (90 degrees off the view). */
    sideOn: 0.9,
    /** Strength with the back to it, as a real flashbang still lights the whole room. */
    away: 0.3,
    /** Heights above the bomb's top (m) the burst is seen from; any clear line blinds. */
    lightHeights: [0, 0.6, 1.2] as readonly number[],
    /** Seconds the screen stays fully white at full strength. */
    holdS: 5,
    /** Fade seconds at full strength, and at the weakest. */
    fadeS: 7,
    fadeMinS: 2,
  },
} as const;

export const PROPS = {
  bin: { mass: 15, half: [0.235, 0.425, 0.235] },
  crate: { mass: 25, half: [0.35, 0.35, 0.35] },
  bench: { mass: 60, half: [0.8, 0.4, 0.25] },
  maxDynamic: 40,
  sleepSpeed: 0.05,
  sleepTicks: 15,
  restitution: 0.25,
  friction: 0.6,
} as const;

export const IMPACT = {
  minSpeedEq: 3,
  perMs: 5,
  max: 80,
  playerMass: 80,
  knockbackMax: 6,
  selfFactor: 0.5,
  cooldown: 15,
} as const;

export const PICKUPS = {
  // Each pickup refills to full.
  health: { amount: 100, respawn: 600 },
  armour: { amount: 100, respawn: 900 },
  // The power battery: one, in the open, armour up to VITALS.powerMax, back after 60 s.
  power: { amount: 200, respawn: 1800 },
  half: 0.3,
} as const;

export const MATCH = {
  maxPlayers: 16,
  minSpawns: 16,
  respawnMin: 60,
  respawnForce: 150,
  spawnProtect: 45,
  spawnClear: 6,
  killCreditTicks: 90,
  scoreKeepS: 120,
  quick: ['gg', 'nice one', 'oops', 'over here', 'π!'],
  quickCooldown: 60,
} as const;

export const LIMITS = {
  lagCompTicks: 8,
  historyTicks: 32,
  inputRate: 40,
  inputBurst: 60,
  inputQueue: 4,
  /** Every client message, of any type, through one bucket per connection (per s, and burst). */
  msgRate: 60,
  msgBurst: 90,
  /** Refusals by that bucket within one second that close the socket with 4005. */
  msgRefusedPerS: 30,
  simBudgetMax: 3,
  neutralAfter: 15,
  maxPayload: 64,
  helloTimeoutMs: 5000,
  idleKickS: 120,
  perIp: 3,
  authFailPerIp: 20,
  authFailWindowS: 600,
  /** Starting values; the slow-reader test measures them. */
  bufferSkip: 64 * 1024,
  bufferKill: 1024 * 1024,
  protocolKicksForBan: 3,
  kickWindowS: 600,
  autoBanS: 3600,
  banRecheckMs: 5000,
  reconnectBudgetMs: 60000,
} as const;

export const Buttons = {
  Fire: 1,
  Alt: 2,
  Jump: 4,
  Crouch: 8,
  Walk: 16,
  Use: 32,
  Paused: 64,
} as const;
/** Every defined button bit; anything else in an INPUT is a protocol error. */
export const BUTTONS_MASK = 127;
export const Weapon = { Crowbar: 1, Gauss: 2, Shotgun: 3, Bombs: 4 } as const;
export type WeaponSlot = 1 | 2 | 3 | 4;
