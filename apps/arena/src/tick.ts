// One server tick in the order of plan section 2.3. Combat, Rapier and
// pickups join steps 2 to 5 in later slices; this one moves boxes.

import {
  Buttons,
  LIMITS,
  roundState,
  stepPlayer,
  type InputMsg,
  type MoveCmd,
} from '@portfolio/arena-core';
import { Close } from '@portfolio/arena-core';
import type { Player } from './player.ts';
import type { Room } from './room.ts';

export interface TickLimits {
  bufferSkip: number;
  bufferKill: number;
}

function commandOf(input: InputMsg): MoveCmd {
  if (input.buttons & Buttons.Paused) {
    return { forward: 0, side: 0, yaw: input.yaw, buttons: 0, speedFactor: 1 };
  }
  return {
    forward: input.forward / 127,
    side: input.side / 127,
    yaw: input.yaw,
    buttons: input.buttons,
    speedFactor: 1,
  };
}

/** Tick step 2 for one input: view, weapon and movement against statics and prop boxes. */
export function simulate(room: Room, p: Player, input: InputMsg): void {
  p.yaw = input.yaw;
  p.pitch = input.pitch;
  p.weapon = input.weapon;
  if (!p.alive) return;
  const r = stepPlayer(p.state, commandOf(input), room.world, room.propBoxes);
  p.state = roundState(r.state);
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
  // Steps 1 and 2.
  for (const p of room.each()) {
    if (!p.conn) botInput(room, p);
    const { inputs, neutral } = p.takeInputs();
    for (const input of inputs) {
      simulate(room, p, input);
      if (!neutral) p.ackSeq = input.seq;
    }
    if (p.conn && now - p.lastActive > LIMITS.idleKickS * 1000) p.conn.close(Close.Idle);
  }
  // Steps 3 to 5 arrive with combat and the gravity gun.
  // Step 6.
  room.sendSnapshots(limits.bufferSkip, limits.bufferKill);
}
