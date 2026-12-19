// Shared data shapes for the Street Explorer. Everything in lib/explorer is
// pure (no DOM, no three.js) so it can be unit-tested in node; the DOM and
// WebGL layers in scripts/explorer translate to and from these shapes.
//
// Coordinates:
// - Page space is CSS pixels in the document (x right, y down).
// - World space is metres, Y up. North (-Z) is the top of the page, so a
//   facade that "hinges up" from a card lying on the ground faces south (+Z).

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

/** A page region that becomes one building (or a run of buildings when it is split). */
export interface BlockSpec {
  id: string;
  kind: BlockKind;
  /** The source element (BoxNode id). */
  nodeId: number;
  /** The element's rect in page px. For the fixed nav this is its rect at scroll 0. */
  rect: Rect;
  /** Vertical crop of the element raster, in px relative to the element's top. */
  crop: { y0: number; y1: number };
  /** Chunk index within the element and the number of chunks. */
  part: { index: number; count: number };
  label: string;
  bg?: string;
  /** Fixed to the viewport (the nav): its tile starts at the current scroll. */
  fixed?: boolean;
}

/** The crop of a block expressed as a page rect. */
export function blockPageRect(block: BlockSpec): Rect {
  return {
    x: block.rect.x,
    y: block.rect.y + block.crop.y0,
    w: block.rect.w,
    h: block.crop.y1 - block.crop.y0,
  };
}

/** The crop of a block on the page while it is scrolled to `scrollY`: the fixed nav moves with the scroll. */
export function liveBlockRect(block: BlockSpec, scrollY: number): Rect {
  const r = blockPageRect(block);
  return block.fixed ? { ...r, y: r.y + scrollY } : r;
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
  /** Content panel size on the front wall (m), at true aspect: 1 px = 1 cm. */
  facade: { w: number; h: number };
  /** Total wall height (m): plinth + facade + cornice. */
  height: number;
  row: number;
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
  /** Building the visitor dropped onto; the camera lands at its checkpoint. */
  buildingId: number;
  origin: { scrollX: number; scrollY: number; vw: number; vh: number };
}
