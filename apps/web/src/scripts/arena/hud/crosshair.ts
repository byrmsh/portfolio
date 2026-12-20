// Centre: four amber ticks and a dot that spread on a swing, a hit marker of
// four diagonal ticks, a bracket when a prop is in the grabber's cone, a thin
// ring that drains during spawn protection, and red damage arcs on a ring
// round it pointing at the attacker.

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 180;
const C = SIZE / 2;
const ARC_R = 62;
const ARC_HALF_DEG = 22;
const PROTECT_R = 22;
const PROTECT_C = 2 * Math.PI * PROTECT_R;
const ARCS = 4;

function node<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function arcPath(r: number, halfDeg: number): string {
  const a = (halfDeg * Math.PI) / 180;
  const x0 = C - r * Math.sin(a);
  const x1 = C + r * Math.sin(a);
  const y = C - r * Math.cos(a);
  return `M${x0.toFixed(2)} ${y.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y.toFixed(2)}`;
}

export type CrosshairKind = 'idle' | 'swing' | 'grab' | 'protected';

export class Crosshair {
  readonly el: HTMLDivElement;
  private readonly protect: SVGCircleElement;
  private readonly arcs: SVGPathElement[] = [];
  private nextArc = 0;
  private swingTimer = 0;
  private hitTimer = 0;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'arena-crosshair';
    this.el.setAttribute('aria-hidden', 'true');
    const svg = node('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, width: SIZE, height: SIZE });

    const ticks = node('g', { class: 'arena-crosshair__ticks' });
    for (const [dx, dy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]) {
      const g = node('g', { class: 'arena-crosshair__tick', style: `--dx:${dx};--dy:${dy}` });
      g.append(node('line', { x1: C + dx * 5, y1: C + dy * 5, x2: C + dx * 11, y2: C + dy * 11 }));
      ticks.append(g);
    }
    ticks.append(node('circle', { cx: C, cy: C, r: 1.4, class: 'arena-crosshair__dot' }));

    const hit = node('g', { class: 'arena-crosshair__hit' });
    for (const [dx, dy] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ])
      hit.append(
        node('line', { x1: C + dx * 6, y1: C + dy * 6, x2: C + dx * 12, y2: C + dy * 12 }),
      );

    const grab = node('g', { class: 'arena-crosshair__grab' });
    const b = 17;
    const k = 6;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ])
      grab.append(
        node('path', {
          d: `M${C + sx * b} ${C + sy * (b - k)}V${C + sy * b}H${C + sx * (b - k)}`,
        }),
      );

    this.protect = node('circle', {
      cx: C,
      cy: C,
      r: PROTECT_R,
      class: 'arena-crosshair__protect',
      'stroke-dasharray': PROTECT_C.toFixed(2),
      transform: `rotate(-90 ${C} ${C})`,
    });

    const arcs = node('g', { class: 'arena-crosshair__arcs' });
    for (let i = 0; i < ARCS; i++) {
      const p = node('path', { d: arcPath(ARC_R, ARC_HALF_DEG), class: 'arena-damage' });
      this.arcs.push(p);
      arcs.append(p);
    }
    svg.append(arcs, this.protect, grab, ticks, hit);
    this.el.append(svg);
  }

  /** `t` is the protection left, 1 to 0, for 'protected'. */
  set(kind: CrosshairKind, t = 1) {
    this.el.classList.toggle('is-grab', kind === 'grab');
    this.el.classList.toggle('is-protected', kind === 'protected');
    if (kind === 'protected')
      this.protect.setAttribute(
        'stroke-dashoffset',
        (PROTECT_C * (1 - Math.min(1, Math.max(0, t)))).toFixed(2),
      );
    if (kind === 'swing') {
      this.el.classList.add('is-swing');
      window.clearTimeout(this.swingTimer);
      this.swingTimer = window.setTimeout(() => this.el.classList.remove('is-swing'), 120);
    }
  }

  hitMarker() {
    this.el.classList.remove('is-hit');
    void this.el.offsetWidth;
    this.el.classList.add('is-hit');
    window.clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => this.el.classList.remove('is-hit'), 150);
  }

  /** `relYaw` in radians from the view direction to the attacker; positive is to the left. */
  damageFrom(relYaw: number) {
    const arc = this.arcs[this.nextArc];
    this.nextArc = (this.nextArc + 1) % ARCS;
    const deg = (-relYaw * 180) / Math.PI;
    arc.setAttribute('transform', `rotate(${deg.toFixed(1)} ${C} ${C})`);
    arc.classList.remove('is-on');
    void (arc as unknown as HTMLElement).getBoundingClientRect();
    arc.classList.add('is-on');
  }

  dispose() {
    window.clearTimeout(this.swingTimer);
    window.clearTimeout(this.hitTimer);
  }
}
