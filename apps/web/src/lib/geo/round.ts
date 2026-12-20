// One round of the guess game, as pure functions (plan 3.4, R2.1): the
// visitor has three guesses at the country Bayram is in; a hit wins, the
// third miss loses, and either way the answer is revealed. The state travels
// as a signed token (token.ts), and holds the answer only once the round is
// over, so nothing the browser has before then names it.

import { countryCode } from './countries';

export const MAX_GUESSES = 3;
/** A round older than this is expired (ms). */
export const ROUND_TTL_MS = 2 * 60 * 60 * 1000;

export interface Guess {
  country: string;
  correct: boolean;
}

export type RoundStatus = 'playing' | 'won' | 'lost';

export interface RoundState {
  v: 1;
  id: string;
  /** ms since the epoch. */
  startedAt: number;
  guesses: Guess[];
  status: RoundStatus;
  finishedAt?: number;
  /** Set only when the round is over. */
  answer?: string;
}

/** What the browser is told about a round. */
export interface PublicRound {
  id: string;
  status: RoundStatus;
  maxGuesses: number;
  guesses: Guess[];
  startedAt: string;
  finishedAt?: string;
  elapsedMs?: number;
  answer?: string;
}

export type GuessError = 'invalid' | 'duplicate' | 'finished';

export function newRound(id: string, now: number): RoundState {
  return { v: 1, id, startedAt: now, guesses: [], status: 'playing' };
}

export function isExpired(round: RoundState, now: number): boolean {
  return now - round.startedAt > ROUND_TTL_MS;
}

/**
 * Applies one guess against `answer` (the country now, read per request).
 * Invalid, repeated or late guesses use no slot.
 */
export function applyGuess(
  round: RoundState,
  value: unknown,
  answer: string,
  now: number,
): { round: RoundState; correct: boolean } | { error: GuessError } {
  if (round.status !== 'playing') return { error: 'finished' };
  const country = countryCode(value);
  if (!country) return { error: 'invalid' };
  if (round.guesses.some((g) => g.country === country)) return { error: 'duplicate' };
  const correct = country === answer;
  const guesses = [...round.guesses, { country, correct }];
  const status: RoundStatus = correct ? 'won' : guesses.length >= MAX_GUESSES ? 'lost' : 'playing';
  const next: RoundState = { ...round, guesses, status };
  if (status !== 'playing') {
    next.finishedAt = now;
    next.answer = answer;
  }
  return { round: next, correct };
}

/** The round as the browser may see it: the answer only once it is over. */
export function toPublicRound(round: RoundState): PublicRound {
  const out: PublicRound = {
    id: round.id,
    status: round.status,
    maxGuesses: MAX_GUESSES,
    guesses: round.guesses.map((g) => ({ ...g })),
    startedAt: new Date(round.startedAt).toISOString(),
  };
  if (round.status !== 'playing' && round.finishedAt !== undefined) {
    out.finishedAt = new Date(round.finishedAt).toISOString();
    out.elapsedMs = round.finishedAt - round.startedAt;
    out.answer = round.answer;
  }
  return out;
}

/**
 * The country the game's answer is (R2.1): the `x-owner-country` request
 * header, which a Cloudflare Transform Rule sets on every request (and
 * overwrites any value a client sends), else the `GEO_ANSWER_COUNTRY`
 * setting, else Brazil. Read per request, so a change needs no rebuild.
 */
export function answerCountry(
  header: string | null | undefined,
  setting: string | undefined,
): string {
  return countryCode(header) ?? countryCode(setting) ?? DEFAULT_ANSWER;
}

export const DEFAULT_ANSWER = 'BR';
