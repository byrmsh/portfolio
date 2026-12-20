// Country flags for the guess game: flag-icons' 4:3 SVGs, emitted by the
// build as the site's own hashed assets and never inlined (so the game chunk
// holds only the URL table), which loads them under the CSP's img-src 'self'.
// A flag is fetched when it is shown.

const urls = import.meta.glob<string>('/node_modules/flag-icons/flags/4x3/*.svg', {
  query: '?no-inline',
  import: 'default',
  eager: true,
});

const byCode = new Map(
  Object.entries(urls).map(([path, url]) => [
    path.slice(path.lastIndexOf('/') + 1, -4).toUpperCase(),
    url,
  ]),
);

/** The flag for an alpha-2 code, or null (the caller shows the code instead). */
export function flagUrl(code: string): string | null {
  return byCode.get(code.toUpperCase()) ?? null;
}

/** A flag image (decorative: the country's name is given next to it or in its label). */
export function flagImage(code: string, className: string): HTMLElement {
  const url = flagUrl(code);
  if (!url) {
    const span = document.createElement('span');
    span.className = `${className} is-missing`;
    span.textContent = code;
    return span;
  }
  const img = document.createElement('img');
  img.className = className;
  img.src = url;
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  return img;
}
