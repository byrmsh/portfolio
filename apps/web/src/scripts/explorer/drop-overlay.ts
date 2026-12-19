// Drop highlighting while the figure is carried: every block that can become
// a building lights up, and the one under the figure lights up strongly with
// its name. A fixed full-viewport SVG; page blocks are shifted by the scroll
// on every update, while the fixed nav stays put.

import type { BlockSpec, Rect } from '../../lib/explorer/types';
import { blockPageRect } from '../../lib/explorer/types';

const NS = 'http://www.w3.org/2000/svg';
const PAD = 3;

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** A block as drawn: element rect for single blocks, the crop for chunks of one tall element. */
function drawRect(block: BlockSpec): Rect {
  return block.part.count > 1 ? blockPageRect(block) : block.rect;
}

export class DropOverlay {
  readonly root: SVGSVGElement;
  private page: SVGGElement;
  private shapes = new Map<string, SVGRectElement>();
  private chip: HTMLDivElement;
  private active: BlockSpec | null = null;

  constructor(
    blocks: BlockSpec[],
    private dropLabel: string,
  ) {
    this.root = el('svg', { class: 'explorer-drop', 'aria-hidden': 'true' });
    this.root.setAttribute('data-explorer-ui', '');
    this.page = el('g');
    const fixed = el('g');
    this.root.append(
      el('rect', { class: 'explorer-drop__tint', width: '100%', height: '100%' }),
      this.page,
      fixed,
    );
    // One element can be several chunks; draw it once.
    const seen = new Set<number>();
    for (const block of blocks) {
      if (block.part.count > 1 && seen.has(block.nodeId)) continue;
      seen.add(block.nodeId);
      const r = block.rect;
      const shape = el('rect', {
        class: 'explorer-drop__block',
        x: r.x - PAD,
        y: r.y - PAD,
        width: r.w + 2 * PAD,
        height: r.h + 2 * PAD,
        rx: 14,
      });
      (block.fixed ? fixed : this.page).append(shape);
      this.shapes.set(`n${block.nodeId}`, shape);
    }
    this.chip = document.createElement('div');
    this.chip.className = 'explorer-drop__chip';
    this.chip.setAttribute('data-explorer-ui', '');
    this.chip.setAttribute('aria-hidden', 'true');
    document.body.append(this.root, this.chip);
    requestAnimationFrame(() => this.root.classList.add('is-visible'));
    this.sync();
  }

  /** Re-anchors page blocks after scrolling. */
  sync() {
    this.page.setAttribute('transform', `translate(${-window.scrollX} ${-window.scrollY})`);
    this.placeChip();
  }

  setActive(block: BlockSpec | null) {
    if (block?.id === this.active?.id) return;
    if (this.active) this.shapes.get(`n${this.active.nodeId}`)?.classList.remove('is-active');
    this.active = block;
    if (block) this.shapes.get(`n${block.nodeId}`)?.classList.add('is-active');
    this.chip.textContent = block
      ? `${this.dropLabel}${block.label ? ` · ${block.label}` : ''}`
      : '';
    this.chip.classList.toggle('is-visible', !!block);
    this.placeChip();
  }

  private placeChip() {
    const block = this.active;
    if (!block) return;
    const r = drawRect(block);
    const top = r.y - (block.fixed ? 0 : window.scrollY);
    const left = r.x - window.scrollX;
    // Inside the block's top edge when it is above the viewport, else just above it.
    const y = Math.max(8, top < 40 ? top + 10 : top - 34);
    this.chip.style.transform = `translate(${Math.max(8, left + 10)}px, ${Math.min(y, window.innerHeight - 40)}px)`;
  }

  destroy() {
    this.root.remove();
    this.chip.remove();
  }
}
