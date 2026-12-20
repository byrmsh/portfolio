// The guess game's round state as a token the browser keeps and sends back
// (server only): the state as base64url JSON, then an HMAC-SHA256 of it, so
// a visitor cannot rewrite their guesses or the clock. It never holds the
// answer while the round is on (round.ts), so it needs no encryption.
//
// The key is GEO_ROUND_SECRET when set; otherwise one drawn when the server
// starts, which expires rounds in play when it restarts ("Round expired",
// then a new round), fine for one web replica.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RoundState } from './round';

let fallbackKey: Buffer | null = null;

export function roundKey(secret: string | undefined): Buffer {
  if (secret) return Buffer.from(secret, 'utf8');
  fallbackKey ??= randomBytes(32);
  return fallbackKey;
}

const mac = (body: string, key: Buffer) => createHmac('sha256', key).update(body).digest();

export function signRound(round: RoundState, key: Buffer): string {
  const body = Buffer.from(JSON.stringify(round), 'utf8').toString('base64url');
  return `${body}.${mac(body, key).toString('base64url')}`;
}

/** The round in `token`, or null when it is malformed or was not signed with `key`. */
export function readRound(token: unknown, key: Buffer): RoundState | null {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const given = Buffer.from(sig, 'base64url');
  const want = mac(body, key);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const round = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as RoundState;
    if (round?.v !== 1 || typeof round.id !== 'string' || !Array.isArray(round.guesses))
      return null;
    return round;
  } catch {
    return null;
  }
}
