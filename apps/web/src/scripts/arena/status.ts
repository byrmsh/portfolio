// GET /api/arena/status (plan section 3.12): whether the arena is up, how
// full it is, and which protocol minor and map it runs.

export interface ArenaStatus {
  online: boolean;
  players: number;
  max: number;
  minor: number;
  mapHash: number;
  auth: boolean;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export async function fetchStatus(signal: AbortSignal): Promise<ArenaStatus> {
  const res = await fetch('/api/arena/status', {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error('offline');
  const j = (await res.json()) as Record<string, unknown>;
  return {
    online: j.online === true,
    players: num(j.players),
    max: num(j.max),
    minor: num(j.minor),
    mapHash: num(j.mapHash) >>> 0,
    auth: j.auth === true,
  };
}
