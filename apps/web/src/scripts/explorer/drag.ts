// Carrying the figure onto the page (plan 2.4, R3.4): pick-up, the town's
// streets lit up over the page with the drop snapping to the nearest one,
// edge auto-scroll, drop or cancel, and the click/keyboard path through the
// hint. The gesture itself (ghost, long press, auto-scroll, cleanup) is
// carry-controller.ts; this file is the street drop it carries the figure to.
// Loaded on first interaction with the figure; it starts loading the 3D
// session as soon as a drag begins so three.js arrives during the drag.
// When the figure holds the crowbar, a drop anywhere on the page joins the
// arena instead, and the arena chunk loads the same way.

import './drag.css';
import { planCity } from '../../lib/explorer/city';
import { nearestNodeOnPage } from '../../lib/explorer/streets';
import type { CityPlan, ExplorerEntry } from '../../lib/explorer/types';
import { isCarrying, startCarry, type CarryTarget } from './carry-controller';
import { DropOverlay } from './drop-overlay';
import { readLabels } from './labels';
import { readPage, type PageReading } from './layout-reader';
import { dismissHint, openHint, showToast } from './ui';
import { isArmed, loadArena, readArenaStrings } from './crowbar';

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

/**
 * Dropping the armed figure: an orange tint over the page says a drop joins
 * the arena; anywhere off the footer slot is a drop, and nothing scrolls.
 */
function arenaTarget(figure: HTMLButtonElement): CarryTarget<true> {
  let tint: HTMLDivElement | null = null;
  return {
    autoScroll: false,
    get ghostArt() {
      return figure.querySelector('svg')!;
    },
    begin() {
      dismissHint();
      void loadArena().catch(() => {});
      tint = document.createElement('div');
      tint.className = 'explorer-arena-drop';
      tint.setAttribute('aria-hidden', 'true');
      const label = document.createElement('p');
      label.className = 'explorer-arena-drop__label';
      label.textContent = readArenaStrings().drop_here;
      tint.append(label);
      document.body.append(tint);
      requestAnimationFrame(() => tint?.classList.add('is-visible'));
      return true;
    },
    resolve() {
      return true;
    },
    highlight(target) {
      tint?.classList.toggle('is-active', target !== null);
    },
    drop() {
      return joinArena(figure);
    },
    end() {
      tint?.remove();
      tint = null;
    },
  };
}

/** Opens the arena over the page; the arena session handles sign-in, errors and leaving. */
async function joinArena(figure: HTMLButtonElement) {
  if (entering) return;
  entering = true;
  figure.toggleAttribute('data-busy', true);
  try {
    const arena = await loadArena();
    await arena.enterArena({ figure, labels: readArenaStrings(), openedAt: performance.now() });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'no-webgl') showToast(readLabels().no_webgl);
    else if (message !== 'aborted') showToast(readLabels().load_failed);
  } finally {
    figure.removeAttribute('data-busy');
    entering = false;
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
  if (isCarrying() || entering) return;
  // Released before this module finished loading: it was a click.
  if (!figure.hasPointerCapture(event.pointerId)) return;
  if (isArmed(figure)) startCarry(figure, event, arenaTarget(figure));
  else startCarry(figure, event, streetTarget(figure));
}

/** Called by bootstrap.ts on click (a click that ended a drag never gets here): opens the hint. */
export function clickFigure(figure: HTMLButtonElement, event: MouseEvent) {
  // Also while the street is opening or open: the hint must not appear over it.
  if (isCarrying() || entering || document.documentElement.classList.contains('explorer-active'))
    return;
  const labels = readLabels();
  if (isArmed(figure)) {
    joinHint(figure, event.detail === 0);
    return;
  }
  void loadSession().catch(() => {});
  openHint(
    figure,
    labels.hint,
    labels.explore_here,
    () => void exploreFromViewport(figure),
    event.detail === 0, // keyboard activation: move focus into the bubble
  );
}

/** The armed figure's hint: join the arena, or walk the street as before. */
function joinHint(figure: HTMLButtonElement, keyboard: boolean) {
  const s = readArenaStrings();
  void loadArena().catch(() => {});
  openHint(figure, s.armed_live, s.hint_join, () => void joinArena(figure), keyboard);
  const bubble = document.getElementById('explorer-hint');
  if (!bubble) return;
  const walk = document.createElement('button');
  walk.type = 'button';
  walk.className = 'explorer-hint__button explorer-hint__button--quiet';
  walk.textContent = s.hint_walk;
  walk.addEventListener('click', () => {
    dismissHint();
    void loadSession().catch(() => {});
    void exploreFromViewport(figure);
  });
  const before = bubble.offsetHeight;
  bubble.append(walk);
  // openHint placed the bubble for one button; keep its arrow on the figure.
  bubble.style.top = `${parseFloat(bubble.style.top) - (bubble.offsetHeight - before)}px`;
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
