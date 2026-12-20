// Tunables for block selection, the town layout and the camera.

/** Blocks narrower than `w` or shorter than `h` are not buildings (px). */
export const MIN_BLOCK = { w: 96, h: 40 };
/** A container whose qualifying children cover this share of it is split into them. */
export const CONTAINER_COVERAGE = 0.55;
export const MAX_BUILDINGS = 60;

/**
 * Footprints follow the page at this scale (m per CSS px), clamped below, so
 * the town keeps the page's proportions without a 9000 px post becoming a
 * 270 m wall.
 */
export const FOOTPRINT_PER_PX = 0.03;
export const WIDTH_M = { min: 6, max: 40 };
export const DEPTH_M = { min: 6, max: 60 };

/** Height of the paved slabs (sidewalk kerb height), which buildings stand on (m). */
export const SLAB_H = 0.15;
/** Raised sidewalk along every street (m). */
export const SIDEWALK_M = 1.6;
/** Carriageway of the avenues and ring roads (m). */
export const ROAD_M = 6.2;
/** Gap between neighbouring footprints in a row; leaves a paved lane between sidewalks (m). */
export const LANE_GAP_M = 5.2;
/** Checkpoints sit at most this far apart along a street (m). */
export const NODE_SPACING_M = 8;
/** Checkpoints closer than this are merged (m). */
export const NODE_MERGE_M = 1.6;

export const EYE_HEIGHT_M = 1.7;
/** Vertical field of view at eye level on landscape screens (degrees). */
export const EYE_FOV = 62;
export const FOV_MIN = 28;
export const FOV_MAX = 92;
export const PITCH_LIMIT = 60;
