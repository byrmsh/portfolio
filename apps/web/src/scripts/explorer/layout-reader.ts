// Reads the live page (the fixed nav, <main> and its footer) into BoxNode
// trees and hands them to block selection (lib/explorer/blocks.ts); the only
// place planning touches the DOM. Rects are in document px, except the fixed
// nav's, which are viewport px (its place at scroll 0). Other fixed elements
// are overlays and are skipped; sticky ones are measured where they sit in
// the flow. Each selected block then gets the features its archetype is
// chosen from (lib/explorer/archetype.ts). `elements[id]` maps nodes back to
// elements for the exit scroll.

import { selectBlocks, type PageRoots } from '../../lib/explorer/blocks';
import { internalPage } from '../../lib/explorer/pages';
import type { BlockFeatures, BlockSpec, BoxNode } from '../../lib/explorer/types';

const SKIP =
  '[data-explorer-skip], [data-explorer-ui], script, style, template, noscript, link, meta';
const LEAF = new Set(['svg', 'canvas', 'img', 'picture', 'video', 'iframe', 'pre']);
/** Past this many nodes, elements are still read but not descended into. */
const MAX_NODES = 4000;

export interface PageReading {
  blocks: BlockSpec[];
  elements: Element[];
}

function parseAlpha(color: string): number {
  if (!color || color === 'transparent') return 0;
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (!m) return 1;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  return parts.length >= 4 ? Number.parseFloat(parts[3]) : 1;
}

function ownText(el: Element): number {
  let n = 0;
  for (const child of el.childNodes)
    if (child.nodeType === Node.TEXT_NODE) n += child.textContent?.trim().length ?? 0;
  return n;
}

const squash = (text: string | null | undefined) => text?.replace(/\s+/g, ' ').trim() ?? '';
const clip = (text: string, max: number) => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${space > max / 2 ? cut.slice(0, space) : cut}…`;
};

/**
 * A short name for a block: its heading, its aria-label, or else the most
 * prominent of its first few text runs (largest type, bold breaking ties),
 * so a card without heading tags is named by its title, not its date line.
 */
function labelOf(el: Element): string | undefined {
  const heading = el.matches('h1, h2, h3, h4') ? el : el.querySelector('h1, h2, h3, h4');
  const text = squash(heading?.textContent);
  if (text) return clip(text, 60);
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return clip(aria, 60);
  let best: { text: string; score: number } | null = null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
  for (
    let node = walker.currentNode as Element | null, seen = 0;
    node && seen < 12;
    node = walker.nextNode() as Element | null
  ) {
    if (ownText(node) < 3) continue;
    seen += 1;
    const style = getComputedStyle(node);
    const score = parseFloat(style.fontSize) * (parseInt(style.fontWeight, 10) >= 600 ? 1.1 : 1);
    if (!best || score > best.score) best = { text: squash(node.textContent), score };
  }
  return best?.text ? clip(best.text, 60) : undefined;
}

const MAX_TEXTS = 8;

/** The archetype a component declares: on the element, an ancestor, or a descendant that fills most of it. */
function declaredKind(el: Element): string | undefined {
  const own = el.closest('[data-explorer-kind]');
  if (own) return own.getAttribute('data-explorer-kind') ?? undefined;
  const inner = el.querySelector('[data-explorer-kind]');
  if (!inner) return undefined;
  const a = el.getBoundingClientRect();
  const b = inner.getBoundingClientRect();
  return b.width * b.height > 0.5 * a.width * a.height
    ? (inner.getAttribute('data-explorer-kind') ?? undefined)
    : undefined;
}

/** What a block's element contains, for choosing its building. */
function featuresOf(el: Element): BlockFeatures {
  const texts = (selector: string) =>
    [...el.querySelectorAll(selector)]
      .map((node) => clip(squash(node.textContent), 40))
      .filter(Boolean);
  const heading = el.matches('h1, h2, h3, h4') ? el : el.querySelector('h1, h2, h3, h4');
  const hintNodes = [el, ...el.querySelectorAll(':scope > *, :scope > * > *')].slice(0, 12);
  const hints = hintNodes
    .flatMap((node) => [
      node.id,
      typeof node.className === 'string' ? node.className : '',
      ...Object.keys((node as HTMLElement).dataset ?? {}),
    ])
    .join(' ')
    .toLowerCase();
  const graphics = [...el.querySelectorAll('canvas, svg')].filter((g) => {
    const r = g.getBoundingClientRect();
    return r.width >= 120 && r.height >= 80;
  }).length;
  // Links, with where each goes when it is a page of this site; a card links
  // as a whole when it sits in a link or its heading is one.
  const page = (a: Element | null | undefined) =>
    (a && internalPage(a.getAttribute('href') ?? '', location.href)) || '';
  // A card-sized link is named by its title (a heading, or its first bold
  // line), not by its date and summary too.
  const title = (a: Element) =>
    a.querySelector('h1, h2, h3, h4') ??
    [...a.children].find(
      (c) => Number(getComputedStyle(c).fontWeight) >= 600 && squash(c.textContent),
    ) ??
    a;
  const anchors = [...el.querySelectorAll('a')]
    .map((a) => ({ text: clip(squash(title(a).textContent), 40), href: page(a) }))
    .filter((a) => a.text);
  const href =
    page(el.closest('a[href]')) ||
    page(heading?.closest('a[href]')) ||
    page(heading?.querySelector('a[href]'));
  return {
    href: href || undefined,
    hrefs: anchors.map((a) => a.href).slice(0, MAX_TEXTS),
    tag: el.tagName.toLowerCase(),
    declared: declaredKind(el),
    role: el.getAttribute('role') ?? undefined,
    hints,
    headingLevel: heading ? Number(heading.tagName[1]) : 0,
    h2s: texts('h2').slice(0, MAX_TEXTS),
    links: anchors.map((a) => a.text).slice(0, MAX_TEXTS),
    linkCount: el.querySelectorAll('a').length,
    listItems: el.querySelectorAll('li').length,
    images: el.querySelectorAll('img, picture').length,
    code: el.querySelectorAll('pre').length,
    fields: el.querySelectorAll('input:not([type=hidden]), textarea, select').length,
    graphics,
    textLength: squash(el.textContent).length,
  };
}

/** Runs `read` with a sticky element unstuck, so it and its subtree are measured where the flow puts them. */
function unstuck<T>(el: HTMLElement, read: () => T): T {
  const previous = el.style.getPropertyValue('position');
  const priority = el.style.getPropertyPriority('position');
  el.style.setProperty('position', 'relative', 'important');
  try {
    return read();
  } finally {
    el.style.setProperty('position', previous, priority);
  }
}

class Reader {
  elements: Element[] = [];
  private pageBg: string;

  constructor() {
    this.pageBg = getComputedStyle(document.documentElement).backgroundColor;
  }

  read(el: Element, fixed = false): BoxNode | null {
    if (el.matches(SKIP)) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)
      return null;
    if (!fixed && style.position === 'fixed') return null;
    if (style.position === 'sticky' && el instanceof HTMLElement)
      return unstuck(el, () => this.readBox(el, style, fixed));
    return this.readBox(el, style, fixed);
  }

  private readBox(el: Element, style: CSSStyleDeclaration, fixed: boolean): BoxNode | null {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;

    const bg = style.backgroundColor;
    const hasBg = parseAlpha(bg) > 0.04 && bg !== this.pageBg;
    const sides = ['Top', 'Right', 'Bottom', 'Left'] as const;
    const hasBorder = sides.some(
      (s) =>
        Number.parseFloat(style.getPropertyValue(`border-${s.toLowerCase()}-width`)) >= 1 &&
        parseAlpha(style.getPropertyValue(`border-${s.toLowerCase()}-color`)) > 0.1,
    );
    const id = this.elements.length;
    this.elements.push(el);
    const node: BoxNode = {
      id,
      tag: el.tagName.toLowerCase(),
      rect: {
        x: r.left + (fixed ? 0 : window.scrollX),
        y: r.top + (fixed ? 0 : window.scrollY),
        w: r.width,
        h: r.height,
      },
      hasBox: hasBg || hasBorder || style.boxShadow !== 'none',
      textLength: ownText(el),
      bg: parseAlpha(bg) > 0.04 ? bg : undefined,
      children: [],
    };
    // Labels are only needed for the few nodes that become blocks; read them lazily.
    let label: string | undefined | null = null;
    Object.defineProperty(node, 'label', {
      enumerable: true,
      get: () => (label === null ? (label = labelOf(el)) : label),
      set: (value: string | undefined) => {
        label = value;
      },
    });
    if (!LEAF.has(node.tag) && this.elements.length < MAX_NODES) {
      for (const child of el.children) {
        const c = this.read(child, fixed);
        if (c) node.children.push(c);
      }
    }
    return node;
  }
}

/** Reads the current page into building blocks. Takes a few ms on long posts. */
export function readPage(): PageReading | null {
  const main = document.querySelector('main');
  if (!main) return null;
  const footerEl = main.querySelector('footer');
  const navEl = document.querySelector('body > nav, nav.fixed');
  const reader = new Reader();

  const nav = navEl ? reader.read(navEl, true) : null;
  const footer = footerEl ? reader.read(footerEl) : null;
  // The footer is read on its own, so hide it from the main walk.
  footerEl?.setAttribute('data-explorer-skip', '');
  const mainNode = reader.read(main);
  footerEl?.removeAttribute('data-explorer-skip');
  if (!mainNode) return null;

  const roots: PageRoots = { main: mainNode, nav, footer };
  if (footer) footer.label ||= 'Footer';
  const blocks = selectBlocks(roots).map((block) => ({
    ...block,
    features: featuresOf(reader.elements[block.nodeId]),
  }));
  return { blocks, elements: reader.elements };
}
