// Escape while playing: the browser itself releases pointer lock on Escape
// and the keydown often still reaches the page a moment later, so an Escape
// within 300 ms of the unlock is the same press and must not also leave.

export const ESCAPE_GRACE_MS = 300;

export class PauseGate {
  private unlockedAt = -Infinity;

  noteUnlock(now: number): void {
    this.unlockedAt = now;
  }

  /** Whether this Escape is the one that just released the lock. */
  isEcho(now: number): boolean {
    return now - this.unlockedAt < ESCAPE_GRACE_MS;
  }
}
