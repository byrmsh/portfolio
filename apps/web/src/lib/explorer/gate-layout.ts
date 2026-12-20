// The solid parts of the site-navigation gate (scene/buildings/archetypes/gate.ts):
// its two central piers and the lintel they carry, sized from the plot and the
// number of hanging street signs. The gate builder draws from these numbers,
// and a map bake can turn them into collision boxes without three.js.

/** An axis-aligned box standing on the ground: centre (x, z), size w (x) by d (z), height h from y = 0. */
export interface GatePier {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

/** The lintel beam: bottom at y, h tall, w wide (x) and d deep (z), centred on x = 0 at z. */
export interface GateLintel {
  y: number;
  h: number;
  w: number;
  d: number;
  z: number;
}

export interface GateLayout {
  piers: GatePier[];
  lintel: GateLintel;
}

/** Every derived size of the gate, including the ones only its drawing needs. */
export interface GateDimensions {
  /** Pier width (x) and depth (z). */
  pw: number;
  pd: number;
  /** z of the gate's centre plane. */
  gz: number;
  /** Clear width of the central opening between the piers. */
  centre: number;
  /** Rows and columns of hanging signs under the lintel. */
  rows: number;
  cols: number;
  /** Underside of the lintel and its height. */
  H: number;
  beamH: number;
}

/** Width of one hanging street sign (m). */
export const GATE_SIGN_W = 1.55;

/**
 * The gate's sizes for a modelled plot `w` by `d` whose street facade is at
 * z = `fz`, with `labelCount` hanging signs. None of it is random.
 */
export function gateDimensions(
  w: number,
  d: number,
  fz: number,
  labelCount: number,
): GateDimensions {
  const pd = Math.min(d - 0.4, 1.3);
  const gz = fz - Math.max(pd / 2 + 0.2, Math.min(d / 2, 1.2));
  const pw = Math.min(1.1, Math.max(0.7, w * 0.07));
  const rows = labelCount > 3 ? 2 : 1;
  const cols = Math.max(1, Math.ceil(labelCount / rows));
  const centre = Math.min(w - 2 * pw - 0.2, Math.max(4.2, cols * (GATE_SIGN_W + 0.35) + 0.5));
  const H = 2.5 + rows * 0.62 + 0.55;
  const beamH = 1.0;
  return { pw, pd, gz, centre, rows, cols, H, beamH };
}

/**
 * The gate's central piers and lintel as boxes in the building's local frame:
 * the origin is the footprint centre on the slab top (the building group sits
 * at y = SLAB_H in the town), x runs along the street, +z points out of the
 * facade toward the street, and y is up from the slab top, where the piers
 * start. `w`, `d` and `fz` are the archetype context's modelled width, depth
 * and facade z (Ctx in scene/buildings/context.ts), not the raw plot size.
 *
 * Each pier is its shaft (h to the underside of its cap cornice); the plinth
 * and the cornice project 0.1 to 0.12 m past it and the cap and lantern rise
 * about 1.5 m higher. The lintel is the beam alone, without its cornice and
 * crest. Side arches and railings are not included.
 */
export function gateLayout(w: number, d: number, fz: number, labelCount: number): GateLayout {
  const { pw, pd, gz, centre, H, beamH } = gateDimensions(w, d, fz, labelCount);
  return {
    piers: [-1, 1].map((s) => ({
      x: s * (centre / 2 + pw / 2),
      z: gz,
      w: pw,
      d: pd,
      h: H + beamH,
    })),
    lintel: { y: H, h: beamH, w: centre + 2 * pw + 0.2, d: pd, z: gz },
  };
}
