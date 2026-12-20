// Death: a red tint over the view and a centre card naming who fragged you,
// with the weapon icon. For the first `canRespawnIn` seconds (2 s) it reads
// "Respawning…" and clicks are ignored; then "Click to respawn" (Tap on
// touch; Space works too) and a bar drains towards the automatic respawn at
// `forcedIn` (5 s), when it asks for the respawn itself. Each death asks once.

import type { KillWeapon } from '@portfolio/arena-core';
import { shortLogin } from '../../../lib/arena/score';
import { iconEl, killIcon, type KillIconKind } from './icons';
import type { ArenaLabels } from './labels';
import { weaponName } from './killfeed';

export interface DeathInfo {
  by: string | null;
  weapon: KillWeapon;
  /** Seconds from now until a respawn may be requested. */
  canRespawnIn: number;
  /** Seconds from now until the respawn happens anyway. */
  forcedIn: number;
}

const ICON: Record<KillWeapon, KillIconKind> = {
  crowbar: 'crowbar',
  prop: 'crate',
  gauss: 'gauss',
  shotgun: 'shotgun',
  grenade: 'grenade',
  fall: 'fall',
  world: 'skull',
};

export class DeathCard {
  readonly el: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly icon: HTMLSpanElement;
  private readonly title: HTMLParagraphElement;
  private readonly prompt: HTMLButtonElement;
  private readonly bar: HTMLSpanElement;
  private readonly live: HTMLDivElement;
  private raf = 0;
  private readyAt = 0;
  private forceAt = 0;
  private asked = false;
  private active = false;

  constructor(
    private readonly labels: ArenaLabels,
    private readonly touch: () => boolean,
    private readonly onRespawn: () => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'arena-death';
    this.el.hidden = true;
    this.el.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.request();
    });

    this.card = document.createElement('div');
    this.card.className = 'arena-death__card arena-glass';
    this.icon = document.createElement('span');
    this.icon.className = 'arena-death__icon';
    this.title = document.createElement('p');
    this.title.className = 'arena-death__title';
    this.prompt = document.createElement('button');
    this.prompt.type = 'button';
    this.prompt.className = 'arena-death__prompt';
    this.prompt.addEventListener('click', () => this.request());
    const track = document.createElement('span');
    track.className = 'arena-death__track';
    this.bar = document.createElement('span');
    this.bar.className = 'arena-death__bar';
    track.append(this.bar);
    this.card.append(this.icon, this.title, this.prompt, track);

    this.live = document.createElement('div');
    this.live.className = 'arena-sr';
    this.live.setAttribute('aria-live', 'assertive');
    this.el.append(this.card, this.live);
  }

  get isActive() {
    return this.active;
  }

  show(d: DeathInfo | null) {
    cancelAnimationFrame(this.raf);
    if (!d) {
      this.active = false;
      this.el.hidden = true;
      this.el.classList.remove('is-ready');
      return;
    }
    this.active = true;
    this.asked = false;
    const now = performance.now();
    this.readyAt = now + Math.max(0, d.canRespawnIn) * 1000;
    this.forceAt = now + Math.max(d.canRespawnIn, d.forcedIn) * 1000;
    this.icon.replaceChildren(iconEl(killIcon(d.by === null ? 'skull' : ICON[d.weapon])));
    this.icon.title = weaponName(this.labels, d.weapon);
    this.title.replaceChildren();
    if (d.by === null) {
      this.title.textContent = this.labels.fragged_self;
      this.live.textContent = this.labels.fragged_self;
    } else {
      // Split the template round {login} so the login is a text node of its own.
      const [before, after = ''] = this.labels.fragged_by.split('{login}');
      const name = document.createElement('strong');
      name.className = 'arena-death__by';
      name.textContent = shortLogin(d.by);
      this.title.append(before, name, after);
      this.live.textContent = `${before}${shortLogin(d.by)}${after}`;
    }
    this.el.hidden = false;
    this.el.classList.remove('is-ready');
    this.tick();
  }

  private tick = () => {
    if (!this.active) return;
    const now = performance.now();
    const ready = now >= this.readyAt;
    this.el.classList.toggle('is-ready', ready);
    this.prompt.disabled = !ready;
    this.prompt.textContent = !ready
      ? this.labels.respawning
      : this.touch()
        ? this.labels.tap_respawn
        : this.labels.click_respawn;
    const span = this.forceAt - this.readyAt;
    const left = ready && span > 0 ? Math.max(0, (this.forceAt - now) / span) : 1;
    this.bar.style.transform = `scaleX(${left.toFixed(4)})`;
    if (now >= this.forceAt) {
      this.request();
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  /** A click, tap or Space: honoured once, and only after the minimum wait. */
  request(): boolean {
    if (!this.active || this.asked || performance.now() < this.readyAt) return false;
    this.asked = true;
    this.prompt.disabled = true;
    this.prompt.textContent = this.labels.respawning;
    cancelAnimationFrame(this.raf);
    this.onRespawn();
    return true;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
  }
}
