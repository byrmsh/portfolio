// The guess game's server calls (pages/api/geo/*). The token is the round's
// signed state; it is kept for the page's session so leaving and re-entering
// the street resumes the round.

import type { PublicRound } from '../../../lib/geo/round';

const STORE_KEY = 'explorer:round';

export interface Played {
  round: PublicRound;
  token: string;
  correct?: boolean;
}

export class GameError extends Error {
  constructor(
    readonly kind: 'offline' | 'expired' | 'rejected' | 'limited',
    readonly code = '',
  ) {
    super(kind);
  }
}

async function call(path: string, body: unknown): Promise<Played> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body ?? {}),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new GameError('offline');
  }
  const json = (await response.json().catch(() => null)) as {
    data?: Played;
    error?: string;
  } | null;
  if (response.ok && json?.data) {
    save(json.data);
    return json.data;
  }
  if (response.status === 404) throw new GameError('expired');
  if (response.status === 429) throw new GameError('limited');
  if (response.status === 400 || response.status === 409)
    throw new GameError('rejected', json?.error);
  throw new GameError('offline');
}

export const startRound = () => call('/api/geo/rounds', {});

export const guess = (token: string, country: string) =>
  call('/api/geo/guesses', { token, country });

function save(played: Played) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify({ round: played.round, token: played.token }));
  } catch {
    // Storage off: the round lasts as long as the street.
  }
}

/** The round this tab played last, if any. */
export function savedRound(): Played | null {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    const saved = raw ? (JSON.parse(raw) as Played) : null;
    return saved?.token && saved.round ? saved : null;
  } catch {
    return null;
  }
}

export function forgetRound() {
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch {
    // Nothing kept.
  }
}
