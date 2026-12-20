import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arenaConfig, resetSecretsCache, type ArenaConfig } from './config';
import { FakeRedis } from './fake-redis';
import { safeReturn } from './origin';
import { setArenaRedis } from './redis';
import { callback, logout, me, preview, start, status, testLogin } from './routes';
import { sha256Hex } from './session';

const ORIGIN = 'https://bayram.sh';
const DAY = 86_400;

const secretsDir = mkdtempSync(join(tmpdir(), 'arena-auth-'));
writeFileSync(join(secretsDir, 'GITHUB_CLIENT_ID'), 'Iv1.testclient\n');
writeFileSync(join(secretsDir, 'GITHUB_CLIENT_SECRET'), 'shh\n');

function cfg(over: Partial<ArenaConfig> = {}): ArenaConfig {
  return {
    mode: '1',
    publicOrigin: ORIGIN,
    sessionCookie: '__Host-arena_sid',
    oauthCookie: '__Host-arena_oauth',
    secure: true,
    secretsDir,
    redisUrl: 'redis://unused',
    minAccountAgeDays: 30,
    adminIds: new Set([48856944]),
    testLogin: false,
    ...over,
  };
}

const localCfg = (over: Partial<ArenaConfig> = {}) =>
  cfg({ sessionCookie: 'arena_sid', oauthCookie: 'arena_oauth', secure: false, ...over });

let redis: FakeRedis;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  redis = new FakeRedis();
  setArenaRedis(redis);
  resetSecretsCache();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  setArenaRedis(null);
  vi.unstubAllGlobals();
});

const cookiesOf = (res: Response) => res.headers.getSetCookie();
const cookieValue = (res: Response, name: string) =>
  cookiesOf(res)
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    .slice(name.length + 1);

function githubReplies(user: { id?: number; login?: string; created_at?: string }) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === 'https://github.com/login/oauth/access_token')
      return Response.json({ access_token: 'gho_tok' });
    if (url === 'https://api.github.com/user') return Response.json(user);
    if (url.startsWith('https://api.github.com/applications/') && init?.method === 'DELETE')
      return new Response(null, { status: 204 });
    throw new Error(`unexpected fetch ${url}`);
  });
}

async function beginFlow(c = cfg(), ret = '/blog?x=1') {
  const res = await start(
    new Request(`${ORIGIN}/auth/github/start?return=${encodeURIComponent(ret)}`),
    c,
  );
  const state = cookieValue(res, c.oauthCookie)!;
  return { res, state };
}

const callbackReq = (state: string, c = cfg(), cookieState = state) =>
  new Request(`${ORIGIN}/auth/github/callback?code=abc&state=${state}`, {
    headers: { cookie: `${c.oauthCookie}=${cookieState}` },
  });

const iso = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();

describe('GET /auth/github/start', () => {
  it('sets a Lax state cookie, stores the verifier and redirects with S256 and no sign-up', async () => {
    const { res, state } = await beginFlow();
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loc.searchParams.get('allow_signup')).toBe('false');
    expect(loc.searchParams.get('state')).toBe(state);
    expect(loc.searchParams.get('client_id')).toBe('Iv1.testclient');
    expect(loc.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/github/callback`);
    const set = cookiesOf(res).find((c) => c.startsWith('__Host-arena_oauth='))!;
    expect(set).toContain('SameSite=Lax');
    expect(set).toContain('Max-Age=600');
    expect(set).toContain('Secure');
    expect(set).toContain('HttpOnly');
    const stored = JSON.parse((await redis.get(`arena:oauth:${state}`))!);
    expect(stored.return).toBe('/blog?x=1');
    expect(redis.ttl.get(`arena:oauth:${state}`)).toBe(600);
    const { createHash } = await import('node:crypto');
    expect(loc.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(stored.verifier).digest('base64url'),
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('is 404 when the arena is hidden or the GitHub secrets are missing', async () => {
    expect(
      (await start(new Request(`${ORIGIN}/auth/github/start`), cfg({ mode: '0' }))).status,
    ).toBe(404);
    const noSecrets = cfg({ secretsDir: join(secretsDir, 'missing') });
    expect((await start(new Request(`${ORIGIN}/auth/github/start`), noSecrets)).status).toBe(404);
  });
});

describe('GET /auth/github/callback', () => {
  it('signs in an account 31 days old, revokes the token and keys the session by hash', async () => {
    const { state } = await beginFlow();
    githubReplies({ id: 4242, login: 'Octo-Cat', created_at: iso(31 * DAY) });
    const res = await callback(callbackReq(state), cfg());
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/blog?x=1');

    const sid = cookieValue(res, '__Host-arena_sid')!;
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const set = cookiesOf(res).find((c) => c.startsWith('__Host-arena_sid='))!;
    for (const attr of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800', 'Secure'])
      expect(set).toContain(attr);
    expect(
      cookiesOf(res).some((c) => c.startsWith('__Host-arena_oauth=;') && c.includes('Max-Age=0')),
    ).toBe(true);

    const hash = sha256Hex(sid);
    expect(redis.data.has(`arena:sess:${sid}`)).toBe(false);
    expect(await redis.hgetall(`arena:sess:${hash}`)).toMatchObject({
      gid: '4242',
      login: 'Octo-Cat',
    });
    expect(redis.ttl.get(`arena:sess:${hash}`)).toBe(604800);
    expect(await redis.get('arena:login:octo-cat')).toBe('4242');
    expect(await redis.smembers('arena:user:4242:sess')).toEqual([hash]);
    expect(
      [...redis.data.values()].some((v) =>
        JSON.stringify(v instanceof Set ? [...v] : v).includes(sid),
      ),
    ).toBe(false);

    const revoke = fetchMock.mock.calls.find(([u]) => String(u).includes('/applications/'));
    expect(revoke?.[0]).toBe('https://api.github.com/applications/Iv1.testclient/token');
    expect(revoke?.[1].method).toBe('DELETE');
    expect(revoke?.[1].headers.authorization).toBe(
      `Basic ${Buffer.from('Iv1.testclient:shh').toString('base64')}`,
    );
    expect(JSON.parse(revoke?.[1].body)).toEqual({ access_token: 'gho_tok' });

    const exchange = fetchMock.mock.calls.find(([u]) => String(u).includes('access_token'));
    const body = JSON.parse(exchange?.[1].body);
    expect(body).toMatchObject({ client_id: 'Iv1.testclient', client_secret: 'shh', code: 'abc' });
    expect(body.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const user = fetchMock.mock.calls.find(([u]) => u === 'https://api.github.com/user');
    expect(user?.[1].headers).toMatchObject({
      authorization: 'Bearer gho_tok',
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    });
  });

  it('refuses an account 29 days old with 403 and still revokes the token', async () => {
    const { state } = await beginFlow();
    githubReplies({ id: 7, login: 'newbie', created_at: iso(29 * DAY) });
    const res = await callback(callbackReq(state), cfg());
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Account too new');
    expect(cookieValue(res, '__Host-arena_sid')).toBeUndefined();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/applications/'))).toBe(true);
  });

  it('is 400 on a mismatched state and calls no GitHub URL', async () => {
    const { state } = await beginFlow();
    const res = await callback(callbackReq(state, cfg(), 'someone-else'), cfg());
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await redis.get(`arena:oauth:${state}`)).not.toBeNull();
  });

  it('fails a replayed state (GETDEL)', async () => {
    const { state } = await beginFlow();
    githubReplies({ id: 9, login: 'replay', created_at: iso(400 * DAY) });
    expect((await callback(callbackReq(state), cfg())).status).toBe(302);
    fetchMock.mockClear();
    expect((await callback(callbackReq(state), cfg())).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a banned GitHub id', async () => {
    await redis.set('arena:ban:11', JSON.stringify({ reason: 'test', by: 'x', at: 0 }));
    const { state } = await beginFlow();
    githubReplies({ id: 11, login: 'banned', created_at: iso(400 * DAY) });
    const res = await callback(callbackReq(state), cfg());
    expect(res.status).toBe(403);
    expect(cookieValue(res, '__Host-arena_sid')).toBeUndefined();
  });

  it('fails cleanly when GitHub refuses the code', async () => {
    const { state } = await beginFlow();
    fetchMock.mockResolvedValue(Response.json({ error: 'bad_verification_code' }));
    expect((await callback(callbackReq(state), cfg())).status).toBe(400);
  });
});

describe('session cookie attributes', () => {
  it('has no Secure with arena_sid and has it with __Host-arena_sid, whatever the request protocol', async () => {
    for (const [c, secure] of [
      [localCfg({ publicOrigin: 'http://127.0.0.1:4321' }), false],
      [cfg(), true],
    ] as const) {
      const { state } = await beginFlow(c);
      githubReplies({ id: 5, login: 'proto', created_at: iso(400 * DAY) });
      const req = new Request(
        `http://127.0.0.1:4321/auth/github/callback?code=abc&state=${state}`,
        {
          headers: { cookie: `${c.oauthCookie}=${state}` },
        },
      );
      const res = await callback(req, c);
      const set = cookiesOf(res).find((x) => x.startsWith(`${c.sessionCookie}=`))!;
      expect(set.includes('Secure')).toBe(secure);
    }
  });

  it('derives the cookie names and Secure from ARENA_SESSION_COOKIE', () => {
    vi.stubEnv('ARENA_SESSION_COOKIE', 'arena_sid');
    expect(arenaConfig()).toMatchObject({ oauthCookie: 'arena_oauth', secure: false });
    vi.stubEnv('ARENA_SESSION_COOKIE', '__Host-arena_sid');
    expect(arenaConfig()).toMatchObject({ oauthCookie: '__Host-arena_oauth', secure: true });
    vi.unstubAllEnvs();
  });
});

async function signedIn(c = cfg(), gid = 4242, login = 'Octo-Cat') {
  const { state } = await beginFlow(c);
  githubReplies({ id: gid, login, created_at: iso(400 * DAY) });
  const res = await callback(callbackReq(state, c), c);
  return cookieValue(res, c.sessionCookie)!;
}

describe('POST /auth/logout and GET /api/arena/me', () => {
  it('reports the session, then logout deletes it', async () => {
    const sid = await signedIn();
    const meReq = () =>
      new Request(`${ORIGIN}/api/arena/me`, { headers: { cookie: `__Host-arena_sid=${sid}` } });
    const before = await me(meReq(), cfg());
    expect(before.status).toBe(200);
    expect(await before.json()).toEqual({
      login: 'Octo-Cat',
      avatar: 'https://avatars.githubusercontent.com/u/4242?s=48',
      admin: false,
    });

    const res = await logout(
      new Request(`${ORIGIN}/auth/logout`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: `__Host-arena_sid=${sid}` },
      }),
      cfg(),
    );
    expect(res.status).toBe(204);
    expect(cookiesOf(res)[0]).toMatch(/^__Host-arena_sid=; .*Max-Age=0/);
    expect(redis.data.has(`arena:sess:${sha256Hex(sid)}`)).toBe(false);
    expect((await me(meReq(), cfg())).status).toBe(401);
  });

  it('refuses a logout from a foreign or missing Origin', async () => {
    const sid = await signedIn();
    for (const headers of [{ origin: 'https://evil.example' }, {}] as Record<string, string>[]) {
      const res = await logout(
        new Request(`${ORIGIN}/auth/logout`, {
          method: 'POST',
          headers: { ...headers, cookie: `__Host-arena_sid=${sid}` },
        }),
        cfg(),
      );
      expect(res.status).toBe(403);
    }
    expect(redis.data.has(`arena:sess:${sha256Hex(sid)}`)).toBe(true);
  });

  it('flags admins and hides /me while the arena is hidden', async () => {
    const sid = await signedIn(cfg(), 48856944, 'byrmsh');
    const req = () =>
      new Request(`${ORIGIN}/api/arena/me`, { headers: { cookie: `__Host-arena_sid=${sid}` } });
    expect(await (await me(req(), cfg())).json()).toMatchObject({ admin: true });
    expect((await me(req(), cfg({ mode: '0' }))).status).toBe(404);
  });
});

describe('GET /api/arena/status', () => {
  const get = async (c: ArenaConfig) =>
    (await status(new Request(`${ORIGIN}/api/arena/status`), c)).json();

  it('reports auth false with no secret files and true with both', async () => {
    expect(await get(cfg({ mode: '0', secretsDir: join(secretsDir, 'missing') }))).toMatchObject({
      auth: false,
    });
    const half = mkdtempSync(join(tmpdir(), 'arena-auth-half-'));
    writeFileSync(join(half, 'GITHUB_CLIENT_ID'), 'id');
    resetSecretsCache();
    expect(await get(cfg({ secretsDir: half }))).toMatchObject({ auth: false });
    resetSecretsCache();
    expect(await get(cfg({ mode: '0' }))).toMatchObject({ auth: true });
  });

  it('is online only with a fresh heartbeat', async () => {
    expect(await get(cfg())).toMatchObject({ online: false, players: 0, max: 16 });
    await redis.set(
      'arena:load',
      JSON.stringify({ players: 3, max: 16, minor: 1, mapHash: 123, at: Date.now() }),
    );
    expect(await get(cfg())).toEqual({
      online: true,
      players: 3,
      max: 16,
      minor: 1,
      mapHash: 123,
      auth: true,
    });
    await redis.set(
      'arena:load',
      JSON.stringify({ players: 3, max: 16, minor: 1, mapHash: 123, at: Date.now() - 20_000 }),
    );
    expect(await get(cfg())).toMatchObject({ online: false });
  });

  it('reports offline when Dragonfly fails', async () => {
    redis.get = async () => {
      throw new Error('down');
    };
    expect(await get(cfg())).toMatchObject({ online: false });
  });
});

describe('GET /api/arena/preview', () => {
  it('sets the preview cookie only in admin mode', async () => {
    const req = new Request(`${ORIGIN}/api/arena/preview?on=1`);
    expect(preview(req, cfg({ mode: '1' })).status).toBe(404);
    expect(preview(req, cfg({ mode: '0' })).status).toBe(404);
    const res = preview(req, cfg({ mode: 'admin' }));
    expect(res.status).toBe(204);
    expect(cookiesOf(res)[0]).toMatch(
      /^arena_preview=1; Path=\/; Max-Age=2592000; SameSite=Lax; Secure$/,
    );
  });
});

describe('GET /auth/test-login', () => {
  const url = 'http://127.0.0.1:4321/auth/test-login?id=77&login=bot-1&return=/';

  it('is 404 unless the flag is set and both the host and the peer are loopback', async () => {
    expect((await testLogin(new Request(url), '127.0.0.1', localCfg())).status).toBe(404);
    const on = localCfg({ testLogin: true });
    expect(
      (await testLogin(new Request(url.replace('127.0.0.1', 'bayram.sh')), '127.0.0.1', on)).status,
    ).toBe(404);
    expect((await testLogin(new Request(url), '203.0.113.9', on)).status).toBe(404);
    const res = await testLogin(new Request(url), '127.0.0.1', on);
    expect(res.status).toBe(302);
    const sid = cookieValue(res, 'arena_sid')!;
    expect(await redis.hgetall(`arena:sess:${sha256Hex(sid)}`)).toMatchObject({
      gid: '77',
      login: 'bot-1',
    });
  });

  it('refuses to turn on under NODE_ENV=production', () => {
    vi.stubEnv('ARENA_TEST_LOGIN', '1');
    vi.stubEnv('NODE_ENV', 'production');
    expect(arenaConfig().testLogin).toBe(false);
    vi.stubEnv('NODE_ENV', 'development');
    expect(arenaConfig().testLogin).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe('safeReturn', () => {
  it.each([
    '//evil.example',
    '/\\evil.example',
    '/%5cevil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    'https://evil.example/',
    'javascript:alert(1)',
    '/.//evil.example/x',
    '/a/..//evil.example',
    '/./\\evil.example',
  ])('keeps %j on bayram.sh', (ret) => {
    const out = safeReturn(ret, ORIGIN);
    expect(out.startsWith('/')).toBe(true);
    expect(out.startsWith('//')).toBe(false);
    expect(new URL(out, ORIGIN).origin).toBe(ORIGIN);
  });

  it('keeps a same-origin path with its query', () => {
    expect(safeReturn('/blog?x=1', ORIGIN)).toBe('/blog?x=1');
    expect(safeReturn(null, ORIGIN)).toBe('/');
  });
});

describe('the arena_in hint cookie', () => {
  const hintOf = (res: Response) => cookiesOf(res).find((c) => c.startsWith('arena_in='));

  it('is set beside the session by the callback: not HttpOnly, Lax, session max-age, Secure for __Host-', async () => {
    for (const [c, secure] of [
      [cfg(), true],
      [localCfg(), false],
    ] as const) {
      const { state } = await beginFlow(c);
      githubReplies({ id: 31, login: 'hinted', created_at: iso(400 * DAY) });
      const res = await callback(callbackReq(state, c), c);
      expect(res.status).toBe(302);
      const hint = hintOf(res)!;
      expect(hint.split('; ')).toEqual(
        expect.arrayContaining(['arena_in=1', 'Path=/', 'Max-Age=604800', 'SameSite=Lax']),
      );
      expect(hint).not.toContain('HttpOnly');
      expect(hint.includes('Secure')).toBe(secure);
    }
  });

  it('is not set when the sign-in is refused', async () => {
    const { state } = await beginFlow();
    githubReplies({ id: 32, login: 'young', created_at: iso(2 * DAY) });
    const res = await callback(callbackReq(state), cfg());
    expect(res.status).toBe(403);
    expect(hintOf(res)).toBeUndefined();
  });

  it('is set by the test login', async () => {
    const res = await testLogin(
      new Request('http://127.0.0.1:4321/auth/test-login?id=78&login=bot-2'),
      '127.0.0.1',
      localCfg({ testLogin: true }),
    );
    expect(hintOf(res)).toMatch(/^arena_in=1; Path=\/; Max-Age=604800; SameSite=Lax$/);
  });

  it('is cleared on logout', async () => {
    const sid = await signedIn();
    const res = await logout(
      new Request(`${ORIGIN}/auth/logout`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: `__Host-arena_sid=${sid}; arena_in=1` },
      }),
      cfg(),
    );
    expect(res.status).toBe(204);
    expect(hintOf(res)).toMatch(/^arena_in=; Path=\/; Max-Age=0; SameSite=Lax; Secure$/);
  });

  it('is cleared when /api/arena/me answers 401, and left alone on 200', async () => {
    const stale = await me(
      new Request(`${ORIGIN}/api/arena/me`, {
        headers: { cookie: '__Host-arena_sid=gone; arena_in=1' },
      }),
      cfg(),
    );
    expect(stale.status).toBe(401);
    expect(hintOf(stale)).toMatch(/^arena_in=; .*Max-Age=0/);
    const noCookie = await me(new Request(`${ORIGIN}/api/arena/me`), cfg());
    expect(hintOf(noCookie)).toMatch(/Max-Age=0/);

    const sid = await signedIn();
    const ok = await me(
      new Request(`${ORIGIN}/api/arena/me`, { headers: { cookie: `__Host-arena_sid=${sid}` } }),
      cfg(),
    );
    expect(ok.status).toBe(200);
    expect(hintOf(ok)).toBeUndefined();
  });
});
