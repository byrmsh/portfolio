import { describe, expect, it } from 'vitest';
import {
  autoScrollStep,
  carryStep,
  frameDelta,
  FIGURE_REACH,
  MOUSE_SLOP,
  overFigure,
  overSlot,
  SLOT_MARGIN,
  TOUCH_SLOP,
} from './carry';

describe('carryStep', () => {
  it('starts a mouse drag past the slop, not before', () => {
    expect(carryStep('pending', { type: 'move', distance: MOUSE_SLOP, coarse: false }).action).toBe(
      'none',
    );
    expect(carryStep('pending', { type: 'move', distance: MOUSE_SLOP + 1, coarse: false })).toEqual(
      {
        state: 'dragging',
        action: 'begin',
      },
    );
  });

  it('starts a touch drag on long press; moving first means scrolling', () => {
    expect(carryStep('pending', { type: 'longpress' })).toEqual({
      state: 'dragging',
      action: 'begin',
    });
    expect(carryStep('pending', { type: 'move', distance: TOUCH_SLOP + 1, coarse: true })).toEqual({
      state: 'done',
      action: 'abandon',
    });
    expect(carryStep('pending', { type: 'move', distance: TOUCH_SLOP, coarse: true }).action).toBe(
      'none',
    );
  });

  it('leaves a press released before dragging to the click handler', () => {
    expect(carryStep('pending', { type: 'up', overTarget: true })).toEqual({
      state: 'done',
      action: 'abandon',
    });
  });

  it('drops over a target and cancels elsewhere', () => {
    expect(carryStep('dragging', { type: 'up', overTarget: true })).toEqual({
      state: 'done',
      action: 'drop',
    });
    expect(carryStep('dragging', { type: 'up', overTarget: false })).toEqual({
      state: 'done',
      action: 'cancel',
    });
    expect(carryStep('dragging', { type: 'cancel' })).toEqual({ state: 'done', action: 'cancel' });
  });

  it('ignores everything once done', () => {
    expect(carryStep('done', { type: 'up', overTarget: true })).toEqual({
      state: 'done',
      action: 'none',
    });
    expect(carryStep('done', { type: 'longpress' }).action).toBe('none');
  });
});

describe('overSlot', () => {
  const slot = { left: 100, right: 130, top: 200, bottom: 242 };

  it('counts the slot and a margin around it as put back', () => {
    expect(overSlot(slot, 115, 220)).toBe(true);
    expect(overSlot(slot, 100 - SLOT_MARGIN, 200 - SLOT_MARGIN)).toBe(true);
    expect(overSlot(slot, 130 + SLOT_MARGIN, 242 + SLOT_MARGIN)).toBe(true);
  });

  it('offers a drop just past the margin on any side', () => {
    expect(overSlot(slot, 100 - SLOT_MARGIN - 1, 220)).toBe(false);
    expect(overSlot(slot, 130 + SLOT_MARGIN + 1, 220)).toBe(false);
    expect(overSlot(slot, 115, 200 - SLOT_MARGIN - 1)).toBe(false);
    expect(overSlot(slot, 115, 242 + SLOT_MARGIN + 1)).toBe(false);
  });
});

describe('frameDelta', () => {
  it('is 0 on the first frame and seconds after', () => {
    expect(frameDelta(0, 1000)).toBe(0);
    expect(frameDelta(1000, 1016)).toBeCloseTo(0.016);
  });

  it('caps a long gap at 50 ms', () => {
    expect(frameDelta(1000, 3000)).toBe(0.05);
  });
});

describe('autoScrollStep', () => {
  it('scrolls whole pixels and carries the fraction', () => {
    const first = autoScrollStep(0, 30, 0.05); // 1.5 px
    expect(first.moving).toBe(true);
    expect(first.scroll).toBe(1);
    expect(first.carry).toBeCloseTo(0.5);
    const second = autoScrollStep(first.carry, 30, 0.05);
    expect(second.scroll).toBe(2);
    expect(second.carry).toBeCloseTo(0);
  });

  it('accumulates slow speeds until a pixel is due', () => {
    const step = autoScrollStep(0, 10, 0.016);
    expect(step).toMatchObject({ scroll: 0, moving: true });
    expect(step.carry).toBeCloseTo(0.16);
  });

  it('scrolls up with a negative speed, truncating towards zero', () => {
    const step = autoScrollStep(0, -30, 0.05);
    expect(step.scroll).toBe(-1);
    expect(step.carry).toBeCloseTo(-0.5);
  });

  it('resets the carry outside the edge zones and on the first frame', () => {
    expect(autoScrollStep(0.7, 0, 0.016)).toEqual({ scroll: 0, carry: 0, moving: false });
    expect(autoScrollStep(0.7, 30, 0)).toEqual({ scroll: 0, carry: 0, moving: false });
  });
});

describe('the crowbar carried to the figure', () => {
  // The footer row: the figure, then the crowbar 8 px to its right.
  const figure = { left: 100, right: 130, top: 200, bottom: 234 };
  const crowbar = { left: 138, right: 168, top: 200, bottom: 234 };
  /** What the carry resolves at a point: its own slot first, then the figure. */
  const lands = (x: number, y: number) => !overSlot(crowbar, x, y) && overFigure(figure, x, y);

  it('lands on the figure and within the reach around it', () => {
    expect(lands(115, 217)).toBe(true);
    expect(lands(100 - FIGURE_REACH, 200 - FIGURE_REACH)).toBe(true);
    expect(lands(115, 234 + FIGURE_REACH)).toBe(true);
  });

  it('is put back over its own slot, even inside the figure reach', () => {
    expect(lands(135, 217)).toBe(false);
    expect(lands(150, 217)).toBe(false);
  });

  it('drops over the figure and flies home released anywhere else', () => {
    expect(lands(100 - FIGURE_REACH - 1, 217)).toBe(false);
    expect(lands(115, 200 - FIGURE_REACH - 1)).toBe(false);
    const begun = carryStep('pending', { type: 'move', distance: MOUSE_SLOP + 1, coarse: false });
    expect(carryStep(begun.state, { type: 'up', overTarget: lands(115, 217) }).action).toBe('drop');
    expect(carryStep(begun.state, { type: 'up', overTarget: lands(400, 50) }).action).toBe(
      'cancel',
    );
    expect(carryStep(begun.state, { type: 'cancel' }).action).toBe('cancel');
  });
});
