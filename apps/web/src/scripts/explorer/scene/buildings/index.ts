// Building archetypes for the Street Explorer: each content block of a page
// becomes a procedurally modelled low-poly building, chosen by archetype and
// varied by seed. Public entry point: buildBuilding(spec, theme).
//
// Local frame: origin at the footprint centre on the ground (y = 0), street
// facade on +z at z = depth / 2, width along x, 1 unit = 1 m. Everything stays
// inside the footprint except street furniture of the facade (steps, awnings,
// blade signs, lamps), which projects at most FRONT_REACH_M in front of it.
//
// Draw calls: a building is one merged body mesh (every wall, window, roof,
// lamp and LED, vertex-coloured, one shared material per theme) plus one sign
// mesh (all its signs in one canvas atlas), plus one mesh for each moving part
// of the few archetypes that have one (office ticker, observatory dome, record
// shop disc, plant fan). Shared materials live in a module cache: call
// disposeBuildingCache() once the whole town is torn down (after every
// building's own dispose()), never while any building is still in a scene.
//
// Theme changes: prepareTheme() models the building once more in the other
// theme and keeps only what differs: the body's colours and light as extra
// vertex attributes (blended in the shader by themeBuildings()), and the
// other theme's signs and tickers as hidden meshes, shown by showTheme().
// The geometry is the same in both themes (the archetypes draw the same
// shapes and only pick other colours), which buildings.test.ts checks.
//
// Collision: each archetype records boxes for its solid parts (kit.solid,
// beside the parts they stand for), which the arena map bake turns into the
// town's colliders (lib/arena/build-map.ts); colliders.test.ts checks they
// hug what is drawn.

import { Float32BufferAttribute, Group, Mesh, type BufferGeometry, type Object3D } from 'three';
import { ARCHETYPES } from '../../../../lib/explorer/archetype';
import type { Lot } from '../../../../lib/explorer/townscape';
import type { Archetype, Building, BuildingDesign } from '../../../../lib/explorer/types';
import { archetypes } from './archetypes';
import type { Ctx } from './context';
import { Kit, type Solid } from './kit';
import { labelsFor, rng } from './layout';
import { createBodyMaterial, type BodyMaterial } from './material';
import { townPalette } from './palette';
import { Signs, createTicker, signFontsReady } from './signs';

// The archetype names live in the plan library, which classifies blocks into
// them without loading three; this module re-exports them.
export type { Archetype };
export { ARCHETYPES };
export type { SignFace } from './signs';
export type { Solid } from './kit';

/**
 * What buildBuilding models: a building's design (lib/explorer/types.ts),
 * with signs and storeys optional, on a footprint.
 */
export type BuildingSpec = Omit<BuildingDesign, 'signs' | 'storeys'> &
  Partial<Pick<BuildingDesign, 'signs' | 'storeys'>> & {
    /** Metres along the street (local x). */
    width: number;
    /** Metres away from the street (local -z). */
    depth: number;
  };

export interface BuildingTheme {
  mode: 'day' | 'dusk';
  /** Default '#10b981'. */
  accent: string;
}

export interface BuiltBuilding {
  object: Group;
  /** Highest point (m above ground). */
  height: number;
  /** Collision boxes of the solid parts, in the local frame (see Solid in kit.ts). */
  solids: readonly Solid[];
  dispose(): void;
  /** Animation; t in seconds. Only present when the building has something to animate. */
  tick?(t: number): void;
  /** Models the other theme's colours, lights and signs (once; cheap when done). */
  prepareTheme(): void;
  /** Shows the other theme's signs (true) or the built theme's (false). */
  showTheme(other: boolean): void;
}

/** What the town models for a planned building (city-mesh.ts), and so what the arena takes its colliders from. */
export const buildingSpecOf = (b: Building): BuildingSpec => ({
  ...b.design,
  width: b.x1 - b.x0,
  depth: b.depth,
});

/** What the town models on an outskirts lot: an unnamed house or shop. */
export const lotSpecOf = (lot: Lot): BuildingSpec => ({
  archetype: lot.archetype,
  width: lot.width,
  depth: lot.depth,
  name: '',
  seed: lot.seed,
  storeys: 1 + (lot.seed % 3),
});

/** Smallest footprint a builder works with (m). */
export const MIN_FOOTPRINT_M = 3;
/** How far in front of the facade street furniture may reach (m). */
export const FRONT_REACH_M = 1.5;

const SIDE_MARGIN_M = 0.25;
const BACK_MARGIN_M = 0.4;

const materials = new Map<string, BodyMaterial>();
function bodyMaterial(mode: 'day' | 'dusk'): BodyMaterial {
  let m = materials.get(mode);
  if (!m) {
    m = createBodyMaterial(mode === 'dusk');
    materials.set(mode, m);
  }
  return m;
}

/**
 * Frees the materials every building shares. Call once after the whole town
 * is gone (each building's dispose() first); the next buildBuilding recreates them.
 */
export function disposeBuildingCache() {
  for (const m of materials.values()) m.material.dispose();
  materials.clear();
}

/**
 * Blends every building built in `mode` towards the other theme: 0 shows
 * the built theme, 1 the other (after each building's prepareTheme()).
 */
export function themeBuildings(mode: 'day' | 'dusk', alt: number) {
  const m = materials.get(mode);
  if (m) m.alt.value = alt;
}

/** Resolves when the sign fonts (IBM Plex Sans and Mono) are loaded; signs redraw themselves anyway. */
export const buildingFontsReady = signFontsReady;

/** What one modelling pass produces, before it becomes a BuiltBuilding. */
interface Assembly {
  object: Group;
  body: BodyMaterial;
  /** Meshes in the shared body material (the body, then moving parts), in the order made. */
  bodies: Mesh[];
  /** The sign and ticker meshes, in the order made. */
  extras: Mesh[];
  owned: { dispose(): void }[];
  /** Moving parts' updates, then tickers' (tickers last, so the other theme's can be added). */
  updates: ((t: number) => void)[];
  tickers: ((t: number) => void)[];
  solids: Solid[];
}

function assemble(spec: BuildingSpec, theme: BuildingTheme): Assembly {
  const palette = townPalette({ mode: theme.mode, accent: theme.accent || '#10b981' });
  const body = bodyMaterial(theme.mode);
  // Builders model a slightly smaller plot, so cornices, eaves and plinths that
  // project past their walls still land inside the real footprint.
  const w = Math.max(MIN_FOOTPRINT_M, spec.width || 0) - 2 * SIDE_MARGIN_M;
  const d = Math.max(MIN_FOOTPRINT_M, spec.depth || 0) - BACK_MARGIN_M;
  const kit = new Kit();
  // The name sign links to the building's page; other signs to theirs (a gate's street signs).
  const name = spec.name.trim();
  const signs = new Signs(
    palette,
    (text) =>
      (spec.href && text === name ? spec.href : undefined) ??
      spec.links?.find((l) => l.label === text)?.href,
  );
  const object = new Group();
  object.name = `building:${spec.archetype}`;
  const owned: { dispose(): void }[] = [];
  const updates: ((t: number) => void)[] = [];
  const tickers: ((t: number) => void)[] = [];
  const bodies: Mesh[] = [];
  const extras: Mesh[] = [];
  const lightRandom = rng(spec.seed * 31 + 7);

  const ctx: Ctx = {
    spec,
    w,
    d,
    fz: (d + BACK_MARGIN_M) / 2,
    kit,
    signs,
    p: palette,
    r: rng(spec.seed),
    name: spec.name.trim(),
    labels: labelsFor(spec.signs, 8).filter(Boolean),
    moving(x, y, z, draw, update) {
      const k = new Kit();
      draw(k);
      const geometry = k.build();
      if (!geometry) return;
      owned.push(geometry);
      const mesh = new Mesh(geometry, body.material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'moving';
      object.add(mesh);
      bodies.push(mesh);
      updates.push((t) => update(mesh, t));
    },
    ticker(text, tw, th, x, y, z) {
      const t = createTicker(text, tw, th, palette);
      t.mesh.position.set(x, y, z);
      object.add(t.mesh);
      extras.push(t.mesh);
      owned.push(t);
      tickers.push(t.tick);
    },
    lit(chance = 0.62) {
      if (!palette.dusk) return null;
      // A separate stream, so day and dusk share every other seeded choice.
      if (lightRandom() > chance) return null;
      // Mostly warm lamplight; the odd cool screen-lit room.
      const roll = lightRandom();
      const c = palette.lit[roll < 0.4 ? 0 : roll < 0.7 ? 1 : roll < 0.9 ? 2 : 3].clone();
      return c.multiplyScalar(0.75 + lightRandom() * 0.55);
    },
  };

  const draw = archetypes[spec.archetype] ?? archetypes.shop;
  draw(ctx);

  const geometry = kit.build();
  if (geometry) {
    owned.push(geometry);
    const mesh = new Mesh(geometry, body.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'body';
    object.add(mesh);
    bodies.unshift(mesh);
  }
  const signMesh = signs.build();
  if (signMesh) {
    object.add(signMesh.mesh);
    extras.unshift(signMesh.mesh);
    owned.push(signMesh);
  }
  return { object, body, bodies, extras, owned, updates, tickers, solids: kit.solids };
}

/** A copy of a geometry's attribute under another name, or of `fallback` when it has none. */
function copyAttribute(from: BufferGeometry, name: string, fallback: BufferGeometry) {
  const a = from.getAttribute(name) ?? fallback.getAttribute(name);
  return new Float32BufferAttribute(Float32Array.from(a.array), a.itemSize);
}

export function buildBuilding(spec: BuildingSpec, theme: BuildingTheme): BuiltBuilding {
  const built = assemble(spec, theme);
  const { object, body, owned, updates, tickers } = built;
  const geometry = built.bodies.find((m) => m.name === 'body')?.geometry ?? null;

  let height = 0;
  object.traverse((o: Object3D) => {
    const g = (o as Mesh).geometry;
    if (!g) return;
    if (!g.boundingBox) g.computeBoundingBox();
    const top = (g.boundingBox?.max.y ?? 0) + o.position.y;
    height = Math.max(height, top);
  });

  const hasBlink = geometry?.getAttribute('surface')
    ? hasBlinking(geometry.getAttribute('surface').array)
    : false;
  const animated = updates.length + tickers.length > 0 || hasBlink;
  let disposed = false;
  /** The other theme's signs and tickers, paired with the built ones. */
  let swaps: [Mesh, Mesh][] | null = null;
  let showingOther = false;
  return {
    object,
    height,
    solids: built.solids,
    dispose() {
      if (disposed) return;
      disposed = true;
      object.removeFromParent();
      for (const item of owned) item.dispose();
      owned.length = 0;
    },
    tick: animated
      ? (t: number) => {
          body.time.value = t;
          for (const u of updates) u(t);
          for (const u of tickers) u(t);
        }
      : undefined,
    prepareTheme() {
      if (swaps || disposed) return;
      const other = assemble(spec, {
        mode: theme.mode === 'dusk' ? 'day' : 'dusk',
        accent: theme.accent,
      });
      built.bodies.forEach((mesh, i) => {
        const g = mesh.geometry;
        const o = other.bodies[i]?.geometry;
        const src =
          o && o.getAttribute('position').count === g.getAttribute('position').count ? o : g;
        g.setAttribute('colorAlt', copyAttribute(src, 'color', g));
        g.setAttribute('emissionAlt', copyAttribute(src, 'emission', g));
      });
      for (const m of other.bodies) m.geometry.dispose();
      // Signs and tickers move into this building, hidden until showTheme(true).
      swaps = [];
      built.extras.forEach((mesh, i) => {
        const alt = other.extras[i];
        if (!alt) return;
        alt.visible = false;
        object.add(alt);
        swaps!.push([mesh, alt]);
      });
      for (const item of other.owned) owned.push(item);
      for (const t of other.tickers) tickers.push(t);
    },
    showTheme(on) {
      if (!swaps || on === showingOther) return;
      showingOther = on;
      for (const [mine, alt] of swaps) {
        mine.visible = !on;
        alt.visible = on;
      }
    },
  };
}

function hasBlinking(surface: ArrayLike<number>): boolean {
  for (let i = 2; i < surface.length; i += 4) if (surface[i] > 0) return true;
  return false;
}
