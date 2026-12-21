// One visit to the arena: the page shell and the town (shared with the
// street), the socket, prediction of the local player, remote players drawn
// INTERP_DELAY_MS behind, and the HUD's states (plan sections 2.2 and 5, L1
// slice 3). Exit is idempotent and shared by Leave, browser back, page hide
// and a lost WebGL context; Escape only pauses and resumes (pause.ts).

import {
  buildCollisionWorld,
  BOMBS,
  Close,
  flashOpacity,
  flashStrength,
  nextKind,
  selectSlot,
  mapHash,
  Buttons,
  CROWBAR,
  FALL,
  GAUSS,
  MATCH,
  MOVE,
  eyeHeight,
  traceGauss,
  viewDir,
  parseArenaMap,
  propBounds,
  PROTOCOL_MINOR,
  restQuat,
  SHOTGUN,
  SHOTGUN_IDLE,
  shotgunInput,
  DEPLOY_IDLE,
  deployInput,
  TICK_HZ,
  traceShotgun,
  type Aabb,
  type ArenaMap,
  type BombAmmo,
  type BombKind,
  type BombView,
  type DeployState,
  type CollisionWorld,
  type PlayerState,
  type PlayerView,
  type PropView,
  type KillWeapon,
  type PickupKind,
  type ShotgunFire,
  type ShotgunState,
  type SnapshotMsg,
  type Vec3,
  type WeaponSlot,
} from '@portfolio/arena-core';
import townJson from '@portfolio/arena-core/map/town.json';
import { Matrix4, Quaternion, Scene, Vector3 } from 'three';
import { Disposer } from '../explorer/scene/disposer';
import { mountArenaStyles } from './styles';
import { detectQuality } from '../explorer/scene/quality';
import { Telemetry } from './telemetry';
import { PageShell } from '../explorer/scene/shell';
import { Stage } from '../explorer/scene/stage';
import { ThemeFade } from '../explorer/scene/theme-fade';
import { installDebug, debugEnabled } from './debug';
import { FpsController } from './fps-controller';
import { format } from './hud/labels';
import { ArenaHud, type ArenaLabels, type ArenaUiState, type HudAction, type NameTag } from './hud';
import { Net, OFFLINE, shouldRetry } from './net';
import { PauseGate } from './pause';
import { Predictor, remoteHulls } from './predict';
import { loadSettings, saveSettings, type ArenaSettings } from './settings';
import { fetchMe, startSignIn } from './signin';
import { fetchStatus, type ArenaStatus } from './status';
import { SnapshotBuffer } from './interp';
import { Sfx, type SfxName } from './audio';
import { Avatars } from './avatars';
import { Beams } from './beams';
import { deathCamera } from './death-cam';
import { BombsView } from './bombs-view';
import { Explosions } from './explosions';
import { Effects } from './effects';
import { boxNormal, muzzleWorld, type PelletFx, SHOT_PUNCH_DEG, ShotFx } from './shot-fx';
import { PickupsView } from './pickups-view';
import { PropsView } from './props-view';
import { deathPush } from './ragdoll';
import { buildArenaTown, type ArenaTown } from './town';
import { Viewmodel, viewmodelCamera } from './viewmodel';

export interface ArenaContext {
  figure: HTMLElement | null;
  labels: ArenaLabels;
  openedAt: number;
}

const TICK_MS = 1000 / TICK_HZ;
const PICKUP_SOUND: Record<PickupKind, SfxName> = {
  health: 'pickupHealth',
  armour: 'pickupArmour',
  power: 'pickupPower',
};
/** The wheel and Q step through the slots that hold a weapon. */
const NEXT_WEAPON: Record<WeaponSlot, WeaponSlot> = { 1: 2, 2: 3, 3: 4, 4: 1 };
const MAX_CATCHUP = 3;
/** Name tags show for players this close (m). */
const TAG_RANGE = 30;
/** Name tags sit this far (m) above the head centre: the head top plus 0.35 m. */
const TAG_ABOVE_HEAD = 0.55;
/** Inside this range (m) name tags are hidden. */
const TAG_MIN = 2;

type Phase = 'loading' | 'open' | 'exiting' | 'closed';

function wsUrl(): string {
  const fromPage = document.querySelector<HTMLElement>('[data-arena-ws]')?.dataset.arenaWs;
  if (fromPage) return fromPage;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/arena/ws`;
}

export class ArenaSession {
  private phase: Phase = 'loading';
  private ui: ArenaUiState = 'loading';
  private readonly disposer = new Disposer();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly touch = window.matchMedia('(pointer: coarse)').matches;
  private readonly scrollTop = window.scrollY;
  private readonly shell: PageShell;
  private readonly map: ArenaMap = parseArenaMap(townJson);
  private readonly hash = mapHash(this.map);
  private readonly world: CollisionWorld = buildCollisionWorld(this.map);
  /** Every prop's box at the newest snapshot, which prediction collides with. */
  private readonly propAabbs: Aabb[] = this.map.props.map((p) =>
    propBounds(p.kind, p.x, p.y, p.z, restQuat(p.yaw)),
  );
  /** What prediction collides with besides the statics: propAabbs and the other living players at the newest snapshot. */
  private solids: Aabb[] = this.propAabbs;
  private readonly propIndex = new Map(this.map.props.map((p, i) => [p.id, i]));
  private weaponHud = '';
  private settings: ArenaSettings = loadSettings();
  private covered = false;
  private stage!: Stage;
  private town!: ArenaTown;
  private hud!: ArenaHud;
  private ctrl!: FpsController;
  private predictor!: Predictor;
  private avatars!: Avatars;
  private propsView!: PropsView;
  private pickupsView!: PickupsView;
  private effects!: Effects;
  private shotFx!: ShotFx;
  private beams!: Beams;
  private viewmodel!: Viewmodel;
  /** Made on the first play click, the gesture an AudioContext needs. */
  private sfx: Sfx | null = null;
  private lastSpawnTick = -1;
  /** Local crowbar readiness (performance.now ms): swings play at once and the server corrects. */
  private swingReadyAt = 0;
  private lastSwingAt = 0;
  private respawnAskedAt = 0;
  private protectedShown: boolean | null = null;
  private death: { by: string | null; weapon: KillWeapon } | null = null;
  private readonly buffer = new SnapshotBuffer();
  private readonly sampled = {
    players: [] as PlayerView[],
    props: [] as PropView[],
    bombs: [] as BombView[],
  };
  /** The sampled players plus ourselves, whose body Avatars draws once we die. */
  private readonly drawViews: PlayerView[] = [];
  private readonly selfView = {} as PlayerView;
  private readonly bodyAt: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly camM = new Matrix4();
  private readonly camQ = new Quaternion();
  private readonly camUp = new Vector3(0, 1, 0);
  private readonly camAt = new Vector3();
  private bombsView!: BombsView;
  private explosions!: Explosions;
  /** The bomb kind slot 4 throws; pressing 4 again cycles it. */
  private bombKind: BombKind = 0;
  /** Bombs carried, from the newest snapshot. */
  private ammo: BombAmmo = BOMBS.ammo;
  /** Local bomb hand, for the view model and the pin sound: the pin is out, and the next throw may come at (ms). */
  private pinOut = false;
  private throwReadyAt = 0;
  private prevButtons = 0;
  /** The last flash that reached us: its strength and when (performance.now ms). */
  private flash = { strength: 0, at: 0 };
  private net: Net | null = null;
  private status: ArenaStatus | null = null;
  private you = -1;
  private seq = 0;
  private weapon: WeaponSlot = 1;
  /** The weapon held before the current one, for Q (HL's lastinv). */
  private lastWeapon: WeaponSlot = 2;
  /** Our own shotgun's pump cycle, stepped on every sent input as the server steps it: shots play at once. */
  private shotgun: ShotgunState = SHOTGUN_IDLE;
  /** Our own weapon draw, stepped on every sent input as the server steps it: no attack starts within DEPLOY.lockout of a switch. */
  private deploy: DeployState = DEPLOY_IDLE;
  /** Pump sounds due (performance.now ms): ours have no player, others are heard where they stand. */
  private pumps: { at: number; player: number | null }[] = [];
  private readonly roster = new Map<number, { login: string; gid: number; hair: number }>();
  private latest: SnapshotMsg | null = null;
  private reconciled = -1;
  private alive = true;
  private diedAt = 0;
  /** The long jump's upward view kick in degrees, decaying as HL's PM_DropPunchAngle does. */
  private punchDeg = 0;
  private acc = 0;
  private lastNow = 0;
  /** The render tick remote players were last sampled at, for the debug hook. */
  private lastRenderTick = 0;
  private failingSince: number | null = null;
  private connectingDetail: string | undefined;
  private retryTimer = 0;
  private connectAbort: AbortController | null = null;
  private wantPlay = false;
  private readonly pause = new PauseGate();
  private readonly heads = new Map<number, { x: number; y: number; z: number }>();
  private readonly v = new Vector3();
  private debug: { frame(now: number): void; remove(): void } | null = null;
  private telemetry: Telemetry | null = null;

  constructor(
    private readonly ctx: ArenaContext,
    private readonly resume: boolean,
  ) {
    this.shell = new PageShell({
      disposer: this.disposer,
      figure: ctx.figure,
      reducedMotion: this.reducedMotion,
      historyState: { arena: 1 },
      onPopState: () => {
        this.shell.dropHistory();
        void this.exit();
      },
    });
  }

  get isLoading(): boolean {
    return this.phase === 'loading';
  }

  private get leaving(): boolean {
    return this.phase === 'exiting' || this.phase === 'closed';
  }

  private setUi(s: ArenaUiState, detail?: string) {
    this.ui = s;
    this.hud.setState(s, detail);
  }

  /** Resolves once the arena shows over the page; rejects Error('no-webgl' | 'aborted') leaving the page untouched. */
  async open(): Promise<void> {
    const { signal } = this.disposer;
    window.addEventListener('pagehide', () => this.close(), { signal });
    // Registered before anything else in the arena, in the capture phase on
    // window, so it runs first and no other Escape handler on the page sees it.
    window.addEventListener('keydown', (e) => this.onEscape(e), { signal, capture: true });
    await document.fonts.ready;
    if (this.phase !== 'loading') throw new Error('aborted');
    this.status = await fetchStatus(signal).catch(() => null);
    if (this.phase !== 'loading') throw new Error('aborted');

    mountArenaStyles(this.disposer);
    const quality = detectQuality();
    this.stage = new Stage(this.disposer, quality);
    this.hud = new ArenaHud(this.ctx.labels, (a) => this.onAction(a));
    this.disposer.add(() => this.hud.dispose());
    this.hud.setSettings(this.settings);
    this.setUi('loading');
    const townDisposer = new Disposer();
    this.disposer.add(() => townDisposer.dispose());
    this.town = buildArenaTown(this.stage, this.map, townDisposer, quality);
    const scene = this.stage.scene;
    this.avatars = new Avatars(scene, townDisposer, MATCH.maxPlayers, this.world, this.propAabbs);
    this.propsView = new PropsView({
      scene,
      disposer: townDisposer,
      handles: this.town.env.props,
      map: this.map,
    });
    this.pickupsView = new PickupsView(scene, townDisposer, this.map, this.reducedMotion);
    this.effects = new Effects(scene, townDisposer);
    this.shotFx = new ShotFx(scene, townDisposer);
    this.beams = new Beams(scene, townDisposer);
    this.bombsView = new BombsView(scene, townDisposer);
    this.explosions = new Explosions(scene, townDisposer);
    // The view model draws over the town after a depth clear, with its own near camera.
    const overlay = new Scene();
    const vmCamera = viewmodelCamera(this.stage.camera.aspect);
    this.viewmodel = new Viewmodel(overlay, this.disposer);
    this.viewmodel.root.visible = false;
    this.viewmodel.theme(document.documentElement.dataset.theme === 'dark' ? 1 : 0);
    this.stage.overlay = { scene: overlay, camera: vmCamera };
    this.stage.onResize = () => {
      vmCamera.aspect = this.stage.camera.aspect;
      vmCamera.updateProjectionMatrix();
    };
    this.disposer.add(() => {
      this.stage.overlay = null;
      this.stage.onResize = null;
    });
    new ThemeFade({
      stage: this.stage,
      town: () => this.town,
      reducedMotion: this.reducedMotion,
      onChange: (dark) => this.viewmodel.theme(dark ? 1 : 0),
      signal,
    });
    this.predictor = new Predictor(this.world);
    this.ctrl = new FpsController({
      stage: this.stage,
      settings: this.settings,
      touch: this.touch,
      reducedMotion: this.reducedMotion,
      signal,
      onPause: () => this.onUnlock(),
      onWeapon: (slot) => {
        const next = selectSlot(
          { weapon: this.weapon, kind: this.bombKind },
          slot === 0 ? NEXT_WEAPON[this.weapon] : slot === -1 ? this.lastWeapon : slot,
          this.ammo,
        );
        if (next.weapon !== this.weapon) this.lastWeapon = this.weapon;
        // A kind change mid-pin waits for the throw: the server keeps the pinned kind.
        if (!this.pinOut) this.bombKind = next.kind;
        this.weapon = next.weapon;
        this.viewmodel.setWeapon(this.weapon);
        this.weaponHudUpdate();
      },
    });
    const spawn = this.map.spawns[0];
    this.ctrl.setView({ yaw: spawn.yaw, pitch: 0 });
    this.stage.onContextLost = () => void this.exit();
    this.stage.addTicker((dt, now) => this.frame(dt, now));
    this.disposer.add(() => window.clearTimeout(this.retryTimer));
    this.disposer.add(() => this.connectAbort?.abort());
    this.disposer.add(() => this.net?.close());
    this.telemetry = new Telemetry({
      renderer: this.stage.renderer,
      canvas: this.stage.canvas,
      camera: this.stage.camera,
      touch: this.touch,
      quality: `dpr${quality.dpr}/sm${quality.shadowMapSize}`,
      signal,
      predict: () => this.predictor.stats,
      interp: () => this.buffer.stats,
      look: () => this.ctrl.lookDrops,
      moves: () => this.ctrl.lookFilter.moves(),
      lockChanges: () => this.ctrl.lookFilter.lockChanges,
      viewResets: () => this.ctrl.viewResets,
      clickTurn: () => {
        const t = this.ctrl.clickTurnMax;
        this.ctrl.clickTurnMax = 0;
        return t;
      },
      unadjusted: () => this.ctrl.unadjusted,
      lockPromise: () => this.ctrl.lockPromise,
      sensitivity: () => this.settings.sensitivity,
      net: () => this.net?.arrivalStats() ?? null,
      players: () => this.sampled.players,
    });
    this.disposer.add(() => this.telemetry?.stop());
    if (debugEnabled()) {
      this.debug = installDebug({
        state: () => this.ui,
        self: () => this.latest?.self ?? null,
        players: () => this.sampled.players,
        props: () => this.sampled.props,
        input: (i, ms) => this.ctrl.inject(i, ms),
        renderer: () => {
          const info = this.stage.renderer.info;
          return {
            calls: info.render.calls,
            triangles: info.render.triangles,
            geometries: info.memory.geometries,
            textures: info.memory.textures,
          };
        },
        predictor: () => this.predictor.stats,
        audio: () => this.sfx?.timing ?? null,
        net: () => ({
          open: this.net?.isOpen ?? false,
          you: this.you,
          tick: this.latest?.tick ?? -1,
          spawnTick: this.lastSpawnTick,
          yaw: this.ctrl.view.yaw,
          frameAt: this.lastNow,
          renderTick: this.lastRenderTick,
          newestTick: this.buffer.newestTick,
          samples: { ...this.buffer.stats },
        }),
      });
      this.disposer.add(() => this.debug?.remove());
    }

    // The first frame is drawn (its shaders compiled first) before anything shows.
    this.ctrl.frame(
      0,
      {
        ...this.predictorStart(),
        onGround: true,
        ducked: false,
        duckTicks: 0,
        crouchTicks: 0,
        jumpHeld: false,
        vx: 0,
        vy: 0,
        vz: 0,
      },
      { punch: 0, kick: 0, deadT: null },
    );
    await this.stage.prepare();
    if (this.phase !== 'loading') throw new Error('aborted');
    this.stage.renderNow();

    this.phase = 'open';
    await this.shell.cover();
    this.covered = true;
    if (this.leaving) return;
    await this.shell.reveal(this.stage.canvas);
    if (this.leaving) return;
    void this.begin();
  }

  private predictorStart() {
    const s = this.map.spawns[0];
    return { x: s.x, y: 0, z: s.z };
  }

  /** Version check, sign-in check, then the socket. */
  private async begin() {
    const st = this.status;
    if (
      st &&
      st.online &&
      (st.minor > PROTOCOL_MINOR || (st.minor === PROTOCOL_MINOR && st.mapHash !== this.hash))
    )
      return this.setUi('error', String(Close.Mismatch));
    let me;
    try {
      me = await fetchMe(this.disposer.signal);
    } catch {
      if (!this.leaving) this.setUi('error', 'offline');
      return;
    }
    if (this.leaving) return;
    if (!me) return this.setUi('signin');
    this.wantPlay = false;
    void this.connect();
  }

  private async connect() {
    if (this.leaving) return;
    window.clearTimeout(this.retryTimer);
    this.setUi('connecting', this.connectingDetail);
    this.connectAbort?.abort();
    const abort = (this.connectAbort = new AbortController());
    this.latest = null;
    this.reconciled = -1;
    try {
      this.net = await Net.open(
        {
          url: wsUrl(),
          mapHash: this.hash,
          touch: this.touch,
          signal: abort.signal,
          onClose: (code, reason, clean) => this.telemetry?.wsClose(code, reason, clean),
        },
        {
          welcome: (m) => {
            this.buffer.reset();
            this.you = m.you;
            this.buffer.self = m.you;
          },
          snapshot: (m) => this.onSnapshot(m),
          presence: (m) => {
            if (m.joined)
              this.roster.set(m.id, {
                login: m.login ?? '',
                gid: m.githubId ?? 0,
                hair: m.hair ?? 0,
              });
            else this.roster.delete(m.id);
          },
          scoreboard: (m) => {
            const mine = m.rows.find((r) => r.id === this.you);
            if (mine) this.telemetry?.rtt(mine.ping);
            this.hud.scoreboard(
              m.rows.map((r) => {
                const who = this.roster.get(r.id);
                return {
                  login: who?.login ?? '',
                  avatar:
                    who && who.gid > 0
                      ? `https://avatars.githubusercontent.com/u/${who.gid}?s=48`
                      : '',
                  frags: r.frags,
                  deaths: r.deaths,
                  ping: r.ping,
                  me: r.id === this.you,
                };
              }),
              false,
            );
          },
          notice: () => {
            this.connectingDetail = 'restarting';
            this.hud.announce(this.ctx.labels.restarting);
          },
          closed: (code) => void this.onClosed(code),
        },
      );
    } catch (e) {
      if (abort.signal.aborted || this.leaving) return;
      await this.onClosed((e as { code?: number }).code ?? OFFLINE);
    }
  }

  private onSnapshot(m: SnapshotMsg) {
    this.buffer.push(m);
    // Props missing from a delta snapshot are asleep where they were.
    for (const p of m.props) {
      const i = this.propIndex.get(p.id);
      if (i !== undefined)
        this.propAabbs[i] = propBounds(this.map.props[i].kind, p.x, p.y, p.z, p.q);
    }
    this.solids = [...this.propAabbs, ...remoteHulls(m.players, this.you)];
    const first = this.latest === null;
    this.latest = m;
    this.onEvents(m);
    if (!first) return;
    this.failingSince = null;
    this.connectingDetail = undefined;
    this.predictor.reset(m.self.state);
    this.alive = m.self.alive;
    this.seq = 0;
    this.acc = 0;
    if (this.ctrl.locked || (this.touch && this.wantPlay))
      this.setUi(this.alive ? 'playing' : 'dead');
    else this.setUi('paused', this.resume && !this.wantPlay ? 'enter' : 'start');
  }

  private async onClosed(code: number) {
    this.net = null;
    if (this.leaving) return;
    this.ctrl.unlock();
    if (code === Close.NoSession) {
      // /api/arena/me answers 401 and clears the arena_in hint, so the footer padlock comes back.
      void fetchMe(this.disposer.signal).catch(() => null);
      return this.setUi('signin');
    }
    if (code === Close.Mismatch) {
      // Page newer than the server (a rollout in progress) retries; page older reloads.
      const st = await fetchStatus(this.disposer.signal).catch(() => null);
      if (this.leaving) return;
      if (!st || st.minor >= PROTOCOL_MINOR) return this.setUi('error', String(Close.Mismatch));
      this.connectingDetail = 'updating';
    }
    if (code === Close.Restart) this.connectingDetail = 'restarting';
    const now = performance.now();
    this.failingSince ??= now;
    const delay = shouldRetry(code, now - this.failingSince);
    if (delay !== null) {
      this.setUi('connecting', this.connectingDetail);
      this.retryTimer = window.setTimeout(() => void this.connect(), delay);
      return;
    }
    this.setUi('error', code === OFFLINE || code === 1006 ? 'offline' : String(code));
  }

  private onAction(a: HudAction) {
    if (typeof a === 'object') {
      if ('quick' in a) this.net?.quick(a.quick);
      else if ('settings' in a) {
        this.settings = { ...this.settings, ...a.settings };
        this.ctrl.settings = this.settings;
        this.hud.setSettings(this.settings);
        this.sfx?.volume(this.settings.volume, this.settings.muted);
        saveSettings(this.settings);
      }
      return;
    }
    switch (a) {
      case 'leave':
        return void this.exit();
      case 'resume':
        return void this.play();
      case 'retry':
        this.failingSince = null;
        this.connectingDetail = undefined;
        return void (this.net ? this.play() : this.connect());
      case 'signin':
        return startSignIn();
      case 'reload':
        return location.reload();
      case 'respawn':
        return this.net?.respawn();
    }
  }

  /** The play click: pointer lock (the click is the gesture it needs), then play. */
  private async play() {
    this.wantPlay = true;
    if (!this.sfx) {
      // Created inside the click; the 40 to 80 ms bake runs after it.
      const sfx = (this.sfx = Sfx.create(this.disposer.signal));
      sfx.volume(this.settings.volume, this.settings.muted);
      void sfx.ready().catch(() => undefined);
    }
    if (!this.net) return;
    const ok = await this.ctrl.lock();
    if (this.leaving) return;
    if (ok) this.setUi(this.alive ? 'playing' : 'dead');
    // Refused: an Escape is no user gesture, and Chrome waits about a second
    // after an Escape unlock. The click-to-play card asks for the click.
    else if (this.ui === 'paused') this.setUi('paused', 'start');
  }

  private onUnlock() {
    this.pause.noteUnlock(performance.now());
    this.ctrl.unlock();
    if (this.ui === 'playing' || this.ui === 'dead') this.setUi('paused');
  }

  private onEscape(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (this.phase !== 'open') return;
    switch (this.pause.escape(this.ui, this.hud.detail, performance.now())) {
      case 'pause':
        // Touch, or a lock that never engaged.
        this.ctrl.unlock();
        return this.setUi('paused');
      case 'resume':
        return void this.play();
      case 'menu':
        return this.setUi('paused');
    }
  }

  // -- The loop --------------------------------------------------------------

  private tickOnce(now: number) {
    const net = this.net;
    if (!net?.isOpen || !this.latest) return;
    const s = this.ctrl.sample(this.weapon);
    this.seq = (this.seq + 1) & 0xffff;
    const rt = Math.max(0, net.renderTick(now));
    const viewTick = Math.floor(rt);
    net.send({
      type: 'input',
      seq: this.seq,
      viewTick,
      viewFrac: Math.min(255, Math.floor((rt - viewTick) * 256)),
      buttons: s.buttons,
      yaw: s.yaw,
      pitch: s.pitch,
      forward: s.forward,
      side: s.side,
      weapon: this.weapon,
      bomb: this.bombKind,
    });
    // The weapons act on the buttons the draw leaves them, as on the server; the server gets the raw ones.
    let buttons = s.buttons;
    if (this.alive) {
      const dep = deployInput(this.deploy, s.buttons, this.weapon);
      this.deploy = dep.next;
      buttons = dep.buttons;
    }
    this.bombHand(buttons, s.buttons, now);
    const gun = { buttons, weapon: this.weapon, yaw: s.yaw, pitch: s.pitch };
    const shot = this.alive ? this.predictor.apply(this.seq, s.cmd, this.solids, gun) : null;
    if (shot?.fire) this.gaussShot(shot.fire.charged, shot.fire.damage, s.yaw, s.pitch);
    if (this.alive) {
      const pump = shotgunInput(this.shotgun, buttons, this.weapon);
      this.shotgun = pump.next;
      if (pump.fire) this.shotgunShot(pump.fire, this.seq & 0xff, s.yaw, s.pitch, now);
    }
    // HL plays the landing step from its predicted movement; the server's event would come a round trip late.
    if (this.alive && this.predictor.landingSpeed > FALL.landSound) this.sfx?.play('land');
    if (this.alive && this.predictor.longJumped) {
      if (!this.reducedMotion) this.punchDeg = MOVE.longJumpPunchDeg;
      this.sfx?.play('longJump');
    }
    this.weaponHudUpdate();
    if (buttons & Buttons.Fire && !(buttons & Buttons.Paused)) this.fire(now);
  }

  /** Our own bomb hand, ahead of the server for the view model and the sounds: the pin on a Fire press, the throw on its release, a lob on an Alt press. */
  private bombHand(buttons: number, raw: number, now: number) {
    // A press counts against the raw buttons, as the server's prevButtons does.
    const prev = this.prevButtons;
    this.prevButtons = raw;
    const live = this.alive && this.weapon === 4 && !(buttons & Buttons.Paused);
    if (!live) {
      this.pinOut = false;
      return;
    }
    const fire = (buttons & Buttons.Fire) !== 0;
    const has = this.ammo[this.bombKind] > 0;
    if (this.pinOut) {
      if (!fire) {
        this.pinOut = false;
        this.throwReadyAt = now + BOMBS.refire * TICK_MS;
        this.viewmodel.toss(false);
        this.sfx?.bombThrow();
      }
      return;
    }
    if (!has || now < this.throwReadyAt) return;
    if (buttons & Buttons.Alt && !(prev & Buttons.Alt)) {
      this.throwReadyAt = now + BOMBS.refire * TICK_MS;
      this.viewmodel.toss(true);
      this.sfx?.bombThrow();
    } else if (fire) {
      this.pinOut = true;
      this.sfx?.bombPin();
    }
  }

  /** A predicted gauss shot of our own: the kick, and the beam traced from the eye through the world and props. */
  private gaussShot(charged: boolean, damage: number, yaw: number, pitch: number) {
    this.viewmodel.shot(charged);
    this.gaussSound(charged ? 'charged' : 'fire');
    const s = this.predictor.current;
    if (!s) return;
    const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
    this.drawBeam(eye, yaw, pitch, damage, charged, true);
  }

  /** Traces a beam on the client (players left out: it passes through them) and draws it. `own` starts the drawn beam at the gun, below and right of the eye. */
  private drawBeam(
    eye: Vec3,
    yaw: number,
    pitch: number,
    damage: number,
    charged: boolean,
    own: boolean,
  ) {
    const dir = viewDir(yaw, pitch);
    const props = this.map.props.map((p, i) => ({ id: p.id, box: this.propAabbs[i] }));
    const t = traceGauss({
      world: this.world,
      props,
      players: [],
      shooter: null,
      origin: eye,
      dir,
      damage,
      charged,
    });
    const first = t.segments[0];
    if (first) {
      // The gun's muzzle: 0.3 m ahead, 0.12 m right and 0.1 m down in the view.
      const rx = -Math.cos(yaw);
      const rz = Math.sin(yaw);
      const side = own ? 0.12 : 0;
      const drop = own ? 0.1 : 0.25;
      first.from = {
        x: eye.x + dir.x * 0.3 - rx * side,
        y: eye.y + dir.y * 0.3 - drop,
        z: eye.z + dir.z * 0.3 - rz * side,
      };
    }
    this.beams.add(t.segments, charged);
    // Bodies in the beam's path are shoved along it.
    for (const s of t.segments) this.avatars.beam(s.from, s.to, 2 + s.damage * 0.05);
    for (const m of t.marks) this.effects.sparks(m.at, 'metal');
  }

  /** A predicted shotgun blast of our own: the kick, the sound, the pump to come, and the pellets traced from the eye. */
  private shotgunShot(fire: ShotgunFire, seed: number, yaw: number, pitch: number, now: number) {
    const double = fire === 'double';
    this.viewmodel.shotgunShot(double);
    // HL's V_PunchAxis: the view snaps up and drops back as the long jump's kick does.
    if (!this.reducedMotion)
      this.punchDeg = Math.max(
        this.punchDeg,
        double ? SHOT_PUNCH_DEG.double : SHOT_PUNCH_DEG.single,
      );
    this.sfx?.shotgunFire(undefined, double);
    this.pumps.push({
      at: now + (double ? SHOTGUN.doublePumpAfter : SHOTGUN.pumpAfter) * TICK_MS,
      player: null,
    });
    const s = this.predictor.current;
    if (!s) return;
    const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
    this.drawPellets(this.you, eye, yaw, pitch, fire, seed, true);
  }

  /**
   * Redraws a shot's pellets from its seed on the client, against the other players at the
   * newest snapshot, the props and the world: a muzzle flash at the gun, and impact sparks where
   * pellets strike the world (dust) or a prop (metal). Pellets that strike a player show as the
   * hit event's flash instead.
   */
  private drawPellets(
    shooter: number,
    eye: Vec3,
    yaw: number,
    pitch: number,
    fire: ShotgunFire,
    seed: number,
    own: boolean,
  ) {
    const players = remoteHulls(
      (this.latest?.players ?? []).filter((p) => p.id !== shooter),
      this.you,
    ).map((box, i) => ({ id: i, box }));
    const props = this.map.props.map((p, i) => ({ id: p.id, box: this.propAabbs[i] }));
    const t = traceShotgun({ eye, yaw, pitch, fire, seed, players, props, world: this.world });
    const muzzle = muzzleWorld(eye, yaw, pitch, own);
    // Our own flash is in the view model; another player's is a flash and a few sparks at their gun.
    if (!own) {
      this.shotFx.flash(muzzle, fire === 'double');
      this.effects.sparks(muzzle, 'metal', 4);
    }
    const fx: PelletFx[] = t.pellets.map((p) => {
      if (!p.hit) return { end: p.end, hit: null };
      const box =
        p.hit.kind === 'world'
          ? this.world.statics[p.hit.id]
          : p.hit.kind === 'prop'
            ? this.propAabbs[this.map.props.findIndex((q) => q.id === p.hit!.id)]
            : undefined;
      return { end: p.end, hit: { kind: p.hit.kind, normal: box ? boxNormal(box, p.end) : null } };
    });
    this.shotFx.pellets(muzzle, fx);
    for (const p of t.pellets) {
      if (!p.hit || p.hit.kind === 'player') continue;
      this.effects.sparks(p.end, p.hit.kind === 'world' ? 'dust' : 'metal', 3);
    }
  }

  /** Pump sounds whose time has come. */
  private playPumps(now: number) {
    if (this.pumps.length === 0) return;
    const due = this.pumps.filter((p) => p.at <= now);
    if (due.length === 0) return;
    this.pumps = this.pumps.filter((p) => p.at > now);
    for (const p of due) {
      if (p.player === null) {
        this.sfx?.shotgunPump();
        continue;
      }
      const who = this.sampled.players.find((q) => q.id === p.player);
      this.sfx?.shotgunPump(who);
      if (who?.alive) this.remoteShell(who);
    }
  }

  /** Another player's spent shell, out of the right side of their gun. */
  private remoteShell(p: PlayerView) {
    const yaw = p.yaw;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    this.shotFx.shell(
      {
        x: p.x + rx * 0.15 + fx * 0.4,
        y: p.y + 1.3 - 0.45 * p.duck,
        z: p.z + rz * 0.15 + fz * 0.4,
      },
      { x: rx * 1.6 + fx * 0.3, y: 1.8, z: rz * 1.6 + fz * 0.3 },
    );
  }

  /** Fire held for a tick: a predicted crowbar swing, or a respawn request while dead. */
  private fire(now: number) {
    if (!this.alive) {
      const since = now - this.diedAt;
      if (since >= MATCH.respawnMin * TICK_MS && now - this.respawnAskedAt > 500) {
        this.respawnAskedAt = now;
        this.net?.respawn();
      }
      return;
    }
    if (this.weapon !== 1 || now < this.swingReadyAt) return;
    this.lastSwingAt = now;
    this.swingReadyAt = now + CROWBAR.hitCooldown * TICK_MS;
    this.viewmodel.swing();
    this.hud.crosshair('swing');
    this.sfx?.play('swing');
  }

  private frame(dt: number, now: number): boolean {
    if (this.phase === 'closed') return false;
    this.debug?.frame(now);
    const elapsed = this.lastNow ? Math.min(250, now - this.lastNow) : 0;
    this.lastNow = now;
    if (this.latest && this.net) {
      // 30 Hz input and prediction, at most MAX_CATCHUP ticks per frame; leftover time is dropped.
      this.acc += elapsed;
      let n = 0;
      while (this.acc >= TICK_MS && n < MAX_CATCHUP) {
        this.tickOnce(now);
        this.acc -= TICK_MS;
        n++;
      }
      if (this.acc >= TICK_MS) this.acc = 0;
      this.reconcile(now);
      this.lastRenderTick = this.net.renderTick(now);
      this.buffer.sample(this.lastRenderTick, this.sampled);
      this.pickupsView.sync(this.latest.pickups, now / 1000);
    }
    const state = this.predictor.current
      ? this.predictor.render(Math.min(1, this.acc / TICK_MS))
      : {
          ...this.predictorStart(),
          vx: 0,
          vy: 0,
          vz: 0,
          onGround: true,
          ducked: false,
          duckTicks: 0,
          crouchTicks: 0,
          jumpHeld: false,
        };
    if (this.latest && this.net)
      this.avatars.sync(this.withSelf(state), this.roster, now, this.you);
    this.punchDeg = Math.max(0, this.punchDeg - (10 + this.punchDeg * 0.5) * dt);
    this.ctrl.frame(dt, state, {
      punch: (this.punchDeg * Math.PI) / 180,
      kick: 0,
      deadT: this.alive ? null : (now - this.diedAt) / 1000,
    });
    if (!this.alive) this.watchOwnBody(now);
    if (this.latest && this.net) this.propsView.sync(this.sampled.props, null);
    const playing = this.ui === 'playing' && this.alive;
    this.telemetry?.frame(
      now,
      this.ctrl.view.yaw,
      this.ctrl.view.pitch,
      playing || this.ui === 'dead',
      playing && this.ctrl.locked,
    );
    this.viewmodel.root.visible = playing;
    this.viewmodel.frame(
      dt,
      Math.hypot(state.vx, state.vz),
      this.settings.bob && !this.reducedMotion,
    );
    this.playPumps(now);
    this.effects.frame(dt);
    this.shotFx.frame(dt, this.stage.camera, this.world);
    this.beams.frame(dt);
    this.explosions.frame(dt);
    if (this.latest && this.net) this.bombsView.sync(this.sampled.bombs, now);
    const flash = this.alive ? flashOpacity(this.flash.strength, (now - this.flash.at) / 1000) : 0;
    this.hud.screen(flash, this.bombsView.smokeAt(this.stage.camera.position));
    this.town.env.update(dt, this.stage.camera);
    if (this.sfx) {
      const cam = this.stage.camera.position;
      this.sfx.listener(cam, this.ctrl.view.yaw, this.ctrl.view.pitch);
    }
    this.tags();
    return true;
  }

  /** The sampled players and ourselves at the predicted state, for Avatars (which hides us while alive). */
  private withSelf(state: PlayerState): PlayerView[] {
    const v = this.selfView;
    v.id = this.you;
    v.x = state.x;
    v.y = state.y;
    v.z = state.z;
    v.yaw = this.ctrl.view.yaw;
    v.pitch = this.ctrl.view.pitch;
    v.duck = state.ducked ? 1 : Math.min(1, state.duckTicks / MOVE.duckTicks);
    v.alive = this.alive;
    v.protected = false;
    v.onGround = state.onGround;
    v.weapon = this.weapon;
    v.charging = false;
    const out = this.drawViews;
    out.length = 0;
    for (const p of this.sampled.players) if (p.id !== this.you) out.push(p);
    if (this.you >= 0) out.push(v);
    return out;
  }

  /** Dead: the camera leaves the eye and watches our own ragdoll (death-cam.ts). */
  private watchOwnBody(now: number) {
    const body = this.avatars.bodyCentre(this.you, this.bodyAt);
    if (!body) return;
    const cam = this.stage.camera;
    const c = deathCamera(
      cam.position,
      body,
      this.ctrl.view.yaw,
      this.ctrl.view.pitch,
      (now - this.diedAt) / 1000,
      this.world,
    );
    cam.position.set(c.pos.x, c.pos.y, c.pos.z);
    // A camera looks down its -Z axis, which Matrix4.lookAt(eye, target) gives.
    this.camM.lookAt(cam.position, this.camAt.set(c.look.x, c.look.y, c.look.z), this.camUp);
    this.camQ.setFromRotationMatrix(this.camM);
    cam.quaternion.slerp(this.camQ, c.k);
  }

  private reconcile(now: number) {
    const m = this.latest!;
    if (m.tick === this.reconciled) return;
    this.reconciled = m.tick;
    const self = m.self;
    if (self.alive) this.predictor.reconcile(self, m.ackSeq, this.solids);
    else this.predictor.reset(self.state);
    if (self.alive !== this.alive) {
      this.alive = self.alive;
      // The server starts every life with the shotgun ready and no weapon draw pending.
      this.shotgun = SHOTGUN_IDLE;
      this.deploy = DEPLOY_IDLE;
      this.pumps = this.pumps.filter((p) => p.player !== null);
      if (!self.alive) {
        this.diedAt = now;
        this.hud.deathCard({
          by: this.death?.by ?? null,
          weapon: this.death?.weapon ?? 'world',
          canRespawnIn: MATCH.respawnMin / TICK_HZ,
          forcedIn: MATCH.respawnForce / TICK_HZ,
        });
      } else this.hud.deathCard(null);
      if (this.ui === 'playing' || this.ui === 'dead') this.setUi(self.alive ? 'playing' : 'dead');
    }
    this.hud.setVitals(self.health, self.armour);
    this.ammo = self.bombs.ammo;
    // The last of a kind thrown: on to a kind that is left.
    if (this.ammo[this.bombKind] === 0 && !this.pinOut && self.bombs.hold === 0)
      this.bombKind = nextKind(this.bombKind, this.ammo);
    if (!self.alive) this.pinOut = false;
    if (self.protected !== this.protectedShown) {
      this.protectedShown = self.protected;
      this.hud.crosshair(self.protected ? 'protected' : 'idle');
    }
    this.weaponHudUpdate();
  }

  /** The gauss gun's charge ring and the view model's spin: the predicted charge as a share of a full one. */
  private weaponHudUpdate() {
    const g = this.alive ? this.predictor.gauss : null;
    const charging = this.weapon === 2 && g !== null && g.phase !== 0;
    const share = charging ? Math.min(1, g.charge / GAUSS.chargeFull) : 0;
    this.viewmodel.charge(share);
    this.viewmodel.bomb(this.bombKind, this.ammo[this.bombKind] > 0, this.pinOut);
    this.gaussSpin(charging ? g.charge : null);
    const charge = charging ? share : 1;
    const key = `${this.weapon}:${charge.toFixed(2)}:${this.bombKind}:${this.ammo.join(',')}`;
    if (key === this.weaponHud) return;
    this.weaponHud = key;
    this.hud.setWeapon(this.weapon, {
      charge,
      holdingKg: null,
      bomb: { kind: this.bombKind, ammo: this.ammo },
    });
  }

  /**
   * A gauss one-shot, heard at `at` (none for our own gun).
   * 'fire' is a primary shot, 'charged' a charged one, 'overcharge' the shock at 10 s.
   */
  private gaussSound(kind: 'fire' | 'charged' | 'overcharge', at?: Vec3) {
    if (kind === 'overcharge') this.sfx?.gaussOvercharge(at);
    else this.sfx?.gaussFire(at, kind === 'charged');
  }

  /**
   * Called every tick with our own gun's charge in inputs (null when not charging). The
   * spin-up loop's pitch follows it: 1.10 through the spin-up, a step to 1.50 at
   * GAUSS.chargeMin (15), then linear to 2.50 at GAUSS.chargeFull (45).
   */
  private gaussSpin(charge: number | null) {
    if (!this.sfx) return;
    if (charge === null) return this.sfx.gaussChargeStop();
    this.sfx.gaussChargeStart();
    this.sfx.gaussChargeSet(charge / GAUSS.chargeFull);
  }

  private propAt(id: number): { x: number; y: number; z: number } | undefined {
    return this.sampled.props.find((p) => p.id === id);
  }

  /** Game events this slice acts on; the combat slice adds the rest. */
  private onEvents(m: SnapshotMsg) {
    const sfx = this.sfx;
    const me = this.you;
    for (const e of m.events) {
      switch (e.kind) {
        case 'spawn': {
          const mine = e.player === me;
          // The server's spawn yaw: the join snapshot and the next one both carry it.
          if (mine && e.tick > this.lastSpawnTick) {
            this.lastSpawnTick = e.tick;
            this.ctrl.setView({ yaw: e.yaw, pitch: 0 });
            this.death = null;
          }
          sfx?.play('spawn', mine ? undefined : this.posOf(e.player));
          break;
        }
        case 'swing': {
          if (e.player === me) {
            // The server's cooldown wins: a miss waits longer than the predicted hit cooldown.
            if (e.result === 'miss')
              this.swingReadyAt = this.lastSwingAt + CROWBAR.missCooldown * TICK_MS;
          } else {
            this.avatars.swing(e.player);
            sfx?.play('swing', this.posOf(e.player));
          }
          if (e.result === 'world' || e.result === 'prop') {
            const at = this.swingEnd(e.player);
            if (at) {
              this.effects.sparks(at, e.result === 'world' ? 'dust' : 'metal');
              sfx?.play(e.result === 'world' ? 'thudWorld' : 'clangMetal', at);
            }
          }
          break;
        }
        case 'hit': {
          if (e.victim !== me) this.avatars.flash(e.victim);
          if (e.attacker === me && e.victim !== me) {
            this.hud.hitMarker();
            sfx?.play('hitFlesh', this.posOf(e.victim));
          }
          if (e.victim === me) {
            if (e.attacker !== me) this.hud.damageFrom(e.fromYaw - this.ctrl.view.yaw);
            sfx?.play(e.amount >= 20 ? 'painHeavy' : 'pain');
          }
          break;
        }
        case 'kill': {
          const login = (id: number | null) =>
            id === null ? null : (this.roster.get(id)?.login ?? '?');
          const victim = login(e.victim) ?? '?';
          const killer = e.suicide ? null : login(e.killer);
          this.hud.killFeed({
            killer,
            victim,
            weapon: e.weapon,
            mine: e.killer === me || e.victim === me,
          });
          if (e.victim === me) {
            this.death = { by: killer, weapon: e.weapon };
            sfx?.play('flatline');
            // Our own body falls as a ragdoll too, which the death camera watches.
            const at = m.self.state;
            this.avatars.die(me, deathPush(m.events, me, { x: at.x, y: at.y, z: at.z }));
          } else {
            const at = this.posOf(e.victim);
            this.avatars.die(e.victim, at ? deathPush(m.events, e.victim, at) : undefined);
            if (e.killer === me) sfx?.play('killConfirm');
          }
          break;
        }
        case 'pickup': {
          const item = this.map.pickups[e.pickup];
          if (!item) break;
          const sound = PICKUP_SOUND[item.kind];
          sfx?.play(sound, e.player === me ? undefined : item);
          if (e.player === me)
            this.hud.pickup(
              format(
                item.kind === 'health'
                  ? this.ctx.labels.pickup_health
                  : this.ctx.labels.pickup_armour,
                {
                  n: e.amount,
                },
              ),
            );
          break;
        }
        case 'land':
          // Our own landing thuds when predicted (see apply).
          if (e.player !== me && e.damage > 0) sfx?.play('land', this.posOf(e.player));
          break;
        case 'beam':
          // Our own beams are drawn when predicted.
          if (e.player === me) break;
          this.avatars.swing(e.player);
          this.drawBeam({ x: e.x, y: e.y, z: e.z }, e.yaw, e.pitch, e.damage, e.charged, false);
          this.gaussSound(e.charged ? 'charged' : 'fire', this.posOf(e.player));
          break;
        case 'shotgun': {
          // Our own blasts are drawn when predicted.
          if (e.player === me) break;
          this.avatars.swing(e.player);
          const fire: ShotgunFire = e.double ? 'double' : 'single';
          this.drawPellets(
            e.player,
            { x: e.x, y: e.y, z: e.z },
            e.yaw,
            e.pitch,
            fire,
            e.seed,
            false,
          );
          sfx?.shotgunFire(this.posOf(e.player), e.double);
          this.pumps.push({
            at:
              performance.now() +
              (e.double ? SHOTGUN.doublePumpAfter : SHOTGUN.pumpAfter) * TICK_MS,
            player: e.player,
          });
          break;
        }
        case 'overcharge':
          this.gaussSound('overcharge', e.player === me ? undefined : this.posOf(e.player));
          break;
        case 'impact': {
          // Flesh is heard through the hit event (the victim's pain, the thrower's marker).
          if (e.surface === 'flesh') break;
          const at = this.propAt(e.prop);
          const gain = Math.min(1, Math.max(0.3, e.speed / 12));
          sfx?.play(e.surface === 'metal' ? 'clangMetal' : 'thudWorld', at, { gain });
          break;
        }
        case 'throw':
          // Our own throw played when predicted.
          if (e.player === me) break;
          this.avatars.swing(e.player);
          sfx?.bombThrow(this.posOf(e.player));
          break;
        case 'bounce': {
          const at = this.bombsView.at(e.id);
          if (at) sfx?.bombBounce(at, e.speed);
          break;
        }
        case 'detonate':
          this.detonate(e.bomb, { x: e.x, y: e.y, z: e.z });
          break;
        case 'quick': {
          const who = this.roster.get(e.player)?.login;
          const key = `quick_${e.index}` as 'quick_0';
          const text = this.ctx.labels[key];
          if (who && typeof text === 'string') this.hud.quick(who, text);
          break;
        }
      }
    }
  }

  /** A bomb popping at `at`: its sound and blast for everyone; a flash also whites out our screen by how squarely we saw it. */
  private detonate(bomb: 'grenade' | 'smoke' | 'flash', at: Vec3) {
    const sfx = this.sfx;
    if (bomb === 'grenade') {
      this.explosions.blast(at, 'frag');
      this.avatars.blast(at, BOMBS.grenade.radius * 0.6, 14);
      sfx?.grenadeExplode(at);
      return;
    }
    if (bomb === 'smoke') {
      sfx?.smokeHiss(at);
      return;
    }
    this.explosions.blast(at, 'flash');
    sfx?.flashBang(at);
    const s = this.predictor.current;
    if (!this.alive || !s) return;
    const eye = { x: s.x, y: s.y + eyeHeight(s), z: s.z };
    const strength = flashStrength(
      this.world,
      this.propAabbs,
      eye,
      viewDir(this.ctrl.view.yaw, this.ctrl.view.pitch),
      at,
    );
    if (strength <= 0) return;
    const now = performance.now();
    // A weaker flash on top of a stronger one still fading does not cut it short.
    const left = flashOpacity(this.flash.strength, (now - this.flash.at) / 1000);
    if (strength * 1.5 >= left) this.flash = { strength, at: now };
    if (strength > 0.25) sfx?.flashRing(strength);
  }

  /** Where a swing by `id` ends: the eye plus the crowbar's reach along the view. */
  private swingEnd(id: number): { x: number; y: number; z: number } | null {
    if (id === this.you) {
      const c = this.stage.camera.position;
      const d = viewDir(this.ctrl.view.yaw, this.ctrl.view.pitch);
      return {
        x: c.x + d.x * CROWBAR.reach,
        y: c.y + d.y * CROWBAR.reach,
        z: c.z + d.z * CROWBAR.reach,
      };
    }
    const p = this.sampled.players.find((q) => q.id === id);
    if (!p) return null;
    const d = viewDir(p.yaw, p.pitch);
    const eye = p.y + 1.6;
    return {
      x: p.x + d.x * CROWBAR.reach,
      y: eye + d.y * CROWBAR.reach,
      z: p.z + d.z * CROWBAR.reach,
    };
  }

  private posOf(id: number): { x: number; y: number; z: number } | undefined {
    return this.sampled.players.find((p) => p.id === id);
  }

  private tags() {
    this.avatars.heads(this.heads);
    const cam = this.stage.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const out: NameTag[] = [];
    for (const [id, p] of this.heads) {
      const who = this.roster.get(id);
      if (!who) continue;
      // Above the head top rather than on the head centre; dropped up close, where the face says who it is.
      this.v.set(p.x, p.y + TAG_ABOVE_HEAD, p.z);
      const d = this.v.distanceTo(cam.position);
      const near = d < TAG_RANGE && d > TAG_MIN;
      this.v.project(cam);
      const visible =
        near &&
        this.v.z < 1 &&
        Math.abs(this.v.x) < 1 &&
        Math.abs(this.v.y) < 1 &&
        !this.bombsView.hides(cam.position, p);
      out.push({
        id,
        login: who.login,
        x: ((this.v.x + 1) / 2) * w,
        y: ((1 - this.v.y) / 2) * h,
        visible,
      });
    }
    this.hud.nameTags(out);
  }

  // -- Leaving ---------------------------------------------------------------

  /** Fades back to the page and frees everything; safe to call any number of times. */
  async exit(): Promise<void> {
    if (this.leaving) return;
    if (this.phase === 'loading') return this.close();
    this.phase = 'exiting';
    window.clearTimeout(this.retryTimer);
    this.net?.close();
    this.ctrl?.unlock();
    if (this.covered && this.stage) {
      this.hud.setState('exiting');
      await this.shell.fadeOut(this.stage.canvas, this.scrollTop);
    }
    this.close();
  }

  /** Frees everything at once (page hide, or a session that never showed). */
  close(): void {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    this.net?.close();
    this.ctrl?.unlock();
    this.disposer.dispose();
    this.shell.release();
    this.onClosedHook?.();
  }

  onClosedHook: (() => void) | null = null;
}
