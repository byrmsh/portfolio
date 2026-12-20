// Live theme switching: while the street is open, the town follows the
// site's theme. Layout.astro keeps `data-theme` on <html> in step with the
// system scheme (the site has no toggle of its own), so a MutationObserver on
// that attribute catches every change; a matchMedia listener catches the
// system change too, in case the attribute is set late.
//
// A change first readies the other theme of every building, a few per frame
// (CityMesh.prepareTheme), then crossfades the whole street over FADE_MS:
// sky, clouds and stars, fog, light, lamps, lit windows, ground, props and
// building colours, and the exposure. Under reduced motion it switches at
// once. Nothing is rebuilt: the town keeps its meshes and draw calls.

import type { CityMesh } from './city-mesh';
import type { Environment } from './environment';
import type { Stage } from './stage';
import { mixNumber, readThemes, siteIsDark, type Themes } from './theme';

const FADE_MS = 1500;
/** Time per frame spent modelling buildings' other theme before the fade (ms). */
const PREPARE_MS = 12;
/** How far the fade moves (0 to 1) between redraws of the shadow map, which follows the sun. */
const SHADOW_STEP = 0.25;

export interface FadeTown {
  city: CityMesh;
  env: Environment;
}

export interface ThemeFadeOptions {
  stage: Stage;
  /** The town on show (it changes when the visitor switches page). */
  town(): FadeTown;
  reducedMotion: boolean;
  /** Called on every theme change, as it starts (for the 2D maps). */
  onChange(dark: boolean): void;
  signal: AbortSignal;
}

const ease = (x: number) => x * x * (3 - 2 * x);

export class ThemeFade {
  private readonly themes: Themes = readThemes();
  /** How far towards dusk the street is shown (0 day, 1 dusk). */
  private t: number;
  private target: number;
  private from = 0;
  private startedAt = -1;
  private ready = false;
  private shadowT = 0;

  constructor(private readonly o: ThemeFadeOptions) {
    this.t = this.target = this.shadowT = siteIsDark() ? 1 : 0;
    const changed = () => this.changed();
    const observer = new MutationObserver(changed);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', changed, { signal: o.signal });
    o.signal.addEventListener('abort', () => observer.disconnect());
    o.stage.addTicker((_dt, now) => this.tick(now));
  }

  /** A town was just built in the site's current theme: it needs no blending. */
  reset() {
    this.t = this.target = this.shadowT = siteIsDark() ? 1 : 0;
    this.startedAt = -1;
    this.ready = false;
  }

  private changed() {
    const target = siteIsDark() ? 1 : 0;
    if (target === this.target) return;
    this.target = target;
    this.from = this.t;
    this.startedAt = -1;
    this.o.onChange(target === 1);
    this.o.stage.invalidate();
  }

  private tick(now: number): boolean {
    if (this.t === this.target && this.startedAt < 0) return false;
    const { city, env } = this.o.town();
    if (!this.ready) {
      this.ready = city.prepareTheme(PREPARE_MS);
      if (!this.ready) return true;
    }
    if (this.startedAt < 0) this.startedAt = now;
    const p = this.o.reducedMotion ? 1 : Math.min(1, (now - this.startedAt) / FADE_MS);
    this.t = mixNumber(this.from, this.target, ease(p));
    if (p >= 1) {
      this.t = this.target;
      this.startedAt = -1;
    }
    env.theme(this.t);
    city.theme(this.t, this.themes);
    const { stage } = this.o;
    stage.renderer.toneMappingExposure = mixNumber(
      this.themes.day.exposure,
      this.themes.dusk.exposure,
      this.t,
    );
    // The sun moves with the theme: the shadows follow it in a few steps
    // (redrawing the shadow map every frame would double the draw calls).
    if (Math.abs(this.t - this.shadowT) >= SHADOW_STEP || this.t === this.target) {
      this.shadowT = this.t;
      stage.shadowsDirty = true;
    }
    return this.startedAt >= 0;
  }
}
