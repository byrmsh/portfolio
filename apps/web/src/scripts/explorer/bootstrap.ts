// Eager entry for the Street Explorer, loaded on every page with the footer.
// It only arms the footer figure: the drag code loads on the first hover,
// focus or press, and the 3D scene (three.js) only once a drag starts.

import { LAND_KEY, samePage } from '../../lib/explorer/pages';

type DragModule = typeof import('./drag');

let dragModule: Promise<DragModule> | null = null;

function loadDrag(): Promise<DragModule> {
  dragModule ??= import('./drag').catch((error: unknown) => {
    dragModule = null;
    throw error;
  });
  return dragModule;
}

/**
 * A reload, or a return from the back/forward cache, can land on the history
 * entry a street visit pushed; that street is gone, so the entry becomes a
 * plain page entry again.
 */
function dropStaleEntry() {
  const state: unknown = history.state;
  if (state && typeof state === 'object' && 'explorer' in state) {
    const { explorer: _stale, ...rest } = state as Record<string, unknown>;
    history.replaceState(Object.keys(rest).length ? rest : null, '');
  }
}

/**
 * A street visit that ended on another page reloaded that page (session.ts);
 * show it scrolled to where the visitor was looking, once its layout settles.
 */
function landFromStreet() {
  let land: { path?: unknown; y?: unknown } | null = null;
  try {
    land = JSON.parse(sessionStorage.getItem(LAND_KEY) ?? 'null');
    sessionStorage.removeItem(LAND_KEY);
  } catch {
    return;
  }
  const y = land?.y;
  if (typeof land?.path !== 'string' || typeof y !== 'number') return;
  if (!samePage(land.path, location.pathname + location.search)) return;
  const go = () => window.scrollTo({ top: y, left: 0, behavior: 'instant' });
  go();
  if (document.readyState !== 'complete') window.addEventListener('load', go, { once: true });
}

/**
 * The street's history entries for other pages share this document's
 * history only while the street is open; after a landing reload, back can
 * reach one for another page in this document. That page is loaded for real.
 */
function followStreetEntries() {
  const loaded = location.pathname + location.search;
  window.addEventListener('popstate', () => {
    if (document.documentElement.classList.contains('explorer-active')) return;
    if (!samePage(location.pathname + location.search, loaded)) location.reload();
  });
}

export function initExplorer() {
  const figure = document.querySelector<HTMLButtonElement>('[data-explorer-figure]');
  if (!figure || figure.dataset.armed) return;
  figure.dataset.armed = '1';
  document.documentElement.classList.add('explorer-on');
  dropStaleEntry();
  landFromStreet();
  followStreetEntries();
  // Restored from the back/forward cache after leaving while the street was open.
  window.addEventListener('pageshow', (event) => event.persisted && dropStaleEntry());

  const warm = () => void loadDrag().catch(() => {});
  figure.addEventListener('pointerenter', warm, { once: true });
  figure.addEventListener('focus', warm, { once: true });
  figure.addEventListener('contextmenu', (event) => event.preventDefault());

  figure.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    // Keep the pointer's events on the figure while the drag code loads.
    figure.setPointerCapture(event.pointerId);
    loadDrag().then(
      (drag) => drag.pressFigure(figure, event),
      () => {},
    );
  });
  figure.addEventListener('click', (event) => {
    loadDrag().then(
      (drag) => drag.clickFigure(figure, event),
      () => {},
    );
  });
}
