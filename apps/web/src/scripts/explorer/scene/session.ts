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
//
// Other pages (plan R4): a sign that links to a page of the site (a gate's
// street sign, a card's name) rebuilds the town for that page without
// leaving the street: the page is laid out behind the canvas (page-swap.ts),
// read, planned and built, and gets a history entry of its own
// ({ explorer: 1, explorerPage }), so back and forward walk between the
// towns. Leaving the street on another page reloads it, scrolled to where
// the visitor was (bootstrap.ts finishes the landing).

import { EYE_FOV, FOV_MAX } from '../../../lib/explorer/constants';
import { arrivalYaw, buildingInView, planCity } from '../../../lib/explorer/city';
import { eyeFov, eyePose } from '../../../lib/explorer/camera';
import { planExit, type ExitReason, type SessionState } from '../../../lib/explorer/lifecycle';
import { clamp } from '../../../lib/explorer/math';
import { LAND_KEY, samePage } from '../../../lib/explorer/pages';
import { frontNodeOf, nearestNodeOnPage } from '../../../lib/explorer/streets';
import type { BlockSpec, Building, CityPlan, ExplorerEntry } from '../../../lib/explorer/types';
import { pauseGravity, resumeGravity } from '../../gravity';
import { format, type ExplorerLabels } from '../labels';
import { readPage } from '../layout-reader';
import { PageSwap } from '../page-swap';
import { showToast } from '../ui';
import { disposeBuildingCache } from './building-kit';
import { CameraRig } from './camera-rig';
import { CityMesh, type SignLink } from './city-mesh';
import { Disposer } from './disposer';
import { buildEnvironment, type Environment } from './environment';
import { Hud } from './hud';
import { Navigation } from './navigation';
import { detectQuality, type Quality } from './quality';
import { Stage } from './stage';
import { buildingTheme, readPalette, readThemes } from './theme';
import { ThemeFade } from './theme-fade';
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
/** A failed page switch says so this long (ms). */
const PAGE_FAILED_MS = 2600;

/** One town: a page's plan and everything built for it, freed together when the visitor switches page. */
interface Town {
  /** The page (path with query) the town is of. */
  path: string;
  plan: CityPlan;
  /** Page elements by reader node id (BlockSpec.nodeId). */
  elements: Element[];
  disposer: Disposer;
  city: CityMesh;
  env: Environment;
  nav: Navigation;
  map: TownMap;
}

/** The street's own history state: a town's page, and where the visitor stood in it. */
interface StreetState {
  explorer: 1;
  explorerPage?: string;
  explorerNode?: number;
  explorerYaw?: number;
  /** How many entries the street has pushed up to and including this one. */
  explorerDepth?: number;
}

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
  private town!: Town;
  private rig!: CameraRig;
  private hud!: Hud;
  private fade: ThemeFade | null = null;
  private readonly pages = new PageSwap();
  /** Bumped by every page switch, so an older one that is still loading gives way. */
  private switches = 0;
  private switching = false;
  /** Stops the page switch in progress from putting its page in (a newer one won). */
  private switchAbort: AbortController | null = null;
  /** Where the page the street was opened on was scrolled, for going back to it from another page. */
  private readonly openedAt = window.scrollY;
  private statusTimer = 0;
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
    return this.town.plan.blocks.find((block) => block.id === b.blockId)!;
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

    this.stage = new Stage(disposer, quality);
    const startNode = this.entry.startNode;
    const aspect = window.innerWidth / window.innerHeight;
    this.baseFov = eyeFov(aspect, EYE_FOV, FOV_MAX);
    this.rig = new CameraRig(
      eyePose(plan.graph.nodes[startNode], arrivalYaw(plan, startNode), this.baseFov),
      this.reducedMotion,
    );
    this.hud = new Hud(this.ctx.labels, {
      onExit: () => this.exit('button'),
      onCompass: () => this.town.nav.faceNorth(),
    });
    this.hud.setState('loading');
    disposer.add(() => this.hud.dispose());
    this.town = this.buildTown(this.pages.current, plan, this.ctx.elements, startNode);
    disposer.add(() => this.town.disposer.dispose());
    disposer.add(() => window.clearTimeout(this.statusTimer));

    this.startedAt = performance.now();
    disposer.add(() => window.clearTimeout(this.animationTimer));
    this.stage.addTicker((dt, now) => this.tick(dt, now));
    // The street follows the site's theme while it is open.
    this.fade = new ThemeFade({
      stage: this.stage,
      town: () => this.town,
      reducedMotion: this.reducedMotion,
      onChange: () => this.town.map.map.redraw(),
      signal,
    });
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

    // The first frame is drawn (its shaders compiled first) before anything shows.
    this.rig.apply(this.stage.camera);
    await this.stage.prepare();
    if (this.state !== 'loading') throw new Error('aborted');
    this.stage.renderNow();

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
    // The view settles into eye level as the street sharpens in.
    this.rig.settle();
    this.stage.invalidate();
    this.stage.canvas.classList.add('is-visible');
    await wait(this.reducedMotion ? REDUCED_REVEAL_MS : REVEAL_MS);
    // From here on an exit plays out by itself; opening just stops.
    if (this.isLeaving) return;

    this.state = 'active';
    this.hud.setState('active');
    this.hud.focus();
    this.stage.invalidate(); // starts the building animations, if any are in view
    this.hud.announce(this.placeInView());
    this.town.nav.enable();
    this.stage.shadowsDirty = true;
    this.stage.invalidate();
    void this.startGame();
  }

  /** The guess game, loaded (with its map data) once the street is open. */
  private async startGame() {
    try {
      const { mountGame } = await import('../game');
      if (this.isLeaving) return;
      const game = mountGame({
        slot: this.hud.slots.panel,
        labels: this.ctx.labels,
        announce: (text) => this.hud.announce(text),
        leave: () => this.exit('button'),
      });
      this.disposer.add(() => game.dispose());
    } catch {
      // The street works without the game.
    }
  }

  /**
   * Builds the town for a page: buildings, ground, sky and light, the
   * navigation and the minimap, all owned by the town's own disposer.
   */
  private buildTown(path: string, plan: CityPlan, elements: Element[], startNode: number): Town {
    const disposer = new Disposer();
    const { stage, quality } = this;
    // Runs last: whatever the town put in the scene goes with it.
    disposer.add(() => {
      stage.scene.clear();
      stage.scene.fog = null;
      stage.scene.background = null;
    });
    const palette = readPalette();
    const anisotropy = Math.min(8, stage.maxAnisotropy);
    // Registered before the buildings, so it runs after each of their dispose().
    disposer.add(() => disposeBuildingCache());
    const city = new CityMesh(plan, palette, buildingTheme(palette), disposer, anisotropy);
    stage.scene.add(city.group);
    const env = buildEnvironment({
      scene: stage.scene,
      renderer: stage.renderer,
      plan,
      palette,
      themes: readThemes(),
      quality,
      disposer,
      anisotropy,
    });
    stage.renderer.toneMappingExposure = palette.exposure;
    const nav = new Navigation({
      stage,
      rig: this.rig,
      plan,
      city,
      disposer,
      startNode,
      onArrive: (id) => {
        this.hud.setNode(id);
        this.hud.announce(this.placeInView());
      },
      onCut: () => this.dip(),
      onLink: (link) => void this.followLink(link),
      onHoverLink: (link, x, y) => this.hud.showLink(link?.label ?? null, x, y),
    });
    this.hud.setNode(startNode);
    const map = new TownMap(this.hud.root, {
      plan,
      palette,
      label: this.ctx.labels.map,
      view: () => {
        const { x, z, yaw, fov } = this.rig.pose;
        const hfov = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * stage.camera.aspect);
        return { x, z, yaw, hfov, node: this.town.nav.node };
      },
      onGo: (id) => this.town.nav.goTo(id),
    });
    disposer.add(() => map.dispose());
    // Under reduced motion the animated parts are posed once and stay still.
    if (this.reducedMotion) city.tickAll(0);
    // Built in the theme on show now: nothing to blend.
    this.fade?.reset();
    return { path, plan, elements, disposer, city, env, nav, map };
  }

  /** A short dip and sharpen of the view, for a cut (hud.css .is-cut). */
  private dip() {
    const canvas = this.stage.canvas;
    canvas.classList.remove('is-cut');
    void canvas.offsetWidth; // restart the animation
    canvas.classList.add('is-cut');
  }

  // -- Other pages ---------------------------------------------------------

  /** A link sign was clicked: walk into that page's town, with a history entry for it. */
  private async followLink(link: SignLink) {
    if (this.state !== 'active' || samePage(link.href, this.town.path)) return;
    // Remember where the visitor stands, for coming back here with the back button.
    history.replaceState(this.streetState(this.town.path), '');
    const ok = await this.showPage(link.href, link.label);
    if (!ok) return;
    const depth = (history.state as Partial<StreetState> | null)?.explorerDepth ?? 1;
    history.pushState({ ...this.streetState(link.href), explorerDepth: depth + 1 }, '', link.href);
  }

  private streetState(page: string): StreetState {
    return {
      ...((history.state as object | null) ?? {}),
      explorer: 1,
      explorerPage: page,
      explorerNode: this.town.nav.node,
      explorerYaw: this.rig.pose.yaw,
    };
  }

  /**
   * Rebuilds the street for page `path`: lays it out behind the canvas, reads
   * and plans it, and swaps the town, starting at `at` (a node and heading
   * from history) or just past the page's gate. False when the page could not
   * be shown (the current town stays).
   */
  private async showPage(path: string, label: string, at?: { node?: number; yaw?: number }) {
    const token = ++this.switches;
    this.switchAbort?.abort();
    const abort = (this.switchAbort = new AbortController());
    const previous = this.pages.current;
    const canvas = this.stage.canvas;
    this.switching = true;
    this.town.nav.disable();
    window.clearTimeout(this.statusTimer);
    this.hud.setStatus(format(this.ctx.labels.opening_page, { page: label || path }));
    canvas.classList.add('is-switching');
    const fail = async () => {
      if (token !== this.switches) return false;
      try {
        await this.pages.show(previous);
      } catch {
        this.pages.restoreOriginal();
      }
      canvas.classList.remove('is-switching');
      this.switching = false;
      if (this.state !== 'active') return false;
      this.town.nav.enable();
      this.hud.setStatus(format(this.ctx.labels.page_failed, { page: label || path }));
      this.statusTimer = window.setTimeout(() => this.hud.setStatus(''), PAGE_FAILED_MS);
      return false;
    };
    try {
      await this.pages.show(path, abort.signal);
      // Fonts and a layout pass before the page is measured.
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    } catch {
      return fail();
    }
    if (token !== this.switches) return false;
    if (this.state !== 'active') {
      // Left while the page loaded: the town still shows the old page, so does the document.
      this.pages.restoreOriginal();
      return false;
    }
    const reading = readPage();
    if (!reading?.blocks.length) return fail();
    const plan = planCity(reading.blocks, {
      pageWidth: document.documentElement.scrollWidth,
      pageKey: path.split('?')[0],
    });
    const nodes = plan.graph.nodes;
    const gate = plan.buildings.find((b) => b.design.archetype === 'gate');
    const start =
      at?.node !== undefined && at.node < nodes.length
        ? at.node
        : ((gate ? frontNodeOf(plan.graph, gate.id) : null) ??
          nearestNodeOnPage(plan.graph, document.documentElement.scrollWidth / 2, 0));

    this.town.disposer.dispose();
    this.rig.halt();
    this.rig.pose = eyePose(nodes[start], at?.yaw ?? arrivalYaw(plan, start), this.rig.pose.fov);
    this.town = this.buildTown(path, plan, reading.elements, start);
    this.rig.apply(this.stage.camera);
    await this.stage.prepare();
    // Left, or another page was asked for, while the shaders compiled: that path takes over.
    if (this.state !== 'active' || token !== this.switches) return false;
    this.stage.shadowsDirty = true;
    this.stage.renderNow();
    canvas.classList.remove('is-switching');
    this.hud.setStatus('');
    this.switching = false;
    this.town.nav.enable();
    this.hud.announce(this.placeInView());
    this.stage.invalidate();
    return true;
  }

  /** Back or forward between the street's own entries switches town; any other entry leaves. */
  private onPopState() {
    const state = history.state as Partial<StreetState> | null;
    if (!state?.explorer || this.state !== 'active') {
      this.exit('popstate');
      return;
    }
    const path = location.pathname + location.search;
    if (samePage(path, this.town.path) && !this.switching) return;
    void this.showPage(path, '', { node: state.explorerNode, yaw: state.explorerYaw });
  }

  /**
   * Leaves the street on a page other than the one it was opened on: that
   * page is loaded for real (its own scripts run), scrolled to the block
   * last looked at; bootstrap.ts applies the scroll after the load. History
   * first goes back over the street's entries, so the landed page sits
   * straight after the one the street was opened on and back returns there.
   */
  private land() {
    const path = this.town.path;
    try {
      sessionStorage.setItem(LAND_KEY, JSON.stringify({ path, y: this.scrollFor() }));
    } catch {
      // Storage off: the page opens at its top.
    }
    this.ownsHistory = false;
    const depth = (history.state as Partial<StreetState> | null)?.explorerDepth ?? 0;
    if (depth < 1) {
      const { explorer: _street, ...rest } = (history.state ?? {}) as Record<string, unknown>;
      history.replaceState(Object.keys(rest).length ? rest : null, '', path);
      location.reload();
      return;
    }
    let gone = false;
    const go = () => {
      if (gone) return;
      gone = true;
      location.assign(path);
    };
    window.addEventListener('popstate', go, { once: true });
    window.setTimeout(go, 800);
    history.go(-depth);
  }

  /** Label of the building the camera is looking at. */
  private placeInView(): string {
    return this.blockOf(this.anchorInView()).label;
  }

  /** Covers the page: history entry, scroll lock, gravity pause, an inert page behind the dialog. */
  private takeOverPage() {
    history.scrollRestoration = 'manual';
    history.pushState({ ...(history.state ?? {}), explorer: 1, explorerDepth: 1 }, '');
    this.ownsHistory = true;
    document.documentElement.classList.add('explorer-active');
    pauseGravity();
    this.state = 'entering';
    window.addEventListener('popstate', () => this.onPopState(), {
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
    const { nav, env, city, map } = this.town;
    let busy = this.rig.update(dt);
    busy = nav.update(dt) || busy;
    busy = env.update(dt, this.stage.camera) || busy;
    this.rig.apply(this.stage.camera);
    this.hud.setHeading(this.rig.pose.yaw);
    map.update();
    // Building animations step in the render loop, but only for buildings in
    // view, and when nothing else is moving they ask for the next frame on a
    // timer, so an idle street draws about 30 frames a second, not 60, and
    // none at all when no animated building is in sight.
    if (this.state === 'active' && !this.reducedMotion) {
      const { x, z, yaw, fov } = this.rig.pose;
      const hfov = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * this.stage.camera.aspect);
      const animating = city.tick((now - this.startedAt) / 1000, x, z, yaw, hfov);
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
    // On another page's town: leaving lands on that page, unless the visitor
    // went back past the street's entries (or the tab is going away).
    const elsewhere = !!this.town && !samePage(this.pages.current, this.pages.original);
    const plan = planExit({ state: this.state, ownsHistory: this.ownsHistory }, reason);
    if (!plan) return;
    this.switchAbort?.abort();
    if (elsewhere && plan.mode === 'fade' && reason !== 'popstate') {
      this.state = 'exiting';
      this.town.nav.disable();
      this.rig.halt();
      this.hud.setState('exiting');
      this.land();
      return;
    }
    this.state = 'exiting';
    this.town?.nav.disable();
    this.rig?.halt();
    this.hud?.setState('exiting');
    if (plan.goBack || plan.releaseHistory) this.ownsHistory = false;
    if (plan.goBack) history.back();
    // Back past the street's entries from another page's town: the page the
    // street was opened on comes back, where it was scrolled.
    const top = elsewhere ? this.openedAt : this.town ? this.scrollFor() : window.scrollY;
    if (elsewhere) this.pages.restoreOriginal();
    if (plan.mode === 'close') {
      this.close();
      return;
    }
    // Under the veil, scroll the page to what was last looked at, then fade back to it.
    window.scrollTo({ top, left: window.scrollX, behavior: 'instant' });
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
    return buildingInView(this.town.plan, x, z, yaw);
  }

  /**
   * Scroll that shows the block in view: centred when it fits on screen; for a
   * taller one (a long post), the part beside the visitor's street point.
   */
  private scrollFor(): number {
    const block = this.blockOf(this.anchorInView());
    if (block.fixed) return window.scrollY;
    const el = this.town.elements[block.nodeId];
    const vh = window.innerHeight;
    const max = document.documentElement.scrollHeight - vh;
    const live = el?.isConnected ? el.getBoundingClientRect() : null;
    const top = live ? live.top + window.scrollY : block.rect.y;
    const height = Math.max(1, live ? live.height : block.rect.h);
    const node = this.town.plan.graph.nodes[this.town.nav.node];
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
