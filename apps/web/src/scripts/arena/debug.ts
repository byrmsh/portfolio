// window.__arena: the test seam and stats hook (plan sections 3.11 and 10.1),
// installed only under astro dev or with ?explorer-debug.

const FRAMES = 600;

export interface ArenaDebugSource {
  state(): string;
  self(): unknown;
  players(): unknown;
  /** The props as drawn this frame (interpolated), for grabber checks. */
  props(): unknown;
  input(i: Record<string, number>, ms: number): void;
  renderer(): { calls: number; triangles: number; geometries: number; textures: number };
  predictor(): unknown;
  net(): unknown;
  /** Sound bake timing once the play click has baked it, else null. */
  audio(): unknown;
}

export function debugEnabled(): boolean {
  return import.meta.env.DEV || new URLSearchParams(location.search).has('explorer-debug');
}

/** Installs the hook; returns the per-frame recorder and a remover. */
export function installDebug(src: ArenaDebugSource): { frame(now: number): void; remove(): void } {
  const deltas = new Float32Array(FRAMES);
  let n = 0;
  let last = 0;
  const api = {
    ...src,
    stats() {
      const k = Math.min(n, FRAMES);
      const d = Array.from(deltas.subarray(0, k)).sort((a, b) => a - b);
      const q = (p: number) => (k ? d[Math.min(k - 1, Math.floor(p * k))] : 0);
      return {
        frames: k,
        p50: q(0.5),
        p95: q(0.95),
        max: k ? d[k - 1] : 0,
        ...src.renderer(),
        predict: src.predictor(),
        audio: src.audio(),
      };
    },
  };
  (window as unknown as { __arena?: unknown }).__arena = api;
  return {
    frame(now: number) {
      if (last) deltas[n++ % FRAMES] = now - last;
      last = now;
    },
    remove() {
      const w = window as unknown as { __arena?: unknown };
      if (w.__arena === api) delete w.__arena;
    },
  };
}
