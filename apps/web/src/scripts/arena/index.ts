// The arena chunk's entry. Before the join slice only the dev page loads it
// (pages/arena-dev.astro); afterwards drag.ts does, from the footer drop.

import { ArenaSession, type ArenaContext } from './arena-session';
import { takeResume } from './signin';

export type { ArenaContext };

let current: ArenaSession | null = null;

async function start(ctx: ArenaContext, resume: boolean): Promise<void> {
  if (current) return;
  const session = new ArenaSession(ctx, resume);
  current = session;
  session.onClosedHook = () => {
    if (current === session) current = null;
  };
  try {
    await session.open();
  } catch (error) {
    if (session.isLoading) session.close();
    if (current === session) current = null;
    throw error;
  }
}

/** Opens the arena; rejects Error('no-webgl' | 'aborted') leaving the page untouched. */
export function enterArena(ctx: ArenaContext): Promise<void> {
  return start(ctx, false);
}

/** After the GitHub round trip (arena:resume): opens on the "Enter the arena" card. */
export function resumeArena(ctx: ArenaContext): Promise<void> {
  takeResume();
  return start(ctx, true);
}
