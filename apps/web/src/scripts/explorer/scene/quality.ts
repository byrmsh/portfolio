// Device tier for the 3D view: phones and tablets get a lower pixel ratio,
// smaller shadow maps and smaller facade rasters. (The adaptive frame-time
// governor is slice 3.)

export interface Quality {
  touch: boolean;
  /** Renderer pixel-ratio cap. */
  dpr: number;
  shadowMapSize: number;
  /** Facade raster scale cap (texels per CSS px). */
  rasterScale: number;
  /** Largest facade raster in pixels (canvas memory on iOS is tight). */
  rasterPixels: number;
}

export function detectQuality(): Quality {
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const modest = touch || cores <= 4 || memory <= 4;
  return {
    touch,
    dpr: Math.min(window.devicePixelRatio || 1, modest ? 1.5 : 2),
    shadowMapSize: modest ? 1024 : 2048,
    rasterScale: Math.min(Math.max(window.devicePixelRatio || 1, 1.5), modest ? 1.5 : 2),
    rasterPixels: modest ? 6e6 : 16e6,
  };
}
