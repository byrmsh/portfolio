// Another page of the site laid out under the street (plan R4), so the town
// can be rebuilt for it without leaving the 3D view. There is no client
// router, and the site may not be framed (frame-ancestors 'none'), so the
// page's HTML is fetched (same origin, within connect-src 'self'), parsed,
// made inert, and put in place of the current page's content in this
// document, behind the street canvas: the layout reader then measures it
// exactly as it would the live page. Its stylesheets are added to the head
// while it is shown.
//
// Nothing in a swapped-in page runs: its scripts are dropped, Astro islands
// become plain markup, frames get no source and media do not play. The page
// the street was opened on keeps its own nodes (listeners, island state),
// set aside and put back when the visitor returns to it. Leaving the street
// on another page reloads that page for real (session.ts), so its scripts
// run then.

import { unwrapCustomElements } from './page-clone';

interface ShownPage {
  /** The page's body content (everything but the explorer's own UI). */
  nodes: Node[];
  bodyClass: string;
  title: string;
  /** Head stylesheets this page needs that the original page has not got; in the head only while shown. */
  styles: Element[];
}

const DROP = 'script, noscript, template';
/** A stylesheet that never loads is given up on after this long (ms). */
const STYLE_TIMEOUT_MS = 4000;
/** A page that has not arrived by then is given up on, and the town stays (ms). */
const FETCH_TIMEOUT_MS = 12000;

const isOwnUi = (node: Node) => node instanceof Element && node.matches('[data-explorer-ui]');

export class PageSwap {
  /** Path (with query) of the page now in the document. */
  current: string;
  readonly original: string;
  private readonly pages = new Map<string, ShownPage>();
  private readonly loading = new Map<string, Promise<ShownPage>>();

  constructor() {
    this.original = location.pathname + location.search;
    this.current = this.original;
  }

  /** Puts page `path` in the document (fetching it the first time); rejects when it cannot be loaded. */
  async show(path: string, signal?: AbortSignal): Promise<void> {
    if (path === this.current) return;
    const page = path === this.original ? this.pages.get(path) : await this.load(path);
    if (!page) throw new Error('page-missing');
    await Promise.all(page.styles.map((s) => attach(s)));
    if (signal?.aborted) throw new Error('aborted');
    this.put(path, page);
  }

  /** Back to the page the street was opened on, at once (its nodes are kept). */
  restoreOriginal() {
    const page = this.pages.get(this.original);
    if (this.current !== this.original && page) this.put(this.original, page);
  }

  private put(path: string, page: ShownPage) {
    const body = document.body;
    const leaving: ShownPage = {
      nodes: [...body.childNodes].filter((n) => !isOwnUi(n)),
      bodyClass: body.className,
      title: document.title,
      styles: this.pages.get(this.current)?.styles ?? [],
    };
    for (const n of leaving.nodes) n.parentNode?.removeChild(n);
    for (const s of leaving.styles) s.remove();
    this.pages.set(this.current, leaving);
    for (const s of page.styles) if (!s.isConnected) document.head.append(s);
    body.prepend(...page.nodes);
    body.className = page.bodyClass;
    document.title = page.title;
    this.current = path;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }

  private load(path: string): Promise<ShownPage> {
    const cached = this.pages.get(path);
    if (cached) return Promise.resolve(cached);
    let pending = this.loading.get(path);
    if (!pending) {
      pending = fetchPage(path).finally(() => this.loading.delete(path));
      this.loading.set(path, pending);
    }
    return pending;
  }
}

async function fetchPage(path: string): Promise<ShownPage> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { Accept: 'text/html' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || !type.includes('text/html')) throw new Error(`page ${response.status}`);
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const body = doc.body;
  for (const el of body.querySelectorAll(DROP)) el.remove();
  for (const el of body.querySelectorAll('*'))
    for (const { name } of [...el.attributes]) if (name.startsWith('on')) el.removeAttribute(name);
  for (const el of body.querySelectorAll('iframe')) el.removeAttribute('src');
  for (const el of body.querySelectorAll<HTMLMediaElement>('video, audio')) {
    el.removeAttribute('autoplay');
    el.preload = 'none';
  }
  unwrapCustomElements(body);
  // Behind the street the page is never used: keep it out of focus and assistive tech.
  for (const el of body.children) (el as HTMLElement).inert = true;

  const have = new Set(
    [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((l) => l.href),
  );
  const haveText = new Set([...document.querySelectorAll('style')].map((s) => s.textContent));
  const styles: Element[] = [];
  for (const el of doc.head.querySelectorAll<HTMLLinkElement | HTMLStyleElement>(
    'link[rel="stylesheet"], style',
  )) {
    if (el instanceof HTMLLinkElement) {
      const href = new URL(el.getAttribute('href') ?? '', location.href).href;
      if (have.has(href)) continue;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      styles.push(link);
    } else if (!haveText.has(el.textContent)) {
      const style = document.createElement('style');
      style.textContent = el.textContent;
      styles.push(style);
    }
  }
  for (const s of styles) s.setAttribute('data-explorer-page-style', '');

  return {
    nodes: [...body.childNodes].map((n) => document.adoptNode(n)),
    bodyClass: body.className,
    title: doc.title,
    styles,
  };
}

/** Adds a stylesheet to the head and resolves once it applies (or failed, or took too long). */
function attach(style: Element): Promise<void> {
  if (style.isConnected) return Promise.resolve();
  if (!(style instanceof HTMLLinkElement)) {
    document.head.append(style);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => resolve();
    style.addEventListener('load', done, { once: true });
    style.addEventListener('error', done, { once: true });
    window.setTimeout(done, STYLE_TIMEOUT_MS);
    document.head.append(style);
  });
}
