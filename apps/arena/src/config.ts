// Environment for the arena (plan section 3.14), validated with zod.

import { z } from 'zod';

const port = (def: number) => z.coerce.number().int().min(0).max(65535).default(def);
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

const Env = z.object({
  NODE_ENV: z.string().default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: port(3100),
  METRICS_PORT: port(3101),
  REDIS_URL: z.string().url().default('redis://127.0.0.1:6379/0'),
  ARENA_ALLOWED_ORIGIN: z.string().min(1).default('https://bayram.sh'),
  ARENA_SESSION_COOKIE: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .default('__Host-arena_sid'),
  ARENA_ENABLED: z.enum(['0', 'admin', '1']).default('0'),
  ARENA_MAX_PLAYERS: z.coerce.number().int().min(1).max(16).default(16),
  ARENA_MIN_ACCOUNT_AGE_DAYS: z.coerce.number().min(0).default(30),
  ARENA_ADMIN_GITHUB_IDS: z
    .string()
    .default('')
    .refine((s) => s.split(',').every((x) => x.trim() === '' || /^\d+$/.test(x.trim())), {
      message: 'comma-separated numeric GitHub ids',
    }),
  ARENA_TEST_MODE: z.enum(['', '0', '1']).default(''),
});

export type ArenaMode = '0' | 'admin' | '1';

export interface ArenaConfig {
  host: string;
  port: number;
  metricsPort: number;
  redisUrl: string;
  allowedOrigin: string;
  sessionCookie: string;
  mode: ArenaMode;
  maxPlayers: number;
  minAccountAgeDays: number;
  admins: ReadonlySet<number>;
  /** Bots, fast-forward and test hooks; refused in production and on a non-loopback host. */
  testMode: boolean;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ArenaConfig {
  const e = Env.parse(env);
  const testMode = e.ARENA_TEST_MODE === '1';
  if (testMode && e.NODE_ENV === 'production')
    throw new Error('ARENA_TEST_MODE=1 is refused when NODE_ENV=production');
  if (testMode && !LOOPBACK.has(e.HOST))
    throw new Error('ARENA_TEST_MODE=1 needs HOST on loopback (127.0.0.1)');
  return {
    host: e.HOST,
    port: e.PORT,
    metricsPort: e.METRICS_PORT,
    redisUrl: e.REDIS_URL,
    allowedOrigin: e.ARENA_ALLOWED_ORIGIN,
    sessionCookie: e.ARENA_SESSION_COOKIE,
    mode: e.ARENA_ENABLED,
    maxPlayers: e.ARENA_MAX_PLAYERS,
    minAccountAgeDays: e.ARENA_MIN_ACCOUNT_AGE_DAYS,
    admins: new Set(
      e.ARENA_ADMIN_GITHUB_IDS.split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map(Number),
    ),
    testMode,
  };
}
