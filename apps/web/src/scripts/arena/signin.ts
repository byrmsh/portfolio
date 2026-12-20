// Who is signed in (GET /api/arena/me) and the way out to GitHub and back:
// sign-in leaves the page, so arena:resume in sessionStorage tells the
// bootstrap to offer "Enter the arena" when the visitor returns.

export const RESUME_KEY = 'arena:resume';

export interface Me {
  login: string;
  avatar: string;
  admin: boolean;
}

/** The signed-in player, or null when signed out (401). Throws when the web cannot answer. */
export async function fetchMe(signal: AbortSignal): Promise<Me | null> {
  const res = await fetch('/api/arena/me', {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error('offline');
  const j = (await res.json()) as Partial<Me>;
  return { login: String(j.login ?? ''), avatar: String(j.avatar ?? ''), admin: j.admin === true };
}

/** Leaves for GitHub; the callback returns to this page. */
export function startSignIn(returnPath = location.pathname + location.search): void {
  try {
    sessionStorage.setItem(RESUME_KEY, '1');
  } catch {
    // without storage the visitor lands back on the page and drops the figure again
  }
  location.assign(`/auth/github/start?return=${encodeURIComponent(returnPath)}`);
}

/** Reads and clears the resume flag. */
export function takeResume(): boolean {
  try {
    const v = sessionStorage.getItem(RESUME_KEY) === '1';
    sessionStorage.removeItem(RESUME_KEY);
    return v;
  } catch {
    return false;
  }
}
