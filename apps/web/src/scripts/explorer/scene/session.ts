// One visit to the street: builds the town for a planned city, reveals it
// the way Street View does (a dark frame, then the street at eye level
// sharpening in from a blur; plan R3.3), hands input to the navigation and
// the minimap, and on exit fades back to the page scrolled to the block last
// looked at, then frees everything.
//
// State: loading -> entering -> active -> exiting -> closed. Exit is
// idempotent and shared by the exit button, Escape, browser back, page hide
// and a lost WebGL context. The session owns one history entry
// ({ explorer: 1 }) so browser back leaves the street rather than the page.

import { EYE_FOV, FOV_MAX } from '../../../lib/explorer/constants';
import { arrivalYaw, buildingInView } from '../../../lib/explorer/city';
import { eyeFov, eyePose } from '../../../lib/explorer/camera';
import { planExit, type ExitReason, type SessionState } from '../../../lib/explorer/lifecycle';
import { clamp } from '../../../lib/explorer/math';
import type { BlockSpec, Building, ExplorerEntry } from '../../../lib/explorer/types';
import { pauseGravity, resumeGravity } from '../../gravity';
import type { ExplorerLabels } from '../labels';
import { showToast } from '../ui';
import { disposeBuildingCache } from './building-kit';
import { CameraRig } from './camera-rig';
import { CityMesh } from './city-mesh';
import { Disposer } from './disposer';
import { buildEnvironment, type Environment } from './environment';
import { Hud } from './hud';
import { Navigation } from './navigation';
import { detectQuality, type Quality } from './quality';
import { Stage } from './stage';
import { buildingTheme, readPalette } from './theme';
import { TownMap } from './town-map';

export interface SessionContext {
  /** Page elements by reader node id (BlockSpec.nodeId). */
  elements: Element[];
  labels: ExplorerLabels;
  /** The footer figure; gets focus back on exit. */
  figure: HTMLElement;
}

/** The dark frame before the street shows (hud.css .explorer-veil). */
const VEIL_MS = 90;
/** The street sharpening in (hud.css .explorer-canvas). */
const REVEAL_MS = 380;
const REDUCED_REVEAL_MS = 200;
/** Fade back to the page. */
const EXIT_MS = 250;
/**
 * Building animations alone wait this long before asking for a frame; with
 * the wait for the next display frame that comes to about 30 fps.
 */
const ANIMATION_FRAME_MS = 24;

let current: Session | null = null;

/**
 * Opens the street at `entry.startNode`. Resolves once the street has
 * started to show (the page is covered); rejects with Error('no-webgl'),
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

class Session {
  private state: SessionState = 'loading';
  private readonly disposer = new Disposer();
  private startedAt = 0;
  private animationTimer = 0;
  /** The unzoomed field of view for the current window shape (degrees). */
  private baseFov = EYE_FOV;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly quality: Quality = detectQuality();
  private stage!: Stage;
  private city!: CityMesh;
  private env!: Environment;
  private rig!: CameraRig;
  private nav!: Navigation;
  private hud!: Hud;
  private townMap!: TownMap;
  private veil: HTMLDivElement | null = null;
  private ownsHistory = false;
  /** True once the veil has covered the page; focus returns to the figure on close. */
  private covered = false;
  private readonly savedRestoration: ScrollRestoration = history.scrollRestoration;
  /** Page elements made inert while the street is open, to be given back. */
  private inerted: HTMLElement[] = [];

  constructor(
    private readonly entry: ExplorerEntry,
    private readonly ctx: SessionContext,
  ) {}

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

  // -- Opening -------------------------------------------------------------

  async open() {
    const { plan } = this.entry;
    const { disposer, quality } = this;
    const { signal } = disposer;
    // Escape and page hide work from the first moment, loading included.
    window.addEventListener(
      'keydown',
      (e) => {
        // A control that used this Escape (a grown map, the guess panel) prevented it.
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        this.exit('escape');
      },
      { signal },
    );
    window.addEventListener('pagehide', () => this.exit('pagehide'), { signal });

    // Signs are drawn into canvases with the site's fonts.
    await document.fonts.ready;
    if (this.state !== 'loading') throw new Error('aborted');

    const palette = readPalette();
    this.stage = new Stage(disposer, quality);
    const anisotropy = Math.min(8, this.stage.maxAnisotropy);
    // Registered before the buildings, so it runs after each of their dispose().
    disposer.add(() => disposeBuildingCache());
    this.city = new CityMesh(plan, palette, buildingTheme(palette), disposer, anisotropy);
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

    const startNode = this.entry.startNode;
    const aspect = window.innerWidth / window.innerHeight;
    this.baseFov = eyeFov(aspect, EYE_FOV, FOV_MAX);
    this.rig = new CameraRig(
      eyePose(plan.graph.nodes[startNode], arrivalYaw(plan, startNode), this.baseFov),
      this.reducedMotion,
    );
    this.hud = new Hud(this.ctx.labels, {
      onExit: () => this.exit('button'),
      onCompass: () => this.nav.faceNorth(),
    });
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
      onCut: () => {
        const canvas = this.stage.canvas;
        canvas.classList.remove('is-cut');
        void canvas.offsetWidth; // restart the animation
        canvas.classList.add('is-cut');
      },
    });
    this.hud.setNode(startNode);
    this.townMap = new TownMap(this.hud.root, {
      plan,
      palette,
      label: this.ctx.labels.map,
      view: () => {
        const { x, z, yaw, fov } = this.rig.pose;
        const hfov = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * this.stage.camera.aspect);
        return { x, z, yaw, hfov, node: this.nav.node };
      },
      onGo: (id) => this.nav.goTo(id),
    });
    disposer.add(() => this.townMap.dispose());

    this.startedAt = performance.now();
    disposer.add(() => window.clearTimeout(this.animationTimer));
    this.stage.addTicker((dt, now) => this.tick(dt, now));
    // A rotation or resize refits the field of view to the new shape (so a
    // portrait phone keeps at least 58 degrees across) and keeps the zoom.
    this.stage.onResize = () => {
      const next = eyeFov(this.stage.camera.aspect, EYE_FOV, FOV_MAX);
      this.rig.zoom(next / this.baseFov);
      this.baseFov = next;
      this.rig.apply(this.stage.camera);
    };
    this.stage.onContextLost = () => {
      showToast(this.ctx.labels.lost_context);
      this.exit('lost');
    };
    // Under reduced motion the animated parts are posed once and stay still.
    if (this.reducedMotion) this.city.tickAll(0);

    // The first frame is drawn (and its shaders compiled) before anything shows.
    this.rig.apply(this.stage.camera);
    this.stage.renderNow();
    if (this.state !== 'loading') throw new Error('aborted');

    // A dark frame over the page, then the street sharpens in over it.
    this.veil = document.createElement('div');
    this.veil.className = 'explorer-veil';
    this.veil.setAttribute('data-explorer-ui', '');
    document.body.append(this.veil);
    disposer.add(() => this.veil?.remove());
    this.takeOverPage();
    void this.veil.offsetWidth;
    this.veil.classList.add('is-visible');
    this.covered = true;
    this.hud.setState('entering');
    await wait(this.reducedMotion ? 0 : VEIL_MS);
    if (this.isLeaving) return;
    this.stage.canvas.classList.add('is-visible');
    await wait(this.reducedMotion ? REDUCED_REVEAL_MS : REVEAL_MS);
    // From here on an exit plays out by itself; opening just stops.
    if (this.isLeaving) return;

    this.state = 'active';
    this.hud.setState('active');
    this.hud.focus();
    this.stage.invalidate(); // starts the building animations, if any are in view
    this.hud.announce(this.placeInView());
    this.nav.enable();
    this.stage.shadowsDirty = true;
    this.stage.invalidate();
  }

  /** Label of the building the camera is looking at. */
  private placeInView(): string {
    return this.blockOf(this.anchorInView()).label;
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

  private tick(dt: number, now: number): boolean {
    let busy = this.rig.update(dt);
    busy = this.nav.update(dt) || busy;
    busy = this.env.update(dt, this.stage.camera) || busy;
    this.rig.apply(this.stage.camera);
    this.hud.setHeading(this.rig.pose.yaw);
    this.townMap.update();
    // Building animations step in the render loop, but only for buildings in
    // view, and when nothing else is moving they ask for the next frame on a
    // timer, so an idle street draws about 30 frames a second, not 60, and
    // none at all when no animated building is in sight.
    if (this.state === 'active' && !this.reducedMotion) {
      const { x, z, yaw, fov } = this.rig.pose;
      const hfov = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * this.stage.camera.aspect);
      const animating = this.city.tick((now - this.startedAt) / 1000, x, z, yaw, hfov);
      if (animating && !busy && !this.animationTimer) {
        this.animationTimer = window.setTimeout(() => {
          this.animationTimer = 0;
          if (this.state === 'active') this.stage.invalidate();
        }, ANIMATION_FRAME_MS);
      }
    }
    return busy;
  }

  // -- Leaving -------------------------------------------------------------

  /** Leaves the street. Safe to call any number of times, from any state. */
  exit(reason: ExitReason) {
    const plan = planExit({ state: this.state, ownsHistory: this.ownsHistory }, reason);
    if (!plan) return;
    this.state = 'exiting';
    this.nav?.disable();
    this.rig?.halt();
    this.hud?.setState('exiting');
    if (plan.goBack || plan.releaseHistory) this.ownsHistory = false;
    if (plan.goBack) history.back();
    if (plan.mode === 'close') {
      this.close();
      return;
    }
    // Under the veil, scroll the page to what was last looked at, then fade back to it.
    window.scrollTo({ top: this.scrollFor(), left: window.scrollX, behavior: 'instant' });
    document.documentElement.classList.remove('explorer-active');
    this.releasePage();
    for (const el of [this.stage.canvas, this.veil]) {
      el?.classList.add('is-leaving');
      el?.classList.remove('is-visible');
    }
    window.setTimeout(() => this.close(), EXIT_MS + 20);
  }

  private anchorInView(): Building {
    const { x, z, yaw } = this.rig.pose;
    return buildingInView(this.entry.plan, x, z, yaw);
  }

  /**
   * Scroll that shows the block in view: centred when it fits on screen; for a
   * taller one (a long post), the part beside the visitor's street point.
   */
  private scrollFor(): number {
    const block = this.blockOf(this.anchorInView());
    if (block.fixed) return window.scrollY;
    const el = this.ctx.elements[block.nodeId];
    const vh = window.innerHeight;
    const max = document.documentElement.scrollHeight - vh;
    const live = el?.isConnected ? el.getBoundingClientRect() : null;
    const top = live ? live.top + window.scrollY : block.rect.y;
    const height = Math.max(1, live ? live.height : block.rect.h);
    const node = this.entry.plan.graph.nodes[this.nav.node];
    const focus =
      height > vh * 0.9
        ? clamp(node.py, top + vh * 0.45, top + height - vh * 0.45)
        : top + height / 2;
    return clamp(Math.round(focus - vh / 2), 0, Math.max(0, max));
  }

  /** Frees everything and gives the page back. */
  close() {
    if (this.state === 'closed') return;
    this.state = 'closed';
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
