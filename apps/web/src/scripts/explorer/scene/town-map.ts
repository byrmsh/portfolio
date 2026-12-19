// The minimap (plan R3.5): the town from above in the bottom-left inset map,
// with building footprints, streets, and the visitor as a yellow dot with a
// view cone. Small, it follows the visitor at a fixed scale, north up; grown,
// it shows the whole town and a click on a street goes there. With the
// keyboard, the arrows on the grown map step a cursor along the streets from
// the visitor's checkpoint and Enter goes there.

import { exitToward, nearestNode } from '../../../lib/explorer/streets';
import { cityBlocks, outskirtsStrip } from '../../../lib/explorer/townscape';
import type { CityPlan } from '../../../lib/explorer/types';
import { InsetMap, type InsetMapView } from '../inset-map';
import type { Palette } from './theme';

/** Metres across the small map's height. */
const SMALL_SPAN_M = 70;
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

interface Frame {
  scale: number;
  ox: number;
  oz: number;
}

export class TownMap {
  readonly map: InsetMap;
  private readonly colors;
  private last = '';
  /** The checkpoint the keyboard cursor is on, while the grown map has focus. */
  private cursor: number | null = null;

  constructor(
    parent: HTMLElement,
    private readonly o: TownMapOptions,
  ) {
    const night = o.palette.night;
    this.colors = {
      ground: night ? '#1d2a22' : '#cfdcc4',
      paving: night ? '#3a3c46' : '#ecebe8',
      road: night ? '#5b5e6b' : '#ffffff',
      roadEdge: night ? '#14151a' : '#c9c7c2',
      building: night ? '#7b7f90' : '#b9b3a8',
      buildingEdge: night ? '#2b2d36' : '#8e877b',
      pick: '#0ea5e9',
    };
    this.map = new InsetMap(parent, {
      corner: 'bottom-left',
      label: o.label,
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

  private frame(w: number, h: number, expanded: boolean): Frame {
    const v = this.o.view();
    if (!expanded) {
      const scale = h / SMALL_SPAN_M;
      return { scale, ox: w / 2 - v.x * scale, oz: h / 2 - v.z * scale };
    }
    const { minX, maxX, minZ, maxZ } = this.o.plan.bounds;
    const pad = 14;
    const scale = Math.min((w - 2 * pad) / (maxX - minX), (h - 2 * pad) / (maxZ - minZ));
    return {
      scale,
      ox: w / 2 - ((minX + maxX) / 2) * scale,
      oz: h / 2 - ((minZ + maxZ) / 2) * scale,
    };
  }

  private draw(ctx: CanvasRenderingContext2D, w: number, h: number, view: InsetMapView) {
    const { plan } = this.o;
    const c = this.colors;
    const f = this.frame(w, h, view.expanded);
    const X = (x: number) => f.ox + x * f.scale;
    const Z = (z: number) => f.oz + z * f.scale;
    const rect = (r: { x0: number; x1: number; z0: number; z1: number }) =>
      ctx.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * f.scale, (r.z1 - r.z0) * f.scale);

    ctx.fillStyle = c.ground;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = c.paving;
    for (const r of [...cityBlocks(plan), ...outskirtsStrip(plan)]) rect(r);

    // Streets as lines at their paved width, with a thin edge.
    ctx.lineCap = 'round';
    for (const [stroke, extra] of [
      [c.roadEdge, 1.5],
      [c.road, 0],
    ] as const) {
      ctx.strokeStyle = stroke;
      for (const s of plan.segments) {
        ctx.lineWidth = Math.max(1.5, s.width * f.scale * (s.kind === 'lane' ? 0.8 : 0.6)) + extra;
        ctx.beginPath();
        ctx.moveTo(X(s.ax), Z(s.az));
        ctx.lineTo(X(s.bx), Z(s.bz));
        ctx.stroke();
      }
    }

    ctx.fillStyle = c.building;
    ctx.strokeStyle = c.buildingEdge;
    ctx.lineWidth = 1;
    for (const b of plan.buildings) {
      const r = { x0: b.x0, x1: b.x1, z0: b.zFront - b.depth, z1: b.zFront };
      rect(r);
      ctx.strokeRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * f.scale, (r.z1 - r.z0) * f.scale);
    }

    // The checkpoint a click (or Enter, for the keyboard cursor) would go to.
    if (!view.expanded) this.cursor = null;
    if (view.expanded && (view.hover || this.cursor !== null)) {
      const id = view.hover ? this.nodeAt(view.hover.x, view.hover.y, f) : this.cursor;
      if (id !== null) {
        const n = plan.graph.nodes[id];
        ctx.fillStyle = c.pick;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.arc(X(n.x), Z(n.z), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // The visitor: a view cone along the heading and a yellow dot.
    const v = this.o.view();
    const px = X(v.x);
    const pz = Z(v.z);
    const reach = view.expanded ? 26 : 34;
    const dir = (a: number) => [px - Math.sin(a) * reach, pz - Math.cos(a) * reach] as const;
    const gradient = ctx.createRadialGradient(px, pz, 2, px, pz, reach);
    gradient.addColorStop(0, 'rgba(14, 165, 233, 0.55)');
    gradient.addColorStop(1, 'rgba(14, 165, 233, 0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(px, pz);
    const [ax, az] = dir(v.yaw + v.hfov / 2);
    ctx.lineTo(ax, az);
    // Positive yaw turns left (towards -x), so the arc runs from the left edge to the right.
    ctx.arc(px, pz, reach, Math.atan2(az - pz, ax - px), Math.atan2(az - pz, ax - px) + v.hfov);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, pz, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  private nodeAt(x: number, y: number, f: Frame): number | null {
    const wx = (x - f.ox) / f.scale;
    const wz = (y - f.oz) / f.scale;
    const id = nearestNode(this.o.plan.graph, wx, wz);
    const n = this.o.plan.graph.nodes[id];
    return Math.hypot(n.x - wx, n.z - wz) * f.scale <= PICK_PX ? id : null;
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
