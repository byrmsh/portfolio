// Bottom left: health and armour as big amber numerals with their icons, a
// thin meter under each, the π emblem, "Low" below 25 health, and pickup
// messages floating above. Screen readers hear both numbers through a polite
// live region, at most once per 2 s, and at once on death.

import { emblemSvg } from './emblem';
import { batteryIcon, healthIcon, iconEl } from './icons';
import type { ArenaLabels } from './labels';

const LOW = 25;
const LIVE_EVERY_MS = 2000;
const PICKUP_MS = 1200;

interface Block {
  el: HTMLDivElement;
  num: HTMLSpanElement;
  meter: HTMLSpanElement;
}

export class Vitals {
  readonly el: HTMLDivElement;
  private readonly health: Block;
  private readonly armour: Block;
  private readonly live: HTMLDivElement;
  private readonly pickups: HTMLDivElement;
  private values = { health: -1, armour: -1 };
  private lastLive = 0;
  private liveTimer = 0;

  constructor(
    private readonly labels: ArenaLabels,
    private readonly onValues: (health: number, armour: number) => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'arena-vitals';

    const panel = document.createElement('div');
    panel.className = 'arena-vitals__panel arena-glass';
    const emblem = emblemSvg(26);
    emblem.classList.add('arena-vitals__emblem');
    this.health = this.block('health', healthIcon(30), labels.health);
    const low = document.createElement('span');
    low.className = 'arena-vital__low';
    low.textContent = labels.low;
    this.health.el.append(low);
    this.armour = this.block('armour', batteryIcon(30), labels.armour);
    const sep = document.createElement('span');
    sep.className = 'arena-vitals__sep';
    panel.append(emblem, this.health.el, sep, this.armour.el);

    this.pickups = document.createElement('div');
    this.pickups.className = 'arena-pickups';
    this.pickups.setAttribute('aria-hidden', 'true');

    this.live = document.createElement('div');
    this.live.className = 'arena-sr';
    this.live.setAttribute('aria-live', 'polite');

    this.el.append(this.pickups, panel, this.live);
  }

  private block(kind: 'health' | 'armour', icon: string, label: string): Block {
    const el = document.createElement('div');
    el.className = `arena-vital arena-vital--${kind}`;
    const iconWrap = document.createElement('span');
    iconWrap.className = 'arena-vital__icon';
    iconWrap.append(iconEl(icon));
    const body = document.createElement('span');
    body.className = 'arena-vital__body';
    const lab = document.createElement('span');
    lab.className = 'arena-label';
    lab.textContent = label;
    const num = document.createElement('span');
    num.className = 'arena-num';
    num.textContent = '0';
    const meter = document.createElement('span');
    meter.className = 'arena-vital__meter';
    meter.append(document.createElement('span'));
    body.append(lab, num, meter);
    el.append(iconWrap, body);
    el.setAttribute('aria-hidden', 'true');
    return { el, num, meter };
  }

  set(health: number, armour: number) {
    const h = Math.max(0, Math.round(health));
    const a = Math.max(0, Math.round(armour));
    if (h === this.values.health && a === this.values.armour) return;
    this.values = { health: h, armour: a };
    this.health.num.textContent = String(h);
    this.armour.num.textContent = String(a);
    (this.health.meter.firstChild as HTMLElement).style.transform =
      `scaleX(${Math.min(1, h / 100)})`;
    (this.armour.meter.firstChild as HTMLElement).style.transform =
      `scaleX(${Math.min(1, a / 100)})`;
    this.health.el.classList.toggle('is-low', h < LOW);
    this.armour.el.classList.toggle('is-empty', a === 0);
    // Past 100 only the power battery's charge: the meter stays full and turns its colour.
    this.armour.el.classList.toggle('is-over', a > 100);
    this.onValues(h, a);
    this.scheduleLive();
  }

  /** Speaks the current numbers now (on death). */
  announceNow() {
    window.clearTimeout(this.liveTimer);
    this.liveTimer = 0;
    this.writeLive();
  }

  private scheduleLive() {
    if (this.liveTimer) return;
    const wait = this.lastLive + LIVE_EVERY_MS - performance.now();
    if (wait <= 0) this.writeLive();
    else
      this.liveTimer = window.setTimeout(() => {
        this.liveTimer = 0;
        this.writeLive();
      }, wait);
  }

  private writeLive() {
    this.lastLive = performance.now();
    const { health, armour } = this.values;
    if (health < 0) return;
    const low = health < LOW ? `, ${this.labels.low}` : '';
    this.live.textContent = `${this.labels.health} ${health}${low}. ${this.labels.armour} ${armour}.`;
  }

  /** "+25 health" floating over the panel for 1.2 s. */
  pickup(text: string) {
    const line = document.createElement('div');
    line.className = 'arena-pickup';
    line.textContent = text;
    this.pickups.prepend(line);
    while (this.pickups.childElementCount > 3) this.pickups.lastElementChild?.remove();
    window.setTimeout(() => line.remove(), PICKUP_MS);
  }

  dispose() {
    window.clearTimeout(this.liveTimer);
  }
}
