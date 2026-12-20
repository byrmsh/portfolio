// Bans and kicks (plan sections 2.3 and 3.10): a 5 s re-check of every
// connected id, and the auto-ban after three protocol closes in 10 minutes.

import { ArenaKeys, Close, LIMITS, type BanRecord } from '@portfolio/arena-core';
import type { Clock } from './clock.ts';
import type { Conn } from './conn.ts';
import type { Kv } from './kv.ts';

export class Bans {
  constructor(
    private readonly kv: Kv,
    private readonly clock: Clock,
    private readonly admins: ReadonlySet<number>,
  ) {}

  /** Whether gid may not join now: banned, or kicked within the last 10 s. */
  async blocked(gid: number): Promise<boolean> {
    const [ban, kick] = await this.kv.mget([ArenaKeys.ban(gid), ArenaKeys.kick(gid)]);
    return ban !== null || kick !== null;
  }

  /** Closes with 4006 every admitted socket whose id is banned or kicked. */
  async recheck(conns: Iterable<Conn>): Promise<void> {
    const list = [...conns].filter((c) => c.open && c.session);
    if (!list.length) return;
    const keys = list.flatMap((c) => [
      ArenaKeys.ban(c.session!.gid),
      ArenaKeys.kick(c.session!.gid),
    ]);
    let vals: (string | null)[];
    try {
      vals = await this.kv.mget(keys);
    } catch {
      return; // Dragonfly down: try again in 5 s rather than drop everyone.
    }
    list.forEach((c, i) => {
      if (vals[2 * i] !== null || vals[2 * i + 1] !== null) c.close(Close.Banned);
    });
  }

  /** Counts a 4000 close; the third within 10 minutes bans a non-admin id for an hour. */
  async protocolClose(gid: number): Promise<void> {
    if (this.admins.has(gid)) return;
    try {
      const n = await this.kv.incr(ArenaKeys.kicks(gid), LIMITS.kickWindowS);
      if (n < LIMITS.protocolKicksForBan) return;
      const rec: BanRecord = { reason: 'protocol', by: 'arena', at: this.clock.now() };
      await this.kv.set(ArenaKeys.ban(gid), JSON.stringify(rec), LIMITS.autoBanS);
    } catch (err) {
      console.error('auto-ban failed', err);
    }
  }
}
