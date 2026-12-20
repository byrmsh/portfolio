import { describe, expect, it } from 'vitest';
import { classify, designFor, hash } from './archetype';
import type { BlockFeatures, BlockSpec } from './types';

const features = (f: Partial<BlockFeatures> = {}): BlockFeatures => ({
  tag: 'section',
  hints: '',
  headingLevel: 2,
  h2s: [],
  links: [],
  linkCount: 0,
  listItems: 0,
  images: 0,
  code: 0,
  fields: 0,
  graphics: 0,
  textLength: 300,
  ...f,
});

const block = (f?: Partial<BlockFeatures>, extra: Partial<BlockSpec> = {}): BlockSpec => ({
  id: 'b1',
  kind: 'content',
  nodeId: 1,
  rect: { x: 0, y: 0, w: 400, h: 300 },
  label: 'Card',
  features: features(f),
  ...extra,
});

describe('classify', () => {
  it('makes the nav a gate and the footer a park', () => {
    expect(classify(block({}, { kind: 'nav' }))).toBe('gate');
    expect(classify(block({}, { kind: 'footer' }))).toBe('park');
  });

  it('trusts the archetype a component declares', () => {
    expect(classify(block({ declared: 'plant', code: 5 }))).toBe('plant');
    expect(classify(block({ declared: 'castle' }))).toBe('house');
  });

  it('makes the page header a tower', () => {
    expect(classify(block({ headingLevel: 1 }))).toBe('tower');
  });

  it('reads id and class hints before content', () => {
    expect(classify(block({ hints: 'blog-prose post' }))).toBe('library');
    expect(classify(block({ hints: 'project-card' }))).toBe('workshop');
  });

  it('classifies unknown blocks by what they contain', () => {
    expect(classify(block({ code: 3, textLength: 2000 }))).toBe('factory');
    expect(classify(block({ fields: 3 }))).toBe('post-office');
    expect(classify(block({ images: 6, textLength: 100 }))).toBe('gallery');
    expect(classify(block({ graphics: 1, textLength: 50 }))).toBe('observatory');
    expect(classify(block({ h2s: ['A', 'B', 'C'], textLength: 5000 }))).toBe('library');
    expect(classify(block({ listItems: 8 }))).toBe('shop');
    expect(classify(block())).toBe('house');
    expect(classify(block(undefined, { features: undefined }))).toBe('house');
  });
});

describe('designFor', () => {
  it('names the building after the block and signs a library with its chapters', () => {
    const d = designFor(block({ declared: 'library', h2s: ['Intro', 'Intro', 'Setup', ''] }));
    expect(d.name).toBe('Card');
    expect(d.signs).toEqual(['Intro', 'Setup']);
  });

  it('signs a gate with the nav links, at most eight', () => {
    const links = Array.from({ length: 12 }, (_, i) => `Link ${i}`);
    expect(designFor(block({ links }, { kind: 'nav' })).signs).toHaveLength(8);
  });

  it('links the gate signs that lead to pages, and the card to its page', () => {
    const d = designFor(
      block({ links: ['Home', 'GitHub', 'Blog'], hrefs: ['/', '', '/blog'] }, { kind: 'nav' }),
    );
    expect(d.links).toEqual([
      { label: 'Home', href: '/' },
      { label: 'Blog', href: '/blog' },
    ]);
    expect(designFor(block({ href: '/projects/x' })).href).toBe('/projects/x');
    expect(designFor(block()).links).toBeUndefined();
  });

  it('seeds by page and block, deterministically', () => {
    expect(designFor(block(), '/a').seed).toBe(designFor(block(), '/a').seed);
    expect(designFor(block(), '/a').seed).not.toBe(designFor(block(), '/b').seed);
    expect(hash('x')).toBe(hash('x'));
  });

  it('keeps storeys between one and six', () => {
    expect(designFor(block({}, { rect: { x: 0, y: 0, w: 400, h: 9000 } })).storeys).toBe(5);
    expect(designFor(block({ headingLevel: 1 })).storeys).toBe(6);
    expect(designFor(block({}, { kind: 'nav' })).storeys).toBe(1);
  });
});
