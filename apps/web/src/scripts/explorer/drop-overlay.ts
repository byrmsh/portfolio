// The town's streets drawn over the page while the figure is carried (plan
// R3.4), the way Street View lights up its streets: thin translucent blue
// lines along every street edge between its checkpoints' page points (the
// midlines of the gaps between blocks), the edges at the checkpoint a drop
// would land on drawn stronger, and a dot on that checkpoint. Edges that run
// along the page's own border (a street behind a full-bleed nav bar at the
// very top, say) are left out, and so are their checkpoints as drop targets.
// A fixed full-viewport SVG whose street layer is shifted by the scroll.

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

/** Within this many px of the same page border, an edge counts as running along it. */
const BORDER_PX = 6;

const pathOf = (graph: StreetGraph, edges: [number, number][]) =>
  edges
    .map(([a, b]) => {
      const [p, q] = [graph.nodes[a], graph.nodes[b]];
      return `M${p.px.toFixed(1)} ${p.py.toFixed(1)}L${q.px.toFixed(1)} ${q.py.toFixed(1)}`;
    })
    .join('');

export class DropOverlay {
  readonly root: SVGSVGElement;
  /** Checkpoints on a drawn street: the only ones a drop may snap to. */
  readonly targets: ReadonlySet<number>;
  private readonly page: SVGGElement;
  private readonly marker: SVGGElement;
  private readonly near: SVGPathElement;
  private readonly edges: [number, number][];
  private active: number | null = null;

  constructor(private readonly graph: StreetGraph) {
    this.root = el('svg', { class: 'explorer-drop', 'aria-hidden': 'true' });
    this.root.setAttribute('data-explorer-ui', '');
    this.page = el('g');
    const w = document.documentElement.scrollWidth;
    const h = document.documentElement.scrollHeight;
    const along = (a: number, b: number) => {
      const [p, q] = [graph.nodes[a], graph.nodes[b]];
      const both = (test: (n: { px: number; py: number }) => boolean) => test(p) && test(q);
      return (
        both((n) => n.px <= BORDER_PX) ||
        both((n) => n.px >= w - BORDER_PX) ||
        both((n) => n.py <= BORDER_PX) ||
        both((n) => n.py >= h - BORDER_PX)
      );
    };
    this.edges = edgesOf(graph).filter(([a, b]) => !along(a, b));
    this.targets = new Set(this.edges.flat());
    this.marker = el('g', { class: 'explorer-drop__marker' });
    this.marker.append(
      el('circle', { class: 'explorer-drop__halo', r: 11 }),
      el('circle', { class: 'explorer-drop__dot', r: 5.5 }),
    );
    this.near = el('path', { class: 'explorer-drop__near' });
    this.page.append(
      el('path', { class: 'explorer-drop__street', d: pathOf(graph, this.edges) }),
      this.near,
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
    this.near.classList.toggle('is-visible', nodeId !== null);
    if (nodeId === null) return;
    const n = this.graph.nodes[nodeId];
    this.near.setAttribute(
      'd',
      pathOf(
        this.graph,
        this.edges.filter(([a, b]) => a === nodeId || b === nodeId),
      ),
    );
    this.marker.setAttribute('transform', `translate(${n.px.toFixed(1)} ${n.py.toFixed(1)})`);
  }

  destroy() {
    this.root.remove();
  }
}
