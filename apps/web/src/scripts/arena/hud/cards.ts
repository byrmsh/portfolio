// Centre cards for every state that is not play: loading, sign-in,
// connecting (and reconnecting), the start and enter prompts, the pause menu
// with its settings, and one error card per close code of plan section 3.10.
// `cardFor` is the pure mapping from state and detail to a card.

import { emblemSvg } from './emblem';
import { githubIcon, iconEl } from './icons';
import type { ArenaLabels } from './labels';

export type ArenaUiState =
  | 'loading'
  | 'signin'
  | 'connecting'
  | 'playing'
  | 'dead'
  | 'paused'
  | 'exiting'
  | 'error';

/** The settings the HUD edits; the same shape as ArenaSettings in fps-controller.ts. */
export interface HudSettings {
  sensitivity: number;
  invertY: boolean;
  fov: number;
  keyboardLook: boolean;
  bob: boolean;
  volume: number;
  muted: boolean;
}

export const DEFAULT_SETTINGS: HudSettings = {
  sensitivity: 1,
  invertY: false,
  fov: 90,
  keyboardLook: false,
  bob: true,
  volume: 0.8,
  muted: false,
};

export type HudAction =
  | 'leave'
  | 'resume'
  | 'respawn'
  | 'signin'
  | 'retry'
  | 'reload'
  | { quick: number }
  | { settings: Partial<HudSettings> };

type CardButton = { label: string; action: HudAction; primary?: boolean; icon?: 'github' };
export interface CardSpec {
  kind: string;
  title?: string;
  body?: string;
  meta?: string;
  busy?: boolean;
  tone?: 'error';
  buttons: CardButton[];
}

/**
 * Details:
 * - `connecting`: none, `restarting` (close 1012 or NOTICE) or `updating` (4003, page newer).
 * - `paused`: none (the pause menu), `settings`, `start` (click or tap to play,
 *   the pointer lock gesture) or `enter` (after the GitHub round trip).
 * - `error`: a close code (`4000`, `4002` to `4009`, 4003 meaning the page is
 *   older) or `offline`, `lost`, `full`.
 */
export function cardFor(
  state: ArenaUiState,
  detail: string | undefined,
  l: ArenaLabels,
  touch: boolean,
): CardSpec | null {
  const leave: CardButton = { label: l.leave, action: 'leave' };
  const retry: CardButton = { label: l.retry, action: 'retry', primary: true };
  switch (state) {
    case 'playing':
    case 'dead':
    case 'exiting':
      return null;
    case 'loading':
      return { kind: 'loading', busy: true, buttons: [] };
    case 'signin':
      return {
        kind: 'signin',
        title: l.signin_title,
        body: l.signin_body,
        buttons: [
          { label: l.signin_button, action: 'signin', primary: true, icon: 'github' },
          leave,
        ],
      };
    case 'connecting': {
      const title =
        detail === 'restarting'
          ? l.restarting
          : detail === 'updating'
            ? l.err_updating
            : l.connecting;
      return {
        kind: `connecting${detail ? `-${detail}` : ''}`,
        busy: true,
        title,
        meta: l.region,
        buttons: [leave],
      };
    }
    case 'paused':
      if (detail === 'start')
        return {
          kind: 'start',
          meta: l.region,
          buttons: [
            { label: touch ? l.tap_to_play : l.click_to_play, action: 'resume', primary: true },
            leave,
          ],
        };
      if (detail === 'enter')
        return {
          kind: 'enter',
          meta: l.region,
          buttons: [{ label: l.enter, action: 'resume', primary: true }, leave],
        };
      if (detail === 'settings') return { kind: 'settings', title: l.settings, buttons: [] };
      return {
        kind: 'paused',
        title: l.paused,
        buttons: [
          { label: l.resume, action: 'resume', primary: true },
          { label: l.settings, action: { settings: {} } },
          leave,
        ],
      };
    case 'error': {
      const e = (body: string, buttons: CardButton[]): CardSpec => ({
        kind: `error-${detail ?? 'lost'}`,
        body,
        tone: 'error',
        buttons,
      });
      switch (detail) {
        case '4001':
          return cardFor('signin', undefined, l, touch);
        case '4002':
          return e(l.err_replaced, [retry, leave]);
        case '4003':
          return e(l.err_updated, [{ label: l.reload, action: 'reload', primary: true }, leave]);
        case '4004':
          return e(l.err_idle, [retry, leave]);
        case '4006':
          return e(l.err_banned, [leave]);
        case '4007':
          return e(l.err_too_new, [leave]);
        case '4008':
        case 'full':
          return e(l.err_full, [retry, leave]);
        case '4009':
          return e(l.err_admin_only, [leave]);
        case 'offline':
          return e(l.err_offline, [retry, leave]);
        default:
          // 4000, 4005, a lost connection and anything unknown.
          return e(l.err_lost, [retry, leave]);
      }
    }
  }
}

export class Cards {
  readonly el: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private settings: HudSettings = { ...DEFAULT_SETTINGS };
  private current = '';

  constructor(
    private readonly labels: ArenaLabels,
    private readonly onAction: (a: HudAction) => void,
    private readonly onSettingsOpen: () => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'arena-cards';
    this.el.hidden = true;
    this.card = document.createElement('div');
    this.card.className = 'arena-card arena-glass';
    this.el.append(this.card);
    // A click beside the pause menu or the click-to-play card goes back into
    // the game, the click being the gesture pointer lock needs.
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el && (this.current === 'paused' || this.current === 'start'))
        this.onAction('resume');
    });
  }

  setSettings(s: HudSettings) {
    this.settings = { ...s };
  }

  /** Renders the card, or hides it for null. Returns the button to focus. */
  show(spec: CardSpec | null): HTMLElement | null {
    if (!spec) {
      this.el.hidden = true;
      this.current = '';
      return null;
    }
    this.el.hidden = false;
    if (spec.kind === this.current) return null;
    this.current = spec.kind;
    this.card.dataset.card = spec.kind;
    this.card.classList.toggle('is-error', spec.tone === 'error');
    this.card.classList.toggle('is-busy', !!spec.busy);
    this.card.replaceChildren();
    this.card.setAttribute('aria-busy', String(!!spec.busy));

    const emblem = emblemSvg(spec.kind === 'start' || spec.kind === 'enter' ? 64 : 44);
    emblem.classList.add('arena-card__emblem');
    this.card.append(emblem);
    if (spec.title) {
      const h = document.createElement('h2');
      h.className = 'arena-card__title';
      h.textContent = spec.title;
      this.card.append(h);
    }
    if (spec.body) {
      const p = document.createElement('p');
      p.className = 'arena-card__body';
      p.textContent = spec.body;
      if (spec.tone === 'error') p.setAttribute('role', 'alert');
      this.card.append(p);
    }
    if (spec.kind === 'settings') this.card.append(this.settingsForm());
    if (spec.meta) {
      const m = document.createElement('p');
      m.className = 'arena-card__meta';
      m.textContent = spec.meta;
      this.card.append(m);
    }
    const row = document.createElement('div');
    row.className = 'arena-card__buttons';
    let first: HTMLElement | null = null;
    const buttons =
      spec.kind === 'settings'
        ? [
            { label: this.labels.resume, action: 'resume' as HudAction, primary: true },
            { label: this.labels.leave, action: 'leave' as HudAction },
          ]
        : spec.buttons;
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `arena-btn${b.primary ? ' arena-btn--primary' : ''}`;
      if ('icon' in b && b.icon === 'github') btn.append(iconEl(githubIcon()));
      const span = document.createElement('span');
      span.textContent = b.label;
      btn.append(span);
      btn.addEventListener('click', () => {
        if (typeof b.action === 'object' && 'settings' in b.action) this.onSettingsOpen();
        else this.onAction(b.action);
      });
      row.append(btn);
      first ??= btn;
    }
    if (buttons.length) this.card.append(row);
    return spec.kind === 'settings' ? this.card.querySelector('input') : first;
  }

  private settingsForm(): HTMLFormElement {
    const l = this.labels;
    const form = document.createElement('form');
    form.className = 'arena-settings';
    form.addEventListener('submit', (e) => e.preventDefault());
    const s = this.settings;
    const emit = (patch: Partial<HudSettings>) => {
      Object.assign(this.settings, patch);
      this.onAction({ settings: patch });
    };
    const range = (
      label: string,
      key: 'sensitivity' | 'fov' | 'volume',
      min: number,
      max: number,
      step: number,
      show: (v: number) => string,
    ) => {
      const wrap = document.createElement('label');
      wrap.className = 'arena-settings__row';
      const name = document.createElement('span');
      name.textContent = label;
      const out = document.createElement('output');
      out.className = 'arena-settings__value';
      out.textContent = show(s[key]);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(s[key]);
      input.addEventListener('input', () => {
        const v = Number(input.value);
        out.textContent = show(v);
        emit({ [key]: v });
      });
      wrap.append(name, out, input);
      form.append(wrap);
    };
    const check = (label: string, key: 'invertY' | 'keyboardLook' | 'bob' | 'muted') => {
      const wrap = document.createElement('label');
      wrap.className = 'arena-settings__row arena-settings__row--check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = s[key];
      input.addEventListener('change', () => emit({ [key]: input.checked }));
      const name = document.createElement('span');
      name.textContent = label;
      wrap.append(input, name);
      form.append(wrap);
    };
    range(l.sensitivity, 'sensitivity', 0.1, 5, 0.05, (v) => v.toFixed(2));
    range(l.fov, 'fov', 70, 110, 1, (v) => `${Math.round(v)}°`);
    range(l.volume, 'volume', 0, 1, 0.01, (v) => `${Math.round(v * 100)}`);
    check(l.mute, 'muted');
    check(l.invert_y, 'invertY');
    check(l.keyboard_look, 'keyboardLook');
    check(l.bob, 'bob');
    return form;
  }
}
