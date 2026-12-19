import { describe, expect, it } from 'vitest';
import { planExit, type ExitInput } from './lifecycle';

const active: ExitInput = { state: 'active', ownsHistory: true, progress: 1, reducedMotion: false };

describe('planExit', () => {
  it('is idempotent: a second exit does nothing', () => {
    expect(planExit({ ...active, state: 'exiting' }, 'button')).toBeNull();
    expect(planExit({ ...active, state: 'closed' }, 'escape')).toBeNull();
  });

  it('pops its history entry for the button and Escape, and plays the transition backwards', () => {
    expect(planExit(active, 'button')).toEqual({
      goBack: true,
      releaseHistory: false,
      mode: 'reverse',
    });
    expect(planExit(active, 'escape')?.goBack).toBe(true);
  });

  it('does not go back again after browser back', () => {
    expect(planExit(active, 'popstate')).toEqual({
      goBack: false,
      releaseHistory: true,
      mode: 'reverse',
    });
  });

  it('tears down on page hide without touching history', () => {
    expect(planExit(active, 'pagehide')).toEqual({
      goBack: false,
      releaseHistory: true,
      mode: 'close',
    });
  });

  it('tears down at once while still loading (the page was never covered)', () => {
    expect(
      planExit({ ...active, state: 'loading', ownsHistory: false, progress: 0 }, 'escape'),
    ).toEqual({
      goBack: false,
      releaseHistory: false,
      mode: 'close',
    });
  });

  it('cross-fades when the dive has not started yet, and always under reduced motion', () => {
    expect(planExit({ ...active, state: 'entering', progress: 0 }, 'escape')?.mode).toBe('fade');
    expect(planExit({ ...active, reducedMotion: true }, 'escape')?.mode).toBe('fade');
  });

  it('reverses from mid-dive', () => {
    expect(planExit({ ...active, state: 'entering', progress: 0.4 }, 'button')?.mode).toBe(
      'reverse',
    );
  });

  it('closes at once when the WebGL context is lost', () => {
    expect(planExit(active, 'lost')?.mode).toBe('close');
  });
});
