// The town's streets drawn over the page while the figure is carried (plan
// R3.4), the way Street View lights up its streets in blue: every street
// edge between its checkpoints' page points (the midlines of the gaps between
// blocks), and a dot on the checkpoint a drop would land on. A fixed
// full-viewport SVG whose street layer is shifted by the scroll.

import { edgesOf } from '../../lib/explorer/streets';
import type { StreetGraph } from '../../lib/explorer/types';

const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export class DropOverlay {
  readonly root: SVGSVGElement;
  private readonly page: SVGGElement;
  private readonly marker: SVGGElement;
  private active: number | null = null;

  constructor(private readonly graph: StreetGraph) {
    this.root = el('svg', { class: 'explorer-drop', 'aria-hidden': 'true' });
    this.root.setAttribute('data-explorer-ui', '');
    this.page = el('g');
    const d = edgesOf(graph)
      .map(([a, b]) => {
        const [p, q] = [graph.nodes[a], graph.nodes[b]];
        return `M${p.px.toFixed(1)} ${p.py.toFixed(1)}L${q.px.toFixed(1)} ${q.py.toFixed(1)}`;
      })
      .join('');
    this.marker = el('g', { class: 'explorer-drop__marker' });
    this.marker.append(
      el('circle', { class: 'explorer-drop__halo', r: 13 }),
      el('circle', { class: 'explorer-drop__dot', r: 6.5 }),
    );
    this.page.append(
      el('path', { class: 'explorer-drop__casing', d }),
      el('path', { class: 'explorer-drop__street', d }),
      this.marker,
    );
    this.root.append(
      el('rect', { class: 'explorer-drop__tint', width: '100%', height: '100%' }),
      this.page,
    );
    document.body.append(this.root);
    requestAnimationFrame(() => this.root.classList.add('is-visible'));
    this.sync();
  }

  /** Re-anchors the streets after scrolling. */
  sync() {
    this.page.setAttribute('transform', `translate(${-window.scrollX} ${-window.scrollY})`);
  }

  /** Marks the checkpoint a drop would land on (null: none). */
  setActive(nodeId: number | null) {
    if (nodeId === this.active) return;
    this.active = nodeId;
    this.marker.classList.toggle('is-visible', nodeId !== null);
    if (nodeId === null) return;
    const n = this.graph.nodes[nodeId];
    this.marker.setAttribute('transform', `translate(${n.px.toFixed(1)} ${n.py.toFixed(1)})`);
  }

  destroy() {
    this.root.remove();
  }
}
