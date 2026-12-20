// The session record the web writes and the arena reads (plan section 3.6).
// Pure: each side hashes the cookie value with SHA-256 in its own code.

export interface SessionRecord {
  gid: number;
  login: string;
  avatar: string;
  /** GitHub account creation time, epoch seconds. */
  createdAt: number;
  /** Session start, epoch seconds. */
  since: number;
}

export const SESSION_TTL_S = 7 * 24 * 3600;
export const sessionKey = (hashHex: string): string => `arena:sess:${hashHex}`;
export const LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/;

/** The record behind an HGETALL reply, or null when a field is missing or malformed. */
export function parseSession(h: Record<string, string>): SessionRecord | null {
  const login = h.login;
  if (typeof login !== 'string' || !LOGIN_RE.test(login)) return null;
  const num = (v: string | undefined): number => (v === undefined || v === '' ? NaN : Number(v));
  const gid = num(h.gid);
  const createdAt = num(h.createdAt);
  const since = num(h.since);
  if (!Number.isSafeInteger(gid) || gid <= 0) return null;
  if (!Number.isFinite(createdAt) || !Number.isFinite(since)) return null;
  return { gid, login, avatar: typeof h.avatar === 'string' ? h.avatar : '', createdAt, since };
}

/** Every Dragonfly key of plan section 3.13, so the web and the arena spell them the same way. */
export const ArenaKeys = {
  sess: sessionKey,
  userSessions: (gid: number): string => `arena:user:${gid}:sess`,
  login: (login: string): string => `arena:login:${login.toLowerCase()}`,
  oauth: (state: string): string => `arena:oauth:${state}`,
  ban: (gid: number): string => `arena:ban:${gid}`,
  kick: (gid: number): string => `arena:kick:${gid}`,
  kicks: (gid: number): string => `arena:kicks:${gid}`,
  authFail: (ip: string): string => `arena:authfail:${ip}`,
  load: 'arena:load',
} as const;

/** The JSON value of arena:load, rewritten by the arena every 5 s with a 15 s expiry. */
export interface ArenaLoad {
  players: number;
  max: number;
  minor: number;
  mapHash: number;
  /** Epoch milliseconds of the write; the web treats a value older than 15 s as offline. */
  at: number;
}

/** The value of arena:ban:<gid>. */
export interface BanRecord {
  reason: string;
  by: string;
  /** Epoch milliseconds. */
  at: number;
}
