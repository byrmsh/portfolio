// The π emblem: a π drawn from three strokes inside a ring. This is the one
// source of it; the scoreboard header, the vitals and other lanes' textures
// (emblemCanvas) all draw from these paths.

const RING = { cx: 16, cy: 16, r: 14 };
export const EMBLEM_PATHS = [
  'M8.6 12.2C9.6 10.8 10.8 10.3 12.4 10.3H23.6',
  'M13.6 10.6C13.6 15.4 12.9 19.2 11 22.6',
  'M19.4 10.6V19.4C19.4 21.6 20.6 22.6 22.6 21.7',
];
const SVG_NS = 'http://www.w3.org/2000/svg';

export function emblemSvg(size: number): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', '0 0 32 32');
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('focusable', 'false');
  el.classList.add('arena-emblem');
  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', String(RING.cx));
  ring.setAttribute('cy', String(RING.cy));
  ring.setAttribute('r', String(RING.r));
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', 'currentColor');
  ring.setAttribute('stroke-width', '2.2');
  el.append(ring);
  for (const d of EMBLEM_PATHS) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '2.7');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    el.append(p);
  }
  return el;
}

/** The emblem on a transparent square canvas of `px` pixels, for textures (suit decals, signs). */
export function emblemCanvas(px: number, color: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const s = px / 32;
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(RING.cx, RING.cy, RING.r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 2.7;
  for (const d of EMBLEM_PATHS) ctx.stroke(new Path2D(d));
  return canvas;
}
