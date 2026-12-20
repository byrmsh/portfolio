// The footer crowbar (plan section 5, L2 slice 5, and Revision 2), loaded with
// the drag chunk. Signed in, dragging it onto the figure, or a click, Enter
// or Space on its button, puts it in the figure's hand; pressing the button
// again calls it back. Signed out it is locked: a press opens a popover that
// offers the GitHub sign-in. Arming starts loading the arena chunk, so it is
// there by the time the armed figure is dropped on the page (drag.ts).

import {
  crowbarStep,
  showArmed,
  writeArmed,
  type CrowbarEvent,
  type CrowbarState,
} from '../../lib/arena/armed';
import { overFigure } from '../../lib/explorer/carry';
import { isCarrying, flyArt, startCarry, type CarryTarget } from './carry-controller';
import { announce } from './ui';
import type { ArenaLabels } from '../arena/hud/labels';

/** The carried crowbar leans like it is held. */
const GHOST_TILT = 30;

type ArenaModule = typeof import('../arena');

let arenaModule: Promise<ArenaModule> | null = null;

/** The arena chunk, loaded once; a failed load is retried on the next call. */
export function loadArena(): Promise<ArenaModule> {
  arenaModule ??= import('../arena').catch((error: unknown) => {
    arenaModule = null;
    throw error;
  });
  return arenaModule;
}

let strings: ArenaLabels | null = null;
/** Every arena label, from the JSON the footer renders. */
export function readArenaStrings(): ArenaLabels {
  strings ??= JSON.parse(
    document.querySelector('script[data-arena-labels]')?.textContent || '{}',
  ) as ArenaLabels;
  return strings;
}
const readStrings = readArenaStrings;

/** Whether the figure holds the crowbar, so a drop joins the arena. */
export function isArmed(figure: HTMLElement): boolean {
  return figure.hasAttribute('data-crowbar');
}

const figureOf = () => document.querySelector<HTMLButtonElement>('[data-explorer-figure]');

function stateOf(crowbar: HTMLElement): CrowbarState {
  if (crowbar.hasAttribute('data-locked')) return 'locked';
  return crowbar.getAttribute('aria-pressed') === 'true' ? 'given' : 'slot';
}

/** Runs one event through the state machine and shows what it decides. */
async function apply(crowbar: HTMLButtonElement, event: CrowbarEvent, fly: boolean) {
  const figure = figureOf();
  if (!figure) return;
  const { action } = crowbarStep(stateOf(crowbar), event);
  if (action === 'prompt') {
    toggleUnlock(crowbar);
    return;
  }
  if (action === 'none') return;
  const armed = action === 'arm';
  const art = crowbar.querySelector('svg')!;
  const slot = crowbar.getBoundingClientRect();
  const hand = figure.getBoundingClientRect();
  if (armed) {
    if (fly) {
      crowbar.toggleAttribute('data-carried', true);
      await flyArt(art, slot, hand, GHOST_TILT);
      crowbar.removeAttribute('data-carried');
    }
    showArmed(figure, crowbar, true);
  } else {
    showArmed(figure, crowbar, false);
    if (fly) {
      crowbar.toggleAttribute('data-carried', true);
      await flyArt(art, hand, slot, GHOST_TILT);
      crowbar.removeAttribute('data-carried');
    }
  }
  writeArmed(() => sessionStorage, armed);
  if (armed) void loadArena().catch(() => {});
  const s = readStrings();
  // The crowbar in the hand already shows it; a visible toast would cover the footer.
  announce(armed ? s.armed_live : s.unarmed_live);
}

/** Carrying the crowbar to the figure: the figure reaches for it, and a drop arms him. */
function figureTarget(crowbar: HTMLButtonElement, figure: HTMLButtonElement): CarryTarget<true> {
  return {
    autoScroll: false,
    ghostTilt: GHOST_TILT,
    get ghostArt() {
      return crowbar.querySelector('svg')!;
    },
    begin() {
      closeUnlock?.(false);
      return true;
    },
    resolve(clientX, clientY) {
      return overFigure(figure.getBoundingClientRect(), clientX, clientY) ? true : null;
    },
    highlight(target) {
      if (target) figure.dataset.pose = 'reach';
      else delete figure.dataset.pose;
    },
    drop() {
      delete figure.dataset.pose;
      return apply(crowbar, 'give', false);
    },
    end() {
      delete figure.dataset.pose;
    },
  };
}

/** Called by bootstrap.ts on pointerdown on the crowbar. */
export function pressCrowbar(crowbar: HTMLButtonElement, event: PointerEvent) {
  const figure = figureOf();
  // Locked, or already in the hand: a press is only ever a click.
  if (!figure || isCarrying() || stateOf(crowbar) !== 'slot') return;
  if (!crowbar.hasPointerCapture(event.pointerId)) return;
  startCarry(crowbar, event, figureTarget(crowbar, figure));
}

/** Called by bootstrap.ts on click (a click that ended a drag never gets here). */
export function clickCrowbar(crowbar: HTMLButtonElement, _event: MouseEvent) {
  if (isCarrying()) return;
  void apply(crowbar, 'toggle', true);
}

let closeUnlock: ((refocus: boolean) => void) | null = null;

/** The signed-out popover over the crowbar: what unlocks it, and the way to sign in. */
function toggleUnlock(crowbar: HTMLButtonElement) {
  if (closeUnlock) {
    closeUnlock(true);
    return;
  }
  const s = readStrings();
  const bubble = document.createElement('div');
  bubble.className = 'explorer-hint explorer-unlock';
  bubble.id = 'explorer-unlock';
  bubble.setAttribute('role', 'dialog');
  bubble.setAttribute('aria-labelledby', 'explorer-unlock-title');
  bubble.setAttribute('data-explorer-ui', '');
  const title = document.createElement('p');
  title.id = 'explorer-unlock-title';
  title.className = 'explorer-unlock__title';
  title.textContent = s.unlock_title;
  const body = document.createElement('p');
  body.className = 'explorer-unlock__body';
  body.textContent = s.unlock_body;
  const login = document.createElement('a');
  login.className = 'explorer-hint__button';
  login.textContent = s.unlock_button;
  login.href = `/auth/github/start?return=${encodeURIComponent(location.pathname + location.search)}`;
  bubble.append(title, body, login);
  document.body.append(bubble);
  crowbar.setAttribute('aria-expanded', 'true');
  crowbar.setAttribute('aria-controls', bubble.id);

  const place = () => {
    const r = crowbar.getBoundingClientRect();
    const w = bubble.offsetWidth;
    const left = Math.min(window.innerWidth - w - 12, Math.max(12, r.left + r.width / 2 - w / 2));
    bubble.style.setProperty('--arrow-x', `${r.left + r.width / 2 - left}px`);
    bubble.style.left = `${left}px`;
    bubble.style.top = `${r.top + window.scrollY - bubble.offsetHeight - 12}px`;
  };
  place();
  requestAnimationFrame(() => bubble.classList.add('is-visible'));

  const controller = new AbortController();
  const { signal } = controller;
  const close = (refocus: boolean) => {
    controller.abort();
    bubble.remove();
    crowbar.setAttribute('aria-expanded', 'false');
    closeUnlock = null;
    if (refocus) crowbar.focus();
  };
  closeUnlock = close;
  window.addEventListener('resize', place, { signal });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close(true);
    },
    { signal },
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as Node;
      if (bubble.contains(target) || crowbar.contains(target)) return;
      close(false);
      // After the press's own focus change: back to the crowbar, unless it focused something.
      setTimeout(() => {
        if (!document.activeElement || document.activeElement === document.body) crowbar.focus();
      });
    },
    { signal, capture: true },
  );
  login.focus();
}
