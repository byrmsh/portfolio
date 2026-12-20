// POST /api/geo/rounds: starts a round of the guess game. Replies
// { data: { round, token } }; the token goes back with each guess.

import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { reply, tokenKey } from '../../../lib/geo/http';
import { newRound, toPublicRound } from '../../../lib/geo/round';
import { signRound } from '../../../lib/geo/token';

export const prerender = false;

export const POST: APIRoute = () => {
  const round = newRound(randomUUID(), Date.now());
  return reply(201, { data: { round: toPublicRound(round), token: signRound(round, tokenKey()) } });
};
