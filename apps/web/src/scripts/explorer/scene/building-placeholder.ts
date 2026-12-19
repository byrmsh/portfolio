// Stand-in for scene/buildings until the designed archetypes land: a box per
// building, tinted by archetype, with a flat or pitched roof and a canvas name
// sign over the door. Same signature as buildBuilding in ./buildings.

import {
  BoxGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
} from 'three';
import type { Archetype } from '../../../lib/explorer/types';

export type { Archetype };

export interface BuildingSpec {
  archetype: Archetype;
  /** Metres along the street (local x). */
  width: number;
  /** Metres away from the street (local -z). */
  depth: number;
  /** Main sign text (block heading); may be ''. */
  name: string;
  /** Secondary labels, at most 8. */
  signs?: string[];
  /** Hint, 1 to 6. */
  storeys?: number;
  seed: number;
}

export interface BuildingTheme {
  mode: 'day' | 'dusk';
  accent: string;
}

export interface BuiltBuilding {
  object: Group;
  height: number;
  dispose(): void;
  tick?(t: number): void;
}

const TINT: Record<Archetype, string> = {
  gate: '#b9b2a6',
  tower: '#d9d4cb',
  library: '#c9b49a',
  workshop: '#b7c2c9',
  'record-shop': '#c7a9b9',
  plant: '#a9b3a7',
  office: '#c2cad3',
  observatory: '#d8d8de',
  kiosk: '#d6c69f',
  'post-office': '#d9b8a3',
  park: '#8fae7a',
  factory: '#a8a29a',
  gallery: '#e4e0d8',
  shop: '#d7cbbb',
  house: '#ddd3c4',
};

const STOREY_M = 3.1;

function signTexture(text: string, accent: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1f2937';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, canvas.height - 10, canvas.width, 10);
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = 84;
  do {
    ctx.font = `600 ${size}px "IBM Plex Sans", system-ui, sans-serif`;
    size -= 4;
  } while (ctx.measureText(text).width > canvas.width - 60 && size > 28);
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 - 4);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export function buildBuilding(spec: BuildingSpec, theme: BuildingTheme): BuiltBuilding {
  const object = new Group();
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const textures: CanvasTexture[] = [];
  const add = (geometry: BufferGeometry, material: Material) => {
    geometries.push(geometry);
    materials.push(material);
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    object.add(mesh);
    return mesh;
  };

  const flat = spec.archetype === 'park';
  const storeys = Math.min(6, Math.max(1, spec.storeys ?? 2));
  const height = flat ? 0.3 : storeys * STOREY_M;
  const wall = new Color(TINT[spec.archetype]);
  if (theme.mode === 'dusk') wall.multiplyScalar(0.55);
  add(
    new BoxGeometry(spec.width, height, spec.depth).translate(0, height / 2, 0),
    new MeshStandardMaterial({ color: wall, roughness: 0.9 }),
  );
  if (!flat && spec.seed % 2 === 0) {
    const roof = new ConeGeometry(Math.hypot(spec.width, spec.depth) / 2, 2.2, 4, 1);
    roof
      .rotateY(Math.PI / 4)
      .scale(
        (spec.width / Math.hypot(spec.width, spec.depth)) * Math.SQRT2,
        1,
        (spec.depth / Math.hypot(spec.width, spec.depth)) * Math.SQRT2,
      );
    roof.translate(0, height + 1.1, 0);
    add(roof, new MeshStandardMaterial({ color: '#8b5e4a', roughness: 0.85 }));
  }
  if (spec.name && !flat) {
    const texture = signTexture(spec.name, theme.accent);
    textures.push(texture);
    const w = Math.min(spec.width - 0.6, 7.5);
    const sign = add(
      new PlaneGeometry(w, w * (160 / 1024)),
      new MeshBasicMaterial({ map: texture, toneMapped: false }),
    );
    sign.castShadow = false;
    sign.position.set(0, Math.min(height - 0.5, 3.4), spec.depth / 2 + 0.03);
  }

  return {
    object,
    height,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) {
        t.dispose();
        const image = t.image as HTMLCanvasElement;
        image.width = image.height = 0;
      }
    },
  };
}
