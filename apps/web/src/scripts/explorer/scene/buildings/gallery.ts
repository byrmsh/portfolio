// Dev-only gallery of every building archetype (loaded by
// src/pages/explorer-buildings.astro in `astro dev`; never imported by the
// site). Query parameters:
//   theme=day|dusk          scene theme (default day)
//   only=<archetype>        one archetype at small, medium and large footprints
//   size=s|m|l              with `only`: a single footprint, centred
//   set=town30              a representative 30-building town (draw-call check)
//   cam=aerial|street|front orbit target preset; street = eye 1.6 m, 5 m from the facade
// window.__gallery exposes { ready, stats(), view(name), camera, controls } for scripted screenshots.

import {
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { asphaltTexture, lawnTexture, pavingTexture } from '../textures';
import { readPalette } from '../theme';
import {
  ARCHETYPES,
  buildBuilding,
  buildingFontsReady,
  type Archetype,
  type BuildingSpec,
  type BuiltBuilding,
} from './index';

type Size = 's' | 'm' | 'l';
const SIZES: Record<Archetype, Record<Size, [number, number]>> = {
  gate: { s: [6, 3], m: [14, 4], l: [28, 5] },
  tower: { s: [4, 4], m: [7, 6], l: [14, 9] },
  library: { s: [7, 6], m: [16, 9], l: [40, 12] },
  workshop: { s: [6, 6], m: [12, 8], l: [26, 10] },
  'record-shop': { s: [4, 5], m: [8, 7], l: [16, 9] },
  plant: { s: [6, 6], m: [14, 9], l: [30, 12] },
  office: { s: [6, 6], m: [12, 9], l: [26, 12] },
  observatory: { s: [6, 6], m: [11, 9], l: [22, 12] },
  kiosk: { s: [3, 3], m: [6, 4], l: [14, 7] },
  'post-office': { s: [6, 6], m: [12, 8], l: [24, 10] },
  park: { s: [8, 6], m: [18, 10], l: [40, 12] },
  factory: { s: [7, 7], m: [15, 10], l: [32, 12] },
  gallery: { s: [6, 6], m: [13, 9], l: [28, 12] },
  shop: { s: [4, 5], m: [9, 7], l: [24, 9] },
  house: { s: [3.5, 5], m: [9, 8], l: [28, 9] },
};

const SAMPLE: Record<Archetype, { name: string; signs?: string[] }> = {
  gate: {
    name: 'bayram.sh',
    signs: ['Home', 'Projects', 'Writing', 'Playlist', 'Lyrics', 'Contact'],
  },
  tower: { name: 'Bayram Şahin', signs: ['Software engineer'] },
  library: {
    name: 'Writing',
    signs: [
      'Introduction',
      'Why Kubernetes at home',
      'The data model',
      'Observability',
      'Lessons',
      'Appendix',
    ],
  },
  workshop: { name: 'Projects', signs: ['portfolio', 'protokoll', 'paseo', 'homelab', 'lyricist'] },
  'record-shop': { name: 'Playlist', signs: ['Now playing', 'Lyrics'] },
  plant: { name: 'Live infrastructure', signs: ['api', 'web', 'db', 'collector', 'lyricist'] },
  office: { name: 'Activity', signs: ['12 commits today · 3 PRs merged · deploy green'] },
  observatory: { name: 'Knowledge graph', signs: ['Notes', 'Links'] },
  kiosk: {
    name: 'Latest updates',
    signs: ['v2.4 shipped', 'New post', 'Playlist refresh', 'Infra notes'],
  },
  'post-office': { name: 'Contact', signs: ['Email', 'GitHub', 'LinkedIn'] },
  park: { name: 'bayram.sh · 2026', signs: ['RSS', 'Source', 'Privacy'] },
  factory: { name: 'Code: city.ts', signs: ['TypeScript'] },
  gallery: { name: 'Gallery', signs: ['Photos', 'Sketches', 'Screens'] },
  shop: { name: 'Corner Shop', signs: ['Notes', 'Tools', 'Books'] },
  house: { name: 'About me', signs: ['No. 12', 'No. 14', 'No. 16', 'No. 18'] },
};

const params = new URLSearchParams(location.search);
const mode = params.get('theme') === 'dusk' ? 'dusk' : 'day';
document.documentElement.dataset.theme = mode === 'dusk' ? 'dark' : 'light';
const palette = readPalette();

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = NeutralToneMapping;
renderer.toneMappingExposure = palette.exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.append(renderer.domElement);

const scene = new Scene();
scene.background = new Color(palette.sky.horizon);
scene.fog = new Fog(palette.fog.color, palette.fog.near * 2, palette.fog.far * 2);
const camera = new PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 2000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new HemisphereLight(palette.hemi.sky, palette.hemi.ground, palette.hemi.intensity));

interface Placed {
  spec: BuildingSpec;
  built: BuiltBuilding;
  x: number;
  z: number;
}
const placed: Placed[] = [];
const town = new Group();
scene.add(town);

function place(spec: BuildingSpec, x: number, zFront: number) {
  const built = buildBuilding(spec, { mode, accent: '#10b981' });
  built.object.position.set(x, 0, zFront - spec.depth / 2);
  town.add(built.object);
  placed.push({ spec, built, x, z: zFront });
}

const only = params.get('only') as Archetype | null;
const size = params.get('size') as Size | null;
const set = params.get('set');
let seed = Number(params.get('seed') ?? 1);

if (set === 'town30') {
  // Six streets of five: the archetype mix of a typical page.
  const mix: Archetype[] = [
    'gate',
    'tower',
    'shop',
    'house',
    'library',
    'workshop',
    'workshop',
    'workshop',
    'factory',
    'gallery',
    'record-shop',
    'kiosk',
    'office',
    'plant',
    'observatory',
    'library',
    'library',
    'house',
    'shop',
    'post-office',
    'shop',
    'house',
    'factory',
    'gallery',
    'kiosk',
    'house',
    'shop',
    'office',
    'plant',
    'park',
  ];
  mix.forEach((a, i) => {
    const row = Math.floor(i / 5);
    const col = i % 5;
    const sz: Size = (['s', 'm', 'm', 'l', 's'] as Size[])[(i * 7) % 5];
    const [w, d] = SIZES[a][sz];
    place(
      { archetype: a, width: Math.min(w, 22), depth: d, seed: seed++, ...SAMPLE[a] },
      (col - 2) * 26,
      -row * 22,
    );
  });
} else {
  const list = only ? [only] : ARCHETYPES;
  const sizes: Size[] = size ? [size] : ['s', 'm', 'l'];
  list.forEach((a, row) => {
    let x = 0;
    const widths = sizes.map((s) => SIZES[a][s][0]);
    const total = widths.reduce((p, q) => p + q, 0) + 8 * (sizes.length - 1);
    x = -total / 2;
    sizes.forEach((s) => {
      const [w, d] = SIZES[a][s];
      place(
        { archetype: a, width: w, depth: d, seed: seed + row * 10 + s.charCodeAt(0), ...SAMPLE[a] },
        x + w / 2,
        -row * 24,
      );
      x += w + 8;
    });
  });
}

// Ground: lawn, a road in front of every row, a sidewalk strip under every facade.
const bounds = { minX: -60, maxX: 60, minZ: -30, maxZ: 20 };
for (const p of placed) {
  bounds.minX = Math.min(bounds.minX, p.x - p.spec.width / 2 - 20);
  bounds.maxX = Math.max(bounds.maxX, p.x + p.spec.width / 2 + 20);
  bounds.minZ = Math.min(bounds.minZ, p.z - p.spec.depth - 20);
}
const anis = renderer.capabilities.getMaxAnisotropy();
const lawnTex = lawnTexture(palette.lawn, anis);
lawnTex.repeat.set((bounds.maxX - bounds.minX) / 8, (bounds.maxZ - bounds.minZ) / 8);
const lawn = new Mesh(
  new PlaneGeometry(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ).rotateX(-Math.PI / 2),
  new MeshStandardMaterial({ map: lawnTex, roughness: 1 }),
);
lawn.position.set((bounds.minX + bounds.maxX) / 2, -0.01, (bounds.minZ + bounds.maxZ) / 2);
lawn.receiveShadow = true;
scene.add(lawn);
const asphalt = asphaltTexture(palette.asphalt, anis);
const paving = pavingTexture(palette.paving, anis);
const rows = [...new Set(placed.map((p) => p.z))];
for (const z of rows) {
  const len = bounds.maxX - bounds.minX;
  const roadTex = asphalt.clone();
  roadTex.repeat.set(len / 4, 6.2 / 4);
  const road = new Mesh(
    new PlaneGeometry(len, 6.2).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({ map: roadTex, roughness: 0.95 }),
  );
  road.position.set((bounds.minX + bounds.maxX) / 2, 0, z + 1.6 + 3.1 + 0.01);
  road.receiveShadow = true;
  scene.add(road);
}
for (const p of placed) {
  const w = p.spec.width + 3.2;
  const d = p.spec.depth + 3.2;
  const tex = paving.clone();
  tex.repeat.set(w / 2.4, d / 2.4);
  const slab = new Mesh(
    new PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({ map: tex, roughness: 0.95 }),
  );
  slab.position.set(p.x, 0.005, p.z - p.spec.depth / 2);
  slab.receiveShadow = true;
  scene.add(slab);
}

// Sun with a shadow camera over the whole layout.
const centre = new Vector3((bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2);
const radius = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
const sun = new DirectionalLight(palette.sun.color, palette.sun.intensity);
sun.position
  .copy(centre)
  .addScaledVector(new Vector3(...palette.sun.direction).normalize(), radius + 60);
sun.target.position.copy(centre);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, {
  left: -radius,
  right: radius,
  top: radius,
  bottom: -radius,
  near: 1,
  far: 2 * radius + 160,
});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

function view(name: string) {
  const first = placed[0];
  if (name === 'street' && first) {
    // Eye height 1.6 m, 5 m in front of the facade, looking at it.
    camera.fov = 62;
    camera.position.set(first.x + 0.8, 1.6, first.z + 5);
    controls.target.set(first.x, 2.2, first.z);
  } else if (name === 'front' && first) {
    const span = Math.max(first.spec.width, placed.at(-1)!.x - first.x + first.spec.width);
    const cx = (first.x + placed.at(-1)!.x) / 2;
    const h = Math.max(...placed.map((p) => p.built.height));
    const dist = Math.max(span * 0.9, h * 1.6, 9);
    camera.fov = 40;
    camera.position.set(cx + dist * 0.45, Math.max(3, h * 0.45 + dist * 0.18), first.z + dist);
    controls.target.set(cx, Math.min(h * 0.4, 6), first.z - first.spec.depth * 0.4);
  } else {
    camera.fov = 45;
    const span = bounds.maxX - bounds.minX;
    camera.position.set(centre.x + span * 0.25, span * 0.45, bounds.maxZ + span * 0.35);
    controls.target.copy(centre);
  }
  camera.updateProjectionMatrix();
  controls.update();
}
view(params.get('cam') ?? (only ? 'front' : 'aerial'));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const start = performance.now();
function frame() {
  const t = (performance.now() - start) / 1000;
  for (const p of placed) p.built.tick?.(t);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function stats() {
  // One frame with and one without the shadow pass, counted separately.
  renderer.info.autoReset = false;
  renderer.info.reset();
  renderer.render(scene, camera);
  const withShadow = {
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
  };
  renderer.shadowMap.autoUpdate = false;
  renderer.info.reset();
  renderer.render(scene, camera);
  const main = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  renderer.shadowMap.autoUpdate = true;
  renderer.info.autoReset = true;
  let buildingMeshes = 0;
  let buildingTriangles = 0;
  for (const p of placed)
    p.built.object.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      buildingMeshes++;
      const g = m.geometry;
      buildingTriangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    });
  return { buildings: placed.length, buildingMeshes, buildingTriangles, withShadow, main };
}

const ready = buildingFontsReady().then(() => new Promise((r) => setTimeout(r, 300)));
(window as unknown as { __gallery: unknown }).__gallery = {
  ready,
  stats,
  view,
  camera,
  controls,
  placed,
};
requestAnimationFrame(frame);
