// Tunables for block selection, the city layout and the camera.
// The world scale is 1 CSS px = 1 cm, so a card's text keeps the size it has
// on the page and reads at street distance (plan revision 2, R2.4).

export const PX_TO_M = 0.01;

/** Blocks narrower than `w` or shorter than `h` are not buildings (px). */
export const MIN_BLOCK = { w: 96, h: 40 };
/** Taller blocks are split into consecutive shopfronts (px). */
export const MAX_BLOCK_H = 1200;
/** A container whose qualifying children cover this share of it is split into them. */
export const CONTAINER_COVERAGE = 0.55;
export const MAX_BUILDINGS = 60;

/** Building shell around the content panel (m). */
export const PLINTH_M = 0.45;
export const CORNICE_M = 0.35;
/** One windowed storey above the content panel, so a facade reads as a building and not a billboard. */
export const UPPER_STOREY_M = 2.6;
export const FRAME_M = 0.3;
export const DEPTH_MIN_M = 3;
export const DEPTH_MAX_M = 8;
export const DEPTH_PER_WIDTH = 0.6;

/** Raised sidewalk ring around every footprint (m). */
export const SIDEWALK_M = 1.6;
/** Carriageway of the east-west avenues between rows (m). */
export const ROAD_M = 6.2;
/** Gap between neighbouring footprints in a row; leaves a paved lane between sidewalks (m). */
export const LANE_GAP_M = 5.2;
/** Street rows are packed up to roughly this width before wrapping (m). */
export const TARGET_ROW_M = 34;
/** Checkpoints sit at most this far apart along a street (m). */
export const NODE_SPACING_M = 12;
/** Checkpoints closer than this are merged (m). */
export const NODE_MERGE_M = 1.6;

export const EYE_HEIGHT_M = 1.7;
/** Vertical field of view at eye level on landscape screens (degrees). */
export const EYE_FOV = 62;
/** Field of view of the top-down page shot that opens the transition (degrees). */
export const PAGE_FOV = 30;
export const FOV_MIN = 28;
export const FOV_MAX = 92;
export const PITCH_LIMIT = 60;
