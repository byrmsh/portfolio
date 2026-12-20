// What kind of building a block becomes (plan revision 3, R3.1).
//
// Site components declare their archetype with data-explorer-kind, which the
// layout reader copies into the block's features. Anything else is classified
// by what it contains, so every page still gets a coherent street: code makes
// a factory, pictures a gallery, a form a post office, a big graphic an
// observatory, long text with chapters a library, link lists a shop, and the
// rest houses.

import { clamp } from './math';
import type { BlockFeatures, BlockSpec, BuildingDesign } from './types';

/**
 * Every building archetype, the single source of the Archetype type: the
 * classifier picks from it and scene/buildings models each one (it imports
 * this list, so the plan library stays free of three).
 */
export const ARCHETYPES = [
  'gate',
  'tower',
  'library',
  'workshop',
  'record-shop',
  'plant',
  'office',
  'observatory',
  'kiosk',
  'post-office',
  'park',
  'factory',
  'gallery',
  'shop',
  'house',
] as const;

export type Archetype = (typeof ARCHETYPES)[number];

export const isArchetype = (value: unknown): value is Archetype =>
  typeof value === 'string' && (ARCHETYPES as readonly string[]).includes(value);

const MAX_SIGNS = 8;

/** Word hints in ids and classes, for markup without a declared kind. */
const HINTS: [RegExp, Archetype][] = [
  [/\b(blog|post|article|writing|prose)\b/, 'library'],
  [/\bproject/, 'workshop'],
  [/\b(lyric|playlist|music|song)/, 'record-shop'],
  [/\b(contact|mail|newsletter)/, 'post-office'],
  [/\b(status|health|infra|uptime)/, 'plant'],
  [/\b(gallery|photo)/, 'gallery'],
  [/\b(changelog|updates|news|commits)\b/, 'kiosk'],
];

/** Archetype from content alone. */
export function classifyContent(f: BlockFeatures): Archetype {
  const prose = f.textLength - 40 * f.linkCount;
  if (f.code >= 2 || (f.code >= 1 && prose < 600)) return 'factory';
  if (f.fields >= 2 || f.tag === 'form') return 'post-office';
  if (f.images >= 3 && prose < 800) return 'gallery';
  if (f.graphics >= 1 && f.textLength < 400) return 'observatory';
  if (f.h2s.length >= 3 || prose > 3000) return 'library';
  if (f.listItems >= 4 || f.linkCount >= 6) return 'shop';
  return 'house';
}

export function classify(block: BlockSpec): Archetype {
  if (block.kind === 'nav') return 'gate';
  if (block.kind === 'footer') return 'park';
  const f = block.features;
  if (!f) return 'house';
  if (f.declared && isArchetype(f.declared)) return f.declared;
  if (f.headingLevel === 1 && f.textLength < 1500) return 'tower';
  for (const [pattern, archetype] of HINTS) if (pattern.test(f.hints)) return archetype;
  return classifyContent(f);
}

/** A small stable hash (FNV-1a) for seeds. */
export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const unique = (items: string[]) => [...new Set(items.map((s) => s.trim()).filter(Boolean))];

function signsFor(archetype: Archetype, f: BlockFeatures | undefined): string[] {
  if (!f) return [];
  const pick =
    archetype === 'gate' || archetype === 'shop' || archetype === 'park'
      ? f.links
      : f.h2s.length
        ? f.h2s
        : f.links;
  return unique(pick).slice(0, MAX_SIGNS);
}

/** The building a block becomes: archetype, signs, a storey hint and a seed. */
export function designFor(block: BlockSpec, pageKey = ''): BuildingDesign {
  const archetype = classify(block);
  const storeys =
    archetype === 'tower'
      ? 6
      : archetype === 'gate' || archetype === 'park' || archetype === 'kiosk'
        ? 1
        : clamp(Math.round(block.rect.h / 260), 1, 5);
  const signs = signsFor(archetype, block.features);
  const design: BuildingDesign = {
    archetype,
    name: block.label,
    signs,
    storeys,
    seed: hash(`${pageKey}#${block.id}`),
  };
  const links = linksFor(signs, block.features);
  if (links.length) design.links = links;
  if (block.features?.href) design.href = block.features.href;
  return design;
}

/** The signs that are links to pages of the site, with where they go. */
function linksFor(
  signs: string[],
  f: BlockFeatures | undefined,
): { label: string; href: string }[] {
  if (!f?.hrefs) return [];
  const out: { label: string; href: string }[] = [];
  for (const label of signs) {
    const i = f.links.findIndex((text, k) => text.trim() === label && f.hrefs?.[k]);
    if (i >= 0) out.push({ label, href: f.hrefs[i] });
  }
  return out;
}
