// Block selection: reduces the page's box tree to the regions that become
// buildings (cards, text runs, the nav and the footer). A tall region stays
// one building; its footprint gets deeper instead (lib/explorer/city.ts).

import { CONTAINER_COVERAGE, MAX_BUILDINGS, MIN_BLOCK } from './constants';
import type { BlockKind, BlockSpec, BoxNode, Rect } from './types';

/** Elements kept whole whatever they contain. */
const ATOMIC = new Set([
  'article',
  'pre',
  'figure',
  'img',
  'picture',
  'table',
  'form',
  'svg',
  'canvas',
  'video',
]);

export interface PageRoots {
  nav?: BoxNode | null;
  main: BoxNode;
  footer?: BoxNode | null;
}

interface Picked {
  node: BoxNode;
  kind: BlockKind;
}

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);

function intersection(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function subtreeText(node: BoxNode): number {
  return node.children.reduce((sum, child) => sum + subtreeText(child), node.textLength);
}

function tooSmall(rect: Rect): boolean {
  return rect.w < MIN_BLOCK.w || rect.h < MIN_BLOCK.h;
}

/** Share of `outer` covered by the picked rects (they do not overlap one another). */
function coverage(picked: Picked[], outer: Rect): number {
  const total = area(outer);
  if (!total) return 0;
  const covered = picked.reduce((sum, p) => sum + intersection(p.node.rect, outer), 0);
  return covered / total;
}

function collect(node: BoxNode): Picked[] {
  if (tooSmall(node.rect)) return [];
  if (ATOMIC.has(node.tag)) return [{ node, kind: node.hasBox ? 'content' : 'text' }];

  const fromChildren = node.children.flatMap(collect);
  const boxed = fromChildren.filter((p) => p.kind === 'content');

  if (node.hasBox) {
    // A boxed section that only wraps other cards is a container; a card that
    // merely has text or small widgets inside stays one building.
    if (boxed.length >= 2 && coverage(boxed, node.rect) >= CONTAINER_COVERAGE) return fromChildren;
    return [{ node, kind: 'content' }];
  }
  if (boxed.length) return fromChildren;
  if (subtreeText(node) > 0) return [{ node, kind: 'text' }];
  return fromChildren;
}

/** Removes blocks that sit more than half inside a larger block. */
function dropNested(picked: Picked[]): Picked[] {
  const bySize = [...picked].sort((a, b) => area(b.node.rect) - area(a.node.rect));
  const kept: Picked[] = [];
  for (const p of bySize) {
    const a = area(p.node.rect);
    if (kept.some((k) => intersection(k.node.rect, p.node.rect) > 0.5 * a)) continue;
    kept.push(p);
  }
  return kept;
}

function toBlock({ node, kind }: Picked): BlockSpec {
  return {
    id: `b${node.id}`,
    kind,
    nodeId: node.id,
    rect: node.rect,
    label: node.label ?? '',
    bg: node.bg,
    fixed: kind === 'nav' || undefined,
  };
}

export interface SelectOptions {
  maxBuildings?: number;
}

/** Page roots to blocks in reading order (top to bottom, then left to right). */
export function selectBlocks(roots: PageRoots, options: SelectOptions = {}): BlockSpec[] {
  const cap = options.maxBuildings ?? MAX_BUILDINGS;

  const picked = dropNested(collect(roots.main));
  const fixed: Picked[] = [];
  if (roots.nav && !tooSmall(roots.nav.rect)) fixed.push({ node: roots.nav, kind: 'nav' });
  if (roots.footer && !tooSmall(roots.footer.rect))
    fixed.push({ node: roots.footer, kind: 'footer' });

  // Too many buildings: keep the largest blocks (the article on a post is the largest).
  picked.sort((a, b) => area(b.node.rect) - area(a.node.rect));
  const kept = [...picked.slice(0, Math.max(1, cap - fixed.length)), ...fixed];
  kept.sort((a, b) => a.node.rect.y - b.node.rect.y || a.node.rect.x - b.node.rect.x);
  return kept.map(toBlock);
}
