// The arena's HTTP handlers on the web (plan section 3.12). The Astro endpoints under
// pages/auth and pages/api/arena are one-line wrappers around these, so tests call
// them with a plain Request. Every reply is `cache-control: no-store`.

import { LOGIN_RE, MATCH, PROTOCOL_MINOR } from '@portfolio/arena-core';
import { arenaConfig, githubSecrets, type ArenaConfig } from './config';
import {
  authorizeUrl,
  exchangeCode,
  fetchUser,
  pkce,
  revokeToken,
  type FailReason,
} from './github';
import { isLoopback, originOk, safeReturn } from './origin';
import { arenaRedis } from './redis';
import {
  banKey,
  cookie,
  createSession,
  hintCookie,
  deleteSession,
  loadSession,
  oauthKey,
  oldEnough,
  randomToken,
  readCookie,
} from './session';

const OAUTH_TTL_S = 600;
const LOAD_STALE_MS = 15_000;
const PREVIEW_MAX_AGE_S = 30 * 24 * 3600;

const NO_STORE = { 'cache-control': 'no-store' };

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...NO_STORE, ...headers },
  });
}

export const empty = (status: number) => new Response(null, { status, headers: NO_STORE });
export const notFound = () => empty(404);

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** A small HTML page for a sign-in that cannot finish. */
export function page(
  status: number,
  title: string,
  text: string,
  cookies: string[] = [],
): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p><p><a href="/">Back to bayram.sh</a></p></body></html>`;
  const res = new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE },
  });
  for (const c of cookies) res.headers.append('set-cookie', c);
  return res;
}

export function redirect(location: string, cookies: string[] = []): Response {
  const res = new Response(null, { status: 302, headers: { location, ...NO_STORE } });
  for (const c of cookies) res.headers.append('set-cookie', c);
  return res;
}

const nowS = () => Math.floor(Date.now() / 1000);

// GET /auth/github/start?return=<path>
export async function start(request: Request, cfg: ArenaConfig = arenaConfig()): Promise<Response> {
  const secrets = githubSecrets(cfg);
  if (cfg.mode === '0' || !secrets) return notFound();
  const url = new URL(request.url);
  const state = randomToken();
  const { verifier, challenge } = pkce();
  const ret = safeReturn(url.searchParams.get('return'), cfg.publicOrigin);
  await arenaRedis(cfg.redisUrl).set(
    oauthKey(state),
    JSON.stringify({ verifier, return: ret }),
    'EX',
    OAUTH_TTL_S,
  );
  return redirect(authorizeUrl(secrets, cfg.publicOrigin, state, challenge), [
    cookie(cfg, cfg.oauthCookie, state, OAUTH_TTL_S),
  ]);
}

/** A short, secret-free code for a thrown fetch error, such as TimeoutError or ENOTFOUND. */
function errCode(err: unknown): string {
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  const raw = typeof cause === 'string' ? cause : err instanceof Error ? err.name : 'error';
  return raw.replace(/[^a-z0-9_]/gi, '').slice(0, 40) || 'error';
}

// GET /auth/github/callback?code&state
export async function callback(
  request: Request,
  cfg: ArenaConfig = arenaConfig(),
): Promise<Response> {
  const secrets = githubSecrets(cfg);
  if (cfg.mode === '0' || !secrets) return notFound();
  const clearOauth = cookie(cfg, cfg.oauthCookie, '', 0);
  const bad = () =>
    page(
      400,
      'Sign-in expired',
      'This sign-in link is no longer valid. Go back and start the sign-in again.',
      [clearOauth],
    );
  const url = new URL(request.url);
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!state || !code || readCookie(request, cfg.oauthCookie) !== state) return bad();
  const redis = arenaRedis(cfg.redisUrl);
  const stored = await redis.getdel(oauthKey(state));
  let flow: { verifier: string; return: string } | null = null;
  try {
    const parsed = stored ? (JSON.parse(stored) as Record<string, unknown>) : null;
    if (parsed && typeof parsed.verifier === 'string' && typeof parsed.return === 'string') {
      flow = { verifier: parsed.verifier, return: parsed.return };
    }
  } catch {
    flow = null;
  }
  if (!flow) return bad();

  const why: FailReason = {};
  const failed = () => {
    const reason = why.reason ?? 'unknown';
    console.warn(`arena sign-in failed: ${reason}`);
    return page(
      // Not 502: Cloudflare replaces an origin 502 with its own "Bad gateway" page.
      400,
      'Sign-in failed',
      `GitHub did not complete the sign-in. Please try again in a moment. (${reason})`,
      [clearOauth],
    );
  };
  let token: string | null;
  try {
    token = await exchangeCode(secrets, cfg.publicOrigin, code, flow.verifier, why);
  } catch (err) {
    why.reason = `token_${errCode(err)}`;
    return failed();
  }
  if (!token) return failed();
  let user;
  try {
    user = await fetchUser(token, why);
  } catch (err) {
    why.reason = `user_${errCode(err)}`;
    user = null;
  } finally {
    await revokeToken(secrets, token);
  }
  if (!user) return failed();

  const now = nowS();
  if (!oldEnough(cfg, user.createdAt, now)) {
    return page(
      403,
      'Account too new',
      `The arena accepts GitHub accounts that are at least ${cfg.minAccountAgeDays} days old.`,
      [clearOauth],
    );
  }
  if ((await redis.get(banKey(user.gid))) !== null) {
    return page(403, 'Sign-in refused', 'This account cannot join the arena.', [clearOauth]);
  }
  const session = await createSession(cfg, redis, user, now);
  return redirect(safeReturn(flow.return, cfg.publicOrigin), [
    session,
    hintCookie(cfg, true),
    clearOauth,
  ]);
}

// POST /auth/logout
export async function logout(
  request: Request,
  cfg: ArenaConfig = arenaConfig(),
): Promise<Response> {
  if (cfg.mode === '0') return notFound();
  if (!originOk(request, cfg.publicOrigin)) return empty(403);
  const redis = arenaRedis(cfg.redisUrl);
  const session = await loadSession(cfg, redis, request);
  if (session) await deleteSession(redis, session);
  const res = empty(204);
  res.headers.append('set-cookie', cookie(cfg, cfg.sessionCookie, '', 0));
  res.headers.append('set-cookie', hintCookie(cfg, false));
  return res;
}

// GET /api/arena/me
export async function me(request: Request, cfg: ArenaConfig = arenaConfig()): Promise<Response> {
  if (cfg.mode === '0') return notFound();
  const session = await loadSession(cfg, arenaRedis(cfg.redisUrl), request);
  if (!session) {
    // A stale hint (expired or deleted session) fixes itself here.
    const res = json(401, { error: 'signed_out' });
    res.headers.append('set-cookie', hintCookie(cfg, false));
    return res;
  }
  const { login, avatar, gid } = session.record;
  return json(200, { login, avatar, admin: cfg.adminIds.has(gid) });
}

export interface ArenaStatus {
  online: boolean;
  players: number;
  max: number;
  minor: number;
  mapHash: number;
  auth: boolean;
}

// GET /api/arena/status: answers in every mode and reveals only these fields.
export async function status(
  _request: Request,
  cfg: ArenaConfig = arenaConfig(),
): Promise<Response> {
  const out: ArenaStatus = {
    online: false,
    players: 0,
    max: MATCH.maxPlayers,
    minor: PROTOCOL_MINOR,
    mapHash: 0,
    auth: githubSecrets(cfg) !== null,
  };
  try {
    const raw = await arenaRedis(cfg.redisUrl).get('arena:load');
    const load = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    const int = (v: unknown) =>
      typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
    if (load) {
      // `at` may be epoch seconds or milliseconds.
      const at = typeof load.at === 'number' ? (load.at < 1e11 ? load.at * 1000 : load.at) : NaN;
      const players = int(load.players);
      const max = int(load.max);
      const minor = int(load.minor);
      const mapHash = int(load.mapHash);
      if (players !== null && max !== null && minor !== null && mapHash !== null) {
        Object.assign(out, { players, max, minor, mapHash });
        out.online = Date.now() - at <= LOAD_STALE_MS;
      }
    }
  } catch {
    // Dragonfly unreachable or a malformed heartbeat: report offline.
  }
  return json(200, out);
}

// GET /api/arena/preview?on=1: in admin mode, reveals the crowbar for this browser.
export function preview(request: Request, cfg: ArenaConfig = arenaConfig()): Response {
  if (cfg.mode !== 'admin') return notFound();
  if (new URL(request.url).searchParams.get('on') !== '1') return empty(400);
  const res = empty(204);
  res.headers.append('set-cookie', cookie(cfg, 'arena_preview', '1', PREVIEW_MAX_AGE_S, false));
  return res;
}

// GET /auth/test-login?id=<n>&login=<name>&return=<path>: local runs only.
export async function testLogin(
  request: Request,
  clientAddress: string,
  cfg: ArenaConfig = arenaConfig(),
): Promise<Response> {
  const url = new URL(request.url);
  const loopbackPeer = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(clientAddress);
  if (!cfg.testLogin || !isLoopback(url) || !loopbackPeer) return notFound();
  const gid = Number(url.searchParams.get('id'));
  const login = url.searchParams.get('login') ?? '';
  if (!Number.isSafeInteger(gid) || gid <= 0 || !LOGIN_RE.test(login)) return empty(400);
  const now = nowS();
  const ageDays = Number(url.searchParams.get('age') ?? '365');
  const createdAt = now - (Number.isFinite(ageDays) ? ageDays : 365) * 86_400;
  const session = await createSession(
    cfg,
    arenaRedis(cfg.redisUrl),
    { gid, login, createdAt },
    now,
  );
  return redirect(safeReturn(url.searchParams.get('return'), cfg.publicOrigin), [
    session,
    hintCookie(cfg, true),
  ]);
}
