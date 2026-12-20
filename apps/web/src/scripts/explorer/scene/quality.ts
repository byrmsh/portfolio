// Device tier for the 3D view: phones and tablets get a lower pixel ratio
// and smaller shadow maps. (The adaptive frame-time
// governor is slice 3.)

export interface Quality {
  touch: boolean;
  /**
   * Renderer pixel-ratio cap. The stage applies min(devicePixelRatio, cap) on
   * every resize, so a window moved to a screen of another density follows it.
   */
  dpr: number;
  shadowMapSize: number;
}

export function detectQuality(): Quality {
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const modest = touch || cores <= 4 || memory <= 4;
  return {
    touch,
    dpr: modest ? 1.5 : 2,
    shadowMapSize: modest ? 1024 : 2048,
  };
}
