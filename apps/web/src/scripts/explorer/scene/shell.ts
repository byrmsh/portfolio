// The page shell around a full-screen 3D session: a dark veil over the page,
// one history entry so browser back leaves the session rather than the page,
// the page made inert behind the dialog with its scroll and the footer
// gravity held still, the canvas sharpening in over the veil, and on the way
// out a fade back to the page and everything given back.
//
// The session owns its state machine and decides when each step runs; the
// shell only does the page work. Its veil and popstate listener live on the
// session's disposer, so they go when the session is disposed.

import './shell.css';
import { pauseGravity, resumeGravity } from '../../gravity';
import type { Disposer } from './disposer';

export interface ShellOptions {
  /** The session's disposer: owns the veil and the popstate listener. */
  disposer: Disposer;
  /** Gets focus back on release, if the page was covered and it is still in the document. */
  figure: HTMLElement | null;
  reducedMotion: boolean;
  /** Merged over the current history state for the session's own entry. */
  historyState: Record<string, unknown>;
  /** Any popstate while the session is open. */
  onPopState(): void;
}

/** The dark frame before the scene shows (shell.css .explorer-veil). */
const VEIL_MS = 90;
/** The scene sharpening in (shell.css .explorer-canvas). */
const REVEAL_MS = 380;
const REDUCED_REVEAL_MS = 200;
/** Fade back to the page. */
const EXIT_MS = 250;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PageShell {
  private veil: HTMLDivElement | null = null;
  private owns = false;
  /** True once the veil has covered the page; focus returns to the figure on release. */
  private covered = false;
  /** Read when the shell is made, which is when the session is. */
  private readonly savedRestoration: ScrollRestoration = history.scrollRestoration;
  /** Page elements made inert while the session is open, to be given back. */
  private inerted: HTMLElement[] = [];

  constructor(private readonly o: ShellOptions) {}

  /** The session pushed a history entry that is still current. */
  get ownsHistory(): boolean {
    return this.owns;
  }

  /** Forgets the history entry without popping it (it is gone, or about to be). */
  dropHistory() {
    this.owns = false;
  }

  /**
   * Covers the page: the veil goes up synchronously (with the history entry,
   * explorer-active, gravity paused and the page inert), and the promise
   * resolves once the dark frame has shown.
   */
  async cover(): Promise<void> {
    const { disposer } = this.o;
    const veil = (this.veil = document.createElement('div'));
    veil.className = 'explorer-veil';
    veil.setAttribute('data-explorer-ui', '');
    document.body.append(veil);
    disposer.add(() => this.veil?.remove());
    this.takeOverPage();
    void veil.offsetWidth;
    veil.classList.add('is-visible');
    this.covered = true;
    await wait(this.o.reducedMotion ? 0 : VEIL_MS);
  }

  /** The canvas sharpens in over the veil; resolves once it has. */
  async reveal(canvas: HTMLCanvasElement): Promise<void> {
    canvas.classList.add('is-visible');
    await wait(this.o.reducedMotion ? REDUCED_REVEAL_MS : REVEAL_MS);
  }

  /**
   * Under the veil, scrolls the page to `scrollTop` and gives it back, then
   * fades the canvas and the veil out; resolves once they are gone.
   */
  fadeOut(canvas: HTMLCanvasElement, scrollTop: number): Promise<void> {
    window.scrollTo({ top: scrollTop, left: window.scrollX, behavior: 'instant' });
    document.documentElement.classList.remove('explorer-active');
    this.releaseInert();
    for (const el of [canvas, this.veil]) {
      el?.classList.add('is-leaving');
      el?.classList.remove('is-visible');
    }
    return wait(EXIT_MS + 20);
  }

  /**
   * Gives the page back: pops the history entry if still owned, drops
   * explorer-active and inert, restores scroll restoration, resumes gravity
   * and returns focus to the figure if the page was covered.
   */
  release() {
    if (this.owns) {
      this.owns = false;
      history.back();
    }
    document.documentElement.classList.remove('explorer-active');
    this.releaseInert();
    history.scrollRestoration = this.savedRestoration;
    resumeGravity();
    const { figure } = this.o;
    if (this.covered && figure?.isConnected) figure.focus({ preventScroll: true });
  }

  /** History entry, scroll lock, gravity pause, an inert page behind the dialog. */
  private takeOverPage() {
    history.scrollRestoration = 'manual';
    history.pushState({ ...(history.state ?? {}), ...this.o.historyState }, '');
    this.owns = true;
    document.documentElement.classList.add('explorer-active');
    pauseGravity();
    window.addEventListener('popstate', () => this.o.onPopState(), {
      signal: this.o.disposer.signal,
    });
    // Focus and assistive tech stay inside the scene; explorer UI (HUD, toast) stays live.
    for (const el of document.body.children) {
      if (!(el instanceof HTMLElement) || el.inert || el.matches('[data-explorer-ui]')) continue;
      el.inert = true;
      this.inerted.push(el);
    }
  }

  private releaseInert() {
    for (const el of this.inerted) el.inert = false;
    this.inerted = [];
  }
}
