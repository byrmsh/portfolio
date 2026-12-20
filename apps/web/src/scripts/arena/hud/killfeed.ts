// Top right: at most 5 lines, newest on top, each shown 6 s then faded over
// 0.4 s. A line is killer, weapon icon, victim; a suicide is a skull and the
// victim. Lines involving the local player get an amber outline, and only
// those are spoken (a polite live region). Quick messages show here too, in
// italics. Logins are always textContent, cut to 16 characters.

import type { KillWeapon } from '@portfolio/arena-core';
import { shortLogin } from '../../../lib/arena/score';
import { bubbleIcon, iconEl, killIcon, type KillIconKind } from './icons';
import { format, type ArenaLabels } from './labels';

export interface KillLine {
  killer: string | null;
  victim: string;
  weapon: KillWeapon;
  mine: boolean;
}

const MAX_LINES = 5;
const SHOW_MS = 6000;
const FADE_MS = 400;

const ICON: Record<KillWeapon, KillIconKind> = {
  crowbar: 'crowbar',
  prop: 'crate',
  gauss: 'gauss',
  shotgun: 'shotgun',
  grenade: 'grenade',
  fall: 'fall',
  world: 'skull',
};

export function weaponName(labels: ArenaLabels, weapon: KillWeapon): string {
  switch (weapon) {
    case 'crowbar':
      return labels.weapon_crowbar;
    case 'gauss':
      return labels.weapon_gauss;
    case 'shotgun':
      return labels.weapon_shotgun;
    case 'grenade':
      return labels.weapon_grenade;
    case 'prop':
      return labels.weapon_prop;
    default:
      return labels.weapon_fall;
  }
}

export class KillFeed {
  readonly el: HTMLDivElement;
  private readonly list: HTMLOListElement;
  private readonly live: HTMLDivElement;
  private readonly timers = new Set<number>();

  constructor(private readonly labels: ArenaLabels) {
    this.el = document.createElement('div');
    this.el.className = 'arena-feed';
    this.list = document.createElement('ol');
    this.list.className = 'arena-feed__list';
    this.list.setAttribute('aria-hidden', 'true');
    this.live = document.createElement('div');
    this.live.className = 'arena-sr';
    this.live.setAttribute('aria-live', 'polite');
    this.el.append(this.list, this.live);
  }

  private name(login: string, cls: string): HTMLSpanElement {
    const s = document.createElement('span');
    s.className = `arena-feed__name ${cls}`;
    s.textContent = shortLogin(login);
    return s;
  }

  private push(li: HTMLLIElement) {
    this.list.prepend(li);
    while (this.list.childElementCount > MAX_LINES) this.list.lastElementChild?.remove();
    const fade = window.setTimeout(() => {
      this.timers.delete(fade);
      li.classList.add('is-fading');
      const gone = window.setTimeout(() => {
        this.timers.delete(gone);
        li.remove();
      }, FADE_MS);
      this.timers.add(gone);
    }, SHOW_MS);
    this.timers.add(fade);
  }

  /** `self` is the local login, used to word the spoken line; null when unknown. */
  kill(line: KillLine, self: string | null) {
    const li = document.createElement('li');
    li.className = 'arena-feed__line arena-glass';
    li.classList.toggle('is-mine', line.mine);
    const suicide = line.killer === null || line.killer === line.victim;
    const icon = document.createElement('span');
    icon.className = 'arena-feed__icon';
    icon.title = weaponName(this.labels, line.weapon);
    if (suicide) {
      icon.append(iconEl(killIcon('skull')));
      li.classList.add('is-suicide');
      li.append(icon, this.name(line.victim, 'is-victim'));
    } else {
      icon.append(iconEl(killIcon(ICON[line.weapon])));
      li.append(this.name(line.killer!, 'is-killer'), icon, this.name(line.victim, 'is-victim'));
    }
    this.push(li);
    // The death card speaks the local player's own death; this speaks their frags.
    if (line.mine && !suicide && line.victim !== self)
      this.live.textContent = format(this.labels.you_fragged, {
        login: shortLogin(line.victim),
        weapon: weaponName(this.labels, line.weapon),
      });
  }

  quick(login: string, text: string) {
    const li = document.createElement('li');
    li.className = 'arena-feed__line arena-feed__line--quick arena-glass';
    const icon = document.createElement('span');
    icon.className = 'arena-feed__icon';
    icon.append(iconEl(bubbleIcon(16)));
    const msg = document.createElement('span');
    msg.className = 'arena-feed__quick';
    msg.textContent = text;
    li.append(icon, this.name(login, 'is-killer'), msg);
    this.push(li);
  }

  dispose() {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.clear();
  }
}
