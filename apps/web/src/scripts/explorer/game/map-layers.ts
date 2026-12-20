// The guess panel's map, drawn in layers so that a frame costs a couple of
// bitmap copies rather than thousands of points: the base (ocean, land, the
// marks' fills, borders) and the country names are each kept in an
// offscreen canvas for one view, and every frame copies them and draws the
// hover, the dots and the pins over them.
//
// While the view moves (a drag, a pinch, the wheel, an animated step, the
// map growing or shrinking), the kept bitmaps are copied scaled and shifted
// to the new view, and drawn again sharp once it has held still for
// SETTLE_MS; a change with nothing moving is drawn sharp at once. Two
// sets are kept, one for the small map and one for the grown one, so
// growing and shrinking start from a bitmap of about the right size.

import {
  drawBase,
  drawHover,
  drawNames,
  drawTop,
  type MapMarks,
  type Paint,
  type View,
  type World,
} from './world';

/** How soon after the view stops the layers are drawn again sharp (ms). */
const SETTLE_MS = 140;
/** Sharp again after this long still, even if something claims to be moving (ms). */
const STUCK_MS = 600;

interface Layers {
  base: HTMLCanvasElement;
  names: HTMLCanvasElement;
  view: View;
  w: number;
  h: number;
  dpr: number;
  /** What the layers show besides the view: the paint and the marks. */
  key: string;
  /** The same for the base alone (no names), which a moving view may stretch. */
  baseKey: string;
}

const paints = new WeakMap<Paint, number>();
let paintCount = 0;

const sameView = (a: View, b: View) =>
  Math.abs(a.k - b.k) < 1e-6 && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

export class MapLayers {
  private readonly sets: Record<'small' | 'grown', Layers | null> = { small: null, grown: null };
  private lastView: View | null = null;
  private movedAt = 0;
  private timer = 0;

  /** `redraw` asks the map for a frame (to draw sharp once the view settles). */
  constructor(private readonly redraw: () => void) {}

  draw(
    ctx: CanvasRenderingContext2D,
    world: World,
    view: View,
    w: number,
    h: number,
    paint: Paint,
    marks: MapMarks,
    grown: boolean,
    moving: boolean,
  ) {
    const dpr = ctx.getTransform().a;
    const now = performance.now();
    if (!this.lastView || !sameView(this.lastView, view)) this.movedAt = now;
    this.lastView = view;
    let paintId = paints.get(paint);
    if (paintId === undefined) paints.set(paint, (paintId = ++paintCount));
    const baseKey = `${paintId}|${marks.selected ?? ''}|${[...(marks.eliminated ?? [])].join(',')}`;
    const key = `${baseKey}|${marks.label ? 'names' : ''}|${(marks.labelAvoid ?? [])
      .map((b) => b.map(Math.round).join(','))
      .join(';')}`;
    const slot = grown ? 'grown' : 'small';
    let layers = this.sets[slot];
    const exact =
      layers &&
      layers.key === key &&
      layers.w === w &&
      layers.h === h &&
      layers.dpr === dpr &&
      sameView(layers.view, view);
    const still = now - this.movedAt >= STUCK_MS;
    // A bitmap to stretch while the view moves: this size's, else the other's.
    const stand = [layers, this.sets[grown ? 'small' : 'grown']].find(
      (l) => l?.baseKey === baseKey,
    );
    // Sharp at once unless a gesture or the grow is under way (a step of the
    // buttons or keys under reduced motion, say, jumps straight to sharp).
    const sharp = !stand || !moving || still;
    if (!exact && sharp) {
      layers = this.render(layers, world, view, w, h, dpr, paint, marks, key, baseKey);
      this.sets[slot] = layers;
    }
    const shown = exact || sharp ? layers! : stand;
    if (shown !== layers || !sameView(shown.view, view) || shown.w !== w || shown.h !== h) {
      // Still moving: the nearest bitmap, moved to the view; sharp again soon.
      clearTimeout(this.timer);
      this.timer = window.setTimeout(this.redraw, SETTLE_MS + 10);
    }
    this.copy(ctx, shown, shown.base, view, w, h, paint.frame);
    drawHover(ctx, world, view, paint, marks.hover, marks);
    this.copy(ctx, shown, shown.names, view, w, h, null);
    drawTop(ctx, world, view, w, h, paint, marks);
  }

  /** Forgets the bitmaps (the map was put away). */
  clear() {
    clearTimeout(this.timer);
    for (const slot of ['small', 'grown'] as const) {
      const l = this.sets[slot];
      if (l) l.base.width = l.base.height = l.names.width = l.names.height = 0;
      this.sets[slot] = null;
    }
  }

  private render(
    reuse: Layers | null,
    world: World,
    view: View,
    w: number,
    h: number,
    dpr: number,
    paint: Paint,
    marks: MapMarks,
    key: string,
    baseKey: string,
  ): Layers {
    const base = baseBitmap(world, view, w, h, dpr, paint, marks, reuse?.base);
    const names = reuse?.names ?? document.createElement('canvas');
    const pw = base.width;
    const ph = base.height;
    if (names.width !== pw || names.height !== ph) {
      names.width = pw;
      names.height = ph;
    }
    const n = names.getContext('2d')!;
    n.setTransform(1, 0, 0, 1, 0, 0);
    n.clearRect(0, 0, pw, ph);
    n.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawNames(n, world, view, w, h, paint, marks);
    return { base, names, view, w, h, dpr, key, baseKey };
  }

  /** Draws a kept bitmap so that its view lands on `view` (scaled and shifted when they differ). */
  private copy(
    ctx: CanvasRenderingContext2D,
    l: Layers,
    bitmap: HTMLCanvasElement,
    view: View,
    w: number,
    h: number,
    frame: string | null,
  ) {
    const exact = sameView(l.view, view) && l.w === w && l.h === h;
    if (frame && !exact) {
      // What the bitmap does not cover shows the map's frame colour.
      ctx.fillStyle = frame;
      ctx.fillRect(0, 0, w, h);
    }
    drawMoved(ctx, bitmap, l.view, l.w, l.h, view);
  }
}

/**
 * Draws a bitmap of a w x h (CSS px) map drawn through view `from` so that
 * it lands where view `to` puts the same base px: scaled and shifted.
 */
function drawMoved(
  ctx: CanvasRenderingContext2D,
  bitmap: HTMLCanvasElement,
  from: View,
  w: number,
  h: number,
  to: View,
) {
  const s = to.k / from.k;
  ctx.drawImage(bitmap, to.x - from.x * s, to.y - from.y * s, w * s, h * s);
}

/** A w x h (CSS px) bitmap at `dpr` of the map's base through `view` (see drawBase). */
export function baseBitmap(
  world: World,
  view: View,
  w: number,
  h: number,
  dpr: number,
  paint: Paint,
  marks: MapMarks,
  reuse?: HTMLCanvasElement,
): HTMLCanvasElement {
  const canvas = reuse ?? document.createElement('canvas');
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const c = canvas.getContext('2d')!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBase(c, world, view, w, h, paint, marks);
  return canvas;
}
