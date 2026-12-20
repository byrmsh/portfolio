// Every tunable of the arena, shared by the browser and the server.
// Lengths in metres, speeds in m/s, times in ticks unless named _MS or _S.
// Values come from docs/arena-research-client.md sections 2 to 4 and
// docs/arena-research-backend.md section 5.3; "tune" marks a design guess.

export const PROTOCOL = 'arena.v1';
/** Bump on any wire or gameplay change the other side must match. */
export const PROTOCOL_MINOR = 1;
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
  bhopCap: 13.8,
  bhopCut: 9.0,
  /** Holding a prop of 50 kg or more. */
  heavyPropSpeedFactor: 0.75,
  groundProbe: 0.05,
  maxClips: 4,
} as const;

/** The closed box every map plays in: a ceiling (m above the floor) and the thickness (m) of it and of the edge walls. */
export const WORLD = { ceiling: 40, shell: 1 } as const;

export const FALL = {
  safe: 14.7,
  fatal: 26.0,
  kickFrom: 8.9,
  kickDegPerMs: 0.51,
  kickMaxDeg: 8,
} as const;

export const VITALS = { health: 100, armourMax: 100, armourRatio: 0.2, armourBonus: 0.5 } as const;

export const CROWBAR = {
  damage: 15, // tune
  reach: 1.0, // tune
  radius: 0.25, // tune
  hitCooldown: 8,
  missCooldown: 15,
  propImpulse: 3,
} as const;

export const GRABBER = {
  puntRange: 5,
  puntConeDeg: 6,
  grabRange: 3,
  grabConeDeg: 10,
  pullRange: 12,
  pullSpeed: 8,
  cooldown: 15,
  dryCooldown: 8,
  maxMass: 80,
  holdGap: 0.6,
  holdDrop: 0.2,
  holdOmega: 14,
  holdLagDrop: 1.5,
  puntSpin: 4,
  heldLaunchFactor: 1.25,
  /** A held prop that has carried its holder this long is dropped (Revision 3 prop flying). */
  standDropMs: 500,
  /** Alt with nothing to grab or pull waits this long (ticks). */
  altDryCooldown: 3,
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
  health: { amount: 25, respawn: 600 },
  armour: { amount: 15, respawn: 900 },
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
export const Weapon = { Crowbar: 1, Grabber: 2 } as const;
export type WeaponSlot = 1 | 2;
