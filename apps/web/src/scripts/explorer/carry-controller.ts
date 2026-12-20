// The press-and-carry gesture, independent of what is carried and where it
// lands: pointer listeners, the touch long press, feeding the pure state
// machine (lib/explorer/carry.ts), the ghost that follows the pointer, edge
// auto-scroll on an animation frame loop, and cleanup. What a drop means is
// the CarryTarget's business; drag.ts supplies the street one. Imported only
// from drag.ts, so it loads with the drag chunk.

import { edgeSpeed } from '../../lib/explorer/autoscroll';
import {
  autoScrollStep,
  carryStep,
  frameDelta,
  LONG_PRESS_MS,
  overSlot,
  type CarryEvent,
  type CarryState,
} from '../../lib/explorer/carry';

/** Where a carry can land, and what landing does. */
export interface CarryTarget<T> {
  /** The drag starts: read and draw the targets. false abandons the press (nothing to drop on). */
  begin(): boolean;
  /** The target under the pointer, on every move and auto-scroll frame off the source slot. */
  resolve(clientX: number, clientY: number): T | null;
  highlight(target: T | null): void;
  /** Rejects when the drop fails: the ghost then flies home. */
  drop(target: T): Promise<void>;
  /** The drag ended (drop or cancel), right after its listeners go: remove what begin drew. */
  end(): void;
  /** Whether holding the pointer near the viewport edges scrolls the page. */
  readonly autoScroll: boolean;
  /** Cloned into the ghost when the drag begins. */
  readonly ghostArt: SVGSVGElement;
  /** A fixed tilt of the ghost in degrees, added to its swing. */
  readonly ghostTilt?: number;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Swallows the click that ends a drag (it would open the hint), once. */
export function swallowNextClick() {
  const controller = new AbortController();
  const { signal } = controller;
  window.addEventListener(
    'click',
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      controller.abort();
    },
    { capture: true, signal },
  );
  // No click came (the pointer was released elsewhere): the next press clears it.
  window.addEventListener('pointerdown', () => controller.abort(), { capture: true, signal });
}

/** The carried art that follows the pointer, with a swing that lags its motion. */
class Ghost {
  readonly el: HTMLDivElement;
  private figure: HTMLDivElement;
  private x = 0;
  private y = 0;
  private swing = 0;
  private swingVelocity = 0;
  private lastX = 0;
  private lastT = 0;

  constructor(
    source: SVGSVGElement,
    private readonly tilt = 0,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'explorer-ghost';
    this.el.setAttribute('data-explorer-ui', '');
    this.el.setAttribute('aria-hidden', 'true');
    this.figure = document.createElement('div');
    this.figure.className = 'explorer-ghost__figure';
    this.figure.dataset.pose = 'carried';
    const art = source.cloneNode(true) as SVGSVGElement;
    art.setAttribute('width', '30');
    art.setAttribute('height', '42');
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

  /** Puts the ghost at a slot (feet at its bottom centre) with no swing. */
  placeAt(rect: DOMRect) {
    this.x = rect.left + rect.width / 2;
    this.y = rect.bottom - 2;
    this.render();
  }

  settle() {
    this.swing *= 0.85;
    this.render();
  }

  private render() {
    this.el.style.transform = `translate(${this.x}px, ${this.y}px)`;
    this.figure.style.transform = `rotate(${(this.tilt + this.swing).toFixed(2)}deg)`;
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

  /** Flies back to the source slot, then removes itself. */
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

/**
 * Flies a copy of `art` from one slot to another (260 ms, none with reduced
 * motion), for moves made without a drag: the crowbar button's toggle.
 */
export function flyArt(art: SVGSVGElement, from: DOMRect, to: DOMRect, tilt = 0): Promise<void> {
  const ghost = new Ghost(art, tilt);
  ghost.placeAt(from);
  return ghost.flyTo(to);
}

/** The one carry in progress, from the press until it drops, cancels or is abandoned. */
let carrying: Carry<unknown> | null = null;

class Carry<T> {
  private state: CarryState = 'pending';
  private readonly controller = new AbortController();
  private readonly pointerId: number;
  private readonly startX: number;
  private readonly startY: number;
  private x: number;
  private y: number;
  private readonly coarse: boolean;
  private longPress = 0;
  private raf = 0;
  private lastFrame = 0;
  /** Sub-pixel auto-scroll carried between frames, so slow speeds still move. */
  private scrollCarry = 0;
  private ghost: Ghost | null = null;
  /** What a drop would land on. */
  private over: T | null = null;

  constructor(
    private readonly source: HTMLElement,
    event: PointerEvent,
    private readonly target: CarryTarget<T>,
  ) {
    this.pointerId = event.pointerId;
    this.startX = this.x = event.clientX;
    this.startY = this.y = event.clientY;
    this.coarse = event.pointerType === 'touch';
    const { signal } = this.controller;
    source.addEventListener('pointermove', (e) => this.onMove(e), { signal });
    const up = () => this.step({ type: 'up', overTarget: this.over !== null });
    source.addEventListener('pointerup', up, { signal });
    source.addEventListener('pointercancel', () => this.step({ type: 'cancel' }), { signal });
    source.addEventListener('lostpointercapture', up, { signal });
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.step({ type: 'cancel' }), {
      signal,
    });
    if (this.coarse) {
      // Counted from the press, not from when this chunk finished loading.
      const held = Math.max(0, performance.now() - event.timeStamp);
      this.longPress = window.setTimeout(
        () => this.step({ type: 'longpress' }),
        Math.max(0, LONG_PRESS_MS - held),
      );
    }
  }

  /** Feeds the gesture state machine (lib/explorer/carry.ts) and runs what it decides. */
  private step(event: CarryEvent) {
    const { state, action } = carryStep(this.state, event);
    this.state = state;
    if (action === 'begin') this.begin();
    else if (action === 'abandon') this.abandon();
    else if (action === 'drop') void this.drop(this.over!);
    else if (action === 'cancel') this.cancel();
  }

  private onMove(event: PointerEvent) {
    this.x = event.clientX;
    this.y = event.clientY;
    if (this.state === 'dragging') {
      this.track(event.timeStamp);
      return;
    }
    const distance = Math.hypot(this.x - this.startX, this.y - this.startY);
    this.step({ type: 'move', distance, coarse: this.coarse });
  }

  private begin() {
    window.clearTimeout(this.longPress);
    if (!this.target.begin()) {
      this.state = 'done';
      this.abandon();
      return;
    }
    if (this.coarse) navigator.vibrate?.(10);

    const root = document.documentElement;
    root.classList.add('explorer-dragging');
    this.source.toggleAttribute('data-carried', true);
    this.ghost = new Ghost(this.target.ghostArt, this.target.ghostTilt);
    const { signal } = this.controller;
    // Touch: keep the page from panning or pulling to refresh under the finger.
    document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false, signal });
    this.track(performance.now());
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Auto-scroll near the viewport edges, also while the pointer is held still. */
  private frame(t: number) {
    if (this.state !== 'dragging') return;
    const dt = frameDelta(this.lastFrame, t);
    this.lastFrame = t;
    const speed = this.target.autoScroll
      ? edgeSpeed(this.y, window.innerHeight, { coarse: this.coarse })
      : 0;
    const { scroll, carry, moving } = autoScrollStep(this.scrollCarry, speed, dt);
    this.scrollCarry = carry;
    if (moving) {
      if (scroll) window.scrollBy({ top: scroll, behavior: 'instant' });
      this.track(t);
    } else {
      this.ghost?.settle();
    }
    this.raf = requestAnimationFrame((next) => this.frame(next));
  }

  private track(t: number) {
    this.ghost?.moveTo(this.x, this.y, t);
    // Back over its own slot: no drop, so letting go puts it back.
    this.over = overSlot(this.source.getBoundingClientRect(), this.x, this.y)
      ? null
      : this.target.resolve(this.x, this.y);
    this.target.highlight(this.over);
    this.ghost?.setTargeted(this.over !== null);
  }

  /** Ends a drag: listeners, the target's drawing and pointer capture go, and the closing click is swallowed. */
  private cleanup() {
    window.clearTimeout(this.longPress);
    cancelAnimationFrame(this.raf);
    this.controller.abort();
    this.target.end();
    document.documentElement.classList.remove('explorer-dragging');
    if (this.source.hasPointerCapture(this.pointerId))
      this.source.releasePointerCapture(this.pointerId);
    swallowNextClick();
    if (carrying === this) carrying = null;
  }

  /** Released before a drag began: leave it to the click handler. */
  private abandon() {
    window.clearTimeout(this.longPress);
    this.controller.abort();
    if (carrying === this) carrying = null;
  }

  private cancel() {
    this.cleanup();
    const ghost = this.ghost;
    void (ghost ? ghost.flyTo(this.source.getBoundingClientRect()) : Promise.resolve()).then(() => {
      this.source.removeAttribute('data-carried');
    });
  }

  private async drop(over: T) {
    this.cleanup();
    const ghost = this.ghost;
    ghost?.setPose('landing');
    ghost?.setTargeted(false);
    ghost?.setBusy(true);
    try {
      await this.target.drop(over);
      ghost?.remove();
      this.source.removeAttribute('data-carried');
    } catch {
      ghost?.setBusy(false);
      await ghost?.flyTo(this.source.getBoundingClientRect());
      this.source.removeAttribute('data-carried');
    }
  }
}

/**
 * Arms a carry from a press on source, which must hold the pointer's capture.
 * It becomes a drag once the gesture says so (lib/explorer/carry.ts); a press
 * that never becomes one is left to the click handler. Ignored while a carry
 * is in progress.
 */
export function startCarry<T>(source: HTMLElement, event: PointerEvent, target: CarryTarget<T>) {
  if (carrying) return;
  carrying = new Carry(source, event, target);
}

/** Whether a press is armed or a drag is in progress. */
export function isCarrying(): boolean {
  return carrying !== null;
}
