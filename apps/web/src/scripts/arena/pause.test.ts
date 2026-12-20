import { describe, expect, it } from 'vitest';
import type { ArenaUiState } from './hud';
import { ESCAPE_GRACE_MS, PauseGate, type EscapeAction } from './pause';

/**
 * Drives the gate the way arena-session.ts does: `pause` shows the menu,
 * `resume` asks for the lock (granted or refused), `menu` shows the menu.
 */
function drive(lockGranted: boolean) {
  const gate = new PauseGate();
  let ui: ArenaUiState = 'playing';
  let detail: string | undefined;
  const set = (s: ArenaUiState, d?: string) => {
    ui = s;
    detail = d;
  };
  return {
    gate,
    get ui() {
      return ui;
    },
    get detail() {
      return detail;
    },
    /** The browser released pointer lock on Escape (pointerlockchange). */
    unlock(now: number) {
      gate.noteUnlock(now);
      if (ui === 'playing' || ui === 'dead') set('paused');
    },
    escape(now: number): EscapeAction {
      const a = gate.escape(ui, detail, now);
      if (a === 'pause' || a === 'menu') set('paused');
      else if (a === 'resume') {
        if (lockGranted) set('playing');
        else set('paused', 'start');
      }
      return a;
    },
    click() {
      if (ui === 'paused' && (detail === undefined || detail === 'start')) set('playing');
    },
  };
}

describe('PauseGate.escape', () => {
  it('pauses from playing and from dead', () => {
    const g = new PauseGate();
    expect(g.escape('playing', undefined, 1000)).toBe('pause');
    expect(g.escape('dead', undefined, 1000)).toBe('pause');
  });

  it('swallows the keydown echo of the Escape that released the lock', () => {
    const g = new PauseGate();
    g.noteUnlock(1000);
    expect(g.escape('paused', undefined, 1000 + ESCAPE_GRACE_MS - 1)).toBe('none');
    expect(g.escape('playing', undefined, 1000 + ESCAPE_GRACE_MS - 1)).toBe('none');
    expect(g.escape('paused', undefined, 1000 + ESCAPE_GRACE_MS)).toBe('resume');
  });

  it('resumes from the pause menu and goes back to it from settings or click-to-play', () => {
    const g = new PauseGate();
    expect(g.escape('paused', undefined, 5000)).toBe('resume');
    expect(g.escape('paused', 'settings', 5000)).toBe('menu');
    expect(g.escape('paused', 'start', 5000)).toBe('menu');
    expect(g.escape('paused', 'enter', 5000)).toBe('none');
  });

  it('never leaves: every state yields a non-leaving action', () => {
    const g = new PauseGate();
    const states: ArenaUiState[] = [
      'loading',
      'signin',
      'connecting',
      'playing',
      'dead',
      'paused',
      'exiting',
      'error',
    ];
    for (const s of states)
      for (const d of [undefined, 'settings', 'start', 'enter', 'offline', '4002'])
        expect(['pause', 'resume', 'menu', 'none']).toContain(g.escape(s, d, 9000));
    for (const s of ['loading', 'signin', 'connecting', 'exiting', 'error'] as const)
      expect(g.escape(s, undefined, 9000)).toBe('none');
  });
});

describe('Escape sequences', () => {
  it('mouse: the first Escape pauses, the second shows click-to-play, a click resumes', () => {
    const m = drive(false);
    // Escape 1: the browser releases the lock; its keydown echo arrives right after.
    m.unlock(1000);
    expect(m.escape(1010)).toBe('none');
    expect([m.ui, m.detail]).toEqual(['paused', undefined]);
    // Escape 2: a lock request from Escape is refused, so the click card shows.
    expect(m.escape(2000)).toBe('resume');
    expect([m.ui, m.detail]).toEqual(['paused', 'start']);
    // Escape 3: back to the pause menu; still in the arena.
    expect(m.escape(3000)).toBe('menu');
    expect([m.ui, m.detail]).toEqual(['paused', undefined]);
    m.click();
    expect(m.ui).toBe('playing');
  });

  it('touch or a granted lock: Escape toggles pause and play', () => {
    const m = drive(true);
    expect(m.escape(1000)).toBe('pause');
    expect(m.ui).toBe('paused');
    expect(m.escape(2000)).toBe('resume');
    expect(m.ui).toBe('playing');
    expect(m.escape(3000)).toBe('pause');
    expect(m.ui).toBe('paused');
  });

  it('a page whose keydown never arrives for the unlocking Escape behaves the same', () => {
    const m = drive(true);
    m.unlock(1000);
    expect(m.ui).toBe('paused');
    expect(m.escape(1800)).toBe('resume');
    expect(m.ui).toBe('playing');
  });
});
