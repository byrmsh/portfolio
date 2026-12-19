// One visit to the street: builds the scene for a planned city, plays the
// pop-up-book transition from the page (plan R2.5), hands input to the
// navigation, and on exit plays it backwards onto the block last looked at
// and frees everything.
//
// State: loading -> entering -> active -> exiting -> closed. Exit is
// idempotent and shared by the exit button, Escape, browser back, page hide
// and a lost WebGL context. The session owns one history entry
// ({ explorer: 1 }) so browser back leaves the street rather than the page.

import { clamp } from '../../../lib/explorer/math';
import { EYE_FOV, FOV_MAX } from '../../../lib/explorer/constants';
import { buildingInView } from '../../../lib/explorer/city';
import { planExit, type ExitReason, type SessionState } from '../../../lib/explorer/lifecycle';
import { frontNodeOf, nearestNode } from '../../../lib/explorer/streets';
import {
  divePose,
  eyeFov,
  facadeFocus,
  facadeFov,
  lookAtPose,
  pageMapFor,
  pagePose,
  timeline,
  type PageMap,
  type Pose,
  type Viewport,
} from '../../../lib/explorer/transition';
import {
  blockPageRect,
  liveBlockRect,
  type BlockSpec,
  type Building,
  type ExplorerEntry,
} from '../../../lib/explorer/types';
import { pauseGravity, resumeGravity } from '../../gravity';
import type { ExplorerLabels } from '../labels';
import { showToast } from '../ui';
import { CameraRig } from './camera-rig';
import { CityMesh } from './city-mesh';
import { Disposer } from './disposer';
import { buildEnvironment, type Environment } from './environment';
import { Hud } from './hud';
import { Navigation } from './navigation';
import { detectQuality, type Quality } from './quality';
import { Rasterizer } from './raster';
import { Stage } from './stage';
import { readPalette } from './theme';

export interface SessionContext {
  /** Page elements by reader node id (BlockSpec.nodeId). */
  elements: Element[];
  labels: ExplorerLabels;
  /** The footer figure; gets focus back on exit. */
  figure: HTMLElement;
}

const ENTER_S = 2.4;
const EXIT_S = 1.7;
/** Canvas cross-fade (hud.css): 200 ms before the dive, 250 ms as the whole reduced-motion transition. */
const FADE_MS = 200;
const REDUCED_FADE_MS = 250;
/** Blocks rasterised before the transition starts: the viewport, the drop and its neighbours. */
const FIRST_BATCH = 10;
const FIRST_BATCH_TIMEOUT_MS = 6000;
const PLACEHOLDER =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#d4d4d8"/></svg>',
  );

let current: Session | null = null;

/**
 * Opens the street at `entry.buildingId`. Resolves once the transition has
 * started (the page is covered); rejects with Error('no-webgl'),
 * Error('aborted') or a load error, leaving the page untouched.
 */
export async function enterExplorer(entry: ExplorerEntry, ctx: SessionContext): Promise<void> {
  if (current) return;
  const session = new Session(entry, ctx);
  current = session;
  try {
    await session.open();
  } catch (error) {
    // Only a session that never covered the page is torn down here; one that
    // did is already on its way out through exit().
    if (session.isLoading) session.close();
    throw error;
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const idle = () =>
  new Promise<void>((resolve) =>
    'requestIdleCallback' in window
      ? requestIdleCallback(() => resolve(), { timeout: 400 })
      : setTimeout(resolve, 30),
  );

class Session {
  private state: SessionState = 'loading';
  /** Transition progress (0 = flat page, 1 = street), as last drawn. */
  private progress = 0;
  private readonly disposer = new Disposer();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly quality: Quality = detectQuality();
  private readonly dropBuilding: Building;
  private readonly map: PageMap;
  private stage!: Stage;
  private city!: CityMesh;
  private env!: Environment;
  private rig!: CameraRig;
  private nav!: Navigation;
  private hud!: Hud;
  private raster!: Rasterizer;
  private ownsHistory = false;
  /** True once the canvas has covered the page; focus returns to the figure on close. */
  private covered = false;
  private readonly savedRestoration: ScrollRestoration = history.scrollRestoration;
  /** Page elements made inert while the street is open, to be given back. */
  private inerted: HTMLElement[] = [];
  private animation: {
    from: number;
    to: number;
    t: number;
    duration: number;
    top: Pose;
    eye: Pose;
    done: () => void;
  } | null = null;

  constructor(
    private readonly entry: ExplorerEntry,
    private readonly ctx: SessionContext,
  ) {
    const { plan } = entry;
    this.dropBuilding = plan.buildings[entry.buildingId];
    this.map = pageMapFor(blockPageRect(this.blockOf(this.dropBuilding)), this.dropBuilding);
  }

  get isLoading(): boolean {
    return this.state === 'loading';
  }

  /** Read through a getter so checks after an await see the live state. */
  private get isLeaving(): boolean {
    return this.state === 'exiting' || this.state === 'closed';
  }

  private blockOf(b: Building): BlockSpec {
    return this.entry.plan.blocks.find((block) => block.id === b.blockId)!;
  }

  private eyePoseAt(nodeId: number, b: Building): Pose {
    const node = this.entry.plan.graph.nodes[nodeId];
    const aspect = window.innerWidth / window.innerHeight;
    return lookAtPose(
      node,
      facadeFocus(b),
      facadeFov(b, node, aspect, eyeFov(aspect, EYE_FOV, FOV_MAX), FOV_MAX),
    );
  }

  // -- Opening -------------------------------------------------------------

  async open() {
    const { plan, origin } = this.entry;
    const { disposer, quality } = this;
    const { signal } = disposer;
    const palette = readPalette();
    // Escape and page hide work from the first moment, loading included.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        this.exit('escape');
      },
      { signal },
    );
    window.addEventListener('pagehide', () => this.exit('pagehide'), { signal });

    this.stage = new Stage(disposer, quality);
    const anisotropy = Math.min(8, this.stage.maxAnisotropy);
    this.city = new CityMesh(plan, this.map, palette, disposer, anisotropy, this.dropBuilding.id);
    this.stage.scene.add(this.city.group);
    this.env = buildEnvironment({
      scene: this.stage.scene,
      renderer: this.stage.renderer,
      plan,
      palette,
      quality,
      disposer,
      anisotropy,
    });
    this.stage.renderer.toneMappingExposure = palette.exposure;

    const startNode =
      frontNodeOf(plan.graph, this.dropBuilding.id) ?? nearestNode(plan.graph, 0, 0);
    this.rig = new CameraRig(pagePose(origin, this.map), this.reducedMotion);
    this.hud = new Hud(
      this.ctx.labels,
      { onExit: () => this.exit('button'), onCompass: () => this.nav.faceNorth() },
      quality.touch,
    );
    this.hud.setState('loading');
    disposer.add(() => this.hud.dispose());
    this.nav = new Navigation({
      stage: this.stage,
      rig: this.rig,
      plan,
      city: this.city,
      disposer,
      startNode,
      onArrive: (id) => {
        this.hud.setNode(id);
        this.hud.announce(this.placeInView());
      },
      onInteract: () => this.hud.hideHelp(),
    });
    this.hud.setNode(startNode);

    this.city.setPageScroll(origin.scrollY);
    this.setProgress(0);
    this.stage.addTicker((dt) => this.tick(dt));
    this.stage.onContextLost = () => {
      showToast(this.ctx.labels.lost_context);
      this.exit('lost');
    };

    this.raster = new Rasterizer({
      scale: quality.rasterScale,
      maxPixels: quality.rasterPixels,
      maxTexture: Math.min(8192, this.stage.maxTextureSize),
      pageBg: palette.pageBg,
      placeholder: PLACEHOLDER,
    });
    disposer.add(() => this.raster.dispose());

    // Facades for what is on screen now and what is seen on arrival.
    await document.fonts.ready;
    const order = this.rasterOrder(origin, startNode);
    const first = order.slice(0, FIRST_BATCH);
    await Promise.race([
      Promise.all(first.map((b) => this.rasterize(b))),
      wait(FIRST_BATCH_TIMEOUT_MS),
    ]);
    // Left while loading: exit() has already torn everything down.
    if (this.state !== 'loading') throw new Error('aborted');

    const eye = this.eyePoseAt(startNode, this.dropBuilding);
    this.takeOverPage();
    if (this.reducedMotion) {
      // No dive: the street, already at eye level, cross-fades in over the page.
      this.setProgress(1);
      this.rig.pose = { ...eye };
      this.rig.apply(this.stage.camera);
    }
    this.stage.renderNow();
    this.stage.canvas.classList.add('is-visible');
    this.covered = true;
    this.hud.setState('entering');
    await wait(this.reducedMotion ? REDUCED_FADE_MS : FADE_MS);
    // From here on an exit plays out by itself; opening just stops.
    if (this.isLeaving) return;

    const arrive = () => {
      if (this.state !== 'entering') return;
      this.state = 'active';
      this.hud.setState('active');
      this.hud.showHelp();
      this.hud.focus();
      this.hud.announce(this.placeInView());
      this.nav.enable();
      this.stage.shadowsDirty = true;
      void this.rasterizeRest(order.slice(FIRST_BATCH));
    };
    if (this.reducedMotion) arrive();
    else void this.animate(0, 1, ENTER_S, pagePose(origin, this.map), eye).then(arrive);
  }

  /** Label of the building the camera is looking at. */
  private placeInView(): string {
    return this.blockOf(this.anchorInView()).label;
  }

  /** Buildings by priority: on screen first (nearest the drop), then by distance from the arrival checkpoint. */
  private rasterOrder(view: Viewport, startNode: number): Building[] {
    const { plan } = this.entry;
    const eye = plan.graph.nodes[startNode];
    const onScreen = (b: Building) => {
      const r = liveBlockRect(this.blockOf(b), view.scrollY);
      return (
        r.y < view.scrollY + view.vh &&
        r.y + r.h > view.scrollY &&
        r.x < view.scrollX + view.vw &&
        r.x + r.w > view.scrollX
      );
    };
    const distance = (b: Building) => Math.hypot((b.x0 + b.x1) / 2 - eye.x, b.zFront - eye.z);
    return [...plan.buildings].sort((a, b) => {
      const sa = onScreen(a) ? 0 : 1;
      const sb = onScreen(b) ? 0 : 1;
      return sa - sb || distance(a) - distance(b);
    });
  }

  private async rasterize(b: Building) {
    const block = this.blockOf(b);
    const el = this.ctx.elements[block.nodeId];
    if (!el?.isConnected) return;
    try {
      const canvas = await this.raster.block(block, el);
      this.city.setRaster(b.id, canvas);
      this.stage.invalidate();
    } catch (error) {
      if (!(error instanceof Error && error.message === 'aborted'))
        console.warn('[explorer] facade failed', error);
    }
  }

  private async rasterizeRest(rest: Building[]) {
    for (const b of rest) {
      await idle();
      if (this.state !== 'active') return;
      await this.rasterize(b);
    }
  }

  /** Covers the page: history entry, scroll lock, gravity pause, an inert page behind the dialog. */
  private takeOverPage() {
    history.scrollRestoration = 'manual';
    history.pushState({ ...(history.state ?? {}), explorer: 1 }, '');
    this.ownsHistory = true;
    document.documentElement.classList.add('explorer-active');
    pauseGravity();
    this.state = 'entering';
    window.addEventListener('popstate', () => this.exit('popstate'), {
      signal: this.disposer.signal,
    });
    // Focus and assistive tech stay inside the street; explorer UI (HUD, toast) stays live.
    for (const el of document.body.children) {
      if (!(el instanceof HTMLElement) || el.inert || el.matches('[data-explorer-ui]')) continue;
      el.inert = true;
      this.inerted.push(el);
    }
  }

  private releasePage() {
    for (const el of this.inerted) el.inert = false;
    this.inerted = [];
  }

  // -- Animation -----------------------------------------------------------

  private setProgress(u: number) {
    this.progress = u;
    this.city.applyTransition(u);
    this.env.setTransition(u);
  }

  /** Plays the transition between u = from and u = to, moving the camera along the dive between two poses. */
  private animate(from: number, to: number, duration: number, top: Pose, eye: Pose): Promise<void> {
    return new Promise((done) => {
      this.animation?.done();
      this.animation = { from, to, t: 0, duration, top, eye, done };
      this.stage.invalidate();
    });
  }

  private tick(dt: number): boolean {
    let busy = false;
    const a = this.animation;
    if (a) {
      a.t = Math.min(1, a.t + dt / a.duration);
      const u = a.from + (a.to - a.from) * a.t;
      this.setProgress(u);
      this.rig.pose = divePose(a.top, a.eye, timeline(u).camera);
      this.stage.shadowsDirty = true;
      if (a.t >= 1) {
        this.animation = null;
        a.done();
      }
      busy = true;
    }
    // The transition owns the camera while it plays.
    else busy = this.rig.update(dt) || busy;
    busy = this.nav.update(dt) || busy;
    busy = this.env.update(dt, this.stage.camera) || busy;
    this.rig.apply(this.stage.camera);
    this.hud.setHeading(this.rig.pose.yaw);
    if (this.state === 'active') {
      this.hud.setPlace(this.placeInView());
    }
    return busy;
  }

  // -- Leaving -------------------------------------------------------------

  /** Leaves the street. Safe to call any number of times, from any state. */
  exit(reason: ExitReason) {
    const plan = planExit(
      {
        state: this.state,
        ownsHistory: this.ownsHistory,
        progress: this.progress,
        reducedMotion: this.reducedMotion,
      },
      reason,
    );
    if (!plan) return;
    this.state = 'exiting';
    this.nav.disable();
    this.rig.halt();
    this.hud.setState('exiting');
    if (plan.goBack || plan.releaseHistory) this.ownsHistory = false;
    if (plan.goBack) history.back();
    if (plan.mode === 'close') {
      this.close();
      return;
    }

    // Land on the block in view, centred, with the page scrolled underneath.
    // Before the dive has begun the page never moved, so it stays where it is.
    if (this.progress > 0) {
      const scrollY = this.scrollFor(this.blockOf(this.anchorInView()));
      window.scrollTo({ top: scrollY, left: this.entry.origin.scrollX, behavior: 'instant' });
    }
    if (plan.mode === 'fade') {
      this.animation = null;
      this.fadeOut(this.reducedMotion ? REDUCED_FADE_MS : FADE_MS);
      return;
    }
    const view: Viewport = {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
    this.city.setPageScroll(view.scrollY);
    // The reverse dive starts where the camera is now; landing uses the drop block's page mapping.
    const u = this.progress;
    void this.animate(u, 0, EXIT_S * Math.max(0.4, u), pagePose(view, this.map), {
      ...this.rig.pose,
    }).then(() => {
      this.stage.renderNow();
      this.fadeOut(FADE_MS);
    });
  }

  private anchorInView(): Building {
    const { x, z, yaw } = this.rig.pose;
    return buildingInView(this.entry.plan, x, z, yaw);
  }

  /** Hands the page back under the canvas, fades the canvas out, then frees everything. */
  private fadeOut(ms: number) {
    document.documentElement.classList.remove('explorer-active');
    this.releasePage();
    this.stage.canvas.classList.remove('is-visible');
    window.setTimeout(() => this.close(), ms + 20);
  }

  /** Scroll that centres a block (or its chunk) in the viewport, within the page. */
  private scrollFor(block: BlockSpec): number {
    if (block.fixed) return window.scrollY;
    const el = this.ctx.elements[block.nodeId];
    const vh = window.innerHeight;
    const max = document.documentElement.scrollHeight - vh;
    let top = blockPageRect(block).y;
    let height = block.crop.y1 - block.crop.y0;
    if (el?.isConnected) {
      top = el.getBoundingClientRect().top + window.scrollY + block.crop.y0;
    }
    height = Math.max(1, height);
    // A chunk taller than the screen lands on its top edge, like reading from its start.
    const centre = height > vh * 0.9 ? top + vh * 0.45 - 24 : top + height / 2;
    return clamp(Math.round(centre - vh / 2), 0, Math.max(0, max));
  }

  /** Frees everything and gives the page back. */
  close() {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.animation = null;
    if (this.ownsHistory) {
      this.ownsHistory = false;
      history.back();
    }
    document.documentElement.classList.remove('explorer-active');
    this.releasePage();
    this.disposer.dispose();
    history.scrollRestoration = this.savedRestoration;
    resumeGravity();
    if (current === this) current = null;
    if (this.covered && this.ctx.figure.isConnected) this.ctx.figure.focus({ preventScroll: true });
  }
}
