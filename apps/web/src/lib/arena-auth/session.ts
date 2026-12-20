// Arena sessions (plan sections 3.6 and 3.13). The cookie holds 32 random bytes;
// Dragonfly keys the record by the SHA-256 of the cookie value, never the value.
// The web is the only writer of arena:sess:*; the arena only reads them.

import { createHash, randomBytes } from 'node:crypto';
import { SESSION_TTL_S, parseSession, sessionKey, type SessionRecord } from '@portfolio/arena-core';
import type { ArenaConfig } from './config';
import type { ArenaRedis } from './redis';

export const LOGIN_INDEX_TTL_S = 30 * 24 * 3600;

export const userSessionsKey = (gid: number) => `arena:user:${gid}:sess`;
export const loginKey = (login: string) => `arena:login:${login.toLowerCase()}`;
export const banKey = (gid: number) => `arena:ban:${gid}`;
export const kickKey = (gid: number) => `arena:kick:${gid}`;
export const oauthKey = (state: string) => `arena:oauth:${state}`;

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export const avatarUrl = (gid: number) => `https://avatars.githubusercontent.com/u/${gid}?s=48`;

/**
 * The signed-in hint (plan Revision 2): readable by the footer, never trusted. The arena
 * still authenticates with the session cookie. `on` false clears it.
 */
export const HINT_COOKIE = 'arena_in';
export const hintCookie = (cfg: ArenaConfig, on: boolean) =>
  cookie(cfg, HINT_COOKIE, on ? '1' : '', on ? SESSION_TTL_S : 0, false);

/** The value of cookie `name` in the request, or null. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim() || null;
  }
  return null;
}

/** A Set-Cookie value; `maxAge` 0 clears the cookie. Secure follows the config, never the request. */
export function cookie(
  cfg: ArenaConfig,
  name: string,
  value: string,
  maxAge: number,
  httpOnly = true,
): string {
  const parts = [`${name}=${value}`, 'Path=/', `Max-Age=${maxAge}`, 'SameSite=Lax'];
  if (httpOnly) parts.push('HttpOnly');
  if (cfg.secure) parts.push('Secure');
  return parts.join('; ');
}

export interface LoadedSession {
  hash: string;
  record: SessionRecord;
}

/** The session behind the request's cookie, or null. */
export async function loadSession(
  cfg: ArenaConfig,
  redis: ArenaRedis,
  request: Request,
): Promise<LoadedSession | null> {
  const sid = readCookie(request, cfg.sessionCookie);
  if (!sid) return null;
  const hash = sha256Hex(sid);
  const record = parseSession(await redis.hgetall(sessionKey(hash)));
  return record ? { hash, record } : null;
}

/** Writes a new session and the login index; returns the Set-Cookie value. */
export async function createSession(
  cfg: ArenaConfig,
  redis: ArenaRedis,
  user: { gid: number; login: string; createdAt: number },
  nowS: number,
): Promise<string> {
  const sid = randomToken();
  const hash = sha256Hex(sid);
  const record: Record<string, string> = {
    gid: String(user.gid),
    login: user.login,
    avatar: avatarUrl(user.gid),
    createdAt: String(user.createdAt),
    since: String(nowS),
  };
  await redis
    .multi()
    .hset(sessionKey(hash), record)
    .expire(sessionKey(hash), SESSION_TTL_S)
    .sadd(userSessionsKey(user.gid), hash)
    .expire(userSessionsKey(user.gid), SESSION_TTL_S)
    .set(loginKey(user.login), String(user.gid), 'EX', LOGIN_INDEX_TTL_S)
    .exec();
  return cookie(cfg, cfg.sessionCookie, sid, SESSION_TTL_S);
}

export async function deleteSession(redis: ArenaRedis, session: LoadedSession): Promise<void> {
  await redis
    .multi()
    .del(sessionKey(session.hash))
    .srem(userSessionsKey(session.record.gid), session.hash)
    .exec();
}

/** Deletes every session of a GitHub id (on a ban). */
export async function deleteAllSessions(redis: ArenaRedis, gid: number): Promise<void> {
  const hashes = await redis.smembers(userSessionsKey(gid));
  await redis.del(...hashes.map(sessionKey), userSessionsKey(gid));
}

/** True when an account created at `createdAtS` is at least the configured age. */
export function oldEnough(cfg: ArenaConfig, createdAtS: number, nowS: number): boolean {
  return createdAtS <= nowS - cfg.minAccountAgeDays * 86_400;
}
