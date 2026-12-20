// The end of a guess-game round (plan 3.2), over the whole street view: on
// the left the world map zooming in on the answer (and the guesses, as
// numbered pins), on the right the answer's flag and name, a "Found it!" or
// "Bad luck" ribbon, the guessed flags in order with the time taken, and a
// Continue button back to the street, and a quieter one back to the page.
// Escape continues too.

import type { PublicRound } from '../../../lib/geo/round';
import { format, type ExplorerLabels } from '../labels';
import { flagImage } from './flags';
import { drawWorld, fitView, readPaint, unionBox, type View, type World } from './world';

/** The zoom towards the answer (ms), starting from the whole world at 0.92. */
const ZOOM_MS = 900;
const START_SCALE = 0.92;
const PAD = 0.15;
/** At most this many times the whole-world scale, so one small country is not blown up. */
const MAX_K = 8;

export interface ResultOptions {
  parent: HTMLElement;
  world: World;
  round: PublicRound;
  labels: ExplorerLabels;
  name(code: string): string;
  onContinue(): void;
  /** Leaves the street for the page. */
  onLeave(): void;
}

const easeCubicOut = (t: number) => 1 - (1 - t) ** 3;

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Shows the result; returns a function that removes it without continuing. */
export function showResult(o: ResultOptions): () => void {
  const { round, labels: L, world } = o;
  const answer = round.answer!;
  const won = round.status === 'won';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const controller = new AbortController();
  const { signal } = controller;

  const root = document.createElement('div');
  root.className = 'guess-result';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('data-explorer-ui', '');
  root.dataset.result = round.status;

  const mapBox = document.createElement('div');
  mapBox.className = 'guess-result__map';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  mapBox.append(canvas);

  const panel = document.createElement('div');
  panel.className = 'guess-result__panel';
  const flag = flagImage(answer, 'guess-result__flag');
  const title = document.createElement('h2');
  title.className = 'guess-result__country';
  title.id = 'explorer-guess-result-title';
  title.textContent = o.name(answer);
  root.setAttribute('aria-labelledby', title.id);
  const ribbon = document.createElement('div');
  ribbon.className = `guess-result__ribbon ${won ? 'is-win' : 'is-loss'}`;
  const ribbonText = document.createElement('strong');
  ribbonText.textContent = won ? L.guess_won : L.guess_lost;
  ribbon.append(ribbonText);
  if (won) {
    const sub = document.createElement('span');
    const n = round.guesses.length;
    sub.textContent = format(n === 1 ? L.guess_won_in_one : L.guess_won_in, { n: String(n) });
    ribbon.append(sub);
  }
  const yours = document.createElement('h3');
  yours.className = 'guess-result__label';
  yours.textContent = L.guess_yours;
  const list = document.createElement('ol');
  list.className = 'guess-result__guesses';
  for (const g of round.guesses) {
    const li = document.createElement('li');
    li.className = g.correct ? 'is-right' : 'is-wrong';
    li.title = o.name(g.country);
    li.setAttribute('aria-label', o.name(g.country));
    li.append(flagImage(g.country, 'guess-result__guess-flag'));
    list.append(li);
  }
  const time = document.createElement('p');
  time.className = 'guess-result__time';
  time.textContent = format(L.guess_time, { time: clock(round.elapsedMs ?? 0) });
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'guess-result__continue';
  next.textContent = L.guess_continue;
  const leave = document.createElement('button');
  leave.type = 'button';
  leave.className = 'guess-result__leave';
  leave.textContent = L.back;
  panel.append(flag, title, ribbon, yours, list, time, next, leave);
  root.append(mapBox, panel);
  o.parent.append(root);

  // The map: whole world (slightly small) to the answer and guesses, eased.
  const ctx = canvas.getContext('2d')!;
  let paint = readPaint();
  const marks = {
    answer,
    wrong: round.guesses.filter((g) => !g.correct).map((g) => g.country),
    pins: round.guesses.map((g) => g.country),
  };
  let from: View = { k: 0, x: 0, y: 0 };
  let to: View = from;
  let startAt = 0;
  let raf = 0;
  const frame = () => {
    const w = mapBox.clientWidth;
    const h = mapBox.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
    const t = reduced ? 1 : Math.min(1, (performance.now() - startAt) / ZOOM_MS);
    const e = easeCubicOut(t);
    const view = {
      k: from.k + (to.k - from.k) * e,
      x: from.x + (to.x - from.x) * e,
      y: from.y + (to.y - from.y) * e,
    };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawWorld(ctx, world, view, w, h, paint, marks);
    root.dataset.zoom = t >= 1 ? 'done' : 'running';
    if (t < 1) raf = requestAnimationFrame(frame);
  };
  const layout = () => {
    const w = mapBox.clientWidth;
    const h = mapBox.clientHeight;
    const whole = fitView(w, h);
    from = {
      k: whole.k * START_SCALE,
      x: w / 2 - (w / 2 - whole.x) * START_SCALE,
      y: h / 2 - (h / 2 - whole.y) * START_SCALE,
    };
    const boxes = [...new Set([answer, ...marks.pins])]
      .map((c) => world.byCode.get(c)?.box)
      .filter((b): b is [number, number, number, number] => !!b);
    to = fitView(w, h, unionBox(boxes), PAD, MAX_K);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  };
  startAt = performance.now();
  requestAnimationFrame(layout);
  const resizes = new ResizeObserver(() => {
    if (root.dataset.zoom === 'done') {
      startAt = -Infinity;
      layout();
    }
  });
  resizes.observe(mapBox);
  // The site's theme changing repaints the map in the new colours.
  const themes = new MutationObserver(() => {
    paint = readPaint();
    if (root.dataset.zoom === 'done') raf = requestAnimationFrame(frame);
  });
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const close = () => {
    controller.abort();
    cancelAnimationFrame(raf);
    resizes.disconnect();
    themes.disconnect();
    canvas.width = canvas.height = 0;
    root.remove();
  };
  const proceed = () => {
    close();
    o.onContinue();
  };
  next.addEventListener('click', proceed, { signal });
  leave.addEventListener(
    'click',
    () => {
      close();
      o.onLeave();
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // continue, rather than leave the street
      proceed();
    },
    { signal },
  );
  // Clicks and drags on the result stay off the street behind it.
  root.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal });
  requestAnimationFrame(() => next.focus({ preventScroll: true }));
  return close;
}
