// Which links lead to another page of the site, for the street's clickable
// signs (plan R4): a nav gate's street signs and a card's name sign take the
// visitor to that page's town.

/** File types that are not pages (feeds, images, downloads). */
const FILE = /\.(?!html?$)[a-z0-9]{2,5}$/i;

/**
 * The page of this site that `href` (as written in the page, relative or
 * absolute) leads to, as a path with its query ('/projects', '/blog/post'),
 * or null: another site, a mail or phone link, a file, or only a jump within
 * the page at `base`.
 */
export function internalPage(href: string, base: string): string | null {
  const raw = href.trim();
  if (!raw || raw.startsWith('#')) return null;
  let url: URL;
  let from: URL;
  try {
    from = new URL(base);
    url = new URL(raw, from);
  } catch {
    return null;
  }
  if (url.origin !== from.origin || !/^https?:$/.test(url.protocol)) return null;
  if (FILE.test(url.pathname)) return null;
  const path = url.pathname + url.search;
  if (path === from.pathname + from.search) return null;
  return path;
}

/** Two page paths name the same page (a trailing slash aside). */
export function samePage(a: string, b: string): boolean {
  const norm = (p: string) => {
    const [path, query = ''] = p.split('?');
    return `${path.length > 1 ? path.replace(/\/+$/, '') : path}?${query}`;
  };
  return norm(a) === norm(b);
}

/**
 * Session storage key for a street visit that ended on another page than
 * it began on: { path, y }, the page reloaded and the scroll to show it at
 * (scene/session.ts writes it, bootstrap.ts applies it).
 */
export const LAND_KEY = 'explorer:land';
