// Bottom right: the weapon slots (1 crowbar, 2 gauss gun, 3 shotgun, 4 bombs;
// the active one lit) and the readout beside them. The crowbar and the shotgun use no
// ammo, so they read ∞; the gauss gun reads a charge ring, full when ready, that empties as a
// charge starts and fills to a full charge, with its uranium count inside, and its slot carries
// a thin bar of the reserve whichever weapon is out. Slot 4
// shows the selected bomb kind's icon, and its readout the kind and how many
// are left.

import { GAUSS, type BombAmmo, type BombKind, type WeaponSlot } from '@portfolio/arena-core';
import {
  crowbarIcon,
  flashIcon,
  gaussIcon,
  grenadeIcon,
  iconEl,
  shotgunIcon,
  smokeIcon,
} from './icons';
import { format, type ArenaLabels } from './labels';

const RING_R = 19;
const RING_C = 2 * Math.PI * RING_R;
const SVG_NS = 'http://www.w3.org/2000/svg';

export class Weapons {
  readonly el: HTMLDivElement;
  private readonly slots: Partial<Record<WeaponSlot, HTMLDivElement>>;
  private readonly bombIcons: SVGSVGElement[];
  private readonly bombText: HTMLSpanElement;
  private readonly bombCount: HTMLSpanElement;
  private readonly bombName: HTMLSpanElement;
  private bombKey = '';
  private readonly infinity: HTMLSpanElement;
  private readonly ring: HTMLDivElement;
  private readonly holdText: HTMLSpanElement;
  private readonly ringArc: SVGCircleElement;
  private readonly hold: HTMLSpanElement;
  private readonly kg: HTMLSpanElement;
  private readonly uranium: HTMLSpanElement;
  private readonly uraniumBar: HTMLSpanElement;
  private uraniumShown = -1;

  constructor(private readonly labels: ArenaLabels) {
    this.el = document.createElement('div');
    this.el.className = 'arena-weapons arena-glass';
    this.el.setAttribute('aria-hidden', 'true');

    const strip = document.createElement('div');
    strip.className = 'arena-weapons__strip';
    this.slots = {
      1: this.slot(1, crowbarIcon(52, 26), labels.weapon_crowbar),
      2: this.slot(2, gaussIcon(52, 26), labels.weapon_gauss),
      3: this.slot(3, shotgunIcon(52, 26), labels.weapon_shotgun),
      4: this.slot(4, grenadeIcon(26), labels.weapon_bombs),
    };
    // Slot 4 holds one icon per kind; only the selected one shows.
    const four = this.slots[4]!;
    four.querySelector('svg')?.remove();
    this.bombIcons = [grenadeIcon(26), smokeIcon(26), flashIcon(26)].map((m) => {
      const el = iconEl(m);
      four.append(el);
      return el;
    });
    for (const el of Object.values(this.slots)) strip.append(el);

    const readout = document.createElement('div');
    readout.className = 'arena-weapons__readout';
    this.infinity = document.createElement('span');
    this.infinity.className = 'arena-num arena-weapons__inf';
    this.infinity.textContent = '∞';

    this.ring = document.createElement('div');
    this.ring.className = 'arena-charge';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', '48');
    svg.setAttribute('height', '48');
    const track = document.createElementNS(SVG_NS, 'circle');
    const arc = document.createElementNS(SVG_NS, 'circle');
    for (const c of [track, arc]) {
      c.setAttribute('cx', '24');
      c.setAttribute('cy', '24');
      c.setAttribute('r', String(RING_R));
      c.setAttribute('fill', 'none');
    }
    track.setAttribute('class', 'arena-charge__track');
    arc.setAttribute('class', 'arena-charge__arc');
    arc.setAttribute('stroke-dasharray', RING_C.toFixed(2));
    arc.setAttribute('transform', 'rotate(-90 24 24)');
    svg.append(track, arc);
    this.ringArc = arc;
    const center = document.createElement('span');
    center.className = 'arena-charge__center';
    this.uranium = document.createElement('span');
    this.uranium.className = 'arena-num arena-charge__ammo';
    this.ring.append(svg, center, this.uranium);
    // A thin reserve bar along the foot of the gauss slot.
    const bar = document.createElement('span');
    bar.className = 'arena-slot__bar';
    this.uraniumBar = document.createElement('span');
    bar.append(this.uraniumBar);
    this.slots[2]!.append(bar);
    this.holdText = document.createElement('span');
    this.holdText.className = 'arena-charge__text';
    this.hold = document.createElement('span');
    this.hold.className = 'arena-charge__hold';
    this.hold.textContent = labels.hold;
    this.kg = document.createElement('span');
    this.kg.className = 'arena-charge__kg';
    this.holdText.append(this.hold, this.kg);

    this.bombText = document.createElement('span');
    this.bombText.className = 'arena-bombs';
    this.bombCount = document.createElement('span');
    this.bombCount.className = 'arena-num arena-bombs__count';
    this.bombName = document.createElement('span');
    this.bombName.className = 'arena-bombs__kind';
    this.bombText.append(this.bombCount, this.bombName);

    readout.append(this.infinity, this.ring, this.holdText, this.bombText);
    const sep = document.createElement('span');
    sep.className = 'arena-vitals__sep';
    this.el.append(strip, sep, readout);
  }

  private slot(n: WeaponSlot, icon: string, name: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'arena-slot';
    el.dataset.slot = String(n);
    el.title = name;
    const key = document.createElement('span');
    key.className = 'arena-slot__key';
    key.textContent = String(n);
    el.append(key, iconEl(icon));
    return el;
  }

  set(
    slot: WeaponSlot,
    o: {
      charge: number;
      uranium?: number;
      holdingKg: number | null;
      bomb?: { kind: BombKind; ammo: BombAmmo };
    },
  ) {
    for (const [n, el] of Object.entries(this.slots))
      el.classList.toggle('is-active', slot === Number(n));
    if (o.bomb) this.setBomb(o.bomb.kind, o.bomb.ammo);
    this.setUranium(o.uranium ?? GAUSS.ammoMax);
    this.el.dataset.weapon = String(slot);
    const charge = Math.min(1, Math.max(0, o.charge));
    this.ringArc.setAttribute('stroke-dashoffset', (RING_C * (1 - charge)).toFixed(2));
    this.ring.classList.toggle('is-ready', charge >= 1);
    const holding = o.holdingKg !== null;
    this.ring.classList.toggle('is-holding', holding);
    this.holdText.hidden = !holding || slot !== 2;
    this.kg.textContent = holding ? format(this.labels.kg, { n: Math.round(o.holdingKg!) }) : '';
  }

  private setUranium(n: number) {
    const v = Math.max(0, Math.min(GAUSS.ammoMax, Math.round(n)));
    if (v === this.uraniumShown) return;
    this.uraniumShown = v;
    this.uranium.textContent = String(v);
    this.uraniumBar.style.width = `${((100 * v) / GAUSS.ammoMax).toFixed(1)}%`;
    // Too little for a primary shot: the slot and the count dim.
    const low = v < GAUSS.primaryCost;
    this.slots[2]!.classList.toggle('is-empty', low);
    this.uranium.classList.toggle('is-empty', low);
  }

  private setBomb(kind: BombKind, ammo: BombAmmo) {
    const key = `${kind}:${ammo.join(',')}`;
    if (key === this.bombKey) return;
    this.bombKey = key;
    this.bombIcons.forEach((el, i) => el.classList.toggle('is-hidden', i !== kind));
    this.slots[4]!.classList.toggle('is-empty', ammo[0] + ammo[1] + ammo[2] === 0);
    this.bombText.classList.toggle('is-empty', ammo[kind] === 0);
    this.bombCount.textContent = String(ammo[kind]);
    const names = [this.labels.bomb_grenade, this.labels.bomb_smoke, this.labels.bomb_flash];
    this.bombName.textContent = names[kind];
    this.slots[4]!.title = `${this.labels.weapon_bombs}: ${names[kind]}`;
  }
}
