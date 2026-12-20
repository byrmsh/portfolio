// The figure's press-and-carry gesture (scripts/explorer/drag.ts) as a pure
// state machine. A mouse press becomes a drag once the pointer moves a few
// pixels; a touch press needs a long press first, and moving early means the
// finger is scrolling the page, so the press is abandoned.

export const MOUSE_SLOP = 4;
export const TOUCH_SLOP = 8;
export const LONG_PRESS_MS = 250;

export type CarryState = 'pending' | 'dragging' | 'done';

export type CarryEvent =
  | { type: 'move'; distance: number; coarse: boolean }
  | { type: 'longpress' }
  | { type: 'up'; overTarget: boolean }
  | { type: 'cancel' };

/**
 * none: nothing changes. begin: the drag starts. abandon: the press ends
 * without a drag (a click may follow). drop: enter at the target.
 * cancel: the figure flies home.
 */
export type CarryAction = 'none' | 'begin' | 'abandon' | 'drop' | 'cancel';

export function carryStep(
  state: CarryState,
  event: CarryEvent,
): { state: CarryState; action: CarryAction } {
  const to = (next: CarryState, action: CarryAction) => ({ state: next, action });
  if (state === 'pending') {
    switch (event.type) {
      case 'move':
        if (event.coarse)
          return event.distance > TOUCH_SLOP ? to('done', 'abandon') : to(state, 'none');
        return event.distance > MOUSE_SLOP ? to('dragging', 'begin') : to(state, 'none');
      case 'longpress':
        return to('dragging', 'begin');
      case 'up':
      case 'cancel':
        return to('done', 'abandon');
    }
  }
  if (state === 'dragging') {
    switch (event.type) {
      case 'up':
        return to('done', event.overTarget ? 'drop' : 'cancel');
      case 'cancel':
        return to('done', 'cancel');
      default:
        return to(state, 'none');
    }
  }
  return to(state, 'none');
}

/** How far outside its slot (px) the carried thing still counts as put back. */
export const SLOT_MARGIN = 8;

export interface SlotRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Whether the pointer is over the slot the carry started from, which offers no drop. */
export function overSlot(slot: SlotRect, x: number, y: number): boolean {
  return (
    x >= slot.left - SLOT_MARGIN &&
    x <= slot.right + SLOT_MARGIN &&
    y >= slot.top - SLOT_MARGIN &&
    y <= slot.bottom + SLOT_MARGIN
  );
}

/** How far around the figure (px) a carried crowbar still lands on it. */
export const FIGURE_REACH = 16;

/** Whether a crowbar released here lands on the figure: over it, or within FIGURE_REACH of it. */
export function overFigure(figure: SlotRect, x: number, y: number): boolean {
  return (
    x >= figure.left - FIGURE_REACH &&
    x <= figure.right + FIGURE_REACH &&
    y >= figure.top - FIGURE_REACH &&
    y <= figure.bottom + FIGURE_REACH
  );
}

/** Seconds since the last animation frame, capped so a stalled tab does not jump; 0 on the first. */
export function frameDelta(lastFrame: number, t: number): number {
  return lastFrame ? Math.min(0.05, (t - lastFrame) / 1000) : 0;
}

/**
 * One frame of edge auto-scroll. The page scrolls by whole pixels and the
 * fraction is carried to the next frame, so slow speeds still move.
 * moving: the page is being scrolled this frame; otherwise the carry resets.
 */
export function autoScrollStep(
  carry: number,
  speed: number,
  dt: number,
): { scroll: number; carry: number; moving: boolean } {
  if (!speed || !dt) return { scroll: 0, carry: 0, moving: false };
  const total = carry + speed * dt;
  const scroll = Math.trunc(total);
  return { scroll, carry: total - scroll, moving: true };
}
