// The WebGL canvas, renderer, scene and camera, plus an on-demand render
// loop: a frame is drawn only when something animates or invalidates, so an
// idle street costs nothing.

import {
  type Camera,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import type { Disposer } from './disposer';
import type { Quality } from './quality';

/** Runs once per frame; returns true while it still has animation to do. */
export type Ticker = (dt: number, now: number) => boolean;

/**
 * Depth range. The eye never comes nearer than about a metre to anything
 * (it stands on the street at 1.6 m), and the sky dome (radius 2500 m round
 * the town centre) is the farthest thing drawn. Depth precision falls with
 * far/near, so a near plane at 0.1 m left the ground layers, millimetres
 * apart, to fight a hundred metres out.
 */
const NEAR_M = 0.3;
const FAR_M = 2700;

export class Stage {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, NEAR_M, FAR_M);
  private readonly tickers = new Set<Ticker>();
  private raf = 0;
  private last = 0;
  private dirty = false;
  private stopped = false;
  /** Set when the shadow map must be redrawn on the next frame. */
  shadowsDirty = true;
  onContextLost: (() => void) | null = null;
  /** Called after the canvas and the camera aspect follow a window resize. */
  onResize: (() => void) | null = null;
  /** Drawn over the scene after clearing depth (the navigation chevrons). */
  overlay: { scene: Scene; camera: Camera } | null = null;

  constructor(disposer: Disposer, quality: Quality) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'explorer-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.setAttribute('data-explorer-ui', '');
    this.canvas.setAttribute('data-no-gravity', '');
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      });
    } catch {
      this.canvas.width = this.canvas.height = 0;
      throw new Error('no-webgl');
    }
    this.renderer = renderer;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.setPixelRatio(quality.dpr);
    this.resize();
    document.body.append(this.canvas);

    const { signal } = disposer;
    window.addEventListener('resize', () => this.resize(), { signal });
    this.canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        this.onContextLost?.();
      },
      { signal },
    );
    document.addEventListener('visibilitychange', () => !document.hidden && this.invalidate(), {
      signal,
    });

    disposer.add(() => {
      this.stopped = true;
      cancelAnimationFrame(this.raf);
      this.tickers.clear();
      renderer.dispose();
      renderer.forceContextLoss();
      this.canvas.remove();
      // Frees the backing store right away (iOS keeps canvas memory otherwise).
      this.canvas.width = this.canvas.height = 0;
    });
  }

  get maxTextureSize(): number {
    return this.renderer.capabilities.maxTextureSize;
  }

  get maxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.onResize?.();
    this.invalidate();
  }

  addTicker(ticker: Ticker) {
    this.tickers.add(ticker);
    this.invalidate();
  }

  /** Requests a frame. */
  invalidate() {
    this.dirty = true;
    if (this.raf || this.stopped) return;
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * Compiles the shaders the scene needs, in the background where the browser
   * can (KHR_parallel_shader_compile), so the next renderNow() does not stall on them.
   */
  async prepare() {
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  /** Draws synchronously (used for the first frame before the canvas shows). */
  renderNow() {
    this.renderer.shadowMap.needsUpdate = this.shadowsDirty;
    this.shadowsDirty = false;
    this.renderer.autoClear = true;
    this.renderer.render(this.scene, this.camera);
    if (this.overlay?.scene.visible) {
      this.renderer.autoClear = false;
      this.renderer.shadowMap.needsUpdate = false;
      this.renderer.clearDepth();
      this.renderer.render(this.overlay.scene, this.overlay.camera);
    }
  }

  private frame(now: number) {
    this.raf = 0;
    if (this.stopped) return;
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.dirty = false;
    let busy = false;
    for (const tick of [...this.tickers]) busy = tick(dt, now) || busy;
    this.renderNow();
    if (busy || this.dirty) {
      if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t));
    } else {
      this.last = 0;
    }
  }
}
