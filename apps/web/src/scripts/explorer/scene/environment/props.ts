// Street furniture and greenery (plan R1.2): lamps along the kerbs (lit at
// dusk, with a pool of light on the road), bollards at lane mouths, benches
// and bins, lawns with trees in the open lots, and a band of woods beyond the
// outskirts. lib/explorer/furniture.ts decides where; this layer builds one
// low-poly model per kind (its parts merged, coloured per vertex) and draws
// every copy of it in a single instanced draw call. Each model carries its
// day and dusk colours; a theme change blends them, lights the lamps and
// fades their pools and halos in (or out). With `dynamicProps` the benches
// and bins can be moved one by one through their instance handles (plan R2).

import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { furnish, type Spot } from '../../../../lib/explorer/furniture';
import { SLAB_H } from '../city-mesh';
import type { Disposer } from '../disposer';
import { lawnTexture } from '../textures';
import { retint, type Palette } from '../theme';
import { dualColors } from './ground';
import type { DynamicPropKind, LayerFactory, PropHandle, PropHandles } from './index';

const LAMP_GLOW = 2.4;
const POOL_OPACITY = 0.32;
const HALO_OPACITY = 0.45;

/** Where the lamp's light sits, from the foot of its pole (local +z is out over the road). */
const LAMP_HEAD = { y: 4.32, z: 0.95 };

/**
 * One coloured piece of a model: a geometry moved into place and painted one
 * colour per theme (`color` by day, `colorDusk` at dusk).
 */
function piece(
  geometry: BufferGeometry,
  [day, dusk]: [string, string],
  x = 0,
  y = 0,
  z = 0,
): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.deleteAttribute('uv');
  g.translate(x, y, z);
  const n = g.getAttribute('position').count;
  for (const [name, hex] of [
    ['color', day],
    ['colorDusk', dusk],
  ] as const) {
    const c = new Color(hex);
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
    g.setAttribute(name, new Float32BufferAttribute(colors, 3));
  }
  return g;
}

function model(pieces: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(pieces)!;
  pieces.forEach((p) => p.dispose());
  return merged;
}

/** Every spot as one instance of the model, at height y, with an optional tint per instance. */
function instances(
  geometry: BufferGeometry,
  material: Material,
  spots: { spot: Spot; y: number }[],
  disposer: Disposer,
  tint?: (spot: Spot) => Color,
): InstancedMesh | null {
  if (!spots.length) {
    geometry.dispose();
    return null;
  }
  const mesh = new InstancedMesh(disposer.track(geometry), material, spots.length);
  const o = new Object3D();
  spots.forEach(({ spot, y }, i) => {
    o.position.set(spot.x, y, spot.z);
    o.rotation.set(0, spot.rotation, 0);
    o.scale.setScalar(spot.scale);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    if (tint) mesh.setColorAt(i, tint(spot));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * A handle on every copy of the movable props, in the order furnish() lists
 * their spots: each bench or bin is one instance of its kind's merged model
 * (legs, seat and lid are a single geometry), so instance i is spot i and
 * one matrix moves the whole prop. With `dynamic` the meshes are set up to be
 * rewritten every frame: no shadows (the shadow map is drawn once), a
 * dynamic buffer, and no frustum culling (the bounds stay where the street
 * built them). Without it the meshes are left exactly as they are.
 */
export function propHandles(
  meshes: Partial<Record<DynamicPropKind, InstancedMesh | null>>,
  dynamic: boolean,
): PropHandles {
  const handles: PropHandle[] = [];
  for (const kind of ['bench', 'bin'] as const) {
    const mesh = meshes[kind];
    if (!mesh) continue;
    if (dynamic) {
      mesh.castShadow = false;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
    }
    for (let i = 0; i < mesh.count; i++) handles.push({ kind, index: i, mesh, instance: i });
  }
  /** Meshes written to since the last commit(). */
  const dirty = new Set<InstancedMesh>();
  return {
    handles,
    setMatrix(h, m) {
      h.mesh.setMatrixAt(h.instance, m);
      dirty.add(h.mesh);
    },
    hide(h) {
      h.mesh.setMatrixAt(h.instance, HIDDEN);
      dirty.add(h.mesh);
    },
    commit() {
      for (const mesh of dirty) mesh.instanceMatrix.needsUpdate = true;
      dirty.clear();
    },
  };
}

/** A soft warm disc, bright in the middle: the light a street lamp throws on the ground. */
function poolTexture(color: string): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, color);
  g.addColorStop(0.45, `${color}88`);
  g.addColorStop(1, `${color}00`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export const propsLayer: LayerFactory = ({
  scene,
  plan,
  palette,
  themes,
  quality,
  disposer,
  anisotropy,
  dynamicProps = false,
}) => {
  const f = furnish(plan);
  const { day, dusk } = themes;
  // A colour per theme, from the same place in each palette.
  const pick = (get: (p: Palette['props'] & { accent: string }) => string): [string, string] => [
    get({ ...day.props, accent: day.accent }),
    get({ ...dusk.props, accent: dusk.accent }),
  ];
  const c = {
    trunk: pick((p) => p.trunk),
    canopy0: pick((p) => p.canopy[0]),
    canopy1: pick((p) => p.canopy[1]),
    conifer: pick((p) => p.conifer),
    metal: pick((p) => p.metal),
    wood: pick((p) => p.wood),
    bin: pick((p) => p.bin),
    band: pick((p) => p.band),
    accent: pick((p) => p.accent),
  };
  const glow = palette.props.glow;
  /** The models' vertex colours, blended on a theme change. */
  const blends: ((t: number) => void)[] = [];
  const dual = (g: BufferGeometry) => {
    blends.push(dualColors(g, palette.dusk));
    return g;
  };
  const shadows = !quality.touch;
  const flat = disposer.track(
    new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }),
  );
  const satin = disposer.track(
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 }),
  );
  const onSlab = (spots: Spot[]) => spots.map((spot) => ({ spot, y: SLAB_H }));
  const onGround = (spots: Spot[]) => spots.map((spot) => ({ spot, y: 0 }));
  // Small shifts in shade, so a row of trees is not a row of copies.
  const leafTint = (s: Spot) => new Color(1, 1, 1).multiplyScalar(0.86 + 0.26 * s.variant);
  const meshes: (Mesh | InstancedMesh | null)[] = [];

  // Lawns on the open lots.
  let lawnMaterial: MeshStandardMaterial | null = null;
  if (f.lawns.length) {
    const map = disposer.track(lawnTexture(palette.lawn, anisotropy));
    const position: number[] = [];
    const uv: number[] = [];
    const normal: number[] = [];
    for (const l of f.lawns) {
      const corners = [
        [l.x0, l.z0],
        [l.x0, l.z1],
        [l.x1, l.z1],
        [l.x0, l.z0],
        [l.x1, l.z1],
        [l.x1, l.z0],
      ];
      for (const [x, z] of corners) {
        position.push(x, SLAB_H + 0.012, z);
        uv.push(x / 8, -z / 8);
        normal.push(0, 1, 0);
      }
    }
    const g = disposer.track(new BufferGeometry());
    g.setAttribute('position', new Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
    lawnMaterial = disposer.track(new MeshStandardMaterial({ map, roughness: 1 }));
    const lawns = new Mesh(g, lawnMaterial);
    lawns.receiveShadow = true;
    meshes.push(lawns);
  }

  // Broadleaf trees: a tapered trunk and three faceted crowns.
  const tree = () =>
    dual(
      model([
        piece(new CylinderGeometry(0.09, 0.14, 2.4, 6), c.trunk, 0, 1.2, 0),
        piece(new IcosahedronGeometry(1.25, 0), c.canopy0, 0, 2.9, 0),
        piece(new IcosahedronGeometry(0.9, 0), c.canopy1, 0.4, 3.65, -0.2),
        piece(new IcosahedronGeometry(0.75, 0), c.canopy1, -0.55, 3.25, 0.4),
      ]),
    );
  meshes.push(
    instances(tree(), flat, [...onSlab(f.trees), ...onGround(f.woods)], disposer, leafTint),
  );
  meshes.push(
    instances(
      dual(
        model([
          piece(new CylinderGeometry(0.1, 0.14, 1.2, 6), c.trunk, 0, 0.6, 0),
          piece(new ConeGeometry(1.45, 2.6, 7), c.conifer, 0, 2.2, 0),
          piece(new ConeGeometry(1.1, 2.1, 7), c.conifer, 0, 3.4, 0),
          piece(new ConeGeometry(0.7, 1.6, 7), c.conifer, 0, 4.45, 0),
        ]),
      ),
      flat,
      onGround(f.conifers),
      disposer,
      leafTint,
    ),
  );

  // Street lamps: a pole with an arm out over the road; the glass is its own mesh so it can glow.
  meshes.push(
    instances(
      dual(
        model([
          piece(new CylinderGeometry(0.13, 0.16, 0.45, 8), c.metal, 0, 0.225, 0),
          piece(new CylinderGeometry(0.05, 0.065, 4.2, 8), c.metal, 0, 2.4, 0),
          piece(new BoxGeometry(0.07, 0.07, 1.0), c.metal, 0, 4.47, 0.48),
          piece(new BoxGeometry(0.36, 0.13, 0.54), c.metal, 0, LAMP_HEAD.y + 0.07, LAMP_HEAD.z),
        ]),
      ),
      satin,
      onSlab(f.lamps),
      disposer,
    ),
  );
  const glass = disposer.track(
    new MeshStandardMaterial({
      color: palette.props.glass,
      emissive: glow,
      emissiveIntensity: palette.dusk ? LAMP_GLOW : 0,
      roughness: 0.3,
    }),
  );
  meshes.push(
    instances(
      disposer.track(new BoxGeometry(0.3, 0.03, 0.46).translate(0, LAMP_HEAD.y, LAMP_HEAD.z)),
      glass,
      onSlab(f.lamps),
      disposer,
    ),
  );
  // Lamp light, built either way so a switch to dusk can fade it in; hidden by day.
  let poolMesh: InstancedMesh | null = null;
  let poolMaterial: MeshBasicMaterial | null = null;
  let halos: Points | null = null;
  let haloMaterial: PointsMaterial | null = null;
  {
    // The light each lamp throws on the road below it.
    const pools = f.lamps.map((l) => ({
      spot: {
        ...l,
        x: l.x + Math.sin(l.rotation) * LAMP_HEAD.z,
        z: l.z + Math.cos(l.rotation) * LAMP_HEAD.z,
      },
      y: 0.012,
    }));
    poolMaterial = disposer.track(
      new MeshBasicMaterial({
        map: disposer.track(poolTexture(glow)),
        transparent: true,
        opacity: POOL_OPACITY,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    );
    poolMesh = instances(
      disposer.track(new PlaneGeometry(7, 7).rotateX(-Math.PI / 2)),
      poolMaterial,
      pools,
      disposer,
    );
    if (poolMesh) {
      poolMesh.renderOrder = 1;
      poolMesh.visible = palette.dusk;
    }
    meshes.push(poolMesh);
    // A soft halo round each lamp's glass, so the lamps read as lit from afar.
    if (f.lamps.length) {
      const heads = f.lamps.flatMap((l) => [
        l.x + Math.sin(l.rotation) * LAMP_HEAD.z,
        SLAB_H + LAMP_HEAD.y - 0.05,
        l.z + Math.cos(l.rotation) * LAMP_HEAD.z,
      ]);
      const g = disposer.track(new BufferGeometry());
      g.setAttribute('position', new Float32BufferAttribute(heads, 3));
      haloMaterial = disposer.track(
        new PointsMaterial({
          map: disposer.track(poolTexture(glow)),
          size: 1.1,
          transparent: true,
          opacity: HALO_OPACITY,
          blending: AdditiveBlending,
          depthWrite: false,
        }),
      );
      halos = new Points(g, haloMaterial);
      halos.renderOrder = 2;
      halos.visible = palette.dusk;
      scene.add(halos);
    }
  }

  // A bench: two seat slats and a back rest on metal frames; it faces local +z.
  const benches = instances(
    dual(
      model([
        piece(new BoxGeometry(1.6, 0.05, 0.17), c.wood, 0, 0.45, 0.1),
        piece(new BoxGeometry(1.6, 0.05, 0.17), c.wood, 0, 0.45, -0.1),
        piece(new BoxGeometry(1.6, 0.16, 0.045), c.wood, 0, 0.74, -0.23),
        piece(new BoxGeometry(0.06, 0.45, 0.46), c.accent, -0.68, 0.225, 0),
        piece(new BoxGeometry(0.06, 0.45, 0.46), c.accent, 0.68, 0.225, 0),
        piece(new BoxGeometry(0.06, 0.34, 0.045), c.accent, -0.68, 0.64, -0.23),
        piece(new BoxGeometry(0.06, 0.34, 0.045), c.accent, 0.68, 0.64, -0.23),
      ]),
    ),
    flat,
    onSlab(f.benches),
    disposer,
  );
  const bins = instances(
    dual(
      model([
        piece(new CylinderGeometry(0.22, 0.2, 0.78, 10), c.bin, 0, 0.39, 0),
        piece(new CylinderGeometry(0.235, 0.235, 0.07, 10), c.metal, 0, 0.8, 0),
      ]),
    ),
    flat,
    onSlab(f.bins),
    disposer,
  );
  meshes.push(benches, bins);
  meshes.push(
    instances(
      dual(
        model([
          piece(new CylinderGeometry(0.085, 0.095, 0.82, 8), c.metal, 0, 0.41, 0),
          piece(new CylinderGeometry(0.098, 0.098, 0.08, 8), c.band, 0, 0.68, 0),
          piece(new CylinderGeometry(0.04, 0.085, 0.07, 8), c.metal, 0, 0.855, 0),
        ]),
      ),
      flat,
      onGround(f.bollards),
      disposer,
    ),
  );

  for (const mesh of meshes) {
    if (!mesh) continue;
    // Models cast shadows (not on phones); the lawns, glass and light pools do not.
    mesh.castShadow =
      shadows &&
      mesh instanceof InstancedMesh &&
      (mesh.material === flat || mesh.material === satin);
    scene.add(mesh);
  }
  const props = propHandles({ bench: benches, bin: bins }, dynamicProps);
  return {
    props,
    theme(t) {
      for (const blend of blends) blend(t);
      if (lawnMaterial) retint(lawnMaterial.color, palette.lawn[0], day.lawn[0], dusk.lawn[0], t);
      glass.emissiveIntensity = LAMP_GLOW * t;
      const lit = t > 0.001;
      if (poolMesh && poolMaterial) {
        poolMesh.visible = lit;
        poolMaterial.opacity = POOL_OPACITY * t;
      }
      if (halos && haloMaterial) {
        halos.visible = lit;
        haloMaterial.opacity = HALO_OPACITY * t;
      }
    },
  };
};
