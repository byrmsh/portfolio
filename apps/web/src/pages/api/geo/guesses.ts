// POST /api/geo/guesses with { token, country }: checks one guess against the
// country Bayram is in now. Replies { data: { round, token, correct } };
// 400 for a malformed body, an unknown country or a repeated guess (no slot
// used), 404 for a token that is not ours or has expired, 409 once the round
// is over, 429 with Retry-After when one client guesses too fast. The answer
// is in the reply only when the round has ended.

import type { APIRoute } from 'astro';
import { answerFor, fail, jsonBody, limited, reply, tokenKey } from '../../../lib/geo/http';
import { applyGuess, isExpired, toPublicRound } from '../../../lib/geo/round';
import { readRound, signRound } from '../../../lib/geo/token';

export const prerender = false;

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const busy = limited('guesses', request, () => clientAddress);
  if (busy) return busy;
  const body = await jsonBody(request);
  if (!body) return fail(400, 'invalid_body');
  const key = tokenKey();
  const now = Date.now();
  const round = readRound(body.token, key);
  if (!round || isExpired(round, now)) return fail(404, 'round_not_found');
  const out = applyGuess(round, body.country, answerFor(request), now);
  if ('error' in out) return fail(out.error === 'finished' ? 409 : 400, out.error);
  return reply(200, {
    data: {
      round: toPublicRound(out.round),
      token: signRound(out.round, key),
      correct: out.correct,
    },
  });
};
