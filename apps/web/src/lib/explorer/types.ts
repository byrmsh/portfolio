// Shared data shapes for the Street Explorer. Everything in lib/explorer is
// pure (no DOM, no three.js) so it can be unit-tested in node; the DOM and
// WebGL layers in scripts/explorer translate to and from these shapes.
//
// Coordinates:
// - Page space is CSS pixels in the document (x right, y down).
// - World space is metres, Y up. North (-Z) is the top of the page; buildings
//   face south (+Z), onto the street below their block.

import type { Archetype } from './archetype';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One visible element as read from the DOM, reduced to what block selection needs. */
export interface BoxNode {
  /** Index into the reader's element registry. */
  id: number;
  tag: string;
  rect: Rect;
  /** Paints something of its own: a background unlike the page, a border or a shadow. */
  hasBox: boolean;
  /** Length of the element's own (direct) text, trimmed. */
  textLength: number;
  /** First heading text or aria-label found at this node, if any. */
  label?: string;
  /** Element background colour (CSS), when it is not transparent. */
  bg?: string;
  children: BoxNode[];
}

export type BlockKind = 'nav' | 'footer' | 'content' | 'text';

/** What a block's element contains, read once it is selected; drives the building's archetype. */
export interface BlockFeatures {
  tag: string;
  /** Archetype the component declares with data-explorer-kind, if any. */
  declared?: string;
  /** ARIA role or landmark, when set. */
  role?: string;
  /** Lower-cased id, classes and data-* names of the element and its first descendants. */
  hints: string;
  /** Level of the block's heading (1 for h1), 0 when it has none. */
  headingLevel: number;
  /** Texts of the h2s inside (chapters of a post), at most 8. */
  h2s: string[];
  /** Texts of the links inside, at most 8. */
  links: string[];
  /** Where each of `links` goes when it is a page of this site (a path), else ''. */
  hrefs?: string[];
  /** The page the whole block links to (a card's title link), when it has one. */
  href?: string;
  linkCount: number;
  listItems: number;
  images: number;
  /** Code blocks (pre). */
  code: number;
  /** Form fields (input, textarea, select). */
  fields: number;
  /** Canvas and sizeable svg graphics. */
  graphics: number;
  /** Characters of text in the whole block. */
  textLength: number;
}

/** A page region that becomes one building. */
export interface BlockSpec {
  id: string;
  kind: BlockKind;
  /** The source element (BoxNode id). */
  nodeId: number;
  /** The element's rect in page px. For the fixed nav this is its rect at scroll 0. */
  rect: Rect;
  label: string;
  bg?: string;
  /** Fixed to the viewport (the nav). */
  fixed?: boolean;
  features?: BlockFeatures;
}

/** Where a block is on the page while it is scrolled to `scrollY`: the fixed nav moves with the scroll. */
export function liveBlockRect(block: BlockSpec, scrollY: number): Rect {
  return block.fixed ? { ...block.rect, y: block.rect.y + scrollY } : block.rect;
}

/** Building archetypes: the one definition is the ARCHETYPES list in ./archetype. */
export type { Archetype };

/** What a building is, independent of where it stands (scene/buildings turns it into geometry). */
export interface BuildingDesign {
  archetype: Archetype;
  /** Main sign text (block heading); may be ''. */
  name: string;
  /** Secondary labels (nav items, h2 chapter names, tags), at most 8. */
  signs: string[];
  /** Hint 1-6; builders clamp it to what the archetype allows. */
  storeys: number;
  /** Deterministic variety. */
  seed: number;
  /** Signs that are links to pages of the site: the sign text and the page path. */
  links?: { label: string; href: string }[];
  /** The page the building stands for (its name sign links there). */
  href?: string;
}

export interface Building {
  id: number;
  blockId: string;
  /** West and east extent of the footprint (m). */
  x0: number;
  x1: number;
  /** Z of the street-facing (south) wall. */
  zFront: number;
  depth: number;
  row: number;
  design: BuildingDesign;
}

export type StreetKind = 'avenue' | 'lane';

/** A straight street piece, used both for painting the ground and for the graph. */
export interface StreetSegment {
  kind: StreetKind;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Paved width between the kerbs (m). */
  width: number;
}

export interface StreetNode {
  id: number;
  x: number;
  z: number;
  /** The same point on the page (document px): the middle of the gap the street stands for. */
  px: number;
  py: number;
  /** Building whose facade this checkpoint looks at, if any. */
  facing?: number;
}

export interface StreetGraph {
  nodes: StreetNode[];
  /** Symmetric adjacency lists of node ids. */
  adj: number[][];
}

export interface CityBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CityPlan {
  blocks: BlockSpec[];
  buildings: Building[];
  segments: StreetSegment[];
  graph: StreetGraph;
  bounds: CityBounds;
}

/** Everything the 3D session needs from the 2D drop. */
export interface ExplorerEntry {
  plan: CityPlan;
  /** Street node the visitor dropped onto. */
  startNode: number;
}
