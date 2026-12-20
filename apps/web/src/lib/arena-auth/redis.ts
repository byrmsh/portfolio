// Dragonfly for the arena routes: one lazy ioredis client per process, created on
// the first request that needs it, so pages that never touch the arena never connect.

import { Redis } from 'ioredis';

/** The commands the arena routes use; ioredis's client satisfies it, and so do test fakes. */
export interface ArenaRedis {
  get(key: string): Promise<string | null>;
  getdel(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  set(key: string, value: string): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  hgetall(key: string): Promise<Record<string, string>>;
  smembers(key: string): Promise<string[]>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
  multi(): ArenaMulti;
}

export interface ArenaMulti {
  hset(key: string, fields: Record<string, string>): ArenaMulti;
  expire(key: string, seconds: number): ArenaMulti;
  sadd(key: string, member: string): ArenaMulti;
  srem(key: string, member: string): ArenaMulti;
  set(key: string, value: string, mode: 'EX', seconds: number): ArenaMulti;
  del(...keys: string[]): ArenaMulti;
  lpush(key: string, ...values: string[]): ArenaMulti;
  ltrim(key: string, start: number, stop: number): ArenaMulti;
  exec(): Promise<unknown>;
}

let client: ArenaRedis | null = null;
let override: ArenaRedis | null = null;

export function arenaRedis(url: string): ArenaRedis {
  if (override) return override;
  if (!client) {
    client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      commandTimeout: 2000,
      connectTimeout: 2000,
    }) as unknown as ArenaRedis;
  }
  return client;
}

/** Test hook: route every arena command to `fake` (null restores the real client). */
export function setArenaRedis(fake: ArenaRedis | null): void {
  override = fake;
}
