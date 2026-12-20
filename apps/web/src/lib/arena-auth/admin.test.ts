import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { admin } from './admin';
import type { ArenaConfig } from './config';
import { FakeRedis } from './fake-redis';
import { setArenaRedis } from './redis';
import { createSession, sha256Hex } from './session';

const ORIGIN = 'https://bayram.sh';
const ADMIN = 48856944;

const cfg = (over: Partial<ArenaConfig> = {}): ArenaConfig => ({
  mode: '1',
  publicOrigin: ORIGIN,
  sessionCookie: '__Host-arena_sid',
  oauthCookie: '__Host-arena_oauth',
  secure: true,
  secretsDir: '/nonexistent',
  redisUrl: 'redis://unused',
  minAccountAgeDays: 30,
  adminIds: new Set([ADMIN]),
  testLogin: false,
  ...over,
});

let redis: FakeRedis;
const now = Math.floor(Date.now() / 1000);

async function sessionFor(gid: number, login: string) {
  const set = await createSession(cfg(), redis, { gid, login, createdAt: now - 400 * 86_400 }, now);
  return set.split(';')[0].split('=')[1];
}

function post(sid: string | null, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/arena/admin`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'x-arena-admin': '1',
      'content-type': 'application/json',
      ...(sid ? { cookie: `__Host-arena_sid=${sid}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

let adminSid: string;
let playerSid: string;

beforeEach(async () => {
  redis = new FakeRedis();
  setArenaRedis(redis);
  adminSid = await sessionFor(ADMIN, 'byrmsh');
  playerSid = await sessionFor(1234, 'Griefer');
});

afterEach(() => setArenaRedis(null));

describe('POST /api/arena/admin', () => {
  it('bans for a number of hours and deletes every session of that id', async () => {
    const second = await sessionFor(1234, 'Griefer');
    const res = await admin(post(adminSid, { op: 'ban', login: 'griefer', hours: 24 }), cfg());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ gid: 1234 });
    expect(JSON.parse((await redis.get('arena:ban:1234'))!)).toMatchObject({
      reason: 'admin',
      by: 'byrmsh',
    });
    expect(redis.ttl.get('arena:ban:1234')).toBe(24 * 3600);
    for (const sid of [playerSid, second])
      expect(redis.data.has(`arena:sess:${sha256Hex(sid)}`)).toBe(false);
    expect(redis.data.has(`arena:sess:${sha256Hex(adminSid)}`)).toBe(true);
  });

  it('bans without expiry, unbans, and kicks for 10 s', async () => {
    expect((await admin(post(adminSid, { op: 'ban', login: 'Griefer' }), cfg())).status).toBe(200);
    expect(redis.ttl.has('arena:ban:1234')).toBe(false);
    expect((await admin(post(adminSid, { op: 'unban', login: 'Griefer' }), cfg())).status).toBe(
      200,
    );
    expect(await redis.get('arena:ban:1234')).toBeNull();
    expect((await admin(post(adminSid, { op: 'kick', login: 'Griefer' }), cfg())).status).toBe(200);
    expect(await redis.get('arena:kick:1234')).toBe('1');
    expect(redis.ttl.get('arena:kick:1234')).toBe(10);
  });

  it('refuses a non-admin session, no session, a missing header and a foreign or missing Origin', async () => {
    const body = { op: 'kick', login: 'byrmsh' };
    expect((await admin(post(playerSid, body), cfg())).status).toBe(403);
    expect((await admin(post(null, body), cfg())).status).toBe(403);
    expect((await admin(post(adminSid, body, { 'x-arena-admin': '' }), cfg())).status).toBe(403);
    expect(
      (await admin(post(adminSid, body, { origin: 'https://evil.example' }), cfg())).status,
    ).toBe(403);
    const noOrigin = post(adminSid, { op: 'kick', login: 'Griefer' });
    noOrigin.headers.delete('origin');
    expect((await admin(noOrigin, cfg())).status).toBe(403);
    expect(await redis.get('arena:kick:1234')).toBeNull();
  });

  it('refuses an admin as the target', async () => {
    const res = await admin(post(adminSid, { op: 'ban', login: 'byrmsh' }), cfg());
    expect(res.status).toBe(403);
    expect(await redis.get(`arena:ban:${ADMIN}`)).toBeNull();
  });

  it('answers 404 for an unknown login and 400 for a bad body', async () => {
    expect((await admin(post(adminSid, { op: 'ban', login: 'nobody' }), cfg())).status).toBe(404);
    for (const body of [
      { op: 'nuke', login: 'Griefer' },
      { op: 'ban', login: '<img>' },
      { op: 'ban', login: 'Griefer', hours: -1 },
      { op: 'kick', login: 'Griefer', hours: 2 },
      [],
    ]) {
      expect((await admin(post(adminSid, body), cfg())).status).toBe(400);
    }
  });

  it('is 404 while the arena is hidden', async () => {
    expect(
      (await admin(post(adminSid, { op: 'kick', login: 'Griefer' }), cfg({ mode: '0' }))).status,
    ).toBe(404);
  });
});
