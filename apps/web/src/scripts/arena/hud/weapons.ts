// Bottom right: the two weapon slots (1 crowbar, 2 grabber; the active one
// lit) and the readout beside them. The crowbar has no ammo, so it reads ∞;
// the grabber reads a charge ring that empties on a punt and refills over the
// cooldown, and "HOLD" with the prop's mass while carrying one.

import type { WeaponSlot } from '@portfolio/arena-core';
import { crowbarIcon, grabberIcon, iconEl } from './icons';
import { format, type ArenaLabels } from './labels';

const RING_R = 19;
const RING_C = 2 * Math.PI * RING_R;
const SVG_NS = 'http://www.w3.org/2000/svg';

export class Weapons {
  readonly el: HTMLDivElement;
  private readonly slots: Record<WeaponSlot, HTMLDivElement>;
  private readonly infinity: HTMLSpanElement;
  private readonly ring: HTMLDivElement;
  private readonly holdText: HTMLSpanElement;
  private readonly ringArc: SVGCircleElement;
  private readonly hold: HTMLSpanElement;
  private readonly kg: HTMLSpanElement;

  constructor(private readonly labels: ArenaLabels) {
    this.el = document.createElement('div');
    this.el.className = 'arena-weapons arena-glass';
    this.el.setAttribute('aria-hidden', 'true');

    const strip = document.createElement('div');
    strip.className = 'arena-weapons__strip';
    this.slots = {
      1: this.slot(1, crowbarIcon(52, 26), labels.weapon_crowbar),
      2: this.slot(2, grabberIcon(52, 26), labels.weapon_grabber),
    };
    strip.append(this.slots[1], this.slots[2]);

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
    this.ring.append(svg, center);
    this.holdText = document.createElement('span');
    this.holdText.className = 'arena-charge__text';
    this.hold = document.createElement('span');
    this.hold.className = 'arena-charge__hold';
    this.hold.textContent = labels.hold;
    this.kg = document.createElement('span');
    this.kg.className = 'arena-charge__kg';
    this.holdText.append(this.hold, this.kg);

    readout.append(this.infinity, this.ring, this.holdText);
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

  set(slot: WeaponSlot, o: { charge: number; holdingKg: number | null }) {
    this.slots[1].classList.toggle('is-active', slot === 1);
    this.slots[2].classList.toggle('is-active', slot === 2);
    this.el.dataset.weapon = String(slot);
    const charge = Math.min(1, Math.max(0, o.charge));
    this.ringArc.setAttribute('stroke-dashoffset', (RING_C * (1 - charge)).toFixed(2));
    this.ring.classList.toggle('is-ready', charge >= 1);
    const holding = o.holdingKg !== null;
    this.ring.classList.toggle('is-holding', holding);
    this.holdText.hidden = !holding || slot !== 2;
    this.kg.textContent = holding ? format(this.labels.kg, { n: Math.round(o.holdingKg!) }) : '';
  }
}
