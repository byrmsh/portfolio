// The one room: players by id, admitted sockets by GitHub id, scores kept by
// GitHub id for 120 s after a leave, and the messages around joining.

import {
  boxFree,
  buildCollisionWorld,
  encodeServer,
  encodeSnapshotShared,
  MATCH,
  hullBox,
  mapHash,
  MOVE,
  patchSnapshot,
  pickSpawn,
  playerBox,
  propBounds,
  PROTOCOL_MINOR,
  restQuat,
  roundState,
  SNAPSHOT_EVERY,
  spawnState,
  SKIN,
  sweepAabb,
  TICK_HZ,
  Writer,
  type Aabb,
  type ArenaMap,
  type CollisionWorld,
  type GameEvent,
  type PlayerView,
  type PropKind,
  type PropView,
  type SelfState,
  type ServerMsg,
} from '@portfolio/arena-core';
import type { Clock } from './clock.ts';
import type { Conn } from './conn.ts';
import type { Metrics } from './metrics.ts';
import { Physics } from './physics.ts';
import { Player } from './player.ts';

const MAX_IDS = 16;
/** Events kept for clients that skipped snapshots; their next snapshot carries what they missed. */
const EVENT_RING_TICKS = 64;
const MAX_EVENTS_PER_SNAPSHOT = 32;

interface Retained {
  frags: number;
  deaths: number;
  at: number;
}

export interface PropState {
  id: number;
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  q: [number, number, number, number];
  /** Velocity before the last physics step (m/s), for impacts. */
  vx: number;
  vy: number;
  vz: number;
  awake: boolean;
  /** The tick it last fell asleep; snapshots keep carrying it for 3 ticks after. */
  sleptAt: number;
  /** Player holding it, or -1. */
  heldBy: number;
  /** Player who last punted, launched or dropped it, and when: kill credit for impacts. */
  thrower: number;
  thrownTick: number;
  /** The tick it last made an impact sound. */
  soundAt: number;
  /** Per player id, the tick this prop last hurt them (IMPACT.cooldown). */
  readonly hitAt: Int32Array;
}

/** Snapshots carry a prop this many ticks after it falls asleep. */
const SLEEP_GRACE_TICKS = 3;

/** Offsets (m) tried around a spawn point a living player stands on: the point, then rings at 1 m and 2 m. */
const SPAWN_NUDGES: readonly [number, number][] = [
  [0, 0],
  ...[1, 2].flatMap((r) =>
    Array.from({ length: 8 }, (_, k): [number, number] => [
      r * Math.cos((k * Math.PI) / 4),
      r * Math.sin((k * Math.PI) / 4),
    ]),
  ),
];

export class Room {
  readonly players: (Player | null)[] = new Array(MAX_IDS).fill(null);
  /** Admitted sockets by GitHub id, joined or still waiting for HELLO. */
  readonly byGid = new Map<number, Conn>();
  private readonly retained = new Map<number, Retained>();
  readonly world: CollisionWorld;
  readonly hash: number;
  readonly props: PropState[];
  propBoxes: Aabb[] = [];
  readonly physics: Physics;
  pickupMask: number;
  /** Per pickup (by index in map.pickups), the tick it comes back. */
  readonly pickupBackAt: number[];
  /** A kill changed the scores; the tick broadcasts SCOREBOARD. */
  scoreChanged = false;
  tick = 0;
  /** Events raised since the last snapshot. */
  pending: GameEvent[] = [];
  private readonly ring: { tick: number; events: GameEvent[] }[] = [];
  private readonly w = new Writer(1024);
  private readonly ww = new Writer(1024);
  private out = new Uint8Array(1024);
  private botSeq = 0;

  constructor(
    readonly map: ArenaMap,
    readonly maxPlayers: number,
    readonly clock: Clock,
    readonly metrics: Metrics,
  ) {
    this.world = buildCollisionWorld(map);
    this.hash = mapHash(map);
    this.props = map.props.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      z: p.z,
      q: restQuat(p.yaw),
      vx: 0,
      vy: 0,
      vz: 0,
      awake: false,
      sleptAt: -SLEEP_GRACE_TICKS - 1,
      heldBy: -1,
      thrower: -1,
      thrownTick: 0,
      soundAt: -1e9,
      hitAt: new Int32Array(MAX_IDS).fill(-1e9),
    }));
    this.physics = new Physics(this.world, this.props, MAX_IDS);
    this.refreshPropBoxes();
    this.pickupMask = map.pickups.reduce((m, p) => m | (1 << p.id), 0);
    this.pickupBackAt = map.pickups.map(() => 0);
  }

  refreshPropBoxes(): void {
    this.propBoxes = this.props.map((p) => propBounds(p.kind, p.x, p.y, p.z, p.q));
  }

  *each(): Generator<Player> {
    for (const p of this.players) if (p) yield p;
  }

  get count(): number {
    let n = 0;
    for (const p of this.players) if (p) n++;
    return n;
  }

  /** Whether a new socket for gid fits: joined players, bots and admitted sockets, not counting the socket it would replace. */
  hasRoomFor(gid: number): boolean {
    let used = 0;
    for (const p of this.each()) if (!p.conn) used++;
    for (const [g] of this.byGid) if (g !== gid) used++;
    return used < this.maxPlayers;
  }

  /** Ground height under (x, z): a short trace down through the statics and the floor. */
  groundAt(x: number, z: number): number {
    const h = MOVE.hullHalf;
    const top = 3;
    const box: Aabb = {
      minX: x - h,
      minY: top,
      minZ: z - h,
      maxX: x + h,
      maxY: top + MOVE.hullStand,
      maxZ: z + h,
    };
    const hit = sweepAabb(this.world, this.propBoxes, box, 0, -top - 0.5, 0);
    return hit ? top - (top + 0.5) * hit.t : 0;
  }

  /** The hull of every living player but `except`: players are solid to one another, the dead are not. */
  playerSolids(except: Player | null): Aabb[] {
    const out: Aabb[] = [];
    for (const q of this.each()) if (q !== except && q.alive) out.push(playerBox(q.state));
    return out;
  }

  /** What a player's move collides with besides the statics: every prop and every other living player. */
  solidsFor(p: Player | null): Aabb[] {
    return [...this.propBoxes, ...this.playerSolids(p)];
  }

  /** The spawn pickSpawn chooses; when a living player still stands on it, the nearest free spot within 2 m. If none is free the point itself, and the two walk apart (a box that starts inside another passes out of it). */
  spawnPoint(except: Player | null): { x: number; z: number; yaw: number; y: number } {
    const living = [...this.each()].filter((p) => p !== except && p.alive).map((p) => p.state);
    const s = this.map.spawns[pickSpawn(this.map.spawns, living)];
    const players = this.playerSolids(except);
    const solids = [...this.propBoxes, ...players];
    const b = this.map.bounds;
    const h = MOVE.hullHalf;
    for (const [dx, dz] of SPAWN_NUDGES) {
      const x = s.x + dx;
      const z = s.z + dz;
      if (x - h < b.minX || x + h > b.maxX || z - h < b.minZ || z + h > b.maxZ) continue;
      const y = this.groundAt(x, z);
      const box = hullBox(x, y + SKIN, z, false);
      // The spawn point itself only has to be clear of players: the map puts it where it is.
      if (
        dx === 0 && dz === 0 ? boxFree(this.world, players, box) : boxFree(this.world, solids, box)
      )
        return { ...s, x, z, y };
    }
    return { ...s, y: this.groundAt(s.x, s.z) };
  }

  /** Puts p at a spawn, alive and full, and raises the spawn event. */
  spawn(p: Player): void {
    const s = this.spawnPoint(p);
    p.state = roundState(spawnState(s.x, s.z, s.y));
    p.yaw = s.yaw;
    p.pitch = 0;
    p.alive = true;
    p.health = 100;
    p.armour = 0;
    p.protectUntil = this.tick + MATCH.spawnProtect;
    p.attackReadyTick = 0;
    p.lastHitBy = null;
    this.raise({ kind: 'spawn', tick: this.tick, player: p.id, yaw: s.yaw });
  }

  raise(e: GameEvent): void {
    this.pending.push(e);
  }

  send(p: Player, msg: ServerMsg): void {
    p.conn?.send(encodeServer(msg, this.ww), msg.type);
  }

  broadcast(msg: ServerMsg): void {
    const bytes = encodeServer(msg, this.ww).slice();
    for (const p of this.each()) p.conn?.send(bytes, msg.type);
  }

  presenceOf(p: Player): ServerMsg {
    return {
      type: 'presence',
      id: p.id,
      joined: true,
      githubId: Math.max(0, p.gid),
      login: p.login,
      hair: p.hair,
    };
  }

  scoreboard(): ServerMsg {
    return {
      type: 'scoreboard',
      rows: [...this.each()].map((p) => ({
        id: p.id,
        frags: p.frags,
        deaths: p.deaths,
        ping: p.pingMs,
      })),
    };
  }

  /** HELLO accepted: takes an id, restores kept scores, sends the join burst and announces the player. */
  join(conn: Conn | null, gid: number, login: string): Player | null {
    const id = this.players.indexOf(null);
    if (id < 0) return null;
    const now = this.clock.now();
    const p = new Player(id, gid, login, conn, spawnState(0, 0, 0), now, this.tick);
    const kept = this.retained.get(gid);
    if (kept && now - kept.at <= MATCH.scoreKeepS * 1000) {
      p.frags = kept.frags;
      p.deaths = kept.deaths;
    }
    this.retained.delete(gid);
    this.spawn(p);
    if (conn) {
      conn.player = p;
      conn.state = 'joined';
    }
    this.send(p, {
      type: 'welcome',
      you: id,
      tickRate: TICK_HZ,
      snapshotEvery: SNAPSHOT_EVERY,
      tick: this.tick,
      maxPlayers: this.maxPlayers,
      mapHash: this.hash,
    });
    for (const other of this.each()) this.send(p, this.presenceOf(other));
    this.players[id] = p;
    this.send(p, this.presenceOf(p));
    // The join snapshot carries the player's own spawn event (yaw included), so the
    // client faces the spawn point's way from its first frame; the next shared
    // snapshot repeats it and the client ignores the repeat by tick.
    this.sendSnapshot(
      p,
      true,
      this.pending.filter((e) => e.kind === 'spawn' && e.player === p.id),
    );
    for (const other of this.each()) if (other !== p) this.send(other, this.presenceOf(p));
    this.broadcast(this.scoreboard());
    this.metrics.players.set(this.count);
    return p;
  }

  /** Lets go of p's held prop: a drop event unless it was launched (the caller raises the punt). */
  releaseHeld(p: Player, launched = false): void {
    if (p.held < 0) return;
    const prop = this.props[p.held];
    prop.heldBy = -1;
    prop.thrower = p.id;
    prop.thrownTick = this.tick;
    p.held = -1;
    p.standTicks = 0;
    if (!launched) this.raise({ kind: 'drop', tick: this.tick, player: p.id, prop: prop.id });
  }

  leave(p: Player): void {
    if (this.players[p.id] !== p) return;
    this.releaseHeld(p);
    this.players[p.id] = null;
    this.retained.set(p.gid, { frags: p.frags, deaths: p.deaths, at: this.clock.now() });
    this.broadcast({ type: 'presence', id: p.id, joined: false });
    this.broadcast(this.scoreboard());
    this.metrics.players.set(this.count);
    const cutoff = this.clock.now() - MATCH.scoreKeepS * 1000;
    for (const [g, r] of this.retained) if (r.at < cutoff) this.retained.delete(g);
  }

  addBot(): Player | null {
    const n = ++this.botSeq;
    return this.join(null, -n, `bot-${n}`);
  }

  // Snapshots.

  private view(p: Player): PlayerView {
    const s = p.state;
    return {
      id: p.id,
      x: s.x,
      y: s.y,
      z: s.z,
      yaw: p.yaw,
      pitch: p.pitch,
      duck: s.ducked ? 1 : Math.min(1, s.duckTicks / MOVE.duckTicks),
      alive: p.alive,
      protected: p.protectUntil > this.tick,
      onGround: s.onGround,
      weapon: p.weapon,
      holding: p.held >= 0,
    };
  }

  /** Awake props, those asleep for under SLEEP_GRACE_TICKS, and every prop in a full snapshot. */
  private propViews(full: boolean): PropView[] {
    const out: PropView[] = [];
    for (const p of this.props)
      if (full || p.awake || this.tick - p.sleptAt <= SLEEP_GRACE_TICKS)
        out.push({ id: p.id, x: p.x, y: p.y, z: p.z, q: p.q });
    return out;
  }

  selfOf(p: Player): SelfState {
    return {
      state: p.state,
      alive: p.alive,
      protected: p.protectUntil > this.tick,
      synth: p.synth,
      health: p.health,
      armour: p.armour,
      weapon: p.weapon,
      held: p.held >= 0 ? this.props[p.held].id : null,
      attackReadyTick: p.attackReadyTick & 0xffff,
    };
  }

  private encodeFor(w: Writer, full: boolean, events: GameEvent[]): Uint8Array {
    return encodeSnapshotShared(
      {
        type: 'snapshot',
        tick: this.tick,
        full,
        pickups: this.pickupMask,
        players: [...this.each()].map((p) => this.view(p)),
        props: this.propViews(full),
        events:
          events.length > MAX_EVENTS_PER_SNAPSHOT ? events.slice(-MAX_EVENTS_PER_SNAPSHOT) : events,
      },
      w,
    );
  }

  private deliver(p: Player, shared: Uint8Array): void {
    if (this.out.length < shared.length) this.out = new Uint8Array(shared.length * 2);
    p.conn!.send(patchSnapshot(shared, p.ackSeq, this.selfOf(p), this.out), 'snapshot');
    p.synth = false;
    p.needFull = false;
    p.lastSentTick = this.tick;
  }

  /** A snapshot for one player outside the shared body: the join snapshot, or a catch-up after skips. */
  sendSnapshot(p: Player, full: boolean, extra: readonly GameEvent[] = []): void {
    if (!p.conn) return;
    const missed: GameEvent[] = [];
    for (const r of this.ring) if (r.tick > p.lastSentTick) missed.push(...r.events);
    missed.push(...extra);
    this.deliver(p, this.encodeFor(this.ww, full, missed));
  }

  /** Tick step 6: one shared body, patched per client; a client past bufferSkip is skipped and later gets a full catch-up, past bufferKill it is dropped. */
  sendSnapshots(skip: number, kill: number): void {
    const events = this.pending;
    this.pending = [];
    this.ring.push({ tick: this.tick, events });
    while (this.ring.length && this.ring[0].tick <= this.tick - EVENT_RING_TICKS) this.ring.shift();
    let shared: Uint8Array | null = null;
    for (const p of this.each()) {
      const conn = p.conn;
      if (!conn) continue;
      const buffered = conn.ws.bufferedAmount;
      if (buffered > kill) {
        conn.terminate(1006);
        continue;
      }
      if (buffered > skip) {
        p.needFull = true;
        continue;
      }
      if (p.needFull || p.lastSentTick < this.tick - 1) {
        this.sendSnapshot(p, true);
        continue;
      }
      shared ??= this.encodeFor(this.w, false, events);
      this.deliver(p, shared);
    }
  }

  get minor(): number {
    return PROTOCOL_MINOR;
  }
}
