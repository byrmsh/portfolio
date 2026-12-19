// Block selection: reduces the page's box tree to the regions that become
// buildings (cards, text runs, the nav and the footer), then splits very tall
// regions into consecutive chunks that sit side by side like shopfronts.

import { CONTAINER_COVERAGE, MAX_BLOCK_H, MAX_BUILDINGS, MIN_BLOCK } from './constants';
import { blockPageRect, type BlockKind, type BlockSpec, type BoxNode, type Rect } from './types';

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
const BREAK_BEFORE = new Set(['h2', 'h3']);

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

/** The children that a tall block is cut between: descends through a lone wrapper. */
function flowChildren(node: BoxNode): BoxNode[] {
  let current = node;
  for (let depth = 0; depth < 4; depth++) {
    const visible = current.children.filter((c) => c.rect.h > 0);
    if (visible.length === 1 && visible[0].rect.h >= 0.9 * current.rect.h) current = visible[0];
    else return visible.sort((a, b) => a.rect.y - b.rect.y);
  }
  return current.children;
}

/**
 * Cut positions (px from the block top) that split a block into chunks no
 * taller than `max`. Cuts fall in the gaps between children, preferring the
 * gap before an h2/h3; a single child taller than `max` is cut evenly.
 */
export function chunkCuts(node: BoxNode, max = MAX_BLOCK_H): number[] {
  const height = node.rect.h;
  if (height <= max) return [];
  const top = node.rect.y;
  const children = flowChildren(node);
  const gaps: { at: number; beforeHeading: boolean }[] = [];
  for (let i = 1; i < children.length; i++) {
    const prevBottom = Math.max(...children.slice(0, i).map((c) => c.rect.y + c.rect.h));
    const next = children[i];
    if (next.rect.y < prevBottom - 1) continue; // overlapping siblings: no clean gap
    gaps.push({
      at: (prevBottom + next.rect.y) / 2 - top,
      beforeHeading: BREAK_BEFORE.has(next.tag),
    });
  }

  const cuts: number[] = [];
  const minChunk = max * 0.35;
  let start = 0;
  while (height - start > max) {
    const options = gaps.filter((g) => g.at > start + minChunk && g.at <= start + max);
    let cut: number;
    if (!options.length) {
      // No gap in reach: slice evenly through the oversized child.
      const remaining = height - start;
      cut = start + remaining / Math.ceil(remaining / max);
    } else {
      const headed = options.filter((g) => g.beforeHeading && g.at >= start + max * 0.5);
      cut = (headed.length ? headed : options).reduce((best, g) => (g.at > best.at ? g : best)).at;
    }
    cuts.push(cut);
    start = cut;
  }
  // A sliver at the end reads badly as a building; fold it into the previous chunk.
  if (cuts.length && height - cuts[cuts.length - 1] < minChunk * 0.5) cuts.pop();
  return cuts;
}

function toBlocks(p: Picked, maxH: number): BlockSpec[] {
  const { node, kind } = p;
  const cuts = kind === 'nav' ? [] : chunkCuts(node, maxH);
  const edges = [0, ...cuts, node.rect.h];
  const count = edges.length - 1;
  return edges.slice(0, -1).map((y0, index) => ({
    id: count > 1 ? `b${node.id}.${index}` : `b${node.id}`,
    kind,
    nodeId: node.id,
    rect: node.rect,
    crop: { y0, y1: edges[index + 1] },
    part: { index, count },
    label: node.label ?? '',
    bg: node.bg,
    fixed: kind === 'nav' || undefined,
  }));
}

export interface SelectOptions {
  maxBlockHeight?: number;
  maxBuildings?: number;
}

/** Page roots to blocks in reading order (top to bottom, then left to right). */
export function selectBlocks(roots: PageRoots, options: SelectOptions = {}): BlockSpec[] {
  const maxH = options.maxBlockHeight ?? MAX_BLOCK_H;
  const cap = options.maxBuildings ?? MAX_BUILDINGS;

  const picked = dropNested(collect(roots.main));
  const fixed: Picked[] = [];
  if (roots.nav && !tooSmall(roots.nav.rect)) fixed.push({ node: roots.nav, kind: 'nav' });
  if (roots.footer && !tooSmall(roots.footer.rect))
    fixed.push({ node: roots.footer, kind: 'footer' });

  // Too many buildings: keep the largest blocks, counting the chunks each one
  // really splits into. The largest (the article on a post) is always kept.
  picked.sort((a, b) => area(b.node.rect) - area(a.node.rect));
  let budget = cap - fixed.length;
  const kept: { p: Picked; blocks: BlockSpec[] }[] = [];
  picked.forEach((p, i) => {
    const blocks = toBlocks(p, maxH);
    if (i > 0 && blocks.length > budget) return;
    budget -= blocks.length;
    kept.push({ p, blocks });
  });
  for (const p of fixed) kept.push({ p, blocks: toBlocks(p, maxH) });

  kept.sort((a, b) => a.p.node.rect.y - b.p.node.rect.y || a.p.node.rect.x - b.p.node.rect.x);
  return kept.flatMap((k) => k.blocks);
}

/**
 * The block a drop at page point (x, y) lands on: the block under the point,
 * else the nearest block within `reach` px, else null (the drop is cancelled).
 */
export function blockAtPoint(
  blocks: BlockSpec[],
  x: number,
  y: number,
  reach = 40,
  pageRect: (b: BlockSpec) => Rect = blockPageRect,
): BlockSpec | null {
  let best: BlockSpec | null = null;
  let bestDistance = Infinity;
  for (const block of blocks) {
    const r = pageRect(block);
    const dx = Math.max(r.x - x, 0, x - (r.x + r.w));
    const dy = Math.max(r.y - y, 0, y - (r.y + r.h));
    const distance = Math.hypot(dx, dy);
    if (distance < bestDistance) {
      best = block;
      bestDistance = distance;
    }
  }
  return bestDistance <= reach ? best : null;
}
