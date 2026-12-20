// Touch controls: the left half of the screen is a move stick that appears
// where the thumb lands, the right half drags the view, and four round
// buttons on the right press jump, crouch, fire and the grabber's alt fire.
// Several touches work at once; each pointer keeps the role it started with.

import { Buttons } from '@portfolio/arena-core';
import './touch.css';

/** Stick travel for full speed (px). */
const STICK_PX = 56;
/** Touch drags turn this much slower than mouse counts. */
const TOUCH_LOOK = 0.9;

export interface TouchState {
  forward: number;
  side: number;
  buttons: number;
}

export class TouchControls {
  readonly el: HTMLDivElement;
  readonly state: TouchState = { forward: 0, side: 0, buttons: 0 };
  private stick: { id: number; x: number; y: number } | null = null;
  private look: { id: number; x: number; y: number } | null = null;
  private readonly knob: HTMLDivElement;

  constructor(
    private readonly onLook: (dx: number, dy: number) => void,
    signal: AbortSignal,
  ) {
    const el = (this.el = document.createElement('div'));
    el.className = 'arena-touch';
    el.setAttribute('data-explorer-ui', '');
    el.setAttribute('data-no-gravity', '');
    el.hidden = true;
    this.knob = document.createElement('div');
    this.knob.className = 'arena-touch__stick';
    this.knob.hidden = true;
    el.append(this.knob);
    const pad = document.createElement('div');
    pad.className = 'arena-touch__pad';
    for (const [name, bit] of [
      ['jump', Buttons.Jump],
      ['crouch', Buttons.Crouch],
      ['fire', Buttons.Fire],
      ['alt', Buttons.Alt],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `arena-touch__btn arena-touch__btn--${name}`;
      b.dataset.arenaTouchButton = name;
      b.setAttribute('aria-label', name);
      const press = (on: boolean) => (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.state.buttons = on ? this.state.buttons | bit : this.state.buttons & ~bit;
      };
      b.addEventListener('pointerdown', press(true), { signal });
      b.addEventListener('pointerup', press(false), { signal });
      b.addEventListener('pointercancel', press(false), { signal });
      b.addEventListener('pointerleave', press(false), { signal });
      pad.append(b);
    }
    el.append(pad);
    el.addEventListener('pointerdown', (e) => this.down(e), { signal });
    el.addEventListener('pointermove', (e) => this.move(e), { signal });
    el.addEventListener('pointerup', (e) => this.up(e), { signal });
    el.addEventListener('pointercancel', (e) => this.up(e), { signal });
    document.body.append(el);
  }

  private down(e: PointerEvent) {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    this.el.setPointerCapture?.(e.pointerId);
    if (e.clientX < window.innerWidth / 2 && !this.stick) {
      this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.knob.hidden = false;
      this.knob.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    } else if (!this.look) {
      this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  }

  private move(e: PointerEvent) {
    if (this.stick?.id === e.pointerId) {
      const dx = Math.max(-1, Math.min(1, (e.clientX - this.stick.x) / STICK_PX));
      const dy = Math.max(-1, Math.min(1, (e.clientY - this.stick.y) / STICK_PX));
      this.state.side = dx;
      this.state.forward = -dy;
    } else if (this.look?.id === e.pointerId) {
      this.onLook((e.clientX - this.look.x) * TOUCH_LOOK, (e.clientY - this.look.y) * TOUCH_LOOK);
      this.look.x = e.clientX;
      this.look.y = e.clientY;
    }
  }

  private up(e: PointerEvent) {
    if (this.stick?.id === e.pointerId) {
      this.stick = null;
      this.state.forward = this.state.side = 0;
      this.knob.hidden = true;
    }
    if (this.look?.id === e.pointerId) this.look = null;
  }

  dispose() {
    this.el.remove();
  }
}
