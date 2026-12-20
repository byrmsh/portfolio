// The web's arena settings (plan section 3.14), read from the environment on every
// request, and the GitHub App secrets, read from files with a 30 s cache.
// Lookups go through `env()` so the build never inlines a value.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type ArenaMode = '0' | 'admin' | '1';

export interface ArenaConfig {
  mode: ArenaMode;
  /** The exact Origin every arena POST must carry, and the redirect_uri base. */
  publicOrigin: string;
  sessionCookie: string;
  oauthCookie: string;
  /** Set Secure on our cookies: exactly when the session cookie is a __Host- cookie. */
  secure: boolean;
  secretsDir: string;
  redisUrl: string;
  minAccountAgeDays: number;
  adminIds: ReadonlySet<number>;
  testLogin: boolean;
}

export interface GithubSecrets {
  clientId: string;
  clientSecret: string;
}

const env = (name: string): string | undefined => process.env[name];

export function arenaConfig(): ArenaConfig {
  const raw = (env('ARENA_ENABLED') ?? '0').trim();
  const mode: ArenaMode = raw === '1' || raw === 'admin' ? raw : '0';
  const sessionCookie = env('ARENA_SESSION_COOKIE') || '__Host-arena_sid';
  const secure = sessionCookie.startsWith('__Host-');
  const age = Number(env('ARENA_MIN_ACCOUNT_AGE_DAYS') ?? '30');
  const adminIds = new Set(
    (env('ARENA_ADMIN_GITHUB_IDS') ?? '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isSafeInteger(n) && n > 0),
  );
  return {
    mode,
    publicOrigin: new URL(env('ARENA_PUBLIC_ORIGIN') || 'https://bayram.sh').origin,
    sessionCookie,
    oauthCookie: secure ? '__Host-arena_oauth' : 'arena_oauth',
    secure,
    secretsDir: env('ARENA_SECRETS_DIR') || '/var/run/arena-secrets',
    redisUrl: env('REDIS_URL') || 'redis://127.0.0.1:6379/0',
    minAccountAgeDays: Number.isFinite(age) && age >= 0 ? age : 30,
    adminIds,
    testLogin: env('ARENA_TEST_LOGIN') === '1' && env('NODE_ENV') !== 'production',
  };
}

const SECRETS_TTL_MS = 30_000;
let cached: { dir: string; at: number; value: GithubSecrets | null } | null = null;

/** Both GitHub App secrets, or null while either file is missing or empty. */
export function githubSecrets(cfg: ArenaConfig, now = Date.now()): GithubSecrets | null {
  if (cached && cached.dir === cfg.secretsDir && now - cached.at < SECRETS_TTL_MS)
    return cached.value;
  const read = (name: string): string => {
    try {
      return readFileSync(join(cfg.secretsDir, name), 'utf8').trim();
    } catch {
      return '';
    }
  };
  const clientId = read('GITHUB_CLIENT_ID');
  const clientSecret = read('GITHUB_CLIENT_SECRET');
  const value = clientId && clientSecret ? { clientId, clientSecret } : null;
  cached = { dir: cfg.secretsDir, at: now, value };
  return value;
}

/** Test hook: forget the cached secrets. */
export function resetSecretsCache(): void {
  cached = null;
}
