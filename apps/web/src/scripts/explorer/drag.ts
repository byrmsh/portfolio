// Carrying the figure onto the page (plan 2.4, R3.4): pick-up, the town's
// streets lit up over the page with the drop snapping to the nearest one,
// edge auto-scroll, drop or cancel, and the click/keyboard path through the
// hint. The gesture itself (ghost, long press, auto-scroll, cleanup) is
// carry-controller.ts; this file is the street drop it carries the figure to.
// Loaded on first interaction with the figure; it starts loading the 3D
// session as soon as a drag begins so three.js arrives during the drag.

import './drag.css';
import { planCity } from '../../lib/explorer/city';
import { nearestNodeOnPage } from '../../lib/explorer/streets';
import type { CityPlan, ExplorerEntry } from '../../lib/explorer/types';
import { isCarrying, startCarry, type CarryTarget } from './carry-controller';
import { DropOverlay } from './drop-overlay';
import { readLabels } from './labels';
import { readPage, type PageReading } from './layout-reader';
import { dismissHint, openHint, showToast } from './ui';

export { clickCrowbar, pressCrowbar } from './crowbar';

type SessionModule = typeof import('./scene/session');

let sessionModule: Promise<SessionModule> | null = null;

function loadSession(): Promise<SessionModule> {
  sessionModule ??= import('./scene/session').catch((error: unknown) => {
    sessionModule = null;
    throw error;
  });
  return sessionModule;
}

let entering = false;

/** The town for what the page shows now. */
function planPage(reading: PageReading): CityPlan {
  return planCity(reading.blocks, {
    pageWidth: document.documentElement.scrollWidth,
    pageKey: location.pathname,
  });
}

/**
 * Dropping the figure on the page: the drag reads the page into a town, lights
 * its streets up over the page and snaps to the nearest street checkpoint; a
 * drop enters the 3D session there.
 */
function streetTarget(figure: HTMLButtonElement): CarryTarget<number> {
  let reading: PageReading | null = null;
  let plan: CityPlan | null = null;
  let overlay: DropOverlay | null = null;
  const listening = new AbortController();
  return {
    autoScroll: true,
    // Read when the drag begins, after the slot is marked carried.
    get ghostArt() {
      return figure.querySelector('svg')!;
    },
    begin() {
      reading = readPage();
      if (!reading?.blocks.length) return false;
      plan = planPage(reading);
      dismissHint();
      void loadSession().catch(() => {});
      overlay = new DropOverlay(plan.graph);
      window.addEventListener('scroll', () => overlay?.sync(), {
        passive: true,
        signal: listening.signal,
      });
      return true;
    },
    resolve(clientX, clientY) {
      const docX = clientX + window.scrollX;
      const docY = clientY + window.scrollY;
      // Anywhere on the page snaps to the nearest street; over a block, the street beside it.
      return nearestNodeOnPage(plan!.graph, docX, docY, overlay?.targets);
    },
    highlight(node) {
      overlay?.setActive(node);
      overlay?.sync();
    },
    drop(node) {
      return enter(figure, reading!, plan!, node);
    },
    end() {
      listening.abort();
      overlay?.destroy();
    },
  };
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
  if (isCarrying() || entering) return;
  // Released before this module finished loading: it was a click.
  if (!figure.hasPointerCapture(event.pointerId)) return;
  startCarry(figure, event, streetTarget(figure));
}

/** Called by bootstrap.ts on click (a click that ended a drag never gets here): opens the hint. */
export function clickFigure(figure: HTMLButtonElement, event: MouseEvent) {
  // Also while the street is opening or open: the hint must not appear over it.
  if (isCarrying() || entering || document.documentElement.classList.contains('explorer-active'))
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
