// The arena's view of Dragonfly (plan section 3.13): a few string, hash and
// counter commands, with an ioredis implementation and an in-memory one.

import { Redis } from 'ioredis';
import type { Clock } from './clock.ts';

export interface Kv {
  get(k: string): Promise<string | null>;
  mget(keys: readonly string[]): Promise<(string | null)[]>;
  hgetall(k: string): Promise<Record<string, string>>;
  set(k: string, v: string, ttlS?: number): Promise<void>;
  del(k: string): Promise<void>;
  /** INCR, then an expiry of ttlS when the key was just created. */
  incr(k: string, ttlS: number): Promise<number>;
  /** Whether commands can be sent now (readiness). */
  ready(): boolean;
  close(): Promise<void>;
}

export class RedisKv implements Kv {
  private readonly r: Redis;
  private lastError = 0;

  constructor(url: string) {
    // No offline queue: while Dragonfly is down a command fails at once instead
    // of holding an upgrade open, and /ready reports it.
    this.r = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.r.on('error', (err: Error) => {
      const now = Date.now();
      if (now - this.lastError > 10_000) console.error('dragonfly:', err.message);
      this.lastError = now;
    });
  }

  get(k: string) {
    return this.r.get(k);
  }
  mget(keys: readonly string[]) {
    return keys.length ? this.r.mget(...keys) : Promise.resolve([]);
  }
  hgetall(k: string) {
    return this.r.hgetall(k);
  }
  async set(k: string, v: string, ttlS?: number) {
    if (ttlS) await this.r.set(k, v, 'EX', Math.ceil(ttlS));
    else await this.r.set(k, v);
  }
  async del(k: string) {
    await this.r.del(k);
  }
  async incr(k: string, ttlS: number) {
    const n = await this.r.incr(k);
    if (n === 1) await this.r.expire(k, Math.ceil(ttlS));
    return n;
  }
  ready() {
    return this.r.status === 'ready';
  }
  async close() {
    this.r.disconnect();
  }
}

interface Entry {
  v: string | Record<string, string>;
  exp: number;
}

/** For tests: the same semantics, expiring against a Clock. */
export class MemoryKv implements Kv {
  private readonly m = new Map<string, Entry>();
  /** Every key read, in order (the Origin tests assert none happen). */
  readonly reads: string[] = [];
  up = true;

  constructor(private readonly clock: Clock) {}

  private live(k: string): Entry | undefined {
    const e = this.m.get(k);
    if (e && e.exp <= this.clock.now()) {
      this.m.delete(k);
      return undefined;
    }
    return e;
  }
  private check() {
    if (!this.up) return Promise.reject(new Error('kv down'));
    return null;
  }

  async get(k: string) {
    await this.check();
    this.reads.push(k);
    const v = this.live(k)?.v;
    return typeof v === 'string' ? v : null;
  }
  async mget(keys: readonly string[]) {
    await this.check();
    const out: (string | null)[] = [];
    for (const k of keys) {
      this.reads.push(k);
      const v = this.live(k)?.v;
      out.push(typeof v === 'string' ? v : null);
    }
    return out;
  }
  async hgetall(k: string) {
    await this.check();
    this.reads.push(k);
    const v = this.live(k)?.v;
    return v && typeof v === 'object' ? { ...v } : {};
  }
  async set(k: string, v: string, ttlS?: number) {
    await this.check();
    this.m.set(k, { v, exp: ttlS ? this.clock.now() + ttlS * 1000 : Infinity });
  }
  async del(k: string) {
    await this.check();
    this.m.delete(k);
  }
  async incr(k: string, ttlS: number) {
    await this.check();
    const e = this.live(k);
    const n = (e && typeof e.v === 'string' ? Number(e.v) : 0) + 1;
    this.m.set(k, { v: String(n), exp: e ? e.exp : this.clock.now() + ttlS * 1000 });
    return n;
  }
  ready() {
    return this.up;
  }
  async close() {}

  /** Test helper: writes a hash, as the web does for a session. */
  hset(k: string, h: Record<string, string>, ttlS?: number) {
    this.m.set(k, { v: { ...h }, exp: ttlS ? this.clock.now() + ttlS * 1000 : Infinity });
  }
  /** Test helper: seconds left on a key, -1 without expiry, -2 when missing. */
  ttl(k: string): number {
    const e = this.live(k);
    if (!e) return -2;
    return e.exp === Infinity ? -1 : (e.exp - this.clock.now()) / 1000;
  }
}
