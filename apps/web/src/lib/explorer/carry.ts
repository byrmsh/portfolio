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
