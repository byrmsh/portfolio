// The 3D view's overlay, essentials only (plan R3.5): the exit button, a
// compass, the minimap (mounted by the session) and a live region that tells
// screen readers where the visitor arrived. It is the modal
// dialog root (focus is moved in and trapped) and carries the test hooks
// data-explorer-state and data-explorer-node. While the street is loading or
// being left it is inert: invisible, unclickable and hidden from assistive tech.
//
// Extension point (slice 1): `slots.panel` is an empty bottom-right container
// for the guess-game panel. Mount into it; the HUD lays it out and removes
// it with everything else on exit.

import './hud.css';
import { format, type ExplorerLabels } from '../labels';

export type HudState = 'loading' | 'entering' | 'active' | 'exiting';

const ARROW_LEFT =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M19 12H5m7-7-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const COMPASS =
  '<svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">' +
  '<circle cx="24" cy="24" r="22" class="explorer-compass__dial"/>' +
  '<g class="explorer-compass__ticks">' +
  Array.from(
    { length: 12 },
    (_, i) => `<path d="M24 4.5v${i % 3 === 0 ? 3.5 : 2}" transform="rotate(${i * 30} 24 24)"/>`,
  ).join('') +
  '</g>' +
  '<g class="explorer-compass__needle"><path d="M24 9 29 24h-10z" class="explorer-compass__north"/><path d="M24 39 19 24h10z" class="explorer-compass__south"/><circle cx="24" cy="24" r="2.2" class="explorer-compass__hub"/></g>' +
  '<text x="24" y="16.5" class="explorer-compass__n">N</text>' +
  '</svg>';

export class Hud {
  readonly root: HTMLDivElement;
  readonly slots: { panel: HTMLDivElement };
  private readonly needle: SVGGElement;
  private readonly live: HTMLDivElement;
  private readonly exitButton: HTMLButtonElement;
  private readonly compassButton: HTMLButtonElement;
  /** Names the page a link sign under the pointer leads to, next to the pointer. */
  private readonly linkTip: HTMLDivElement;
  /** Says which page is loading while the town is rebuilt for it. */
  private readonly status: HTMLDivElement;

  constructor(
    private readonly labels: ExplorerLabels,
    handlers: { onExit: () => void; onCompass: () => void },
  ) {
    const root = document.createElement('div');
    root.className = 'explorer-hud';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', labels.dialog);
    root.setAttribute('data-explorer-ui', '');
    root.setAttribute('data-no-gravity', '');
    root.tabIndex = -1;
    root.inert = true;
    this.root = root;

    this.exitButton = document.createElement('button');
    this.exitButton.type = 'button';
    this.exitButton.className = 'explorer-hud__exit explorer-hud__glass';
    this.exitButton.innerHTML = `${ARROW_LEFT}<span></span>`;
    this.exitButton.querySelector('span')!.textContent = labels.back;
    this.exitButton.addEventListener('click', handlers.onExit);

    this.compassButton = document.createElement('button');
    this.compassButton.type = 'button';
    this.compassButton.className = 'explorer-compass explorer-hud__glass';
    this.compassButton.title = labels.compass;
    this.compassButton.setAttribute('aria-label', labels.compass);
    this.compassButton.innerHTML = COMPASS;
    this.compassButton.addEventListener('click', handlers.onCompass);
    this.needle = this.compassButton.querySelector('svg')!;

    this.live = document.createElement('div');
    this.live.className = 'explorer-hud__live';
    this.live.setAttribute('aria-live', 'polite');

    const panel = document.createElement('div');
    panel.className = 'explorer-hud__slot';
    panel.dataset.explorerSlot = 'panel';
    this.slots = { panel };

    this.linkTip = document.createElement('div');
    this.linkTip.className = 'explorer-hud__tip';
    this.linkTip.setAttribute('aria-hidden', 'true');
    this.status = document.createElement('div');
    this.status.className = 'explorer-hud__status explorer-hud__glass';
    this.status.setAttribute('role', 'status');

    root.append(this.exitButton, this.compassButton, panel, this.linkTip, this.status, this.live);
    root.addEventListener('keydown', (event) => this.trapFocus(event));
    document.body.append(root);
  }

  setState(state: HudState) {
    this.root.dataset.explorerState = state;
    this.root.inert = state === 'loading' || state === 'exiting';
  }

  setNode(id: number) {
    this.root.dataset.explorerNode = String(id);
  }

  /** Camera yaw in radians (positive = turned left); the needle keeps pointing north. */
  setHeading(yaw: number) {
    const deg = (yaw * 180) / Math.PI;
    this.needle.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  }

  /** Tells screen readers where the visitor arrived; called once per checkpoint. */
  announce(label: string) {
    this.live.textContent = label ? format(this.labels.near, { label }) : '';
  }

  /** Shows where the link sign under the pointer at client (x, y) leads, or hides it (null). */
  showLink(label: string | null, x: number, y: number) {
    this.linkTip.classList.toggle('is-visible', !!label);
    if (!label) return;
    const tip = this.linkTip;
    tip.textContent = format(this.labels.open_page, { page: label });
    // Beside the pointer, flipped to its other side where it would leave the screen.
    const margin = 8;
    let left = x + 16;
    if (left + tip.offsetWidth > this.root.clientWidth - margin)
      left = Math.max(margin, x - 16 - tip.offsetWidth);
    let top = y + 20;
    if (top + tip.offsetHeight > this.root.clientHeight - margin) top = y - 12 - tip.offsetHeight;
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  /** A short status line at the top (a page loading, or failing to); '' hides it. */
  setStatus(text: string) {
    this.status.textContent = text;
    this.status.classList.toggle('is-visible', !!text);
  }

  focus() {
    this.root.focus({ preventScroll: true });
  }

  private trapFocus(event: KeyboardEvent) {
    if (event.key !== 'Tab') return;
    const focusable = [
      ...this.root.querySelectorAll<HTMLElement>('button, [href], input, select, [tabindex="0"]'),
    ].filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === this.root)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  dispose() {
    this.root.remove();
  }
}
