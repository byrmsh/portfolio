// The arena HUD (plan 3.11, lane L4): an affectionate homage to classic
// deathmatch HUDs in the site's own type. Health and armour bottom left,
// weapons and the grabber's charge ring bottom right, the kill feed top
// right, the scoreboard on held Tab (a 44 px toggle on touch), the death card
// and every non-play card in the centre.
//
// The root is the modal dialog and carries the test hooks data-arena-state,
// data-arena-health, data-arena-armour and data-arena-weapon. Everything a
// player or the server names (logins) is written with textContent.

import type { BombAmmo, BombKind, KillWeapon, WeaponSlot } from '@portfolio/arena-core';
import {
  Cards,
  cardFor,
  DEFAULT_SETTINGS,
  type ArenaUiState,
  type HudAction,
  type HudSettings,
} from './cards';
import { Crosshair, type CrosshairKind } from './crosshair';
import { DeathCard } from './death-card';
import { bubbleIcon, iconEl, leaveIcon, listIcon } from './icons';
import { KillFeed, type KillLine } from './killfeed';
import type { ArenaLabels } from './labels';
import { NameTags, type NameTag } from './name-tags';
import { Scoreboard, type ScoreRowIn } from './scoreboard';
import { Vitals } from './vitals';
import { Weapons } from './weapons';

export type { ArenaUiState, HudAction, HudSettings } from './cards';
export type { ArenaLabels } from './labels';
export type { KillLine } from './killfeed';
export type { NameTag } from './name-tags';
export { emblemCanvas, emblemSvg } from './emblem';

const ANNOUNCE_MS = 2600;
const QUICK_KEYS = ['quick_0', 'quick_1', 'quick_2', 'quick_3', 'quick_4'] as const;

export class ArenaHud {
  readonly root: HTMLDivElement;
  private state: ArenaUiState = 'loading';
  private readonly vitals: Vitals;
  private readonly weapons: Weapons;
  private readonly whiteout = document.createElement('div');
  private readonly smog = document.createElement('div');
  private readonly cross: Crosshair;
  private readonly feed: KillFeed;
  private readonly board: Scoreboard;
  private readonly death: DeathCard;
  private readonly cards: Cards;
  private readonly tags: NameTags;
  private readonly banner: HTMLDivElement;
  private readonly bannerLive: HTMLDivElement;
  private readonly leaveBtn: HTMLButtonElement;
  private readonly boardBtn: HTMLButtonElement;
  private readonly quickBtn: HTMLButtonElement;
  private readonly quickMenu: HTMLDivElement;
  private readonly abort = new AbortController();
  private bannerTimer = 0;
  private selfLogin: string | null = null;
  private boardWanted = false;
  private boardPinned = false;
  private tabHeld = false;

  constructor(
    private readonly labels: ArenaLabels,
    private readonly onAction: (a: HudAction) => void,
  ) {
    const root = document.createElement('div');
    root.className = 'arena-hud';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', labels.dialog);
    root.setAttribute('data-explorer-ui', '');
    root.setAttribute('data-no-gravity', '');
    root.tabIndex = -1;
    this.root = root;
    const coarse = window.matchMedia('(pointer: coarse)');
    root.dataset.arenaTouch = coarse.matches ? '1' : '0';
    coarse.addEventListener(
      'change',
      () => (root.dataset.arenaTouch = coarse.matches ? '1' : '0'),
      {
        signal: this.abort.signal,
      },
    );

    this.vitals = new Vitals(labels, (h, a) => {
      root.dataset.arenaHealth = String(h);
      root.dataset.arenaArmour = String(a);
    });
    this.weapons = new Weapons(labels);
    this.cross = new Crosshair();
    this.feed = new KillFeed(labels);
    this.board = new Scoreboard(labels);
    this.death = new DeathCard(
      labels,
      () => this.isTouch,
      () => this.onAction('respawn'),
    );
    this.cards = new Cards(labels, onAction, () => this.setState('paused', 'settings'));
    this.tags = new NameTags();

    this.leaveBtn = this.button('arena-leave arena-glass', leaveIcon(), labels.leave, () =>
      this.onAction('leave'),
    );

    const cluster = document.createElement('div');
    cluster.className = 'arena-topright';
    const touchRow = document.createElement('div');
    touchRow.className = 'arena-touchbar';
    this.boardBtn = this.button('arena-iconbtn arena-glass', listIcon(), labels.scoreboard, () => {
      this.boardPinned = !this.boardPinned;
      this.syncBoard();
    });
    this.boardBtn.setAttribute('aria-pressed', 'false');
    this.quickBtn = this.button('arena-iconbtn arena-glass', bubbleIcon(), labels.quick_4, () =>
      this.toggleQuick(),
    );
    this.quickBtn.setAttribute('aria-expanded', 'false');
    this.quickBtn.setAttribute('aria-label', QUICK_KEYS.map((k) => labels[k]).join(', '));
    this.quickMenu = document.createElement('div');
    this.quickMenu.className = 'arena-quick arena-glass';
    this.quickMenu.hidden = true;
    QUICK_KEYS.forEach((key, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'arena-quick__item';
      b.textContent = labels[key];
      b.addEventListener('click', () => {
        this.onAction({ quick: i });
        this.toggleQuick(false);
      });
      this.quickMenu.append(b);
    });
    touchRow.append(this.quickBtn, this.boardBtn);
    cluster.append(touchRow, this.quickMenu, this.feed.el);

    this.banner = document.createElement('div');
    this.banner.className = 'arena-banner';
    this.banner.setAttribute('aria-hidden', 'true');
    this.bannerLive = document.createElement('div');
    this.bannerLive.className = 'arena-sr';
    this.bannerLive.setAttribute('aria-live', 'polite');

    const tint = document.createElement('div');
    tint.className = 'arena-tint';
    tint.setAttribute('aria-hidden', 'true');
    this.smog.className = 'arena-smog';
    this.smog.setAttribute('aria-hidden', 'true');
    this.whiteout.className = 'arena-whiteout';
    this.whiteout.setAttribute('aria-hidden', 'true');

    root.append(
      this.smog,
      this.whiteout,
      tint,
      this.tags.el,
      this.cross.el,
      this.banner,
      this.vitals.el,
      this.weapons.el,
      cluster,
      this.leaveBtn,
      this.death.el,
      this.board.el,
      this.cards.el,
      this.bannerLive,
    );

    const signal = this.abort.signal;
    window.addEventListener('keydown', (e) => this.onKey(e, true), { capture: true, signal });
    window.addEventListener('keyup', (e) => this.onKey(e, false), { capture: true, signal });
    window.addEventListener(
      'blur',
      () => {
        this.tabHeld = false;
        this.syncBoard();
      },
      { signal },
    );
    root.addEventListener('keydown', (e) => this.trapFocus(e), { signal });

    this.setVitals(100, 0);
    this.setWeapon(1, { charge: 1, holdingKg: null });
    this.setState('loading');
    document.body.append(root);
  }

  private get isTouch() {
    return this.root.dataset.arenaTouch === '1';
  }

  private button(cls: string, icon: string, label: string, onClick: () => void) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.append(iconEl(icon));
    const span = document.createElement('span');
    span.className = 'arena-sr';
    span.textContent = label;
    b.append(span);
    b.addEventListener('click', onClick);
    return b;
  }

  private get inGame() {
    return this.state === 'playing' || this.state === 'dead';
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (e.key === 'Tab' && this.inGame) {
      e.preventDefault();
      if (this.tabHeld !== down) {
        this.tabHeld = down;
        this.syncBoard();
      }
      return;
    }
    if (down && this.state === 'dead' && (e.code === 'Space' || e.key === ' ') && !e.repeat) {
      if (this.death.request()) e.preventDefault();
    }
  }

  private trapFocus(e: KeyboardEvent) {
    if (e.key !== 'Tab' || this.inGame) return;
    const items = Array.from(
      this.root.querySelectorAll<HTMLElement>('button:not([disabled]), input, [tabindex="0"]'),
    ).filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  private toggleQuick(open = this.quickMenu.hidden) {
    this.quickMenu.hidden = !open;
    this.quickBtn.setAttribute('aria-expanded', String(open));
  }

  private syncBoard() {
    const open = this.inGame && (this.boardWanted || this.tabHeld || this.boardPinned);
    this.board.setOpen(open);
    this.boardBtn.setAttribute('aria-pressed', String(this.boardPinned));
    this.root.classList.toggle('is-board', open);
  }

  /** The settings the pause menu shows; call before opening it. */
  setSettings(s: HudSettings) {
    this.cards.setSettings(s);
  }

  /** The card detail showing (see cardFor), such as `settings` while paused. */
  get detail(): string | undefined {
    return this.root.dataset.arenaDetail;
  }

  setState(s: ArenaUiState, detail?: string) {
    const was = this.state;
    this.state = s;
    this.root.dataset.arenaState = s;
    if (detail) this.root.dataset.arenaDetail = detail;
    else delete this.root.dataset.arenaDetail;
    this.root.inert = s === 'exiting';
    if (s !== 'dead' && this.death.isActive) this.death.show(null);
    if (s === 'dead' && was !== 'dead') this.vitals.announceNow();
    if (!this.inGame) this.toggleQuick(false);
    this.syncBoard();
    const focus = this.cards.show(cardFor(s, detail, this.labels, this.isTouch));
    if (focus) focus.focus({ preventScroll: true });
    else if (!this.root.contains(document.activeElement)) this.root.focus({ preventScroll: true });
  }

  setVitals(health: number, armour: number) {
    this.vitals.set(health, armour);
  }

  setWeapon(
    slot: WeaponSlot,
    o: {
      charge: number;
      uranium?: number;
      holdingKg: number | null;
      bomb?: { kind: BombKind; ammo: BombAmmo };
    },
  ) {
    this.weapons.set(slot, o);
    this.root.dataset.arenaWeapon = String(slot);
  }

  /** The flash's whiteout and the smoke the camera stands in, each 0 to 1 opacity. */
  screen(flash: number, smoke: number) {
    const f = flash.toFixed(3);
    const s = smoke.toFixed(3);
    if (this.whiteout.style.opacity !== f) this.whiteout.style.opacity = f;
    if (this.smog.style.opacity !== s) this.smog.style.opacity = s;
  }

  crosshair(kind: CrosshairKind, t?: number) {
    this.cross.set(kind, t);
  }

  hitMarker() {
    this.cross.hitMarker();
  }

  damageFrom(relYaw: number) {
    this.cross.damageFrom(relYaw);
    this.root.classList.remove('is-hurt');
    void this.root.offsetWidth;
    this.root.classList.add('is-hurt');
  }

  pickup(text: string) {
    this.vitals.pickup(text);
    this.bannerLive.textContent = text;
  }

  killFeed(line: KillLine) {
    this.feed.kill(line, this.selfLogin);
  }

  scoreboard(rows: readonly ScoreRowIn[], open: boolean) {
    this.selfLogin = rows.find((r) => r.me)?.login ?? this.selfLogin;
    this.board.rows(rows);
    this.boardWanted = open;
    this.syncBoard();
  }

  deathCard(
    d: { by: string | null; weapon: KillWeapon; canRespawnIn: number; forcedIn: number } | null,
  ) {
    this.death.show(d);
  }

  quick(login: string, text: string) {
    this.feed.quick(login, text);
  }

  nameTags(tags: readonly NameTag[]) {
    this.tags.set(tags);
  }

  /** A short line across the top centre, also spoken politely. */
  announce(text: string) {
    this.banner.textContent = text;
    this.banner.classList.add('is-on');
    this.bannerLive.textContent = text;
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.banner.classList.remove('is-on'), ANNOUNCE_MS);
  }

  dispose() {
    this.abort.abort();
    window.clearTimeout(this.bannerTimer);
    this.vitals.dispose();
    this.cross.dispose();
    this.feed.dispose();
    this.death.dispose();
    this.root.remove();
  }
}

export { DEFAULT_SETTINGS };
