// An in-memory stand-in for the ioredis commands the arena routes use (tests only).

import type { ArenaMulti, ArenaRedis } from './redis';

type Value = string | Record<string, string> | Set<string>;

export class FakeRedis implements ArenaRedis {
  data = new Map<string, Value>();
  ttl = new Map<string, number>();
  calls: string[] = [];

  private str(key: string): string | null {
    const v = this.data.get(key);
    return typeof v === 'string' ? v : null;
  }

  async get(key: string) {
    this.calls.push(`get ${key}`);
    return this.str(key);
  }

  async getdel(key: string) {
    this.calls.push(`getdel ${key}`);
    const v = this.str(key);
    this.data.delete(key);
    return v;
  }

  async set(key: string, value: string, mode?: 'EX', seconds?: number) {
    this.calls.push(`set ${key}`);
    this.data.set(key, value);
    if (mode === 'EX' && seconds !== undefined) this.ttl.set(key, seconds);
    else this.ttl.delete(key);
    return 'OK';
  }

  async del(...keys: string[]) {
    this.calls.push(`del ${keys.join(' ')}`);
    let n = 0;
    for (const k of keys) if (this.data.delete(k)) n++;
    return n;
  }

  async hgetall(key: string) {
    this.calls.push(`hgetall ${key}`);
    const v = this.data.get(key);
    return v && typeof v === 'object' && !(v instanceof Set) ? { ...v } : {};
  }

  async smembers(key: string) {
    const v = this.data.get(key);
    return v instanceof Set ? [...v] : [];
  }

  multi(): ArenaMulti {
    const ops: (() => void)[] = [];
    const m: ArenaMulti = {
      hset: (key, fields) => {
        ops.push(() => {
          const cur = this.data.get(key);
          const base = cur && typeof cur === 'object' && !(cur instanceof Set) ? cur : {};
          this.data.set(key, { ...base, ...fields });
        });
        return m;
      },
      expire: (key, seconds) => (
        ops.push(() => this.data.has(key) && this.ttl.set(key, seconds)),
        m
      ),
      sadd: (key, member) => {
        ops.push(() => {
          const cur = this.data.get(key);
          const set = cur instanceof Set ? cur : new Set<string>();
          set.add(member);
          this.data.set(key, set);
        });
        return m;
      },
      srem: (key, member) => {
        ops.push(() => {
          const cur = this.data.get(key);
          if (cur instanceof Set) cur.delete(member);
        });
        return m;
      },
      set: (key, value, _mode, seconds) => (
        ops.push(() => (this.data.set(key, value), this.ttl.set(key, seconds))),
        m
      ),
      del: (...keys) => (ops.push(() => keys.forEach((k) => this.data.delete(k))), m),
      exec: async () => {
        ops.forEach((op) => op());
        return [];
      },
    };
    return m;
  }
}
