// Same-origin rules for the arena routes (plan sections 3.12 and 8.1).

/**
 * A same-origin path for a post-login redirect: `ret` resolved against `publicOrigin`;
 * anything that lands on another origin (`//evil.example`, `/\evil.example`, a
 * `javascript:` URL) becomes `/`.
 */
export function safeReturn(ret: string | null, publicOrigin: string): string {
  let u: URL;
  try {
    u = new URL(ret ?? '/', publicOrigin);
  } catch {
    return '/';
  }
  if (u.origin !== new URL(publicOrigin).origin) return '/';
  return u.pathname + u.search;
}

/** True when the request's Origin header is exactly `publicOrigin`; a missing Origin fails. */
export function originOk(request: Request, publicOrigin: string): boolean {
  return request.headers.get('origin') === publicOrigin;
}

/** True when the request was made to a loopback host name (for the test login). */
export function isLoopback(url: URL): boolean {
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]';
}
