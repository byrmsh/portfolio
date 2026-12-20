// Escape while the arena is open, as in a PC shooter: the first press pauses
// (when pointer lock is on, the browser itself releases it and the keydown
// often still reaches the page a moment later, so an Escape within 300 ms of
// the unlock is the same press), the next press resumes, and Escape never
// leaves. Leaving is only the Leave button. The arena owns every Escape while
// it is open, so the page and the street explorer under it never see one.

import type { ArenaUiState } from './hud';

export const ESCAPE_GRACE_MS = 300;

/**
 * What an Escape does:
 * - `pause`: show the pause menu (touch, or a lock that never engaged).
 * - `resume`: back into the game; with a mouse this asks for pointer lock,
 *   which browsers refuse from an Escape (it is not a user gesture), so the
 *   caller falls back to the click-to-play card.
 * - `menu`: back to the pause menu from settings or the click-to-play card.
 * - `none`: swallowed with no effect (loading, connecting, an error card).
 */
export type EscapeAction = 'pause' | 'resume' | 'menu' | 'none';

export class PauseGate {
  private unlockedAt = -Infinity;

  noteUnlock(now: number): void {
    this.unlockedAt = now;
  }

  /** Whether this Escape is the one that just released the lock. */
  isEcho(now: number): boolean {
    return now - this.unlockedAt < ESCAPE_GRACE_MS;
  }

  /** The action for an Escape at `now` in UI state `ui` showing card `detail`. */
  escape(ui: ArenaUiState, detail: string | undefined, now: number): EscapeAction {
    if (ui === 'playing' || ui === 'dead') return this.isEcho(now) ? 'none' : 'pause';
    if (ui !== 'paused' || this.isEcho(now)) return 'none';
    if (detail === undefined) return 'resume';
    if (detail === 'settings' || detail === 'start') return 'menu';
    // `enter` (back from sign-in) has no menu behind it yet: it needs the click.
    return 'none';
  }
}
