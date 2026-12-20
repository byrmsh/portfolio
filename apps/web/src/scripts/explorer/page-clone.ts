// A still copy of the page for the street minimap (scene/town-map.ts): the
// live page's content cloned once when a town is built, at its real layout
// width, to be shown scaled down with a CSS transform. It lives in the same
// document, so it takes the site's styles and the current light or dark
// theme. It must stay a picture:
//
// - nothing in it runs: scripts, frames, media and canvases are dropped,
//   inline handlers stripped, and custom elements (Astro islands, which
//   hydrate on insertion) become plain divs;
// - nothing in it is reachable: the root is inert and aria-hidden;
// - nothing in it collides with the page: ids, form field names and the
//   gravity hooks (data-gravity-*) are removed.

import './page-clone.css';

/** Elements dropped from the copy, with everything inside them. */
const DROP =
  'script, noscript, template, iframe, frame, object, embed, video, audio, canvas, link, meta, dialog, [data-explorer-ui]';

export interface PageClone {
  /** The copy at page size (width x height px), for the caller to place and scale. */
  el: HTMLDivElement;
  width: number;
  height: number;
}

function strip(root: Element) {
  for (const el of root.querySelectorAll(DROP)) el.remove();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const { name } of [...el.attributes]) {
      if (
        name === 'id' ||
        name === 'name' ||
        name === 'autofocus' ||
        name.startsWith('on') ||
        name.startsWith('data-gravity')
      )
        el.removeAttribute(name);
    }
  }
  unwrapCustomElements(root);
}

/**
 * Replaces every custom element under `root` (an Astro island hydrates, and
 * runs its component, as soon as it is connected) with a plain div that
 * keeps its class and its server-rendered children. Deepest first.
 */
export function unwrapCustomElements(root: Element) {
  for (const el of [...root.querySelectorAll('*')].reverse()) {
    if (!el.tagName.includes('-')) continue;
    const div = document.createElement('div');
    div.style.display = 'contents';
    const cls = el.getAttribute('class');
    if (cls) div.className = cls;
    div.append(...el.childNodes);
    el.replaceWith(div);
  }
}

/** Copies what the page shows now (body content, fixed nav included). */
export function clonePage(): PageClone {
  const doc = document.documentElement;
  const width = doc.scrollWidth;
  const height = doc.scrollHeight;
  const el = document.createElement('div');
  el.className = 'page-clone';
  el.setAttribute('aria-hidden', 'true');
  el.inert = true;
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  // The body's own classes carry the text colour and font smoothing.
  const body = document.createElement('div');
  body.className = document.body.className;
  body.classList.add('page-clone__body');
  const holder = document.createElement('div');
  for (const child of document.body.children)
    if (!child.matches(DROP)) holder.append(child.cloneNode(true));
  strip(holder);
  body.append(...holder.childNodes);
  el.append(body);
  return { el, width, height };
}
