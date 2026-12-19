import { describe, expect, it } from 'vitest';
import { blockAtPoint, chunkCuts, selectBlocks } from './blocks';
import type { BoxNode, Rect } from './types';

let nextId = 1;
function box(
  tag: string,
  rect: Rect,
  opts: Partial<BoxNode> = {},
  children: BoxNode[] = [],
): BoxNode {
  return { id: nextId++, tag, rect, hasBox: false, textLength: 0, children, ...opts };
}
const card = (x: number, y: number, w: number, h: number, label = 'Card') =>
  box('section', { x, y, w, h }, { hasBox: true, label }, [
    box('h2', { x: x + 24, y: y + 24, w: w - 48, h: 20 }, { textLength: 8 }),
    box('p', { x: x + 24, y: y + 56, w: w - 48, h: 60 }, { textLength: 120 }),
  ]);

/** A home-like page: a text hero, a 12-column grid of seven cards, then the footer. */
function homePage() {
  const hero = box('header', { x: 128, y: 112, w: 1024, h: 140 }, { label: 'Hero' }, [
    box('h1', { x: 128, y: 150, w: 400, h: 44 }, { textLength: 12 }),
    box('p', { x: 128, y: 200, w: 500, h: 28 }, { textLength: 40 }),
  ]);
  const cards = [
    card(128, 292, 676, 152),
    card(824, 292, 328, 152),
    card(128, 464, 328, 240),
    card(476, 464, 328, 240),
    card(824, 464, 328, 240),
    card(128, 724, 1024, 186),
    card(128, 930, 1024, 246),
  ];
  const grid = box('div', { x: 128, y: 292, w: 1024, h: 884 }, {}, cards);
  const main = box('div', { x: 128, y: 112, w: 1024, h: 1064 }, {}, [hero, grid]);
  const footer = box(
    'footer',
    { x: 128, y: 1196, w: 1024, h: 90 },
    { textLength: 20, label: 'Footer' },
  );
  const nav = box('nav', { x: 0, y: 0, w: 1280, h: 56 }, { hasBox: true, label: 'Nav' });
  return { main, footer, nav, cards };
}

describe('selectBlocks', () => {
  it('turns a home-like grid into hero, seven cards, nav and footer in reading order', () => {
    const { main, footer, nav } = homePage();
    const blocks = selectBlocks({ main, footer, nav });
    expect(blocks.map((b) => b.kind)).toEqual([
      'nav',
      'text',
      'content',
      'content',
      'content',
      'content',
      'content',
      'content',
      'content',
      'footer',
    ]);
    expect(blocks[0].fixed).toBe(true);
    expect(blocks[1].label).toBe('Hero');
    expect(blocks.every((b) => b.part.count === 1)).toBe(true);
  });

  it('keeps a card whole even when its inner widgets are big', () => {
    const inner = [
      box('div', { x: 24, y: 60, w: 300, h: 100 }, { textLength: 30 }),
      box('div', { x: 340, y: 60, w: 300, h: 100 }, { textLength: 30 }),
    ];
    const c = box('section', { x: 0, y: 0, w: 676, h: 180 }, { hasBox: true }, inner);
    const blocks = selectBlocks({ main: box('div', { x: 0, y: 0, w: 676, h: 180 }, {}, [c]) });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].nodeId).toBe(c.id);
  });

  it('splits a boxed section that only wraps cards', () => {
    const cards = [card(10, 10, 300, 200), card(330, 10, 300, 200)];
    const section = box('section', { x: 0, y: 0, w: 640, h: 220 }, { hasBox: true }, cards);
    const blocks = selectBlocks({ main: section });
    expect(blocks.map((b) => b.nodeId)).toEqual(cards.map((c) => c.id));
  });

  it('skips nodes smaller than the minimum block in either axis', () => {
    const tiny = box('div', { x: 0, y: 0, w: 60, h: 200 }, { hasBox: true });
    const flat = box('div', { x: 0, y: 220, w: 600, h: 20 }, { hasBox: true });
    const ok = card(0, 260, 300, 120);
    const blocks = selectBlocks({
      main: box('div', { x: 0, y: 0, w: 600, h: 400 }, {}, [tiny, flat, ok]),
    });
    expect(blocks.map((b) => b.nodeId)).toEqual([ok.id]);
  });

  it('splits a 9000 px article into chunks of at most 1200 px, breaking before headings', () => {
    const children: BoxNode[] = [];
    let y = 24;
    for (let i = 0; i < 60; i++) {
      const tag = i % 6 === 0 ? 'h2' : 'p';
      const h = tag === 'h2' ? 32 : 110;
      children.push(box(tag, { x: 24, y, w: 720, h }, { textLength: 50 }));
      y += h + 24;
    }
    const height = y + 24;
    const article = box(
      'article',
      { x: 0, y: 0, w: 768, h: height },
      { hasBox: true, label: 'Post' },
      children,
    );
    const blocks = selectBlocks({
      main: box('div', { x: 0, y: 0, w: 768, h: height }, {}, [article]),
    });
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.every((b) => b.crop.y1 - b.crop.y0 <= 1200)).toBe(true);
    // Contiguous crops that cover the whole article.
    expect(blocks[0].crop.y0).toBe(0);
    expect(blocks[blocks.length - 1].crop.y1).toBe(height);
    for (let i = 1; i < blocks.length; i++) expect(blocks[i].crop.y0).toBe(blocks[i - 1].crop.y1);
    // Every cut lands just above a heading.
    const headingTops = children.filter((c) => c.tag === 'h2').map((c) => c.rect.y);
    for (const b of blocks.slice(1))
      expect(headingTops.some((t) => t - b.crop.y0 > 0 && t - b.crop.y0 <= 12)).toBe(true);
    expect(blocks.map((b) => b.part)).toEqual(
      blocks.map((_, index) => ({ index, count: blocks.length })),
    );
  });

  it('cuts a single oversized child into even slices', () => {
    const pre = box('pre', { x: 0, y: 0, w: 600, h: 3000 }, { hasBox: true });
    expect(chunkCuts(pre)).toEqual([1000, 2000]);
  });

  it('keeps the largest blocks under the building cap', () => {
    const cards = Array.from({ length: 30 }, (_, i) => card(0, i * 200, 200 + i, 150));
    const blocks = selectBlocks(
      { main: box('div', { x: 0, y: 0, w: 400, h: 6000 }, {}, cards) },
      { maxBuildings: 10 },
    );
    expect(blocks).toHaveLength(10);
    expect(Math.min(...blocks.map((b) => b.rect.w))).toBe(220);
  });

  it('never drops the main article for small cards, counting its real chunks', () => {
    const article = box('article', { x: 0, y: 0, w: 700, h: 9000 }, { textLength: 50 }, [
      box('p', { x: 0, y: 0, w: 700, h: 9000 }, { textLength: 5000 }),
    ]);
    const cards = Array.from({ length: 12 }, (_, i) => card(800, i * 200, 300, 150));
    const blocks = selectBlocks(
      { main: box('div', { x: 0, y: 0, w: 1100, h: 9000 }, {}, [article, ...cards]) },
      { maxBuildings: 10 },
    );
    const parts = blocks.filter((b) => b.nodeId === article.id);
    expect(parts.length).toBe(chunkCuts(article).length + 1);
    expect(blocks.length).toBeLessThanOrEqual(Math.max(10, parts.length));
  });
});

describe('blockAtPoint', () => {
  const { main } = homePage();
  const blocks = selectBlocks({ main });

  it('returns the block under the point', () => {
    expect(blockAtPoint(blocks, 900, 300)?.rect).toEqual({ x: 824, y: 292, w: 328, h: 152 });
  });

  it('snaps to the nearest block within reach and gives up beyond it', () => {
    expect(blockAtPoint(blocks, 818, 300)?.rect.x).toBe(824);
    expect(blockAtPoint(blocks, 20, 300)).toBeNull();
  });
});
