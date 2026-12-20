// A small map in a screen corner that grows while it is used (plan R3.5):
// the street minimap at the bottom left, and later the guess-country map at
// the bottom right. It owns only the box, its canvas and its input; what it
// shows comes from a draw callback.
//
// Pointer: hovering grows it, leaving shrinks it, a click picks a point.
// Touch: a tap on the small map grows it, a tap on the grown map picks, and a
// tap anywhere outside shrinks it again. Keyboard: Enter or Space toggles the
// size and Escape shrinks it; on the grown map, keys go to the onKey hook
// first, so a map can offer keyboard picking (a cursor moved with the arrows).

import './inset-map.css';

export interface InsetMapOptions {
  corner: 'bottom-left' | 'bottom-right';
  /** Accessible name of the map. */
  label: string;
  /**
   * Shown under the canvas, which is transparent wherever draw() leaves it
   * clear (the street map puts a copy of the page here and moves it itself).
   */
  backdrop?: HTMLElement;
  /**
   * The element whose hover grows the map and outside which a tap shrinks it
   * (default the map itself): the guess panel's whole card, so moving to its
   * Submit button keeps the map grown.
   */
  hoverRoot?: HTMLElement;
  /** Placed in the flow of its parent rather than in a screen corner. */
  inline?: boolean;
  /** Draws the map into a context already scaled to CSS px. */
  draw(ctx: CanvasRenderingContext2D, width: number, height: number, view: InsetMapView): void;
  /** A point picked on the grown map, in CSS px from the map's top left. */
  onPick?(x: number, y: number, view: InsetMapView): void;
  /**
   * Keyboard picking: each key pressed while the grown map has focus, before
   * the map's own Enter/Space toggle. Return true when the key was used; the
   * map then prevents its default, so the 3D view and the session ignore it.
   */
  onKey?(key: string, view: InsetMapView): boolean;
  /** Called after the map grows or shrinks. */
  onToggle?(expanded: boolean): void;
}

export interface InsetMapView {
  expanded: boolean;
  /** The pointer over the map, in CSS px, while it hovers. */
  hover: { x: number; y: number } | null;
}

export class InsetMap {
  readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly controller = new AbortController();
  private readonly view: InsetMapView = { expanded: false, hover: null };
  private raf = 0;
  private readonly resizes: ResizeObserver;
  private sizing = 0;
  private toggledAt = -Infinity;

  constructor(
    parent: HTMLElement,
    private readonly o: InsetMapOptions,
  ) {
    const root = document.createElement('div');
    root.className = `inset-map inset-map--${o.corner}${o.inline ? ' inset-map--inline' : ''}`;
    root.tabIndex = 0;
    root.setAttribute('role', 'button');
    root.setAttribute('aria-label', o.label);
    root.setAttribute('aria-expanded', 'false');
    root.setAttribute('data-explorer-ui', '');
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    if (o.backdrop) root.append(o.backdrop);
    root.append(this.canvas);
    parent.append(root);
    this.root = root;
    this.ctx = this.canvas.getContext('2d')!;

    const { signal } = this.controller;
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const area = o.hoverRoot ?? root;
    area.addEventListener(
      'pointerenter',
      (e) => e.pointerType === 'mouse' && fine.matches && this.setExpanded(true),
      { signal },
    );
    area.addEventListener(
      'pointerleave',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        this.view.hover = null;
        if (fine.matches) this.setExpanded(false);
        else this.redraw();
      },
      { signal },
    );
    if (area !== root)
      root.addEventListener(
        'pointerleave',
        () => {
          this.view.hover = null;
          this.redraw();
        },
        { signal },
      );
    root.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        this.view.hover = this.local(e);
        this.redraw();
      },
      { signal },
    );
    root.addEventListener(
      'pointerdown',
      (e) => {
        // Keep the 3D view behind from treating this as a look-drag.
        e.stopPropagation();
      },
      { signal },
    );
    root.addEventListener(
      'click',
      (e) => {
        if (e.detail === 0) return; // keyboard: handled by keydown
        if (!this.view.expanded) {
          this.setExpanded(true);
          return;
        }
        const p = this.local(e);
        this.o.onPick?.(p.x, p.y, this.view);
      },
      { signal },
    );
    root.addEventListener(
      'keydown',
      (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (this.view.expanded && this.o.onKey?.(e.key, this.view)) {
          e.preventDefault();
          return;
        }
        if (e.key === 'Escape' && this.view.expanded) {
          e.preventDefault(); // shrink the map; the session leaves on the next Escape
          this.setExpanded(false);
          return;
        }
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        this.setExpanded(!this.view.expanded);
      },
      { signal },
    );
    area.addEventListener(
      'focusout',
      (e) =>
        !area.contains(e.relatedTarget as Node | null) &&
        !area.matches(':hover') &&
        this.setExpanded(false),
      { signal },
    );
    // A tap outside the grown map shrinks it.
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.view.expanded && !area.contains(e.target as Node)) this.setExpanded(false);
      },
      { signal, capture: true },
    );
    // The grow and shrink transitions: the map is resizing while one runs.
    const size = (e: TransitionEvent) => e.target === root && /width|height/.test(e.propertyName);
    root.addEventListener('transitionrun', (e) => size(e) && this.sizing++, { signal });
    for (const type of ['transitionend', 'transitioncancel'] as const)
      root.addEventListener(
        type,
        (e) => {
          if (!size(e)) return;
          this.sizing = Math.max(0, this.sizing - 1);
          this.redraw();
        },
        { signal },
      );
    this.resizes = new ResizeObserver(() => this.redraw());
    this.resizes.observe(root);
    signal.addEventListener('abort', () => cancelAnimationFrame(this.raf));
  }

  /** Whether the map is growing or shrinking. */
  get resizing(): boolean {
    // Also just after a toggle: the transition's first event comes a frame late.
    return this.sizing > 0 || performance.now() - this.toggledAt < 100;
  }

  get expanded(): boolean {
    return this.view.expanded;
  }

  setExpanded(on: boolean) {
    if (this.view.expanded === on) return;
    this.view.expanded = on;
    // Only when it animates (reduced motion turns the transition off).
    if (parseFloat(getComputedStyle(this.root).transitionDuration) > 0)
      this.toggledAt = performance.now();
    this.root.classList.toggle('is-expanded', on);
    this.root.setAttribute('aria-expanded', String(on));
    this.o.onToggle?.(on);
    this.redraw();
  }

  /** Schedules a redraw on the next frame (cheap to call often). */
  redraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.paint();
    });
  }

  private paint() {
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
    this.o.draw(this.ctx, w, h, this.view);
  }

  private local(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  dispose() {
    this.controller.abort();
    this.resizes.disconnect();
    this.canvas.width = this.canvas.height = 0;
    this.root.remove();
  }
}
