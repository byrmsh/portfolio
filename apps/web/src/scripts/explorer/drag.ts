// Carrying the figure onto the page (plan 2.4): pick-up, drop highlighting,
// edge auto-scroll, drop or cancel, and the click/keyboard path through the
// hint. Loaded on first interaction with the figure; it starts loading the
// 3D session as soon as a drag begins so three.js arrives during the drag.

import './drag.css';
import { edgeSpeed } from '../../lib/explorer/autoscroll';
import { blockAtPoint } from '../../lib/explorer/blocks';
import { planCity } from '../../lib/explorer/city';
import type { BlockSpec, ExplorerEntry, Rect } from '../../lib/explorer/types';
import { DropOverlay } from './drop-overlay';
import { readLabels } from './labels';
import { readPage, type PageReading } from './layout-reader';
import { dismissHint, openHint, showToast } from './ui';

type SessionModule = typeof import('./scene/session');

let sessionModule: Promise<SessionModule> | null = null;

function loadSession(): Promise<SessionModule> {
  sessionModule ??= import('./scene/session').catch((error: unknown) => {
    sessionModule = null;
    throw error;
  });
  return sessionModule;
}

const MOUSE_SLOP = 4;
const TOUCH_SLOP = 8;
const LONG_PRESS_MS = 250;
const DROP_REACH = 36;

let carrying: Carry | null = null;
let entering = false;
let suppressClickUntil = 0;

/** Where a block is on the page right now; the fixed nav moves with the scroll. */
function liveRect(block: BlockSpec): Rect {
  const y = block.rect.y + block.crop.y0 + (block.fixed ? window.scrollY : 0);
  return { x: block.rect.x, y, w: block.rect.w, h: block.crop.y1 - block.crop.y0 };
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The figure that follows the pointer, with a swing that lags its motion. */
class Ghost {
  readonly el: HTMLDivElement;
  private figure: HTMLDivElement;
  private x = 0;
  private y = 0;
  private swing = 0;
  private swingVelocity = 0;
  private lastX = 0;
  private lastT = 0;

  constructor(source: SVGSVGElement) {
    this.el = document.createElement('div');
    this.el.className = 'explorer-ghost';
    this.el.setAttribute('data-explorer-ui', '');
    this.el.setAttribute('aria-hidden', 'true');
    this.figure = document.createElement('div');
    this.figure.className = 'explorer-ghost__figure';
    this.figure.dataset.pose = 'carried';
    const art = source.cloneNode(true) as SVGSVGElement;
    art.setAttribute('width', '36');
    art.setAttribute('height', '48');
    this.figure.append(art);
    const shadow = document.createElement('div');
    shadow.className = 'explorer-ghost__shadow';
    this.el.append(shadow, this.figure);
    document.body.append(this.el);
  }

  moveTo(x: number, y: number, t: number) {
    const dt = Math.max(1, t - this.lastT);
    const vx = (x - this.lastX) / dt; // px per ms
    this.lastX = x;
    this.lastT = t;
    // Spring towards a tilt proportional to horizontal speed.
    const target = Math.max(-25, Math.min(25, -vx * 50));
    this.swingVelocity += (target - this.swing) * 0.25;
    this.swingVelocity *= 0.7;
    this.swing += this.swingVelocity;
    this.x = x;
    this.y = y;
    this.render();
  }

  settle() {
    this.swing *= 0.85;
    this.render();
  }

  private render() {
    this.el.style.transform = `translate(${this.x}px, ${this.y}px)`;
    this.figure.style.transform = `rotate(${this.swing.toFixed(2)}deg)`;
  }

  setTargeted(on: boolean) {
    this.el.classList.toggle('is-targeted', on);
  }

  setPose(pose: 'carried' | 'landing') {
    this.figure.dataset.pose = pose;
  }

  setBusy(on: boolean) {
    this.el.classList.toggle('is-busy', on);
  }

  /** Flies back to the footer slot, then removes itself. */
  async flyTo(rect: DOMRect) {
    const x = rect.left + rect.width / 2;
    const y = rect.bottom - 2;
    const animation = this.el.animate(
      [
        { transform: this.el.style.transform },
        { transform: `translate(${x}px, ${y}px) scale(0.62)` },
      ],
      { duration: reducedMotion() ? 0 : 260, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'forwards' },
    );
    await animation.finished.catch(() => {});
    this.el.remove();
  }

  remove() {
    this.el.remove();
  }
}

class Carry {
  private state: 'pending' | 'dragging' | 'done' = 'pending';
  private readonly controller = new AbortController();
  private readonly startX: number;
  private readonly startY: number;
  private x: number;
  private y: number;
  private readonly coarse: boolean;
  private longPress = 0;
  private raf = 0;
  private lastFrame = 0;
  private reading: PageReading | null = null;
  private overlay: DropOverlay | null = null;
  private ghost: Ghost | null = null;
  private target: BlockSpec | null = null;

  constructor(
    private readonly figure: HTMLButtonElement,
    event: PointerEvent,
  ) {
    this.startX = this.x = event.clientX;
    this.startY = this.y = event.clientY;
    this.coarse = event.pointerType === 'touch';
    const { signal } = this.controller;
    figure.addEventListener('pointermove', (e) => this.onMove(e), { signal });
    figure.addEventListener('pointerup', () => this.onUp(), { signal });
    figure.addEventListener('pointercancel', () => this.cancel(), { signal });
    figure.addEventListener('lostpointercapture', () => this.state !== 'done' && this.onUp(), {
      signal,
    });
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.cancel(), { signal });
    if (this.coarse) {
      this.longPress = window.setTimeout(() => this.begin(), LONG_PRESS_MS);
    }
  }

  private onMove(event: PointerEvent) {
    this.x = event.clientX;
    this.y = event.clientY;
    const moved = Math.hypot(this.x - this.startX, this.y - this.startY);
    if (this.state === 'pending') {
      if (this.coarse && moved > TOUCH_SLOP) this.abandon();
      else if (!this.coarse && moved > MOUSE_SLOP) this.begin();
      return;
    }
    if (this.state === 'dragging') this.track(event.timeStamp);
  }

  private begin() {
    if (this.state !== 'pending') return;
    window.clearTimeout(this.longPress);
    const reading = readPage();
    if (!reading?.blocks.length) {
      this.abandon();
      return;
    }
    this.state = 'dragging';
    this.reading = reading;
    dismissHint();
    void loadSession().catch(() => {});
    if (this.coarse) navigator.vibrate?.(10);

    const root = document.documentElement;
    root.classList.add('explorer-dragging');
    this.figure.toggleAttribute('data-carried', true);
    const art = this.figure.querySelector('svg');
    if (art) this.ghost = new Ghost(art);
    this.overlay = new DropOverlay(reading.blocks, readLabels().drop_here);
    const { signal } = this.controller;
    // Touch: keep the page from panning or pulling to refresh under the finger.
    document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false, signal });
    window.addEventListener('scroll', () => this.overlay?.sync(), { passive: true, signal });
    this.track(performance.now());
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Auto-scroll near the viewport edges, also while the pointer is held still. */
  private frame(t: number) {
    if (this.state !== 'dragging') return;
    const dt = this.lastFrame ? Math.min(0.05, (t - this.lastFrame) / 1000) : 0;
    this.lastFrame = t;
    const speed = edgeSpeed(this.y, window.innerHeight, { coarse: this.coarse });
    if (speed && dt) {
      window.scrollBy({ top: speed * dt, behavior: 'instant' });
      this.track(t);
    } else {
      this.ghost?.settle();
    }
    this.raf = requestAnimationFrame((next) => this.frame(next));
  }

  private track(t: number) {
    this.ghost?.moveTo(this.x, this.y, t);
    const overOrigin = this.figure.getBoundingClientRect();
    const onSlot =
      this.x >= overOrigin.left - 8 &&
      this.x <= overOrigin.right + 8 &&
      this.y >= overOrigin.top - 8 &&
      this.y <= overOrigin.bottom + 8;
    const docX = this.x + window.scrollX;
    const docY = this.y + window.scrollY;
    this.target = onSlot
      ? null
      : blockAtPoint(this.reading!.blocks, docX, docY, DROP_REACH, liveRect);
    this.overlay?.setActive(this.target);
    this.overlay?.sync();
    this.ghost?.setTargeted(!!this.target);
  }

  private onUp() {
    if (this.state === 'pending') {
      this.abandon();
      return;
    }
    if (this.state !== 'dragging') return;
    if (this.target) void this.drop(this.target);
    else this.cancel();
  }

  private cleanup() {
    this.state = 'done';
    window.clearTimeout(this.longPress);
    cancelAnimationFrame(this.raf);
    this.controller.abort();
    this.overlay?.destroy();
    document.documentElement.classList.remove('explorer-dragging');
    suppressClickUntil = performance.now() + 500;
    if (carrying === this) carrying = null;
  }

  /** Released before a drag began: leave it to the click handler. */
  private abandon() {
    this.state = 'done';
    window.clearTimeout(this.longPress);
    this.controller.abort();
    if (carrying === this) carrying = null;
  }

  cancel() {
    if (this.state === 'pending') return this.abandon();
    if (this.state !== 'dragging') return;
    this.cleanup();
    const ghost = this.ghost;
    void (ghost ? ghost.flyTo(this.figure.getBoundingClientRect()) : Promise.resolve()).then(() => {
      this.figure.removeAttribute('data-carried');
    });
  }

  private async drop(block: BlockSpec) {
    this.cleanup();
    const ghost = this.ghost;
    ghost?.setPose('landing');
    ghost?.setTargeted(false);
    ghost?.setBusy(true);
    try {
      await enter(this.figure, this.reading!, block);
      ghost?.remove();
      this.figure.removeAttribute('data-carried');
    } catch {
      ghost?.setBusy(false);
      await ghost?.flyTo(this.figure.getBoundingClientRect());
      this.figure.removeAttribute('data-carried');
    }
  }
}

/** Plans the city and opens the 3D session at the block's building. */
async function enter(figure: HTMLButtonElement, reading: PageReading, block: BlockSpec) {
  if (entering) return;
  entering = true;
  const labels = readLabels();
  try {
    const plan = planCity(reading.blocks);
    const building = plan.buildings.find((b) => b.blockId === block.id) ?? plan.buildings[0];
    const entry: ExplorerEntry = {
      plan,
      buildingId: building.id,
      origin: {
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        vw: window.innerWidth,
        vh: window.innerHeight,
      },
    };
    let session: SessionModule;
    try {
      session = await loadSession();
    } catch (error) {
      showToast(labels.load_failed);
      throw error;
    }
    await session.enterExplorer(entry, { elements: reading.elements, labels, figure });
  } catch (error) {
    if (error instanceof Error && error.message === 'no-webgl') showToast(labels.no_webgl);
    else if (!(error instanceof Error && error.message === 'aborted'))
      showToast(labels.load_failed);
    throw error;
  } finally {
    entering = false;
  }
}

/** Called by bootstrap.ts on pointerdown. */
export function pressFigure(figure: HTMLButtonElement, event: PointerEvent) {
  if (carrying || entering) return;
  // Released before this module finished loading: it was a click.
  if (!figure.hasPointerCapture(event.pointerId)) return;
  carrying = new Carry(figure, event);
}

/** Called by bootstrap.ts on click: opens the hint, unless the click ended a drag. */
export function clickFigure(figure: HTMLButtonElement, event: MouseEvent) {
  if (performance.now() < suppressClickUntil || carrying || entering) {
    event.preventDefault();
    return;
  }
  const labels = readLabels();
  void loadSession().catch(() => {});
  openHint(
    figure,
    labels.hint,
    labels.explore_here,
    () => void exploreFromViewport(figure),
    event.detail === 0, // keyboard activation: move focus into the bubble
  );
}

/** The keyboard path: enter at the block nearest the middle of the viewport. */
async function exploreFromViewport(figure: HTMLButtonElement) {
  const reading = readPage();
  if (!reading?.blocks.length) return;
  const cx = window.scrollX + window.innerWidth / 2;
  const cy = window.scrollY + window.innerHeight / 2;
  const block = blockAtPoint(reading.blocks, cx, cy, Infinity, liveRect);
  if (!block) return;
  figure.toggleAttribute('data-busy', true);
  try {
    await enter(figure, reading, block);
  } catch {
    // The toast already explains what went wrong.
  } finally {
    figure.removeAttribute('data-busy');
  }
}
