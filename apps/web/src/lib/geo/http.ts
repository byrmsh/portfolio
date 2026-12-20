// Shared by the guess game's endpoints (pages/api/geo/*): JSON replies in the
// API's envelope ({ data } or { data: null, error }), never cached, and the
// answer and token key read from the request and the environment each time.

import { answerCountry } from './round';
import { roundKey } from './token';

export function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const fail = (status: number, error: string) => reply(status, { data: null, error });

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
