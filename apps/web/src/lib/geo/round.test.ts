import { describe, expect, it } from 'vitest';
import { codeOfFeature, countryCode, GUESSABLE } from './countries';
import {
  answerCountry,
  applyGuess,
  isExpired,
  MAX_GUESSES,
  newRound,
  ROUND_TTL_MS,
  toPublicRound,
  type RoundState,
} from './round';
import { readRound, roundKey, signRound } from './token';

const T0 = Date.UTC(2026, 11, 20, 12);

function play(answer: string, ...codes: string[]): RoundState {
  let round = newRound('r1', T0);
  codes.forEach((code, i) => {
    const out = applyGuess(round, code, answer, T0 + (i + 1) * 1000);
    if ('error' in out) throw new Error(out.error);
    round = out.round;
  });
  return round;
}

describe('countries', () => {
  it('maps atlas features to alpha-2 codes', () => {
    expect(codeOfFeature('076', 'Brazil')).toBe('BR');
    expect(codeOfFeature(76, 'Brazil')).toBe('BR');
    expect(codeOfFeature(undefined, 'Kosovo')).toBe('XK');
    expect(codeOfFeature(undefined, 'Siachen Glacier')).toBeNull();
    expect(GUESSABLE.has('XK')).toBe(true);
  });

  it('reads codes in any case and rejects the rest', () => {
    expect(countryCode(' tr ')).toBe('TR');
    expect(countryCode('ZZ')).toBeNull();
    expect(countryCode('BRA')).toBeNull();
    expect(countryCode(42)).toBeNull();
  });
});

describe('answerCountry', () => {
  it('prefers the Cloudflare header, then the setting, then Brazil', () => {
    expect(answerCountry('de', 'TR')).toBe('DE');
    expect(answerCountry(null, 'tr')).toBe('TR');
    expect(answerCountry(undefined, undefined)).toBe('BR');
    expect(answerCountry('', '')).toBe('BR');
  });

  it('skips a header or setting that is not a country on the map', () => {
    expect(answerCountry('XX', 'TR')).toBe('TR');
    expect(answerCountry('T1', 'nope')).toBe('BR');
  });
});

describe('applyGuess', () => {
  it('wins on a hit at guess 1, 2 or 3', () => {
    expect(play('BR', 'BR').status).toBe('won');
    expect(play('BR', 'AR', 'BR').status).toBe('won');
    const third = play('BR', 'AR', 'CL', 'BR');
    expect(third.status).toBe('won');
    expect(third.guesses.map((g) => g.correct)).toEqual([false, false, true]);
  });

  it('loses on the third miss and records the answer then', () => {
    const round = play('BR', 'AR', 'CL', 'PE');
    expect(round.status).toBe('lost');
    expect(round.guesses).toHaveLength(MAX_GUESSES);
    expect(round.answer).toBe('BR');
    expect(round.finishedAt).toBe(T0 + 3000);
  });

  it('uses no slot for an invalid or repeated guess', () => {
    const round = play('BR', 'AR');
    expect(applyGuess(round, 'ar', 'BR', T0)).toEqual({ error: 'duplicate' });
    expect(applyGuess(round, 'ZZ', 'BR', T0)).toEqual({ error: 'invalid' });
    expect(applyGuess(round, undefined, 'BR', T0)).toEqual({ error: 'invalid' });
    expect(round.guesses).toHaveLength(1);
  });

  it('rejects guesses on a finished round', () => {
    expect(applyGuess(play('BR', 'BR'), 'AR', 'BR', T0)).toEqual({ error: 'finished' });
    expect(applyGuess(play('BR', 'AR', 'CL', 'PE'), 'BR', 'BR', T0)).toEqual({ error: 'finished' });
  });
});

describe('toPublicRound', () => {
  it('keeps the answer out while the round is on', () => {
    const round = play('BR', 'AR');
    const shown = toPublicRound({ ...round, answer: 'BR' });
    expect(shown.answer).toBeUndefined();
    expect(JSON.stringify(shown)).not.toContain('BR');
    expect(shown.elapsedMs).toBeUndefined();
  });

  it('reveals the answer and the time taken once it is over', () => {
    const shown = toPublicRound(play('BR', 'AR', 'BR'));
    expect(shown).toMatchObject({ status: 'won', answer: 'BR', elapsedMs: 2000, maxGuesses: 3 });
  });
});

describe('round tokens', () => {
  const key = roundKey('test-secret');

  it('round-trips a signed round', () => {
    const round = play('BR', 'AR');
    expect(readRound(signRound(round, key), key)).toEqual(round);
  });

  it('rejects a token that was changed or signed with another key', () => {
    const token = signRound(play('BR', 'AR'), key);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...play('BR'), guesses: [] }), 'utf8').toString(
      'base64url',
    );
    expect(readRound(`${forged}.${sig}`, key)).toBeNull();
    expect(readRound(token, roundKey('other'))).toBeNull();
    expect(readRound(`${body}`, key)).toBeNull();
    expect(readRound(42, key)).toBeNull();
  });

  it('never carries the answer while the round is on', () => {
    const token = signRound(play('BR', 'AR'), key);
    const body = Buffer.from(token.split('.')[0], 'base64url').toString('utf8');
    expect(body).not.toContain('"BR"');
  });

  it('expires rounds after two hours', () => {
    const round = newRound('r', T0);
    expect(isExpired(round, T0 + ROUND_TTL_MS - 1)).toBe(false);
    expect(isExpired(round, T0 + ROUND_TTL_MS + 1)).toBe(true);
  });
});
