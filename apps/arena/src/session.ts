// Session lookup at upgrade (plan section 3.6): the cookie value is hashed
// with SHA-256 and the record read from arena:sess:<hex>. The arena never writes sessions.

import { createHash } from 'node:crypto';
import { parseSession, sessionKey, type SessionRecord } from '@portfolio/arena-core';
import type { Kv } from './kv.ts';

/** The value of cookie `name` in a Cookie header, or null. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    let v = part.slice(eq + 1).trim();
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    return v.length > 0 && v.length <= 256 ? v : null;
  }
  return null;
}

export const hashSid = (sid: string): string => createHash('sha256').update(sid).digest('hex');

export async function lookupSession(kv: Kv, sid: string): Promise<SessionRecord | null> {
  const h = await kv.hgetall(sessionKey(hashSid(sid)));
  return parseSession(h);
}
