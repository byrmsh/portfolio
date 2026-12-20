// Whether the footer figure holds the crowbar (plan section 5, L2 slice 5, and
// Revision 2). The state lives in sessionStorage, so it survives navigation
// within the tab and resets in a new one. bootstrap.ts applies it before the
// drag chunk loads, so this file stays small and imports nothing.

export const ARMED_KEY = 'explorer:armed';

/** locked: signed out, the crowbar shows a padlock. slot: in its own slot. given: in the figure's hand. */
export type CrowbarState = 'locked' | 'slot' | 'given';

/** toggle: a click, Enter or Space on the crowbar button. give: a drop on the figure. take: called back. */
export type CrowbarEvent = 'toggle' | 'give' | 'take';

/** arm and disarm change what the figure holds; prompt opens the sign-in popover. */
export type CrowbarAction = 'none' | 'arm' | 'disarm' | 'prompt';

export function crowbarStep(
  state: CrowbarState,
  event: CrowbarEvent,
): { state: CrowbarState; action: CrowbarAction } {
  if (state === 'locked') return { state, action: event === 'toggle' ? 'prompt' : 'none' };
  if (state === 'slot' && event !== 'take') return { state: 'given', action: 'arm' };
  if (state === 'given' && event !== 'give') return { state: 'slot', action: 'disarm' };
  return { state, action: 'none' };
}

/** The state a page starts in: signed out is always locked, whatever the tab remembers. */
export function initialCrowbar(signedIn: boolean, stored: boolean): CrowbarState {
  if (!signedIn) return 'locked';
  return stored ? 'given' : 'slot';
}

/** sessionStorage can throw (blocked storage, some private modes); that reads as unarmed. */
export function readArmed(storage: () => Pick<Storage, 'getItem'>): boolean {
  try {
    return storage().getItem(ARMED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers the state for this tab; false when storage refused it (the page still shows it). */
export function writeArmed(
  storage: () => Pick<Storage, 'setItem' | 'removeItem'>,
  armed: boolean,
): boolean {
  try {
    if (armed) storage().setItem(ARMED_KEY, '1');
    else storage().removeItem(ARMED_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The DOM side of the state: the figure's armed pose and label, and the crowbar button's toggle and label. */
export function showArmed(figure: Element, crowbar: Element, armed: boolean) {
  figure.toggleAttribute('data-crowbar', armed);
  crowbar.setAttribute('aria-pressed', String(armed));
  // Both carry their labels for each state: the crowbar's give or take, the figure's walk or join.
  for (const el of [crowbar, figure]) {
    const label = el.getAttribute(armed ? 'data-label-take' : 'data-label-give');
    if (label) {
      el.setAttribute('aria-label', label);
      el.setAttribute('title', label);
    }
  }
}
