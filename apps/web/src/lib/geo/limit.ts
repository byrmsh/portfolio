// A per-client rate limit for the guess game's endpoints: a token bucket per
// client address, kept in this process's memory. That is enough while the
// web server runs as one replica; more replicas would each keep their own.

export interface Limit {
  /** Requests a client can make at once. */
  burst: number;
  /** Seconds for one spent request to come back. */
  refillSeconds: number;
}

export interface Taken {
  ok: boolean;
  /** Whole seconds until the next request would be allowed; 0 when ok. */
  retryAfter: number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/** Past this many tracked clients, full buckets are dropped. */
const MAX_CLIENTS = 10_000;

export function createLimiter({ burst, refillSeconds }: Limit) {
  const buckets = new Map<string, Bucket>();
  const refillMs = refillSeconds * 1000;

  const level = (b: Bucket, now: number) =>
    Math.min(burst, b.tokens + Math.max(0, now - b.at) / refillMs);

  function prune(now: number) {
    for (const [key, b] of buckets) if (level(b, now) >= burst) buckets.delete(key);
  }

  return function take(client: string, now = Date.now()): Taken {
    const b = buckets.get(client);
    const tokens = b ? level(b, now) : burst;
    if (tokens < 1) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil(((1 - tokens) * refillMs) / 1000)) };
    }
    if (!b && buckets.size >= MAX_CLIENTS) prune(now);
    buckets.set(client, { tokens: tokens - 1, at: now });
    return { ok: true, retryAfter: 0 };
  };
}

/**
 * The address a request came from: Cloudflare's cf-connecting-ip when the
 * site sits behind Cloudflare, else the socket's address.
 */
export function clientOf(request: Request, socketAddress: () => string): string {
  const cf = request.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  try {
    return socketAddress() || 'unknown';
  } catch {
    return 'unknown';
  }
}
