// POST /api/geo/rounds: starts a round of the guess game. Replies
// { data: { round, token } }; the token goes back with each guess. 429 with
// Retry-After when one client starts too many.

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { limited, reply, tokenKey } from '../../../lib/geo/http';
import { newRound, toPublicRound } from '../../../lib/geo/round';
import { signRound } from '../../../lib/geo/token';

export const prerender = false;

export const POST: APIRoute = ({ request, clientAddress }) => {
  const busy = limited('rounds', request, () => clientAddress);
  if (busy) return busy;
  const round = newRound(randomUUID(), Date.now());
  return reply(201, { data: { round: toPublicRound(round), token: signRound(round, tokenKey()) } });
};
