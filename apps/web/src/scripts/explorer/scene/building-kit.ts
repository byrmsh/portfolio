// The one import point for the building archetypes (plan R3.1). The designed
// builder lives in ./buildings (built on its own branch); until it is merged
// this points at a plain box placeholder with the same signature. Swapping is
// a change to the export line below.

export { buildBuilding } from './building-placeholder';
export type { Archetype, BuildingSpec, BuildingTheme, BuiltBuilding } from './building-placeholder';
