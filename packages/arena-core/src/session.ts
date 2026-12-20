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
