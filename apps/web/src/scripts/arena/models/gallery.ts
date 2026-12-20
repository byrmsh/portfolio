// Dev-only gallery of the arena's models and world views (loaded by
// src/pages/arena-models.astro in `astro dev`; never imported by the site).
// Query parameters:
//   theme=day|dusk        scene theme (default day; dusk also sets the page's dark theme)
//   set=lineup            the researcher in every pose, both weapons, the bombs and a blast, crate, pickups, decal, sparks (default)
//   set=budget            16 players, 40 props (24 street benches and bins and 16 crates), 12 pickups
//                         (benches and bins are the street's own instances, from the props layer built
//                         on the baked town's plan with dynamicProps, through its PropHandles)
//   crates=40             with set=budget: every prop a crate (the worst case for this lane's own meshes)
//   set=ragdoll           four deaths as ragdolls: shotgun, on a box, grenade, fall (at=4 shows them at rest)
//   set=viewmodel         the first-person arms; weapon=1|2|3|4, hold=1, double=1 (the shotgun's double blast); guides=1 outlines the
//                         crosshair, the touch buttons' box (touch.css) and the HUD weapons panel
//   at=<seconds>          run the animation to this time and hold it there (for screenshots)
//   cam=close             with set=lineup: the swing and gauss-charge researchers up close
//   motion=reduce         PickupsView with reduced motion (no spin or bob)
// window.__gallery exposes { ready, stats(), dispose(), memory() } for scripted checks.

import {
  BoxGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  type InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import {
  buildCollisionWorld,
  type ArenaMap,
  type MapProp,
  type PlayerView,
  type PropView,
} from '@portfolio/arena-core';
import town from '@portfolio/arena-core/map/town.json' with { type: 'json' };
import type { CityPlan } from '../../../lib/explorer/types';
import { Disposer } from '../../explorer/scene/disposer';
import type { PropHandles } from '../../explorer/scene/environment';
import { propsLayer } from '../../explorer/scene/environment/props';
import { detectQuality } from '../../explorer/scene/quality';
import { asphaltTexture, lawnTexture } from '../../explorer/scene/textures';
import { readPalette, readThemes } from '../../explorer/scene/theme';
import { Avatars } from '../avatars';
import { Effects } from '../effects';
import { Explosions } from '../explosions';
import { PickupsView } from '../pickups-view';
import { PropsView } from '../props-view';
import { NO_PUSH, type DeathPush } from '../ragdoll';
import { Viewmodel, viewmodelCamera } from '../viewmodel';
import { flashBody, grenadeBody, smokeBody } from './bombs';
import { crowbarGeometry } from './crowbar';
import { spawnDecals } from './decals';
import { CORE_COLOR, gaussBody, gaussCore, gaussVane, vaneMatrix } from './gauss';
import { hairIndex } from './palette';
import { shotgunBody } from './shotgun';

const params = new URLSearchParams(location.search);
const mode = params.get('theme') === 'dusk' ? 'dusk' : 'day';
document.documentElement.dataset.theme = mode === 'dusk' ? 'dark' : 'light';
const palette = readPalette();
const set = params.get('set') ?? 'lineup';
const at = params.has('at') ? Number(params.get('at')) : null;
const reducedMotion = params.get('motion') === 'reduce';

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = NeutralToneMapping;
renderer.toneMappingExposure = palette.exposure;
document.body.append(renderer.domElement);

const scene = new Scene();
scene.background = new Color(palette.sky.horizon);
scene.fog = new Fog(palette.fog.color, palette.fog.near * 2, palette.fog.far * 2);
const camera = new PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 500);
scene.add(new HemisphereLight(palette.hemi.sky, palette.hemi.ground, palette.hemi.intensity));
const sun = new DirectionalLight(palette.sun.color, palette.sun.intensity);
sun.position.set(...palette.sun.direction).multiplyScalar(50);
scene.add(sun);

// The ground: lawn with a road across it (the gallery's own, outside the measured set).
const anis = renderer.capabilities.getMaxAnisotropy();
const lawnTex = lawnTexture(palette.lawn, anis);
lawnTex.repeat.set(10, 10);
const lawn = new Mesh(
  new PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
  new MeshStandardMaterial({ map: lawnTex, roughness: 1 }),
);
scene.add(lawn);
const roadTex = asphaltTexture(palette.asphalt, anis);
roadTex.repeat.set(20, 2.5);
const road = new Mesh(
  new PlaneGeometry(80, 10).rotateX(-Math.PI / 2),
  new MeshStandardMaterial({ map: roadTex, roughness: 0.95 }),
);
road.position.set(0, 0.005, 0);
scene.add(road);

// Everything under test lives in its own scene graph and disposer.
const arena = new Scene();
scene.add(arena);
const disposer = new Disposer();

/**
 * The street's real bench and bin instances: the props layer built on the
 * baked town's plan with dynamicProps, released by the gallery's disposer.
 * Everything else that layer draws (trees, lamps, lawns) is hidden, and every
 * bench and bin starts hidden until PropsView places it. The street sits
 * outside `arena`, so stats() counts it with the town: in the game these
 * meshes are drawn whether or not the arena moves them.
 */
function streetProps(): PropHandles {
  const street = new Scene();
  const layer = propsLayer({
    scene: street,
    renderer,
    plan: town.plan as unknown as CityPlan,
    palette,
    themes: readThemes(),
    quality: detectQuality(),
    disposer,
    anisotropy: anis,
    dynamicProps: true,
  });
  const handles = layer.props;
  if (!handles) throw new Error('the props layer gave no prop handles');
  const movable = new Set<unknown>(handles.handles.map((h): InstancedMesh => h.mesh));
  for (const child of street.children) child.visible = movable.has(child);
  for (const h of handles.handles) handles.hide(h);
  handles.commit();
  scene.add(street);
  disposer.add(() => scene.remove(street));
  return handles;
}

type Step = (t: number, dt: number) => void;
const steps: Step[] = [];
const labels: { el: HTMLElement; at: Vector3 }[] = [];
function label(text: string, x: number, y: number, z: number) {
  const el = document.createElement('div');
  el.className = 'label';
  el.textContent = text;
  document.body.append(el);
  labels.push({ el, at: new Vector3(x, y, z) });
}

const view = (id: number, x: number, z: number, o: Partial<PlayerView> = {}): PlayerView => ({
  id,
  x,
  y: 0,
  z,
  yaw: Math.PI - 0.35,
  pitch: 0,
  duck: 0,
  alive: true,
  protected: false,
  onGround: true,
  weapon: 1,
  charging: false,
  ...o,
});

function mapWith(
  props: MapProp[],
  pickups: ArenaMap['pickups'],
  spawns: ArenaMap['spawns'],
): ArenaMap {
  return {
    format: 1,
    version: '00000000',
    plan: null,
    bounds: { minX: -40, minY: 0, minZ: -40, maxX: 40, maxY: 30, maxZ: 40 },
    statics: [],
    spawns,
    pickups,
    props,
  };
}

let overlay: { scene: Scene; camera: PerspectiveCamera } | null = null;

if (set === 'lineup') {
  const avatars = new Avatars(arena, disposer, 16);
  const effects = new Effects(arena, disposer);
  const logins = new Map<number, { hair: number }>();
  const names = ['ada', 'linus', 'grace', 'dennis', 'margaret', 'ken', 'barbara'];
  names.forEach((n, i) => logins.set(i, { hair: hairIndex(n) }));
  const gap = 1.45;
  const x0 = -gap * 3 - 1;
  const poses = ['walk', 'crouch', 'air', 'swing', 'gauss charge', 'death', 'spawn shimmer'];
  poses.forEach((p, i) => label(p, x0 + i * gap, 2.15, 0));
  // A crate, the street props a crowbar or a beam can knock, and the pickups and decal in front.
  const holdX = x0 + 4 * gap;
  const items = mapWith(
    [
      { id: 0, kind: 'crate', x: holdX - 0.35, y: 1.25, z: 1.1, yaw: 0 },
      { id: 1, kind: 'crate', x: -4.9, y: 0.35, z: 3.6, yaw: 0.2 },
      { id: 2, kind: 'crate', x: -4.9, y: 1.05, z: 3.6, yaw: 0.6 },
      { id: 3, kind: 'crate', x: -4.1, y: 0.35, z: 3.7, yaw: -0.3 },
      {
        id: 4,
        kind: 'bench',
        x: -2.4,
        y: 0.4,
        z: 3.6,
        yaw: 0.25,
        spot: { layer: 'bench', index: 0 },
      },
      { id: 5, kind: 'bin', x: -1.0, y: 0.425, z: 3.8, yaw: 0, spot: { layer: 'bin', index: 0 } },
    ],
    [
      { id: 0, kind: 'health', x: 0.3, y: 0.3, z: 3.8 },
      { id: 1, kind: 'armour', x: 1.5, y: 0.3, z: 3.8 },
    ],
    [{ x: 2.8, z: 3.8, yaw: 0 }],
  );
  const handles = streetProps();
  const props = new PropsView({ scene: arena, disposer, handles, map: items });
  const pickups = new PickupsView(arena, disposer, items, reducedMotion);
  spawnDecals(arena, disposer, items.spawns);
  label('crates', -4.6, 1.7, 3.6);
  label('bench and bin', -1.7, 1.15, 3.7);
  label('health', 0.3, 0.75, 3.8);
  label('armour', 1.5, 0.75, 3.8);
  label('spawn decal', 2.8, 0.25, 4.6);
  label('sparks', 4.3, 1.6, 3.6);

  // The weapons, twice life size, turning on display.
  const satin = disposer.track(
    new MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.5,
      metalness: 0.25,
    }),
  );
  const glow = disposer.track(new MeshBasicMaterial({ color: CORE_COLOR }));
  const crowbar = new Mesh(disposer.track(crowbarGeometry()), satin);
  const grabber = new Group();
  grabber.add(
    new Mesh(disposer.track(gaussBody()), satin),
    new Mesh(disposer.track(gaussCore()), glow),
  );
  const prongGeometry = disposer.track(gaussVane());
  for (let i = 0; i < 3; i++) {
    const prong = new Mesh(prongGeometry, satin);
    prong.matrixAutoUpdate = false;
    vaneMatrix(prong.matrix, new Matrix4(), i, 0);
    grabber.add(prong);
  }
  const shotgun = new Mesh(disposer.track(shotgunBody()), satin);
  crowbar.scale.setScalar(2);
  grabber.scale.setScalar(2);
  shotgun.scale.setScalar(2);
  crowbar.position.set(4.9, 1.3, 0);
  grabber.position.set(4.9, 0.45, 0.2);
  shotgun.position.set(4.9, 2.5, 0.2);
  arena.add(crowbar, grabber, shotgun);
  disposer.add(() => arena.remove(crowbar, grabber, shotgun));
  label('crowbar', 4.9, 2.0, 0);
  label('gauss gun', 4.9, 1.05, 0.2);
  // The three bombs, four times life size, turning on display.
  const bombs = [grenadeBody, smokeBody, flashBody].map((b, i) => {
    const mesh = new Mesh(disposer.track(b()), satin);
    mesh.scale.setScalar(4);
    mesh.position.set(6.0, 0.35 + i * 0.6, 0.2);
    return mesh;
  });
  arena.add(...bombs);
  disposer.add(() => arena.remove(...bombs));
  label('grenade, smoke, flash', 6.0, 1.95, 0.2);
  // A frag blast then a flash pop, one every 2.5 s.
  const explosions = new Explosions(arena, disposer);
  let lastBlast = -10;
  let blasts = 0;
  label('blast', 7.4, 2.9, -2);
  label('shotgun', 4.9, 3.0, 0.2);

  let lastSwing = -10;
  let deathCycle = -1;
  steps.push((t, dt) => {
    const views: PlayerView[] = [];
    const walkA = t * 2.2;
    views.push(
      view(0, x0 + Math.cos(walkA) * 0.35, Math.sin(walkA) * 0.35, { yaw: Math.PI / 2 - walkA }),
    );
    views.push(view(1, x0 + gap, 0, { duck: 1, onGround: true }));
    views.push(view(2, x0 + 2 * gap, 0, { y: 0.55, onGround: false }));
    views.push(view(3, x0 + 3 * gap, 0));
    views.push(view(4, x0 + 4 * gap, 0, { weapon: 2, charging: true, pitch: -0.1 }));
    // Death: dies at 0.2 s of every 7 s cycle, back up at 6.5 s.
    const cycle = Math.floor(t / 7);
    const ct = t - cycle * 7;
    views.push(view(5, x0 + 5 * gap, 0, { alive: ct < 0.2 || ct > 6.5 }));
    views.push(view(6, x0 + 6 * gap, 0, { protected: true, weapon: 2 }));
    if (t - lastSwing > 1.1) {
      lastSwing = t;
      avatars.swing(3);
      effects.sparks({ x: 4.3, y: 0.9, z: 3.6 }, Math.random() < 0.5 ? 'metal' : 'dust');
    }
    if (cycle !== deathCycle && ct >= 0.2) {
      deathCycle = cycle;
      avatars.die(5);
    }
    avatars.sync(views, logins, t * 1000);
    effects.blobs(views.map((v) => ({ x: v.x, y: 0, z: v.z })));
    effects.frame(dt);
    const crates: PropView[] = [
      {
        id: 0,
        x: holdX - 0.35,
        y: 1.25 + Math.sin(t * 3) * 0.02,
        z: 1.1,
        q: [0, Math.sin(t / 2), 0, Math.cos(t / 2)],
      },
    ];
    props.sync(crates, null);
    pickups.sync(0b11, t);
    crowbar.rotation.set(Math.PI / 2 - 0.3, t * 0.6, 0);
    grabber.rotation.set(0, -0.8 + t * 0.6, 0);
    bombs.forEach((b, i) => b.rotation.set(0.25, t * 0.6 + i, 0));
    if (t - lastBlast > 2.5) {
      lastBlast = t;
      explosions.blast({ x: 7.4, y: 0.1, z: -2 }, blasts++ % 2 ? 'flash' : 'frag');
    }
    explosions.frame(dt);
    shotgun.rotation.set(0, -0.8 + t * 0.6, 0);
  });
  if (params.get('cam') === 'close') {
    // The swing and gauss-charge researchers from 3.5 m, at eye height.
    camera.position.set(x0 + 3.5 * gap + 1.6, 1.8, 3.4);
    camera.lookAt(x0 + 3.6 * gap, 1.05, 0);
  } else {
    camera.fov = 47;
    camera.updateProjectionMatrix();
    camera.position.set(0, 2.7, 10.6);
    camera.lookAt(0, 0.85, 1.8);
  }
} else if (set === 'budget') {
  const allCrates = params.get('crates') === '40';
  const players = 16;
  const avatars = new Avatars(arena, disposer, players);
  const effects = new Effects(arena, disposer);
  const props: MapProp[] = [];
  const benches = allCrates ? 0 : 12;
  const bins = allCrates ? 0 : 12;
  for (let i = 0; i < 40; i++) {
    const x = -18 + (i % 10) * 4;
    const z = -14 + Math.floor(i / 10) * 3;
    if (i < benches)
      props.push({
        id: i,
        kind: 'bench',
        x,
        y: 0.4,
        z,
        yaw: 0,
        spot: { layer: 'bench', index: i },
      });
    else if (i < benches + bins)
      props.push({
        id: i,
        kind: 'bin',
        x,
        y: 0.425,
        z,
        yaw: 0,
        spot: { layer: 'bin', index: i - benches },
      });
    else props.push({ id: i, kind: 'crate', x, y: 0.35, z, yaw: i * 0.3 });
  }
  const pickupsList: ArenaMap['pickups'] = Array.from({ length: 12 }, (_, i) => ({
    id: i,
    kind: i < 6 ? 'health' : 'armour',
    x: -16.5 + i * 3,
    y: 0.3,
    z: 9,
  }));
  const spawns = Array.from({ length: 16 }, (_, i) => ({
    x: -18 + (i % 8) * 5,
    z: 12 + Math.floor(i / 8) * 4,
    yaw: 0,
  }));
  const map = mapWith(props, pickupsList, spawns);
  const handles = streetProps();
  const propsView = new PropsView({ scene: arena, disposer, handles, map });
  const pickups = new PickupsView(arena, disposer, map, reducedMotion);
  spawnDecals(arena, disposer, spawns);
  const logins = new Map<number, { hair: number }>();
  for (let i = 0; i < players; i++) logins.set(i, { hair: i });
  steps.push((t, dt) => {
    const views: PlayerView[] = [];
    for (let i = 0; i < players; i++) {
      const a = t * 0.8 + (i / players) * Math.PI * 2;
      const r = 6 + (i % 3) * 2;
      views.push(
        view(i, Math.cos(a) * r, Math.sin(a) * r, {
          yaw: -a,
          weapon: i % 2 ? 2 : 1,
          charging: i % 4 === 1,
          duck: i % 5 === 0 ? 1 : 0,
        }),
      );
    }
    if (Math.floor(t * 2) !== Math.floor((t - dt) * 2)) {
      avatars.swing(Math.floor(t * 2) % players);
      effects.sparks({ x: 0, y: 1, z: 0 }, 'metal');
    }
    avatars.sync(views, logins, t * 1000);
    effects.blobs(views.map((v) => ({ x: v.x, y: 0, z: v.z })));
    effects.frame(dt);
    const moving: PropView[] = props.map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y + (p.kind === 'crate' ? Math.abs(Math.sin(t + p.id)) * 0.5 : 0),
      z: p.z,
      q: [0, Math.sin((t + p.id) / 2), 0, Math.cos((t + p.id) / 2)],
    }));
    propsView.sync(moving, null);
    pickups.sync(0xfff, t);
  });
  camera.position.set(0, 22, 30);
  camera.lookAt(0, 0, 0);
} else if (set === 'viewmodel') {
  const vm = new Scene();
  const vmCamera = viewmodelCamera(window.innerWidth / window.innerHeight);
  const model = new Viewmodel(vm, disposer);
  const w = params.get('weapon');
  const weapon = w === '2' ? 2 : w === '3' ? 3 : w === '4' ? 4 : 1;
  model.setWeapon(weapon);
  model.charge(params.get('hold') === '1' ? 1 : 0);
  model.theme(mode === 'dusk' ? 1 : 0);
  overlay = { scene: vm, camera: vmCamera };
  if (params.get('guides') === '1') {
    // The crosshair, and the 2 x 2 touch pad (64 px buttons, 14 px gap, 18 px from the right, 96 px up).
    const guide = (css: string) => {
      const el = document.createElement('div');
      el.style.cssText = `position:fixed;pointer-events:none;border:2px dashed #0ea5e9;${css}`;
      document.body.append(el);
    };
    guide('left:calc(50% - 6px);top:calc(50% - 6px);width:8px;height:8px;border-radius:50%');
    guide('right:18px;bottom:96px;width:142px;height:142px;border-radius:12px');
    // The HUD's weapons panel (hud.css .arena-weapons): 440 x 74 at 18 px from the
    // corner on wider screens, 294 x 56 at 10 and 12 px at 640 px wide or less.
    guide(
      window.innerWidth > 640
        ? 'right:18px;bottom:18px;width:440px;height:74px;border-radius:12px;border-color:#f59e0b'
        : 'right:10px;bottom:12px;width:294px;height:56px;border-radius:12px;border-color:#f59e0b',
    );
  }
  let last = 0;
  steps.push((t, dt) => {
    // Attack every 1.2 s once raised; walk at full speed between attacks.
    if (t > 0.6 && t - last > 1.2) {
      last = t;
      if (weapon === 1) model.swing();
      else if (weapon === 3) model.shotgunShot(params.get('double') === '1');
      else model.shot(true);
    }
    model.frame(dt, params.get('walk') === '0' ? 0 : 8, true);
  });
  camera.position.set(0, 1.63, 6);
  camera.lookAt(0, 1.5, 0);
} else if (set === 'ragdoll') {
  // Four deaths every 8 s, at 0.3 s into the cycle: a shotgun at point blank, a body
  // on a 1 m box knocked down by a crowbar, a grenade from the left, and a fall.
  const box = { minX: -0.4, minY: 0, minZ: -1, maxX: 1.6, maxY: 1, maxZ: 1 };
  const world = buildCollisionWorld({
    statics: [box],
    bounds: { minX: -40, minY: 0, minZ: -40, maxX: 40, maxY: 30, maxZ: 40 },
  });
  const crate = new Mesh(
    disposer.track(new BoxGeometry(box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ)),
    disposer.track(new MeshStandardMaterial({ color: 0x8a7f72, roughness: 0.9 })),
  );
  crate.position.set(
    (box.minX + box.maxX) / 2,
    (box.minY + box.maxY) / 2,
    (box.minZ + box.maxZ) / 2,
  );
  arena.add(crate);
  disposer.add(() => arena.remove(crate));
  const avatars = new Avatars(arena, disposer, 8, world);
  const effects = new Effects(arena, disposer);
  const logins = new Map<number, { hair: number }>();
  ['ada', 'linus', 'grace', 'ken'].forEach((n, i) => logins.set(i, { hair: hairIndex(n) }));
  const bodies: { v: PlayerView; push: DeathPush }[] = [
    {
      v: view(0, -3.2, 0.5, { yaw: 0.4, weapon: 3 }),
      push: { dir: { x: 0.3, y: 0, z: -1 }, speed: 7, up: 2, kind: 'shot' },
    },
    {
      v: view(1, 0.6, 0, { y: 1, yaw: Math.PI / 2 }),
      push: { dir: { x: -0.2, y: 0, z: 1 }, speed: 1.5, up: 0.3, kind: 'shot' },
    },
    {
      v: view(2, -1.5, -2.5, { yaw: -0.8, weapon: 2 }),
      push: { dir: { x: 0.9, y: 0.2, z: 0.4 }, speed: 5, up: 3, kind: 'blast' },
    },
    { v: view(3, 3.4, 0.5, { yaw: 2.6 }), push: { ...NO_PUSH, kind: 'fall' } },
  ];
  label('shotgun', -3.2, 2.2, 0.5);
  label('on a box', 0.6, 3.1, 0);
  label('grenade', -1.5, 2.2, -2.5);
  label('fall', 3.4, 2.2, 0.5);
  let cycleSeen = -1;
  steps.push((t, dt) => {
    const cycle = Math.floor(t / 8);
    const ct = t - cycle * 8;
    const alive = ct < 0.3 || ct > 7.6;
    const views = bodies.map((b) => ({ ...b.v, alive }));
    if (cycle !== cycleSeen && ct >= 0.3) {
      cycleSeen = cycle;
      for (const b of bodies) avatars.die(b.v.id, b.push);
    }
    avatars.sync(views, logins, t * 1000);
    // In the game a respawn leaves the body as a corpse; here each cycle starts clean.
    if (alive) for (const r of [...avatars.ragdolls.corpses()]) avatars.ragdolls.remove(r.id);
    effects.blobs(views.filter((v) => v.alive).map((v) => ({ x: v.x, y: v.y, z: v.z })));
    effects.frame(dt);
  });
  camera.fov = 45;
  camera.updateProjectionMatrix();
  camera.position.set(0.5, 4.2, 8.5);
  camera.lookAt(0.3, 0.4, 0);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  if (overlay) {
    overlay.camera.aspect = camera.aspect;
    overlay.camera.updateProjectionMatrix();
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function draw() {
  renderer.autoClear = true;
  renderer.render(scene, camera);
  if (overlay) {
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(overlay.scene, overlay.camera);
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const p = new Vector3();
  for (const l of labels) {
    p.copy(l.at).project(camera);
    l.el.style.left = `${((p.x + 1) / 2) * w}px`;
    l.el.style.top = `${((1 - p.y) / 2) * h}px`;
  }
}

let t = 0;
const DT = 1 / 60;
if (at !== null) {
  // Deterministic: step the animation at 60 Hz to `at`, then hold.
  while (t < at) {
    for (const step of steps) step(t, DT);
    t += DT;
  }
}
let prev = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - prev) / 1000);
  prev = now;
  if (at === null && !disposer.isDisposed) {
    t += dt;
    for (const step of steps) step(t, dt);
  }
  draw();
  requestAnimationFrame(frame);
}

/** Draw calls and triangles of one frame, with and without the arena set. */
function stats() {
  const measure = () => {
    renderer.info.autoReset = false;
    renderer.info.reset();
    draw();
    const r = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    renderer.info.autoReset = true;
    return r;
  };
  arena.visible = false;
  const empty = measure();
  arena.visible = true;
  const full = measure();
  return {
    empty,
    full,
    added: { calls: full.calls - empty.calls, triangles: full.triangles - empty.triangles },
  };
}

const memory = () => ({ ...renderer.info.memory });

/** Disposes everything under test; geometries and textures should return to the gallery's own count. */
function dispose() {
  disposer.dispose();
  draw();
  return memory();
}

const ready = document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)));
(window as unknown as { __gallery: unknown }).__gallery = {
  ready,
  stats,
  dispose,
  memory,
  camera,
  renderer,
  scene,
};
requestAnimationFrame(frame);
