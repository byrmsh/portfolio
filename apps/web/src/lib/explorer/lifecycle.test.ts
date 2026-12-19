import { describe, expect, it } from 'vitest';
import { planExit, type ExitInput } from './lifecycle';

const active: ExitInput = { state: 'active', ownsHistory: true };

describe('planExit', () => {
  it('is idempotent: a second exit does nothing', () => {
    expect(planExit({ ...active, state: 'exiting' }, 'button')).toBeNull();
    expect(planExit({ ...active, state: 'closed' }, 'escape')).toBeNull();
  });

  it('pops its history entry for the button and Escape, and fades out', () => {
    expect(planExit(active, 'button')).toEqual({
      goBack: true,
      releaseHistory: false,
      mode: 'fade',
    });
    expect(planExit(active, 'escape')?.goBack).toBe(true);
  });

  it('does not go back again after browser back', () => {
    expect(planExit(active, 'popstate')).toEqual({
      goBack: false,
      releaseHistory: true,
      mode: 'fade',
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
    expect(planExit({ ...active, state: 'loading', ownsHistory: false }, 'escape')).toEqual({
      goBack: false,
      releaseHistory: false,
      mode: 'close',
    });
  });

  it('fades out while the street is still fading in', () => {
    expect(planExit({ ...active, state: 'entering' }, 'escape')?.mode).toBe('fade');
  });

  it('closes at once when the WebGL context is lost', () => {
    expect(planExit(active, 'lost')?.mode).toBe('close');
  });
});
