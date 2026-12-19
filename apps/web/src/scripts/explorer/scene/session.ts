// One visit to the street: builds the scene for a planned city, plays the
// pop-up-book transition from the page (plan R2.5), hands input to the
// navigation, and on exit plays it backwards onto the block last looked at
// and frees everything.
//
// State: loading -> entering -> active -> exiting -> closed. Exit is
// idempotent and shared by the exit button, Escape, browser back, page hide
// and a lost WebGL context. The session owns one history entry
// ({ explorer: 1 }) so browser back leaves the street rather than the page.

import { EYE_FOV, FOV_MAX } from '../../../lib/explorer/constants';
import { buildingInView } from '../../../lib/explorer/city';
import { frontNodeOf, nearestNode } from '../../../lib/explorer/streets';
import {
  clamp,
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

type State = 'loading' | 'entering' | 'active' | 'exiting' | 'closed';
type ExitReason = 'button' | 'escape' | 'popstate' | 'pagehide' | 'lost';

const ENTER_S = 2.4;
const EXIT_S = 1.7;
const REDUCED_S = 0.25;
const FADE_MS = 200;
/** Blocks rasterised before the transition starts: the viewport, the drop and its neighbours. */
const FIRST_BATCH = 10;
const FIRST_BATCH_TIMEOUT_MS = 6000;
const PLACEHOLDER =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#d4d4d8"/></svg>',
  );

let current: Session | null = null;

export function isExplorerOpen(): boolean {
  return current !== null;
}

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
    session.close();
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
  private state: State = 'loading';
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
    const palette = readPalette();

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
      onArrive: (id) => this.hud.setNode(id),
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
    this.ensureOpen();

    this.takeOverPage();
    this.stage.renderNow();
    this.stage.canvas.classList.add('is-visible');
    this.covered = true;
    this.hud.setState('entering');
    await wait(this.reducedMotion ? 0 : FADE_MS);
    this.ensureOpen();

    const eye = this.eyePoseAt(startNode, this.dropBuilding);
    void this.animate(
      0,
      1,
      this.reducedMotion ? REDUCED_S : ENTER_S,
      pagePose(origin, this.map),
      eye,
    ).then(() => {
      if (this.state !== 'entering') return;
      this.state = 'active';
      this.hud.setState('active');
      this.hud.showHelp();
      this.hud.focus();
      this.nav.enable();
      this.stage.shadowsDirty = true;
      void this.rasterizeRest(order.slice(FIRST_BATCH));
    });
  }

  private ensureOpen() {
    if (this.state === 'closed' || this.state === 'exiting') throw new Error('aborted');
  }

  /** Buildings by priority: on screen first (nearest the drop), then by distance from the arrival checkpoint. */
  private rasterOrder(view: Viewport, startNode: number): Building[] {
    const { plan } = this.entry;
    const eye = plan.graph.nodes[startNode];
    const onScreen = (b: Building) => {
      const r = blockPageRect(this.blockOf(b));
      const y = r.y + (this.blockOf(b).fixed ? view.scrollY : 0);
      return (
        y < view.scrollY + view.vh &&
        y + r.h > view.scrollY &&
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

  /** Covers the page: history entry, scroll lock, gravity pause, exit keys. */
  private takeOverPage() {
    const { signal } = this.disposer;
    history.scrollRestoration = 'manual';
    history.pushState({ ...(history.state ?? {}), explorer: 1 }, '');
    this.ownsHistory = true;
    document.documentElement.classList.add('explorer-active');
    pauseGravity();
    this.state = 'entering';
    window.addEventListener(
      'popstate',
      () => {
        this.ownsHistory = false;
        this.exit('popstate');
      },
      { signal },
    );
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          this.exit('escape');
        }
      },
      { signal },
    );
    window.addEventListener('pagehide', () => this.exit('pagehide'), { signal });
  }

  // -- Animation -----------------------------------------------------------

  private setProgress(u: number) {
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
      if (this.reducedMotion) {
        // A plain crossfade: the canvas fade does the work, the scene snaps.
        this.setProgress(a.to);
        this.rig.pose = { ...(a.to === 1 ? a.eye : a.top) };
      } else {
        this.setProgress(u);
        this.rig.pose = divePose(a.top, a.eye, timeline(u).camera);
      }
      this.stage.shadowsDirty = true;
      if (a.t >= 1) {
        this.animation = null;
        a.done();
      }
      busy = true;
    }
    busy = this.rig.update(dt) || busy;
    busy = this.nav.update(dt) || busy;
    busy = this.env.update(dt, this.stage.camera) || busy;
    this.rig.apply(this.stage.camera);
    this.hud.setHeading(this.rig.pose.yaw);
    if (this.state === 'active') {
      const b = buildingInView(
        this.entry.plan,
        this.rig.pose.x,
        this.rig.pose.z,
        this.rig.pose.yaw,
      );
      this.hud.setPlace(this.blockOf(b).label);
    }
    return busy;
  }

  // -- Leaving -------------------------------------------------------------

  /** Leaves the street. Safe to call any number of times, from any state. */
  exit(reason: ExitReason) {
    if (this.state === 'exiting' || this.state === 'closed') return;
    const wasShowing = this.state === 'entering' || this.state === 'active';
    this.state = 'exiting';
    this.nav.disable();
    this.hud.setState('exiting');
    if (this.ownsHistory && reason !== 'popstate' && reason !== 'pagehide') {
      this.ownsHistory = false;
      history.back();
    }
    if (!wasShowing || reason === 'pagehide' || reason === 'lost') {
      this.close();
      return;
    }

    // Land on the block in view, centred, with the page scrolled underneath.
    const pose = this.rig.pose;
    const anchor = buildingInView(this.entry.plan, pose.x, pose.z, pose.yaw);
    const scrollY = this.scrollFor(this.blockOf(anchor));
    window.scrollTo({ top: scrollY, left: this.entry.origin.scrollX, behavior: 'instant' });
    const view: Viewport = {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
    this.city.setPageScroll(view.scrollY);
    // The reverse dive starts where the camera is now; landing uses the drop block's page mapping.
    const top = pagePose(view, this.map);
    const start = this.rig.pose;
    const u = this.animation ? this.currentProgress() : 1;
    void this.animate(u, 0, this.reducedMotion ? REDUCED_S : EXIT_S * Math.max(0.4, u), top, {
      ...start,
    }).then(() => {
      this.stage.renderNow();
      document.documentElement.classList.remove('explorer-active');
      this.stage.canvas.classList.remove('is-visible');
      window.setTimeout(() => this.close(), FADE_MS + 20);
    });
  }

  private currentProgress(): number {
    const a = this.animation!;
    return a.from + (a.to - a.from) * a.t;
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
    this.disposer.dispose();
    history.scrollRestoration = this.savedRestoration;
    resumeGravity();
    if (current === this) current = null;
    if (this.covered && this.ctx.figure.isConnected) this.ctx.figure.focus({ preventScroll: true });
  }
}
