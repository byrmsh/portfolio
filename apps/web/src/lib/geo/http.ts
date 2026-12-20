// Shared by the guess game's endpoints (pages/api/geo/*): JSON replies in the
// API's envelope ({ data } or { data: null, error }), never cached, and the
// answer and token key read from the request and the environment each time.

import { clientOf, createLimiter } from './limit';
import { answerCountry } from './round';
import { roundKey } from './token';

export function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const fail = (status: number, error: string) => reply(status, { data: null, error });

// A round is a minute or more of play, a guess a few seconds of looking.
const limits = {
  rounds: createLimiter({ burst: 6, refillSeconds: 20 }),
  guesses: createLimiter({ burst: 12, refillSeconds: 2 }),
};

/**
 * A 429 reply with Retry-After when this client has used up its requests to
 * `endpoint`, else null (and one request is counted).
 */
export function limited(
  endpoint: keyof typeof limits,
  request: Request,
  socketAddress: () => string,
): Response | null {
  const taken = limits[endpoint](clientOf(request, socketAddress));
  if (taken.ok) return null;
  const response = fail(429, 'rate_limited');
  response.headers.set('retry-after', String(taken.retryAfter));
  return response;
}

export const answerFor = (request: Request) =>
  answerCountry(request.headers.get('x-owner-country'), process.env.GEO_ANSWER_COUNTRY);

export const tokenKey = () => roundKey(process.env.GEO_ROUND_SECRET);

/** The request's JSON body, or null when there is none or it is not JSON. */
export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) return null;
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
