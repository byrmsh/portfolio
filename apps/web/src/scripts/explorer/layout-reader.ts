// Reads the live page into BoxNode trees (lib/explorer/types.ts), the only
// place the planning step touches the DOM. Rects are in document px; the
// fixed nav is read at scroll 0. `elements[id]` maps nodes back to elements
// for rasterising and for the exit scroll.

import { selectBlocks, type PageRoots } from '../../lib/explorer/blocks';
import type { BlockSpec, BoxNode } from '../../lib/explorer/types';

const SKIP =
  '[data-explorer-skip], [data-explorer-ui], script, style, template, noscript, link, meta';
const LEAF = new Set(['svg', 'canvas', 'img', 'picture', 'video', 'iframe', 'pre']);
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
  const squash = (text: string | null | undefined) => text?.replace(/\s+/g, ' ').trim() ?? '';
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

class Reader {
  elements: Element[] = [];
  private pageBg: string;

  constructor() {
    this.pageBg = getComputedStyle(document.documentElement).backgroundColor;
  }

  read(el: Element, fixed = false): BoxNode | null {
    if (this.elements.length >= MAX_NODES || el.matches(SKIP)) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)
      return null;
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
    if (!LEAF.has(node.tag)) {
      for (const child of el.children) {
        const c = this.read(child);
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
  return { blocks: selectBlocks(roots), elements: reader.elements };
}
