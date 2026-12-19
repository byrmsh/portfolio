// The decisions behind leaving the street (scripts/explorer/scene/session.ts),
// kept pure so they can be tested without a browser.
//
// A session goes loading -> entering -> active -> exiting -> closed. The page
// is only covered from `entering` on; before that an exit just tears down.

export type SessionState = 'loading' | 'entering' | 'active' | 'exiting' | 'closed';
export type ExitReason = 'button' | 'escape' | 'popstate' | 'pagehide' | 'lost';

export interface ExitInput {
  state: SessionState;
  /** The session pushed a history entry that is still current. */
  ownsHistory: boolean;
  /** Transition progress: 0 = flat page, 1 = street. */
  progress: number;
  reducedMotion: boolean;
}

export interface ExitPlan {
  /** Pop the session's history entry (history.back()). */
  goBack: boolean;
  /** Forget the history entry without popping it (it is gone, or the page is being hidden). */
  releaseHistory: boolean;
  /**
   * close: tear down at once, nothing to animate.
   * fade: cross-fade the canvas out over the page.
   * reverse: play the pop-up transition backwards from `progress`.
   */
  mode: 'close' | 'fade' | 'reverse';
}

/** What an exit does, or null when the session is already leaving. */
export function planExit(input: ExitInput, reason: ExitReason): ExitPlan | null {
  if (input.state === 'exiting' || input.state === 'closed') return null;
  // After popstate the entry is already gone; on pagehide it stays, and the
  // page strips it if it is restored from the back/forward cache.
  const keepEntry = reason === 'popstate' || reason === 'pagehide';
  const goBack = input.ownsHistory && !keepEntry;
  const releaseHistory = input.ownsHistory && keepEntry;
  const covered = input.state === 'entering' || input.state === 'active';
  let mode: ExitPlan['mode'];
  if (!covered || reason === 'pagehide' || reason === 'lost') mode = 'close';
  else if (input.reducedMotion || input.progress <= 0) mode = 'fade';
  else mode = 'reverse';
  return { goBack, releaseHistory, mode };
}
