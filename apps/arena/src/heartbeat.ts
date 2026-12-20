// arena:load, read by the web's /api/arena/status (plan section 3.13).

import { ArenaKeys, PROTOCOL_MINOR, type ArenaLoad } from '@portfolio/arena-core';
import type { Clock } from './clock.ts';
import type { Kv } from './kv.ts';

export const HEARTBEAT_MS = 5000;
export const LOAD_TTL_S = 15;

export async function writeLoad(
  kv: Kv,
  clock: Clock,
  players: number,
  max: number,
  mapHash: number,
): Promise<void> {
  const load: ArenaLoad = {
    players,
    max,
    minor: PROTOCOL_MINOR,
    mapHash,
    at: Math.round(clock.now()),
  };
  try {
    await kv.set(ArenaKeys.load, JSON.stringify(load), LOAD_TTL_S);
  } catch {
    // Dragonfly down: status reads offline once the key expires, which is true enough.
  }
}
