// Zoom and pan for the grown guess map (map-view.ts has the math). Mouse:
// the wheel zooms at the cursor and a drag pans. Touch: two fingers pinch
// and one finger pans. Keyboard, with the map focused: + and - zoom, 0
// resets and the arrows pan. Three buttons sit on the map's top right. A
// drag or pinch eats the click that ends it, so it never picks a country;
// a plain tap or click still does. The map comes back to the whole world
// whenever it shrinks.

import type { InsetMap } from '../inset-map';
import {
  clampPan,
  MAX_ZOOM,
  MIN_ZOOM,
  mixZoom,
  NO_ZOOM,
  panBy,
  pinch,
  zoomAt,
  type Rect,
  type Zoom,
} from './map-view';
import { BASE_H, BASE_W, fitView, type View } from './world';

/** How far the pointer may move (px) before a press becomes a drag. */
const DRAG_MOUSE = 4;
const DRAG_TOUCH = 9;
const STEP = 1.8;
const PAN_STEP = 60;
const ANIMATE_MS = 200;
/** A wheel event counts as part of a burst (the map moving) for this long (ms). */
const WHEEL_MS = 150;

export interface MapZoomLabels {
  zoomIn: string;
  zoomOut: string;
  reset: string;
}

type Point = { x: number; y: number };

export class MapZoom {
  readonly controls: HTMLDivElement;
  private zoom: Zoom = NO_ZOOM;
  private readonly buttons: Record<'in' | 'out' | 'reset', HTMLButtonElement>;
  private readonly pointers = new Map<number, Point>();
  private start: Point | null = null;
  private dragging = false;
  private swallowClick = false;
  private raf = 0;
  private wheelAt = -Infinity;
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(
    stage: HTMLElement,
    private readonly map: InsetMap,
    labels: MapZoomLabels,
    private readonly changed: () => void,
    signal: AbortSignal,
  ) {
    const controls = (this.controls = document.createElement('div'));
    controls.className = 'guess-map-zoom';
    controls.setAttribute('data-explorer-ui', '');
    const button = (name: string, label: string, icon: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `guess-map-zoom__button guess-map-zoom__button--${name}`;
      b.setAttribute('aria-label', label);
      b.title = label;
      b.innerHTML = icon;
      controls.append(b);
      return b;
    };
    const svg = (d: string) =>
      `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
    this.buttons = {
      in: button('in', labels.zoomIn, svg('M8 3v10M3 8h10')),
      out: button('out', labels.zoomOut, svg('M3 8h10')),
      reset: button(
        'reset',
        labels.reset,
        svg('M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10'),
      ),
    };
    stage.append(controls);
    this.buttons.in.addEventListener('click', () => this.step(STEP), { signal });
    this.buttons.out.addEventListener('click', () => this.step(1 / STEP), { signal });
    this.buttons.reset.addEventListener('click', () => this.reset(true), { signal });

    const root = map.root;
    root.addEventListener('wheel', (e) => this.wheel(e), { signal, passive: false });
    root.addEventListener('pointerdown', (e) => this.down(e), { signal });
    root.addEventListener('pointermove', (e) => this.move(e), { signal });
    for (const type of ['pointerup', 'pointercancel'] as const)
      root.addEventListener(type, (e) => this.up(e), { signal });
    // Capture on the stage runs before the map's own click (its pick).
    stage.addEventListener(
      'click',
      (e) => {
        if (!this.swallowClick || !root.contains(e.target as Node)) return;
        this.swallowClick = false;
        e.stopPropagation();
        e.preventDefault();
      },
      { signal, capture: true },
    );
    signal.addEventListener('abort', () => cancelAnimationFrame(this.raf));
    this.sync();
  }

  /** The base-px-to-screen view for the map's current size, zoom included. */
  view(w: number, h: number): View {
    const fit = fitView(w, h);
    this.zoom = clampPan(this.zoom, w, h, this.content(fit));
    const { z, x, y } = this.zoom;
    return { k: fit.k * z, x: fit.x * z + x, y: fit.y * z + y };
  }

  /** Where the buttons sit over the map, in the map's px, for the names to avoid. */
  controlsBox(): [number, number, number, number] {
    const m = this.map.root.getBoundingClientRect();
    const c = this.controls.getBoundingClientRect();
    if (!c.width) return [0, 0, 0, 0];
    return [c.left - m.left - 4, c.top - m.top - 4, c.right - m.left + 4, c.bottom - m.top + 4];
  }

  /** Whether a gesture, a wheel burst or an animated step is moving the map. */
  get moving(): boolean {
    return this.dragging || this.raf !== 0 || performance.now() - this.wheelAt < WHEEL_MS;
  }

  get zoomed(): boolean {
    return this.zoom.z > MIN_ZOOM + 1e-3;
  }

  /** The whole world again. */
  reset(animate = false) {
    this.to(NO_ZOOM, animate);
  }

  /** Keys on the focused, grown map; true when one was used. */
  key(key: string): boolean {
    const [w, h, content] = this.box();
    if (key === '+' || key === '=') this.step(STEP);
    else if (key === '-' || key === '_') this.step(1 / STEP);
    else if (key === '0') this.reset(true);
    else if (key.startsWith('Arrow') && this.zoomed) {
      const d = {
        ArrowLeft: [PAN_STEP, 0],
        ArrowRight: [-PAN_STEP, 0],
        ArrowUp: [0, PAN_STEP],
        ArrowDown: [0, -PAN_STEP],
      }[key];
      if (!d) return false;
      this.to(panBy(this.zoom, d[0], d[1], w, h, content), true);
    } else return false;
    return true;
  }

  private box(): [number, number, Rect] {
    const w = this.map.root.clientWidth;
    const h = this.map.root.clientHeight;
    return [w, h, this.content(fitView(w, h))];
  }

  private content(fit: View): Rect {
    return [fit.x, fit.y, fit.x + BASE_W * fit.k, fit.y + BASE_H * fit.k];
  }

  private step(factor: number) {
    const [w, h, content] = this.box();
    this.to(zoomAt(this.zoom, factor, w / 2, h / 2, w, h, content), true);
  }

  private to(target: Zoom, animate: boolean) {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (!animate || this.reduced.matches) {
      this.set(target);
      return;
    }
    const from = this.zoom;
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / ANIMATE_MS);
      this.raf = t < 1 ? requestAnimationFrame(frame) : 0;
      this.set(mixZoom(from, target, 1 - (1 - t) ** 3));
    };
    this.raf = requestAnimationFrame(frame);
  }

  private set(zoom: Zoom) {
    this.zoom = zoom;
    this.sync();
    this.changed();
  }

  private sync() {
    this.buttons.in.disabled = this.zoom.z >= MAX_ZOOM - 1e-3;
    this.buttons.out.disabled = this.buttons.reset.disabled = !this.zoomed;
    this.map.root.classList.toggle('is-zoomed', this.zoomed);
  }

  private local(e: MouseEvent): Point {
    const r = this.map.root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private wheel(e: WheelEvent) {
    if (!this.map.expanded) return;
    e.preventDefault();
    e.stopPropagation();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.map.root.clientHeight : 1;
    // A trackpad pinch arrives as a wheel with ctrlKey and small deltas.
    const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.002));
    this.wheelAt = performance.now();
    const [w, h, content] = this.box();
    const p = this.local(e);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.set(zoomAt(this.zoom, factor, p.x, p.y, w, h, content));
  }

  private down(e: PointerEvent) {
    if (!this.map.expanded || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.swallowClick = false;
    this.pointers.set(e.pointerId, this.local(e));
    if (this.pointers.size === 1) {
      this.start = this.local(e);
      this.dragging = false;
    } else {
      this.dragging = true; // a second finger: a pinch, never a pick
    }
    this.map.root.setPointerCapture?.(e.pointerId);
  }

  private move(e: PointerEvent) {
    const last = this.pointers.get(e.pointerId);
    if (!last) return;
    const p = this.local(e);
    const [w, h, content] = this.box();
    if (this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.entries()];
      const from: [Point, Point] = [a[1], b[1]];
      const to: [Point, Point] = [a[0] === e.pointerId ? p : a[1], b[0] === e.pointerId ? p : b[1]];
      this.pointers.set(e.pointerId, p);
      this.set(pinch(this.zoom, from, to, w, h, content));
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (!this.dragging && this.start) {
      const slop = e.pointerType === 'mouse' ? DRAG_MOUSE : DRAG_TOUCH;
      if (Math.hypot(p.x - this.start.x, p.y - this.start.y) < slop) return;
      this.dragging = true;
      this.map.root.classList.add('is-panning');
    }
    if (this.dragging) this.set(panBy(this.zoom, p.x - last.x, p.y - last.y, w, h, content));
  }

  private up(e: PointerEvent) {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.dragging) this.swallowClick = true;
    if (this.pointers.size) return;
    this.dragging = false;
    this.start = null;
    this.map.root.classList.remove('is-panning');
  }
}
