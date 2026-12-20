import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArenaConfig } from './config';
import { FakeRedis } from './fake-redis';
import { setArenaRedis } from './redis';
import { createSession, loginKey } from './session';
import {
  cleanRecord,
  LIST_MAX,
  LIST_TTL_S,
  RATE_PER_MIN,
  telemetryGet,
  telemetryKey,
  telemetryPost,
} from './telemetry';

const ORIGIN = 'https://bayram.sh';
const ADMIN = 48856944;
const PLAYER = 1234;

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
let log: ReturnType<typeof vi.spyOn>;
const now = Math.floor(Date.now() / 1000);

async function sessionFor(gid: number, login: string) {
  const set = await createSession(cfg(), redis, { gid, login, createdAt: now - 400 * 86_400 }, now);
  return set.split(';')[0].split('=')[1];
}

const stats = {
  t: 'stats',
  at: 10_000,
  win: 10_000,
  frames: 600,
  fps: 60,
  p50: 16.7,
  p95: 18,
  p99: 33,
  max: 70,
  long: 1,
};

function post(sid: string | null, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/arena/telemetry`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(sid ? { cookie: `__Host-arena_sid=${sid}` } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const get = (sid: string | null, login: string) =>
  new Request(`${ORIGIN}/api/arena/telemetry?login=${encodeURIComponent(login)}`, {
    headers: sid ? { cookie: `__Host-arena_sid=${sid}` } : {},
  });

let adminSid: string;
let playerSid: string;

beforeEach(async () => {
  redis = new FakeRedis();
  setArenaRedis(redis);
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  adminSid = await sessionFor(ADMIN, 'byrmsh');
  playerSid = await sessionFor(PLAYER, 'friend');
});

afterEach(() => {
  setArenaRedis(null);
  log.mockRestore();
});

describe('POST /api/arena/telemetry', () => {
  it('stamps the session identity, logs one tagged line per record and keeps a capped list', async () => {
    const res = await telemetryPost(
      post(playerSid, {
        v: 1,
        cs: 'ab12cd34',
        recs: [
          { ...stats, login: 'someone-else', gid: 1, x: 99 },
          { t: 'ws', at: 12_000, code: 1006, reason: '', clean: false },
        ],
      }),
      cfg(),
    );
    expect(res.status).toBe(202);
    expect(log).toHaveBeenCalledTimes(2);
    const line = JSON.parse(log.mock.calls[0][0] as string);
    expect(line).toMatchObject({
      tag: 'arena_telemetry',
      gid: PLAYER,
      login: 'friend',
      cs: 'ab12cd34',
      t: 'stats',
      fps: 60,
    });
    expect(line.x).toBeUndefined();
    const list = redis.data.get(telemetryKey(PLAYER)) as string[];
    expect(list).toHaveLength(2);
    expect(JSON.parse(list[0]).t).toBe('ws');
    expect(redis.ttl.get(telemetryKey(PLAYER))).toBe(LIST_TTL_S);
  });

  it('trims the list to the last LIST_MAX records', async () => {
    for (let i = 0; i < 6; i++) {
      const recs = Array.from({ length: 40 }, (_, j) => ({ t: 'gl', at: i * 40 + j, ev: 'lost' }));
      expect((await telemetryPost(post(playerSid, { v: 1, cs: 'a', recs }), cfg())).status).toBe(
        202,
      );
    }
    const list = redis.data.get(telemetryKey(PLAYER)) as string[];
    expect(list).toHaveLength(LIST_MAX);
    expect(JSON.parse(list[0]).at).toBe(239);
  });

  it('requires a session, the exact Origin and a visible arena', async () => {
    const body = { v: 1, cs: 'a', recs: [stats] };
    expect((await telemetryPost(post(null, body), cfg())).status).toBe(401);
    expect((await telemetryPost(post('nope', body), cfg())).status).toBe(401);
    expect(
      (await telemetryPost(post(playerSid, body, { origin: 'https://evil.example' }), cfg()))
        .status,
    ).toBe(403);
    const noOrigin = new Request(`${ORIGIN}/api/arena/telemetry`, {
      method: 'POST',
      headers: { cookie: `__Host-arena_sid=${playerSid}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect((await telemetryPost(noOrigin, cfg())).status).toBe(403);
    expect((await telemetryPost(post(playerSid, body), cfg({ mode: '0' }))).status).toBe(404);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses a body over 16 KB, by header or by stream', async () => {
    const big = JSON.stringify({
      v: 1,
      cs: 'a',
      recs: [{ t: 'err', at: 1, msg: 'x'.repeat(17_000) }],
    });
    expect((await telemetryPost(post(playerSid, big), cfg())).status).toBe(413);
    const streamed = new Request(`${ORIGIN}/api/arena/telemetry`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        cookie: `__Host-arena_sid=${playerSid}`,
        'content-type': 'application/json',
      },
      body: new ReadableStream({
        start(c) {
          for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode('x'.repeat(1024)));
          c.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);
    expect((await telemetryPost(streamed, cfg())).status).toBe(413);
  });

  it('refuses malformed batches and records', async () => {
    const bad = async (body: unknown) => (await telemetryPost(post(playerSid, body), cfg())).status;
    expect(await bad('not json')).toBe(400);
    expect(await bad({ v: 2, cs: 'a', recs: [stats] })).toBe(400);
    expect(await bad({ v: 1, cs: 'Has Space', recs: [stats] })).toBe(400);
    expect(await bad({ v: 1, cs: 'a', recs: [] })).toBe(400);
    expect(await bad({ v: 1, cs: 'a', recs: Array(41).fill(stats) })).toBe(400);
    expect(await bad({ v: 1, cs: 'a', recs: [{ t: 'keys', at: 1 }] })).toBe(400);
    expect(await bad({ v: 1, cs: 'a', recs: [{ ...stats, fps: '60' }] })).toBe(400);
  });

  it('rate-limits each session to RATE_PER_MIN batches a minute', async () => {
    const body = { v: 1, cs: 'a', recs: [stats] };
    for (let i = 0; i < RATE_PER_MIN; i++)
      expect((await telemetryPost(post(playerSid, body), cfg())).status).toBe(202);
    expect((await telemetryPost(post(playerSid, body), cfg())).status).toBe(429);
    // Another session has its own budget.
    expect((await telemetryPost(post(adminSid, body), cfg())).status).toBe(202);
    const rate = [...redis.ttl.entries()].find(([k]) => k.startsWith('arena:telemetry:rate:'));
    expect(rate?.[1]).toBe(60);
  });
});

describe('cleanRecord', () => {
  it('cuts strings to their field length and keeps only known fields', () => {
    const c = cleanRecord({ t: 'err', at: 5.4, msg: 'x'.repeat(900), stack: 'y', extra: 1 })!;
    expect(c).toEqual({ t: 'err', at: 5, msg: 'x'.repeat(500), stack: 'y' });
  });
});

describe('GET /api/arena/telemetry', () => {
  beforeEach(async () => {
    await telemetryPost(post(playerSid, { v: 1, cs: 'a', recs: [stats] }), cfg());
  });

  it('returns the records for a login to an admin, newest first', async () => {
    const res = await telemetryGet(get(adminSid, 'Friend'), cfg());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ login: 'Friend', gid: PLAYER, count: 1 });
    expect(body.records[0]).toMatchObject({ tag: 'arena_telemetry', login: 'friend', t: 'stats' });
  });

  it('is refused to players and signed-out visitors, and 404 for an unknown login or a hidden arena', async () => {
    expect((await telemetryGet(get(playerSid, 'friend'), cfg())).status).toBe(403);
    expect((await telemetryGet(get(null, 'friend'), cfg())).status).toBe(403);
    expect((await telemetryGet(get(adminSid, 'nobody'), cfg())).status).toBe(404);
    expect((await telemetryGet(get(adminSid, 'bad login!'), cfg())).status).toBe(400);
    expect((await telemetryGet(get(adminSid, 'friend'), cfg({ mode: '0' }))).status).toBe(404);
    expect(await redis.get(loginKey('friend'))).toBe(String(PLAYER));
  });
});
