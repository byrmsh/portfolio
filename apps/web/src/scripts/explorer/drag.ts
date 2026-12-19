// Carrying the figure onto the page (plan 2.4, R3.4): pick-up, the town's
// streets lit up over the page with the drop snapping to the nearest one,
// edge auto-scroll, drop or cancel, and the click/keyboard path through the
// hint. Loaded on first interaction with the figure; it starts loading the
// 3D session as soon as a drag begins so three.js arrives during the drag.

import './drag.css';
import { edgeSpeed } from '../../lib/explorer/autoscroll';
import {
  carryStep,
  LONG_PRESS_MS,
  type CarryEvent,
  type CarryState,
} from '../../lib/explorer/carry';
import { planCity } from '../../lib/explorer/city';
import { nearestNodeOnPage } from '../../lib/explorer/streets';
import type { CityPlan, ExplorerEntry } from '../../lib/explorer/types';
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

let carrying: Carry | null = null;
let entering = false;

/** Swallows the click that ends a drag (it would open the hint), once. */
function swallowNextClick() {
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

/** The town for what the page shows now. */
function planPage(reading: PageReading): CityPlan {
  return planCity(reading.blocks, {
    pageWidth: document.documentElement.scrollWidth,
    pageKey: location.pathname,
  });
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
  private reading: PageReading | null = null;
  private plan: CityPlan | null = null;
  private overlay: DropOverlay | null = null;
  private ghost: Ghost | null = null;
  /** The street checkpoint a drop would land on. */
  private target: number | null = null;

  constructor(
    private readonly figure: HTMLButtonElement,
    event: PointerEvent,
  ) {
    this.pointerId = event.pointerId;
    this.startX = this.x = event.clientX;
    this.startY = this.y = event.clientY;
    this.coarse = event.pointerType === 'touch';
    const { signal } = this.controller;
    figure.addEventListener('pointermove', (e) => this.onMove(e), { signal });
    const up = () => this.step({ type: 'up', overTarget: this.target !== null });
    figure.addEventListener('pointerup', up, { signal });
    figure.addEventListener('pointercancel', () => this.step({ type: 'cancel' }), { signal });
    figure.addEventListener('lostpointercapture', up, { signal });
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.step({ type: 'cancel' }), {
      signal,
    });
    if (this.coarse) {
      this.longPress = window.setTimeout(() => this.step({ type: 'longpress' }), LONG_PRESS_MS);
    }
  }

  /** Feeds the gesture state machine (lib/explorer/carry.ts) and runs what it decides. */
  private step(event: CarryEvent) {
    const { state, action } = carryStep(this.state, event);
    this.state = state;
    if (action === 'begin') this.begin();
    else if (action === 'abandon') this.abandon();
    else if (action === 'drop') void this.drop(this.target!);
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
    const reading = readPage();
    if (!reading?.blocks.length) {
      this.state = 'done';
      this.abandon();
      return;
    }
    this.reading = reading;
    this.plan = planPage(reading);
    dismissHint();
    void loadSession().catch(() => {});
    if (this.coarse) navigator.vibrate?.(10);

    const root = document.documentElement;
    root.classList.add('explorer-dragging');
    this.figure.toggleAttribute('data-carried', true);
    const art = this.figure.querySelector('svg');
    if (art) this.ghost = new Ghost(art);
    this.overlay = new DropOverlay(this.plan.graph);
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
      this.scrollCarry += speed * dt;
      const whole = Math.trunc(this.scrollCarry);
      this.scrollCarry -= whole;
      if (whole) window.scrollBy({ top: whole, behavior: 'instant' });
      this.track(t);
    } else {
      this.scrollCarry = 0;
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
    // Anywhere on the page snaps to the nearest street; over a block, the street beside it.
    this.target = onSlot
      ? null
      : nearestNodeOnPage(this.plan!.graph, docX, docY, this.overlay?.targets);
    this.overlay?.setActive(this.target);
    this.overlay?.sync();
    this.ghost?.setTargeted(this.target !== null);
  }

  /** Ends a drag: listeners, overlay and pointer capture go, and the closing click is swallowed. */
  private cleanup() {
    window.clearTimeout(this.longPress);
    cancelAnimationFrame(this.raf);
    this.controller.abort();
    this.overlay?.destroy();
    document.documentElement.classList.remove('explorer-dragging');
    if (this.figure.hasPointerCapture(this.pointerId))
      this.figure.releasePointerCapture(this.pointerId);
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
    void (ghost ? ghost.flyTo(this.figure.getBoundingClientRect()) : Promise.resolve()).then(() => {
      this.figure.removeAttribute('data-carried');
    });
  }

  private async drop(nodeId: number) {
    this.cleanup();
    const ghost = this.ghost;
    ghost?.setPose('landing');
    ghost?.setTargeted(false);
    ghost?.setBusy(true);
    try {
      await enter(this.figure, this.reading!, this.plan!, nodeId);
      ghost?.remove();
      this.figure.removeAttribute('data-carried');
    } catch {
      ghost?.setBusy(false);
      await ghost?.flyTo(this.figure.getBoundingClientRect());
      this.figure.removeAttribute('data-carried');
    }
  }
}

/** Opens the 3D session at a street checkpoint. */
async function enter(
  figure: HTMLButtonElement,
  reading: PageReading,
  plan: CityPlan,
  startNode: number,
) {
  if (entering) return;
  entering = true;
  const labels = readLabels();
  // Until the session exists and listens for itself, Escape or back while its
  // chunk downloads (the spinner) cancels the entry at once. Both entry paths
  // (a drop, and the hint's explore button) come through here.
  const cancel = new AbortController();
  const { signal } = cancel;
  const listening = new AbortController();
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      cancel.abort();
    },
    { signal: listening.signal },
  );
  window.addEventListener('popstate', () => cancel.abort(), { signal: listening.signal });
  try {
    const entry: ExplorerEntry = { plan, startNode };
    const aborted = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
    );
    // The download carries on after a cancel, so the next entry finds it cached.
    const session = await Promise.race([loadSession(), aborted]);
    listening.abort();
    await session.enterExplorer(entry, { elements: reading.elements, labels, figure });
  } catch (error) {
    if (error instanceof Error && error.message === 'no-webgl') showToast(labels.no_webgl);
    else if (!(error instanceof Error && error.message === 'aborted'))
      showToast(labels.load_failed);
    throw error;
  } finally {
    listening.abort();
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

/** Called by bootstrap.ts on click (a click that ended a drag never gets here): opens the hint. */
export function clickFigure(figure: HTMLButtonElement, event: MouseEvent) {
  // Also while the street is opening or open: the hint must not appear over it.
  if (carrying || entering || document.documentElement.classList.contains('explorer-active'))
    return;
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

/** The keyboard path: enter at the street nearest the middle of the viewport. */
async function exploreFromViewport(figure: HTMLButtonElement) {
  const reading = readPage();
  if (!reading?.blocks.length) return;
  const plan = planPage(reading);
  const cx = window.scrollX + window.innerWidth / 2;
  const cy = window.scrollY + window.innerHeight / 2;
  figure.toggleAttribute('data-busy', true);
  try {
    await enter(figure, reading, plan, nearestNodeOnPage(plan.graph, cx, cy));
  } catch {
    // The toast already explains what went wrong.
  } finally {
    figure.removeAttribute('data-busy');
  }
}
