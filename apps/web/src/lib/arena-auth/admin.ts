// POST /api/arena/admin (plan sections 3.12 and 9.4): ban, unban or kick a player by
// GitHub login. Only an admin session from the exact public Origin, with the
// x-arena-admin header, may call it. The arena acts on the keys within 5 s.

import { LOGIN_RE } from '@portfolio/arena-core';
import { arenaConfig, type ArenaConfig } from './config';
import { originOk } from './origin';
import { arenaRedis } from './redis';
import { json, notFound } from './routes';
import { banKey, deleteAllSessions, kickKey, loadSession, loginKey } from './session';

const KICK_TTL_S = 10;
const MAX_BAN_HOURS = 24 * 365;

type Op = 'ban' | 'unban' | 'kick';

export async function admin(request: Request, cfg: ArenaConfig = arenaConfig()): Promise<Response> {
  if (cfg.mode === '0') return notFound();
  if (!originOk(request, cfg.publicOrigin)) return json(403, { error: 'origin' });
  if (request.headers.get('x-arena-admin') !== '1') return json(403, { error: 'header' });
  const redis = arenaRedis(cfg.redisUrl);
  const session = await loadSession(cfg, redis, request);
  if (!session || !cfg.adminIds.has(session.record.gid)) return json(403, { error: 'not_admin' });

  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    return json(400, { error: 'body' });
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object') return json(400, { error: 'body' });
    body = parsed as Record<string, unknown>;
  } catch {
    return json(400, { error: 'body' });
  }
  const op = body.op;
  const login = body.login;
  const hours = body.hours;
  if (op !== 'ban' && op !== 'unban' && op !== 'kick') return json(400, { error: 'op' });
  if (typeof login !== 'string' || !LOGIN_RE.test(login)) return json(400, { error: 'login' });
  if (
    hours !== undefined &&
    (op !== 'ban' || typeof hours !== 'number' || !(hours > 0) || hours > MAX_BAN_HOURS)
  ) {
    return json(400, { error: 'hours' });
  }

  const raw = await redis.get(loginKey(login));
  const gid = raw === null ? NaN : Number(raw);
  if (!Number.isSafeInteger(gid) || gid <= 0) return json(404, { error: 'unknown_login' });
  if (cfg.adminIds.has(gid)) return json(403, { error: 'admin_target' });

  await apply(op, gid, hours as number | undefined, session.record.login, cfg);
  return json(200, { gid });
}

async function apply(op: Op, gid: number, hours: number | undefined, by: string, cfg: ArenaConfig) {
  const redis = arenaRedis(cfg.redisUrl);
  if (op === 'kick') {
    await redis.set(kickKey(gid), '1', 'EX', KICK_TTL_S);
  } else if (op === 'unban') {
    await redis.del(banKey(gid));
  } else {
    const value = JSON.stringify({ reason: 'admin', by, at: Math.floor(Date.now() / 1000) });
    if (hours === undefined) await redis.set(banKey(gid), value);
    else await redis.set(banKey(gid), value, 'EX', Math.ceil(hours * 3600));
    await deleteAllSessions(redis, gid);
  }
}
