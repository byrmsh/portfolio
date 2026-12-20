// The arena's client telemetry endpoint (lib/arena/telemetry.ts has the record shapes).
//
// POST /api/arena/telemetry: a signed-in player's page sends a batch of records.
// Same Origin only, a body of at most BODY_MAX bytes, RATE_PER_MIN batches a minute
// per session. Each record is checked against RECORD_FIELDS (unknown fields are
// dropped, strings are cut), stamped with the session's GitHub login and id (never
// the client's), written to stdout as one JSON line tagged `arena_telemetry`, and
// pushed onto `arena:telemetry:<gid>`, a list of the last LIST_MAX lines kept LIST_TTL_S.
//
// GET /api/arena/telemetry?login=<login>: an admin session reads that list, newest first.

import { LOGIN_RE } from '@portfolio/arena-core';
import {
  BODY_MAX,
  RECORD_FIELDS,
  RECORDS_MAX,
  TELEMETRY_V,
  type RecordKind,
} from '../arena/telemetry';
import { arenaConfig, type ArenaConfig } from './config';
import { originOk } from './origin';
import { arenaRedis } from './redis';
import { json, notFound } from './routes';
import { loadSession, loginKey } from './session';

export const RATE_PER_MIN = 12;
export const LIST_MAX = 200;
export const LIST_TTL_S = 7 * 86_400;
export const TELEMETRY_TAG = 'arena_telemetry';

export const telemetryKey = (gid: number) => `arena:telemetry:${gid}`;
export const telemetryRateKey = (sessionHash: string) => `arena:telemetry:rate:${sessionHash}`;

/** The body as text, or null past `max` bytes (by Content-Length or as it streams). */
async function readLimited(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

type Clean = Record<string, string | number | boolean>;

/** The record with only its kind's known fields, or null when its kind, `at` or a field's type is wrong. */
export function cleanRecord(raw: unknown): Clean | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const t = r.t;
  if (typeof t !== 'string' || !Object.hasOwn(RECORD_FIELDS, t)) return null;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.at < 0) return null;
  const out: Clean = { t, at: Math.round(r.at) };
  const fields = RECORD_FIELDS[t as RecordKind] as Record<string, string>;
  for (const [name, kind] of Object.entries(fields)) {
    const v = r[name];
    if (v === undefined || v === null) continue;
    if (kind === 'n') {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      out[name] = v;
    } else if (kind === 'b') {
      if (typeof v !== 'boolean') return null;
      out[name] = v;
    } else {
      if (typeof v !== 'string') return null;
      out[name] = v.slice(0, Number(kind.slice(1)));
    }
  }
  return out;
}

const CS_RE = /^[a-z0-9]{1,16}$/;

// POST /api/arena/telemetry
export async function telemetryPost(
  request: Request,
  cfg: ArenaConfig = arenaConfig(),
): Promise<Response> {
  if (cfg.mode === '0') return notFound();
  if (!originOk(request, cfg.publicOrigin)) return json(403, { error: 'origin' });
  const redis = arenaRedis(cfg.redisUrl);
  const session = await loadSession(cfg, redis, request);
  if (!session) return json(401, { error: 'signed_out' });

  const rateKey = telemetryRateKey(session.hash);
  const n = await redis.incr(rateKey);
  if (n === 1) await redis.expire(rateKey, 60);
  if (n > RATE_PER_MIN) return json(429, { error: 'rate' });

  if (!(request.headers.get('content-type') ?? '').includes('application/json'))
    return json(400, { error: 'body' });
  const text = await readLimited(request, BODY_MAX);
  if (text === null) return json(413, { error: 'too_large' });
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return json(400, { error: 'body' });
    body = parsed as Record<string, unknown>;
  } catch {
    return json(400, { error: 'body' });
  }
  if (body.v !== TELEMETRY_V) return json(400, { error: 'version' });
  if (typeof body.cs !== 'string' || !CS_RE.test(body.cs)) return json(400, { error: 'cs' });
  const recs = body.recs;
  if (!Array.isArray(recs) || recs.length === 0 || recs.length > RECORDS_MAX)
    return json(400, { error: 'recs' });
  const clean: Clean[] = [];
  for (const r of recs) {
    const c = cleanRecord(r);
    if (!c) return json(400, { error: 'record' });
    clean.push(c);
  }

  const { gid, login } = session.record;
  const ts = new Date().toISOString();
  const lines = clean.map((rec) =>
    JSON.stringify({ tag: TELEMETRY_TAG, ts, gid, login, cs: body.cs, ...rec }),
  );
  for (const line of lines) console.log(line);
  const key = telemetryKey(gid);
  await redis
    .multi()
    .lpush(key, ...lines)
    .ltrim(key, 0, LIST_MAX - 1)
    .expire(key, LIST_TTL_S)
    .exec();
  return json(202, { ok: clean.length });
}

// GET /api/arena/telemetry?login=<github login>
export async function telemetryGet(
  request: Request,
  cfg: ArenaConfig = arenaConfig(),
): Promise<Response> {
  if (cfg.mode === '0') return notFound();
  const redis = arenaRedis(cfg.redisUrl);
  const session = await loadSession(cfg, redis, request);
  if (!session || !cfg.adminIds.has(session.record.gid)) return json(403, { error: 'not_admin' });
  const login = new URL(request.url).searchParams.get('login') ?? '';
  if (!LOGIN_RE.test(login)) return json(400, { error: 'login' });
  const raw = await redis.get(loginKey(login));
  const gid = raw === null ? NaN : Number(raw);
  if (!Number.isSafeInteger(gid) || gid <= 0) return json(404, { error: 'unknown_login' });
  const records = (await redis.lrange(telemetryKey(gid), 0, LIST_MAX - 1)).flatMap((line) => {
    try {
      return [JSON.parse(line) as unknown];
    } catch {
      return [];
    }
  });
  return json(200, { login, gid, count: records.length, records });
}
