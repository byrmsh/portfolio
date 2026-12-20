// An in-memory stand-in for the ioredis commands the arena routes use (tests only).

import type { ArenaMulti, ArenaRedis } from './redis';

type Value = string | Record<string, string> | Set<string> | string[];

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
    return v && typeof v === 'object' && !(v instanceof Set) && !Array.isArray(v) ? { ...v } : {};
  }

  async smembers(key: string) {
    const v = this.data.get(key);
    return v instanceof Set ? [...v] : [];
  }

  async incr(key: string) {
    this.calls.push(`incr ${key}`);
    const n = Number(this.str(key) ?? '0') + 1;
    this.data.set(key, String(n));
    return n;
  }

  async expire(key: string, seconds: number) {
    if (!this.data.has(key)) return 0;
    this.ttl.set(key, seconds);
    return 1;
  }

  async lrange(key: string, start: number, stop: number) {
    this.calls.push(`lrange ${key}`);
    const v = this.data.get(key);
    if (!Array.isArray(v)) return [];
    return v.slice(start, stop < 0 ? v.length + stop + 1 : stop + 1);
  }

  multi(): ArenaMulti {
    const ops: (() => void)[] = [];
    const m: ArenaMulti = {
      hset: (key, fields) => {
        ops.push(() => {
          const cur = this.data.get(key);
          const base =
            cur && typeof cur === 'object' && !(cur instanceof Set) && !Array.isArray(cur)
              ? cur
              : {};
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
      lpush: (key, ...values) => {
        ops.push(() => {
          const cur = this.data.get(key);
          const list = Array.isArray(cur) ? cur : [];
          for (const v of values) list.unshift(v);
          this.data.set(key, list);
        });
        return m;
      },
      ltrim: (key, start, stop) => {
        ops.push(() => {
          const cur = this.data.get(key);
          if (Array.isArray(cur))
            this.data.set(key, cur.slice(start, stop < 0 ? cur.length + stop + 1 : stop + 1));
        });
        return m;
      },
      del: (...keys) => (ops.push(() => keys.forEach((k) => this.data.delete(k))), m),
      exec: async () => {
        ops.forEach((op) => op());
        return [];
      },
    };
    return m;
  }
}
