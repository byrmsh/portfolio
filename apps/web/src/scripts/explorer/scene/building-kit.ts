// The one import point for the building archetypes (plan R3.1): the scene
// imports buildBuilding and its types from here, never from ./buildings
// directly, so the builder stays swappable.

export {
  buildBuilding,
  buildingSpecOf,
  disposeBuildingCache,
  lotSpecOf,
  themeBuildings,
} from './buildings';
export type {
  Archetype,
  BuildingSpec,
  BuildingTheme,
  BuiltBuilding,
  SignFace,
  Solid,
} from './buildings';
