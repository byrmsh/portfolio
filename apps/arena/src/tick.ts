// One server tick in the order of plan section 2.3.

import {
  Buttons,
  Close,
  LIMITS,
  moveCmdOf,
  roundState,
  stepPlayer,
  type InputMsg,
} from '@portfolio/arena-core';
import {
  afterMoves,
  attack,
  fallGrace,
  fallWait,
  gaussStep,
  landed,
  recordHistory,
} from './combat.ts';
import { bombStep } from './bombs.ts';
import { propStep } from './props.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';

export interface TickLimits {
  bufferSkip: number;
  bufferKill: number;
}

/** Tick step 2 for one input: view, weapon and movement against statics, prop boxes and the other living players where they stand now. */
export function simulate(room: Room, p: Player, input: InputMsg, neutral = false): void {
  p.yaw = input.yaw;
  p.pitch = input.pitch;
  p.weapon = input.weapon;
  p.bombKind = input.bomb ?? 0;
  if (!p.alive) {
    p.prevButtons = input.buttons;
    return;
  }
  const cmd = moveCmdOf(input);
  fallGrace(room, p, input.seq);
  const r = stepPlayer(p.state, cmd, room.world, room.solidsFor(p));
  p.state = roundState(r.state);
  landed(room, p, r.landingSpeed, input.seq);
  attack(room, p, input, neutral);
  p.prevButtons = input.buttons;
}

/** Test-mode bots wander: a new random heading and stride every second. */
function botInput(room: Room, p: Player): void {
  if (room.tick % 30 === p.id % 30 || p.queue.length === 0) {
    const seq = (p.ackSeq + 1) & 0xffff;
    const turn = room.tick % 30 === p.id % 30 ? (Math.random() - 0.5) * 2 : 0;
    p.queue.length = 0;
    p.queue.push({
      type: 'input',
      seq,
      viewTick: room.tick,
      viewFrac: 0,
      buttons: Math.random() < 0.05 ? Buttons.Jump : 0,
      yaw: (((p.yaw + turn) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI),
      pitch: 0,
      forward: 127,
      side: Math.random() < 0.3 ? Math.round((Math.random() - 0.5) * 254) : 0,
      weapon: 1,
    });
  }
}

export function runTick(room: Room, limits: TickLimits): void {
  room.tick++;
  const now = room.clock.now();
  // Steps 1 and 2. Players move one after another, each against the others where they
  // stand at that moment (as GoldSrc runs each client's commands against the current
  // world), so two players walking into each other stop at contact and never overlap.
  // The first mover takes the contested gap; the order rotates every tick so no one
  // always moves first.
  const order = [...room.each()];
  const first = order.length ? room.tick % order.length : 0;
  for (let k = 0; k < order.length; k++) {
    const p = order[(first + k) % order.length];
    if (room.players[p.id] !== p) continue; // left during this loop
    if (!p.conn) botInput(room, p);
    const { inputs, neutral, repeat, gun, gunRepeat } = p.takeInputs();
    // Dropped inputs step the gauss gun before this tick's command, as the client stepped it.
    for (const input of gun) {
      fallGrace(room, p, input.seq);
      gaussStep(room, p, input);
    }
    for (const input of inputs) {
      const prev = p.prevButtons;
      // A repeat steps the weapons as a neutral input, since its presses are cleared; the
      // gauss gun steps after it with the trigger as it was (gunRepeat).
      simulate(room, p, input, neutral || repeat);
      // A repeat presses nothing new: the next real input's presses count from before it.
      if (repeat) p.prevButtons = prev;
      if (!neutral) p.ackSeq = input.seq;
    }
    // A repeat steps the gauss gun with the trigger still as it was (Player.standIns).
    if (gunRepeat && gaussStep(room, p, gunRepeat)) p.standInFired(gunRepeat.seq);
    fallWait(room, p);
    if (p.conn && now - p.lastActive > LIMITS.idleKickS * 1000) p.conn.close(Close.Idle);
  }
  // Steps 3 and 4: bombs in flight and their pops, props, the players they carry, impacts;
  // then respawns and pickups.
  bombStep(room);
  propStep(room);
  for (const p of room.each()) if (p.alive) p.state = roundState(p.state);
  afterMoves(room);
  recordHistory(room);
  if (room.scoreChanged) {
    room.scoreChanged = false;
    room.broadcast(room.scoreboard());
  }
  // Step 6.
  room.sendSnapshots(limits.bufferSkip, limits.bufferKill);
}
