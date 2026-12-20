// GitHub App sign-in with PKCE (plan sections 2.2 and 3.12). The user token is used
// once for GET /user and then revoked; nothing from GitHub is stored but the id,
// login and account creation time.

import { createHash } from 'node:crypto';
import { LOGIN_RE } from '@portfolio/arena-core';
import type { GithubSecrets } from './config';
import { randomToken } from './session';

const TIMEOUT_MS = 5000;
const API_HEADERS = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };

export interface Pkce {
  verifier: string;
  challenge: string;
}

export function pkce(): Pkce {
  const verifier = randomToken();
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export const redirectUri = (publicOrigin: string) => `${publicOrigin}/auth/github/callback`;

export function authorizeUrl(
  secrets: GithubSecrets,
  publicOrigin: string,
  state: string,
  challenge: string,
): string {
  const u = new URL('https://github.com/login/oauth/authorize');
  u.searchParams.set('client_id', secrets.clientId);
  u.searchParams.set('redirect_uri', redirectUri(publicOrigin));
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('allow_signup', 'false');
  return u.toString();
}

/** Why a GitHub call failed: a short code safe to show and log (no tokens or secrets). */
export interface FailReason {
  reason?: string;
}

const safeCode = (s: string) => s.replace(/[^a-z0-9_]/gi, '').slice(0, 40) || 'unknown';

export interface GithubUser {
  gid: number;
  login: string;
  /** Account creation, epoch seconds. */
  createdAt: number;
}

/** Exchanges the code for a user token, or null when GitHub refuses. */
export async function exchangeCode(
  secrets: GithubSecrets,
  publicOrigin: string,
  code: string,
  verifier: string,
  why: FailReason = {},
): Promise<string | null> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
      code,
      redirect_uri: redirectUri(publicOrigin),
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    why.reason = `token_http_${res.status}`;
    return null;
  }
  const body = (await res.json().catch(() => null)) as {
    access_token?: unknown;
    error?: unknown;
  } | null;
  if (typeof body?.access_token === 'string' && body.access_token) return body.access_token;
  why.reason = `token_${typeof body?.error === 'string' ? safeCode(body.error) : 'missing'}`;
  return null;
}

/** The signed-in user, or null when the reply is not a usable account. */
export async function fetchUser(token: string, why: FailReason = {}): Promise<GithubUser | null> {
  const res = await fetch('https://api.github.com/user', {
    headers: { ...API_HEADERS, authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    why.reason = `user_http_${res.status}`;
    return null;
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  why.reason = 'user_unusable';
  if (!body) return null;
  const { id, login, created_at: created } = body;
  const createdAt = typeof created === 'string' ? Date.parse(created) / 1000 : NaN;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof login !== 'string' || !LOGIN_RE.test(login)) return null;
  if (!Number.isFinite(createdAt)) return null;
  return { gid: id, login, createdAt: Math.floor(createdAt) };
}

/** Revokes the user token; failures are ignored (the token expires on its own). */
export async function revokeToken(secrets: GithubSecrets, token: string): Promise<void> {
  const basic = Buffer.from(`${secrets.clientId}:${secrets.clientSecret}`).toString('base64');
  await fetch(`https://api.github.com/applications/${encodeURIComponent(secrets.clientId)}/token`, {
    method: 'DELETE',
    headers: {
      ...API_HEADERS,
      authorization: `Basic ${basic}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ access_token: token }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => undefined);
}
