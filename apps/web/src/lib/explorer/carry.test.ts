import { describe, expect, it } from 'vitest';
import { carryStep, MOUSE_SLOP, TOUCH_SLOP } from './carry';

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
