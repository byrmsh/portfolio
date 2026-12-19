// Click any non-interactive element and it detaches and falls to the bottom of
// the page (the document, not the viewport), where it piles up with everything
// else that fell and scrolls with the page.
// Fallen pieces can be dragged and thrown; the footer's reset button
// ([data-gravity-reset]) puts them back.
//
// The falling piece is a styled copy, not the original: cards use
// backdrop-filter and overflow-hidden, which would clip or re-anchor the
// original if it were moved. The original stays in place with
// visibility: hidden so the layout keeps its slot and any live state.

type MatterModule = typeof import('matter-js');

interface Piece {
  original: HTMLElement | SVGElement;
  clone: HTMLElement | SVGElement;
  body: import('matter-js').Body;
  width: number;
  height: number;
}

const INTERACTIVE =
  'a, button, input, textarea, select, label, summary, details, video, audio, iframe, [role="button"], [contenteditable], canvas, dialog, .modal-overlay, [data-no-gravity], [data-explorer-ui]';
const MIN_SIZE = 6;
const WALL = 200;

let matter: MatterModule | null = null;
let engine: import('matter-js').Engine | null = null;
let walls: import('matter-js').Body[] = [];
let overlay: HTMLDivElement | null = null;
let rafId = 0;
let lastTime = 0;
let paused = false;
const pieces: Piece[] = [];

function copyStyles(source: Element, target: Element) {
  const computed = getComputedStyle(source);
  const style = (target as HTMLElement).style;
  for (let i = 0; i < computed.length; i++) {
    const prop = computed[i];
    style.setProperty(prop, computed.getPropertyValue(prop), computed.getPropertyPriority(prop));
  }
  const sourceChildren = source.children;
  const targetChildren = target.children;
  for (let i = 0; i < sourceChildren.length; i++) {
    copyStyles(sourceChildren[i], targetChildren[i]);
  }
}

function copyCanvases(source: Element, target: Element) {
  const sourceCanvases = source.querySelectorAll('canvas');
  const targetCanvases = target.querySelectorAll('canvas');
  sourceCanvases.forEach((canvas, i) => {
    const copy = targetCanvases[i];
    if (!copy) return;
    copy.width = canvas.width;
    copy.height = canvas.height;
    try {
      copy.getContext('2d')?.drawImage(canvas, 0, 0);
    } catch {}
  });
}

function pickTarget(event: MouseEvent): HTMLElement | SVGElement | null {
  const start = event.target;
  if (!(start instanceof Element)) return null;
  if (start.closest(INTERACTIVE)) return null;
  if (overlay?.contains(start)) return null;

  // Inside an inline SVG, drop the whole SVG rather than one path of it.
  let el: Element | null = start instanceof SVGElement ? (start.closest('svg') ?? start) : start;
  while (el && el instanceof SVGElement && el.ownerSVGElement) el = el.ownerSVGElement;

  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return null;
  if (el === document.body || el === document.documentElement) return null;
  if (el.closest('[data-gravity-container]') === el) return null;
  if (el.querySelector('[data-gravity-container], main')) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < MIN_SIZE || rect.height < MIN_SIZE) return null;
  return el;
}

// Physics runs in document coordinates: the floor is the bottom of the page
// and the side walls are the page edges. The originals keep their layout
// slots, so the page height does not change as things fall.
function pageSize() {
  const root = document.documentElement;
  return { w: root.clientWidth, h: Math.max(root.scrollHeight, document.body.scrollHeight) };
}

function placeWalls() {
  if (!matter || !engine) return;
  const { Bodies, Composite } = matter;
  if (walls.length) Composite.remove(engine.world, walls);
  if (overlay) overlay.style.height = '0';
  const { w, h } = pageSize();
  if (overlay) {
    overlay.style.width = `${w}px`;
    overlay.style.height = `${h}px`;
  }
  const opts = { isStatic: true, friction: 0.6 };
  walls = [
    Bodies.rectangle(w / 2, h + WALL / 2, w + WALL * 2, WALL, opts),
    Bodies.rectangle(-WALL / 2, h / 2 - h, WALL, h * 4, opts),
    Bodies.rectangle(w + WALL / 2, h / 2 - h, WALL, h * 4, opts),
  ];
  Composite.add(engine.world, walls);
}

function step(time: number) {
  if (!matter || !engine) return;
  const delta = Math.min(time - (lastTime || time), 1000 / 30) || 1000 / 60;
  lastTime = time;
  matter.Engine.update(engine, delta);
  for (const piece of pieces) {
    const { x, y } = piece.body.position;
    piece.clone.style.transform = `translate(${x - piece.width / 2}px, ${y - piece.height / 2}px) rotate(${piece.body.angle}rad)`;
  }
  rafId = requestAnimationFrame(step);
}

/** Stops the simulation (the Street Explorer covers the page while it is open). */
export function pauseGravity() {
  paused = true;
  cancelAnimationFrame(rafId);
  rafId = 0;
}

export function resumeGravity() {
  if (!paused) return;
  paused = false;
  lastTime = 0;
  if (pieces.length && !rafId) rafId = requestAnimationFrame(step);
}

function enableDrag(piece: Piece) {
  piece.clone.addEventListener('pointerdown', (event) => {
    const e = event as PointerEvent;
    if (!matter || !engine) return;
    e.preventDefault();
    const { Constraint, Composite, Vector } = matter;
    const offset = Vector.rotate(
      Vector.sub({ x: e.pageX, y: e.pageY }, piece.body.position),
      -piece.body.angle,
    );
    const grip = Constraint.create({
      pointA: { x: e.pageX, y: e.pageY },
      bodyB: piece.body,
      pointB: offset,
      stiffness: 0.15,
      damping: 0.1,
      length: 0,
    });
    Composite.add(engine.world, grip);
    piece.clone.setPointerCapture(e.pointerId);
    piece.clone.style.cursor = 'grabbing';
    const move = (event: Event) => {
      const m = event as PointerEvent;
      grip.pointA = { x: m.pageX, y: m.pageY };
    };
    const release = () => {
      if (engine) Composite.remove(engine.world, grip);
      piece.clone.style.cursor = 'grab';
      piece.clone.removeEventListener('pointermove', move);
      piece.clone.removeEventListener('pointerup', release);
      piece.clone.removeEventListener('pointercancel', release);
    };
    piece.clone.addEventListener('pointermove', move);
    piece.clone.addEventListener('pointerup', release);
    piece.clone.addEventListener('pointercancel', release);
  });
}

function ensureOverlay() {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText =
    'position:absolute;top:0;left:0;width:0;height:0;pointer-events:none;z-index:60;overflow:hidden;';
  document.body.appendChild(overlay);

  window.addEventListener('resize', placeWalls);
}

function reset() {
  cancelAnimationFrame(rafId);
  rafId = 0;
  lastTime = 0;
  for (const piece of pieces) {
    piece.clone.remove();
    piece.original.style.visibility = '';
  }
  pieces.length = 0;
  if (matter && engine) {
    matter.Composite.clear(engine.world, false);
    walls = [];
    placeWalls();
  }
}

async function drop(el: HTMLElement | SVGElement) {
  if (!matter) {
    matter = await import('matter-js');
    engine = matter.Engine.create({ gravity: { x: 0, y: 1.6, scale: 0.001 } });
  }
  ensureOverlay();
  if (!walls.length) placeWalls();

  const viewportRect = el.getBoundingClientRect();
  const rect = {
    left: viewportRect.left + window.scrollX,
    top: viewportRect.top + window.scrollY,
    width: viewportRect.width,
    height: viewportRect.height,
  };
  const clone = el.cloneNode(true) as HTMLElement | SVGElement;
  copyStyles(el, clone);
  copyCanvases(el, clone);
  clone.removeAttribute('id');
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  Object.assign(clone.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    margin: '0',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    boxSizing: 'border-box',
    transformOrigin: 'center center',
    pointerEvents: 'auto',
    cursor: 'grab',
    touchAction: 'none',
    userSelect: 'none',
    visibility: 'visible',
    transition: 'none',
    animation: 'none',
    willChange: 'transform',
  });
  clone.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
  overlay!.appendChild(clone);
  el.style.visibility = 'hidden';

  const body = matter.Bodies.rectangle(
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
    rect.width,
    rect.height,
    { restitution: 0.25, friction: 0.5, frictionAir: 0.01, density: 0.002 },
  );
  matter.Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.06);
  matter.Composite.add(engine!.world, body);

  const piece: Piece = { original: el, clone, body, width: rect.width, height: rect.height };
  pieces.push(piece);
  enableDrag(piece);
  if (!rafId && !paused) rafId = requestAnimationFrame(step);
}

export function initGravity() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.documentElement.classList.add('gravity-on');
  document.querySelectorAll('[data-gravity-reset]').forEach((button) => {
    button.addEventListener('click', reset);
  });
  document.addEventListener('click', (event) => {
    if (paused || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (window.getSelection()?.toString()) return;
    const el = pickTarget(event);
    if (!el) return;
    void drop(el);
  });
}
