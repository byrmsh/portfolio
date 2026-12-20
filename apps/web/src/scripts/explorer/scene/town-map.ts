// The minimap (plan R3.5, R4): the page itself, scaled down in the
// bottom-left inset map, with the streets drawn over it where the town has
// them, and the visitor as a yellow dot with a view cone at their place on
// the page. The page is a still copy taken when the town is built
// (page-clone.ts) and moved with a CSS transform; the canvas on top holds
// the streets, the dot and the cone. Small, it follows the visitor; grown,
// it shows the page across its full width (scrolled to the visitor on long
// pages) and a click near a street goes there. With the keyboard, the arrows
// on the grown map step a cursor along the streets from the visitor's
// checkpoint and Enter goes there.

import { exitToward, nearestNodeOnPage, pageEdges, pagePoint } from '../../../lib/explorer/streets';
import type { CityPlan } from '../../../lib/explorer/types';
import { InsetMap, type InsetMapView } from '../inset-map';
import { clonePage, type PageClone } from '../page-clone';
import { siteIsDark, type Palette } from './theme';

/** Page px across the small map's height. */
const SMALL_SPAN_PX = 900;
/** The grown map shows at least this share of the page's width scale, panning on long pages. */
const MIN_WIDTH_SHARE = 0.6;
/** A click further than this from any checkpoint (CSS px on the map) does nothing. */
const PICK_PX = 22;
const DEG = Math.PI / 180;
/** Map arrow keys to headings on the north-up map (yaw 0 is north, PI/2 west). */
const ARROW_YAW: Record<string, number> = {
  ArrowUp: 0,
  ArrowLeft: Math.PI / 2,
  ArrowDown: Math.PI,
  ArrowRight: -Math.PI / 2,
};

export interface TownMapOptions {
  plan: CityPlan;
  palette: Palette;
  label: string;
  /** Where the visitor is: ground position, heading and horizontal field of view (radians). */
  view(): { x: number; z: number; yaw: number; hfov: number; node: number };
  onGo(nodeId: number): void;
}

/** Page px to map px: map = offset + page * scale. */
interface Frame {
  scale: number;
  ox: number;
  oy: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class TownMap {
  readonly map: InsetMap;
  private readonly page: PageClone;
  private readonly edges: [number, number][];
  /** The drop overlay's street blue (drag.css --drop-stroke), per site theme. */
  private get street(): string {
    return siteIsDark() ? '#38bdf8' : '#1d8fe1';
  }
  private last = '';
  private transform = '';
  /** The checkpoint the keyboard cursor is on, while the grown map has focus. */
  private cursor: number | null = null;

  constructor(
    parent: HTMLElement,
    private readonly o: TownMapOptions,
  ) {
    this.page = clonePage();
    this.edges = pageEdges(o.plan.graph, this.page.width, this.page.height);
    this.map = new InsetMap(parent, {
      corner: 'bottom-left',
      label: o.label,
      backdrop: this.page.el,
      draw: (ctx, w, h, view) => this.draw(ctx, w, h, view),
      onPick: (x, y, view) => this.pick(x, y, view),
      onKey: (key) => this.key(key),
    });
  }

  /** Redraws when the visitor moved or turned enough to show. */
  update() {
    const v = this.o.view();
    const key = `${v.x.toFixed(1)},${v.z.toFixed(1)},${(v.yaw / DEG).toFixed(0)},${v.hfov.toFixed(2)}`;
    if (key === this.last) return;
    this.last = key;
    this.map.redraw();
  }

  /** The visitor's point on the page. */
  private here(): { px: number; py: number } {
    const v = this.o.view();
    return pagePoint(this.o.plan.graph, v.x, v.z);
  }

  private frame(w: number, h: number, expanded: boolean): Frame {
    const { width, height } = this.page;
    const at = this.here();
    const across = w / width;
    const scale = expanded
      ? Math.min(across, Math.max(Math.min(across, h / height), across * MIN_WIDTH_SHARE))
      : h / SMALL_SPAN_PX;
    // Grown: the page centred when it fits, else panned to the visitor and kept inside the map.
    const fit = (size: number, span: number, at: number) =>
      span * scale <= size
        ? (size - span * scale) / 2
        : clamp(size / 2 - at * scale, size - span * scale, 0);
    return {
      scale,
      ox: expanded ? fit(w, width, at.px) : w / 2 - at.px * scale,
      oy: expanded ? fit(h, height, at.py) : h / 2 - at.py * scale,
    };
  }

  private draw(ctx: CanvasRenderingContext2D, w: number, h: number, view: InsetMapView) {
    const nodes = this.o.plan.graph.nodes;
    const f = this.frame(w, h, view.expanded);
    const X = (px: number) => f.ox + px * f.scale;
    const Y = (py: number) => f.oy + py * f.scale;

    // The page copy, placed by the same frame (its style only touched when it moves).
    const transform = `translate(${f.ox.toFixed(1)}px, ${f.oy.toFixed(1)}px) scale(${f.scale.toFixed(5)})`;
    if (transform !== this.transform) {
      this.transform = transform;
      this.page.el.style.transform = transform;
    }

    // Streets: the drop overlay's lines, thin and translucent over the page.
    ctx.lineCap = 'round';
    ctx.strokeStyle = this.street;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = view.expanded ? 2.5 : 2;
    ctx.beginPath();
    for (const [a, b] of this.edges) {
      ctx.moveTo(X(nodes[a].px), Y(nodes[a].py));
      ctx.lineTo(X(nodes[b].px), Y(nodes[b].py));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    // The checkpoint a click (or Enter, for the keyboard cursor) would go to.
    if (!view.expanded) this.cursor = null;
    if (view.expanded && (view.hover || this.cursor !== null)) {
      const id = view.hover ? this.nodeAt(view.hover.x, view.hover.y, f) : this.cursor;
      if (id !== null) {
        ctx.fillStyle = this.street;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(X(nodes[id].px), Y(nodes[id].py), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // The visitor: a view cone along the heading and a yellow dot. Page x runs
    // east and page y south, as the town's x and z do, so the yaw carries over.
    const v = this.o.view();
    const at = this.here();
    const px = X(at.px);
    const py = Y(at.py);
    const reach = view.expanded ? 26 : 34;
    const dir = (a: number) => [px - Math.sin(a) * reach, py - Math.cos(a) * reach] as const;
    const gradient = ctx.createRadialGradient(px, py, 2, px, py, reach);
    gradient.addColorStop(0, 'rgba(14, 165, 233, 0.6)');
    gradient.addColorStop(1, 'rgba(14, 165, 233, 0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(px, py);
    const [ax, ay] = dir(v.yaw + v.hfov / 2);
    ctx.lineTo(ax, ay);
    // Positive yaw turns left (towards -x), so the arc runs from the left edge to the right.
    ctx.arc(px, py, reach, Math.atan2(ay - py, ax - px), Math.atan2(ay - py, ax - px) + v.hfov);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  private nodeAt(x: number, y: number, f: Frame): number | null {
    const graph = this.o.plan.graph;
    const px = (x - f.ox) / f.scale;
    const py = (y - f.oy) / f.scale;
    const id = nearestNodeOnPage(graph, px, py);
    const n = graph.nodes[id];
    return n && Math.hypot(n.px - px, n.py - py) * f.scale <= PICK_PX ? id : null;
  }

  private pick(x: number, y: number, view: InsetMapView) {
    const f = this.frame(this.map.root.clientWidth, this.map.root.clientHeight, view.expanded);
    const id = this.nodeAt(x, y, f);
    if (id !== null) this.o.onGo(id);
  }

  /** Keyboard picking on the grown map: arrows step the cursor along a street, Enter goes. */
  private key(key: string): boolean {
    const here = this.o.view().node;
    const yaw = ARROW_YAW[key];
    if (yaw !== undefined) {
      const exit = exitToward(this.o.plan.graph, this.cursor ?? here, yaw, Math.PI / 3);
      if (exit) {
        this.cursor = exit.to;
        this.map.redraw();
      }
      return true;
    }
    if ((key === 'Enter' || key === ' ') && this.cursor !== null && this.cursor !== here) {
      const target = this.cursor;
      this.cursor = null;
      this.o.onGo(target);
      return true;
    }
    return false;
  }

  dispose() {
    this.map.dispose();
  }
}
