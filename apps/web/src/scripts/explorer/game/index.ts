// The country-guess game (plan section 3, slice 1), mounted into the street
// HUD's bottom-right slot once the street is open; loaded lazily with its map
// data, so neither is in the page's eager code.
//
// The panel: a prompt, three flag slots, the world map in a grow-on-hover
// inset (InsetMap) that zooms and pans once grown (MapZoom), a country
// search for the keyboard and small countries, and "Submit guess". A wrong
// guess fills a slot with its flag (its name on hover or focus) and greys
// the country on the map; screen readers hear it from the panel's own live
// region. Nothing is added to the panel during a round, so it never changes
// height: failures show as a toast over the map. A hit or the third miss ends
// the round and opens the result (result.ts); Continue returns to the street
// with the panel empty again, ready for a new round. A round starts on the
// first use of the panel and lives in memory only: it outlasts a theme or a
// page switch in the street, but leaving the street or a reload starts afresh.

import './game.css';
import type { PublicRound } from '../../../lib/geo/round';
import { InsetMap } from '../inset-map';
import { format, type ExplorerLabels } from '../labels';
import { GameError, guess, startRound, type Played } from './api';
import { flagImage } from './flags';
import { MapZoom } from './map-zoom';
import { showResult } from './result';
import { MapLayers } from './map-layers';
import { countryAt, loadWorld, readPaint, type World } from './world';

export interface GameOptions {
  slot: HTMLElement;
  labels: ExplorerLabels;
  /** Says something to screen readers (the HUD's live region). */
  announce(text: string): void;
  /** Leaves the street for the page (the result's Back to page). */
  leave(): void;
}

export interface Game {
  dispose(): void;
}

export function mountGame(o: GameOptions): Game {
  return new GuessGame(o);
}

class GuessGame implements Game {
  private readonly root: HTMLElement;
  private readonly slots: HTMLLIElement[] = [];
  private readonly map: InsetMap;
  private readonly search: HTMLInputElement;
  private readonly submit: HTMLButtonElement;
  private readonly zoom: MapZoom;
  private readonly layers = new MapLayers(() => this.map.redraw());
  private readonly toast: HTMLDivElement;
  private readonly live: HTMLDivElement;
  private toastTimer = 0;
  private readonly names: Intl.DisplayNames | null;
  private readonly controller = new AbortController();
  private world: World | null = null;
  private played: Played | null = null;
  private starting: Promise<void> | null = null;
  private selected: string | null = null;
  private hover: string | null = null;
  private busy = false;
  private closeResult: (() => void) | null = null;
  /** Set while the panel moves focus itself, which is not a turn to the panel. */
  private quiet = false;

  constructor(private readonly o: GameOptions) {
    const L = o.labels;
    try {
      this.names = new Intl.DisplayNames([document.documentElement.lang || 'en', 'en'], {
        type: 'region',
      });
    } catch {
      this.names = null;
    }
    const root = (this.root = document.createElement('section'));
    root.className = 'guess-panel explorer-hud__glass';
    root.setAttribute('aria-label', L.guess_prompt);
    root.setAttribute('data-explorer-ui', '');

    const prompt = document.createElement('p');
    prompt.className = 'guess-panel__prompt';
    prompt.textContent = L.guess_prompt;
    const slots = document.createElement('ol');
    slots.className = 'guess-panel__slots';
    for (let i = 0; i < 3; i++) {
      const li = document.createElement('li');
      li.className = 'guess-slot';
      li.setAttribute('role', 'img');
      this.slots.push(li);
      slots.append(li);
    }
    const head = document.createElement('div');
    head.className = 'guess-panel__head';
    head.append(prompt, slots);

    const row = document.createElement('div');
    row.className = 'guess-panel__row';
    const search = (this.search = document.createElement('input'));
    search.type = 'search';
    search.className = 'guess-panel__search';
    search.placeholder = L.guess_search;
    search.setAttribute('aria-label', L.guess_search);
    search.autocomplete = 'off';
    search.spellcheck = false;
    const list = document.createElement('datalist');
    list.id = 'explorer-guess-countries';
    search.setAttribute('list', list.id);
    const submit = (this.submit = document.createElement('button'));
    submit.type = 'button';
    submit.className = 'guess-panel__submit';
    submit.textContent = L.guess_submit;
    submit.disabled = true;
    row.append(search, list, submit);

    // Failures (offline, too fast, an expired round) float over the map, so
    // the panel keeps its height; Retry sits in the toast.
    const toast = (this.toast = document.createElement('div'));
    toast.className = 'guess-panel__toast';
    toast.setAttribute('role', 'status');
    toast.hidden = true;
    const live = (this.live = document.createElement('div'));
    live.className = 'guess-panel__live';
    live.setAttribute('aria-live', 'polite');

    const stage = document.createElement('div');
    stage.className = 'guess-panel__stage';
    root.append(head, stage);
    this.map = new InsetMap(stage, {
      corner: 'bottom-right',
      label: L.guess_map,
      inline: true,
      hoverRoot: root,
      draw: (ctx, w, h, view) => this.draw(ctx, w, h, view.hover),
      onPick: (x, y) => this.pick(x, y),
      onKey: (key) => this.zoom.key(key),
      // Shrinking shows the whole world again.
      onToggle: (on) => !on && this.zoom.reset(),
    });
    const { signal } = this.controller;
    this.zoom = new MapZoom(
      stage,
      this.map,
      { zoomIn: L.guess_zoom_in, zoomOut: L.guess_zoom_out, reset: L.guess_zoom_reset },
      () => this.map.redraw(),
      signal,
    );
    stage.append(toast);
    root.append(row, live);
    o.slot.append(root);

    // The round starts when the visitor first turns to the panel.
    for (const type of ['pointerenter', 'focusin', 'pointerdown'])
      root.addEventListener(type, () => !this.quiet && void this.ensureRound(), { signal });
    search.addEventListener('focus', () => this.fillNames(list), { signal, once: true });
    search.addEventListener('input', () => this.searched(), { signal });
    search.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' && this.selected && !submit.disabled) {
          e.preventDefault();
          void this.send();
        }
      },
      { signal },
    );
    submit.addEventListener('click', () => void this.send(), { signal });
    root.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'mouse' && !this.map.root.contains(e.target as Node))
          this.setHover(null);
      },
      { signal },
    );

    loadWorld().then(
      (world) => {
        this.world = world;
        this.root.dataset.world = 'ready';
        this.map.redraw();
      },
      () => this.say(L.guess_offline),
    );
    signal.addEventListener('abort', () => clearTimeout(this.toastTimer));
    // The map follows the site's theme (its colours come from the CSS).
    const themes = new MutationObserver(() => this.map.redraw());
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    signal.addEventListener('abort', () => themes.disconnect());
    this.render();
  }

  // -- State -----------------------------------------------------------------

  private get round(): PublicRound | null {
    return this.played?.round ?? null;
  }

  private ensureRound(): Promise<void> {
    if (this.played || this.starting) return this.starting ?? Promise.resolve();
    this.starting = startRound()
      .then((played) => {
        this.played = played;
        this.render();
      })
      .catch((error: unknown) => this.sayFailed(error, () => void this.ensureRound()))
      .finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  /** Back to an empty panel; the next round starts on the panel's next use. */
  private clearRound() {
    this.played = null;
    this.selected = null;
    this.hover = null;
    this.search.value = '';
    this.say('');
    this.tell('');
    this.render();
  }

  private name(code: string): string {
    try {
      return this.names?.of(code) ?? code;
    } catch {
      return code;
    }
  }

  private wrong(): string[] {
    return (this.round?.guesses ?? []).filter((g) => !g.correct).map((g) => g.country);
  }

  private select(code: string | null) {
    const round = this.round;
    if (code && round?.guesses.some((g) => g.country === code)) return;
    this.selected = code;
    if (code) this.tell(format(this.o.labels.guess_selected, { country: this.name(code) }));
    this.render();
  }

  private async send() {
    const code = this.selected;
    if (!code || this.busy) return;
    this.busy = true;
    this.render();
    try {
      await this.ensureRound();
      if (!this.played) return;
      const played = await guess(this.played.token, code);
      this.played = played;
      this.selected = null;
      this.search.value = '';
      const round = played.round;
      if (round.status === 'playing') {
        const left = round.maxGuesses - round.guesses.length;
        const L = this.o.labels;
        this.tell(
          format(left === 1 ? L.guess_wrong_one : L.guess_wrong, {
            country: this.name(code),
            n: String(left),
          }),
        );
      } else {
        this.openResult(round);
      }
    } catch (error) {
      const kind = error instanceof GameError ? error.kind : 'offline';
      if (kind === 'expired') {
        this.played = null;
        this.say(this.o.labels.guess_expired, undefined, true);
        void this.ensureRound();
      } else {
        this.sayFailed(error, () => void this.send());
      }
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private openResult(round: PublicRound) {
    if (!this.world || !round.answer) return;
    this.map.setExpanded(false);
    this.zoom.reset();
    this.closeResult?.();
    const L = this.o.labels;
    const answer = this.name(round.answer);
    this.o.announce(
      round.status === 'won'
        ? `${L.guess_won} ${format(L.guess_answer, { country: answer })}`
        : `${L.guess_lost}. ${format(L.guess_answer, { country: answer })}`,
    );
    this.closeResult = showResult({
      parent: this.o.slot,
      world: this.world,
      round,
      labels: L,
      name: (c) => this.name(c),
      onContinue: () => {
        this.closeResult = null;
        this.clearRound();
        // Focus back on the map, without starting the next round yet: that
        // waits for the visitor to turn to the panel again.
        this.quiet = true;
        this.map.root.focus({ preventScroll: true });
        this.quiet = false;
      },
      onLeave: () => {
        this.closeResult = null;
        this.clearRound();
        this.o.leave();
      },
    });
    this.render();
  }

  // -- Map ---------------------------------------------------------------------

  private draw(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pointer: { x: number; y: number } | null,
  ) {
    if (!this.world) {
      ctx.fillStyle = readPaint().ocean;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const view = this.zoom.view(w, h);
    if (pointer) this.hover = countryAt(ctx, this.world, view, pointer.x, pointer.y);
    else this.hover = null;
    this.layers.draw(
      ctx,
      this.world,
      view,
      w,
      h,
      readPaint(),
      {
        hover: this.map.expanded ? this.hover : null,
        selected: this.selected,
        eliminated: this.wrong(),
        label: this.map.expanded ? (code) => this.name(code) : undefined,
        labelAvoid: this.map.expanded ? [this.zoom.controlsBox()] : [],
      },
      this.map.expanded,
      this.zoom.moving || this.map.resizing,
    );
    this.map.root.title = this.hover && this.map.expanded ? this.name(this.hover) : '';
  }

  private setHover(code: string | null) {
    if (this.hover === code) return;
    this.hover = code;
    this.map.redraw();
  }

  private pick(x: number, y: number) {
    const round = this.round;
    if (!this.world || this.busy || (round && round.status !== 'playing')) return;
    const canvas = this.map.root.querySelector('canvas')!;
    const ctx = canvas.getContext('2d')!;
    const view = this.zoom.view(this.map.root.clientWidth, this.map.root.clientHeight);
    const code = countryAt(ctx, this.world, view, x, y);
    if (code) {
      this.select(code);
      this.search.value = this.name(code);
    }
  }

  private fillNames(list: HTMLDataListElement) {
    const codes = this.world ? [...this.world.byCode.keys()] : [];
    const names = codes
      .map((c) => [this.name(c), c] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
    list.replaceChildren(
      ...names.map(([name]) => {
        const option = document.createElement('option');
        option.value = name;
        return option;
      }),
    );
  }

  private searched() {
    const text = this.search.value.trim().toLocaleLowerCase();
    if (!this.world) return;
    if (!this.search.list?.children.length) this.fillNames(this.search.list as HTMLDataListElement);
    const code =
      [...this.world.byCode.keys()].find((c) => this.name(c).toLocaleLowerCase() === text) ??
      (/^[a-z]{2}$/i.test(text) && this.world.byCode.has(text.toUpperCase())
        ? text.toUpperCase()
        : null);
    if (code !== this.selected) this.select(code);
  }

  // -- View --------------------------------------------------------------------

  /** Tells screen readers only (the panel's visually hidden live region). */
  private tell(text: string) {
    this.live.textContent = text;
  }

  /**
   * Shows a failure over the map, with a Retry button when there is
   * something to retry; `fleeting` ones fade after a few seconds. Empty
   * text hides it.
   */
  private say(text: string, retry?: () => void, fleeting = false) {
    clearTimeout(this.toastTimer);
    this.toast.hidden = !text;
    if (!text) {
      this.toast.replaceChildren();
      return;
    }
    const message = document.createElement('span');
    message.textContent = text;
    this.toast.replaceChildren(message);
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'guess-panel__retry';
      button.textContent = this.o.labels.guess_retry;
      button.addEventListener('click', () => {
        this.say('');
        retry();
      });
      this.toast.append(button);
    }
    if (fleeting) this.toastTimer = window.setTimeout(() => this.say(''), 5000);
  }

  /** A call that failed: too fast or offline, with a button to try it again. */
  private sayFailed(error: unknown, retry: () => void) {
    const L = this.o.labels;
    const kind = error instanceof GameError ? error.kind : 'offline';
    if (kind === 'rejected') this.say(L.guess_offline);
    else this.say(kind === 'limited' ? L.guess_limited : L.guess_offline, retry);
  }

  private render() {
    const round = this.round;
    const guesses = round?.guesses ?? [];
    this.slots.forEach((li, i) => {
      const g = guesses[i];
      const name = g ? this.name(g.country) : '';
      if (li.dataset.country === (g?.country ?? '')) return;
      li.className = `guess-slot${g ? (g.correct ? ' is-right' : ' is-wrong') : ''}`;
      li.dataset.country = g?.country ?? '';
      li.replaceChildren(...(g ? [flagImage(g.country, 'guess-slot__flag')] : []));
      if (g) {
        // The name on hover and on focus (a tap on touch), as a tooltip.
        const tip = document.createElement('span');
        tip.className = 'guess-slot__tip';
        tip.setAttribute('aria-hidden', 'true');
        tip.textContent = name;
        li.append(tip);
      }
      li.tabIndex = g ? 0 : -1;
      li.setAttribute('aria-label', g ? name : String(i + 1));
    });
    const over = !!round && round.status !== 'playing';
    this.submit.disabled = !this.selected || this.busy || over;
    this.submit.classList.toggle('is-busy', this.busy);
    this.root.dataset.guessState = round?.status ?? 'idle';
    this.map.redraw();
  }

  dispose() {
    this.controller.abort();
    this.layers.clear();
    this.closeResult?.();
    this.map.dispose();
    this.root.remove();
  }
}
