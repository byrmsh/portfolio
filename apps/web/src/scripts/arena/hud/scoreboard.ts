// The scoreboard: an orange-headed panel shown while Tab is held (or pinned
// open with the 44 px touch toggle). It is a real <table> whose caption holds
// the π emblem, the title and the player count. Rows sort by frags, then
// deaths, then join order (lib/arena/score.ts); the own row is highlighted.

import { MATCH } from '@portfolio/arena-core';
import { shortLogin, sortScore } from '../../../lib/arena/score';
import { emblemSvg } from './emblem';
import { format, type ArenaLabels } from './labels';

export interface ScoreRowIn {
  login: string;
  avatar: string;
  frags: number;
  deaths: number;
  ping: number;
  me: boolean;
}

const AVATAR_HOST = 'https://avatars.githubusercontent.com/';

/** A stable hue per login for the avatar fallback tile. */
function hue(login: string): number {
  let h = 0;
  for (let i = 0; i < login.length; i++) h = (h * 31 + login.charCodeAt(i)) >>> 0;
  return h % 360;
}

export class Scoreboard {
  readonly el: HTMLDivElement;
  private readonly count: HTMLSpanElement;
  private readonly body: HTMLTableSectionElement;
  private open = false;

  constructor(private readonly labels: ArenaLabels) {
    this.el = document.createElement('div');
    this.el.className = 'arena-score';
    this.el.hidden = true;

    const table = document.createElement('table');
    table.className = 'arena-score__table';
    const caption = document.createElement('caption');
    caption.className = 'arena-score__caption';
    const title = document.createElement('span');
    title.className = 'arena-score__title';
    title.textContent = labels.scoreboard;
    this.count = document.createElement('span');
    this.count.className = 'arena-score__count';
    const head = document.createElement('div');
    head.className = 'arena-score__head';
    head.append(emblemSvg(28), title, this.count);
    caption.append(head);

    const hr = table.createTHead().insertRow();
    for (const [text, cls] of [
      [labels.col_player, 'is-player'],
      [labels.col_frags, 'is-num'],
      [labels.col_deaths, 'is-num'],
      [labels.col_ping, 'is-num is-ping'],
    ]) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.className = cls;
      th.textContent = text;
      hr.append(th);
    }
    this.body = table.createTBody();
    table.prepend(caption);
    this.el.append(table);
  }

  get isOpen() {
    return this.open;
  }

  setOpen(open: boolean) {
    this.open = open;
    this.el.hidden = !open;
  }

  /** Rows arrive in join order. */
  rows(rows: readonly ScoreRowIn[]) {
    this.count.textContent = format(this.labels.players, { n: rows.length, max: MATCH.maxPlayers });
    const sorted = sortScore(rows);
    while (this.body.rows.length > sorted.length) this.body.deleteRow(-1);
    sorted.forEach((row, i) => {
      const tr = this.body.rows[i] ?? this.makeRow();
      tr.classList.toggle('is-me', row.me);
      const [player, frags, deaths, ping] = Array.from(tr.cells);
      this.fillPlayer(player, row);
      frags.textContent = String(row.frags);
      deaths.textContent = String(row.deaths);
      ping.textContent = String(Math.round(row.ping));
    });
  }

  private makeRow(): HTMLTableRowElement {
    const tr = this.body.insertRow();
    const th = document.createElement('th');
    th.scope = 'row';
    th.className = 'is-player';
    const avatar = document.createElement('span');
    avatar.className = 'arena-score__avatar';
    const name = document.createElement('span');
    name.className = 'arena-score__login';
    const who = document.createElement('div');
    who.className = 'arena-score__who';
    who.append(avatar, name);
    th.append(who);
    tr.append(th);
    for (const cls of ['is-num', 'is-num', 'is-num is-ping']) tr.insertCell().className = cls;
    return tr;
  }

  private fillPlayer(cell: HTMLTableCellElement, row: ScoreRowIn) {
    const who = cell.firstElementChild as HTMLDivElement;
    const avatar = who.firstElementChild as HTMLSpanElement;
    const name = who.lastElementChild as HTMLSpanElement;
    name.textContent = shortLogin(row.login);
    if (row.login.length > 16) name.title = row.login;
    else name.removeAttribute('title');
    if (avatar.dataset.login === row.login && avatar.dataset.src === row.avatar) return;
    avatar.dataset.login = row.login;
    avatar.dataset.src = row.avatar;
    avatar.replaceChildren();
    avatar.style.setProperty('--hue', String(hue(row.login)));
    const initial = document.createElement('span');
    initial.className = 'arena-score__initial';
    initial.textContent = (Array.from(row.login)[0] ?? '?').toUpperCase();
    avatar.append(initial);
    // Only GitHub's avatar host is loaded, so a bad value cannot point anywhere else.
    if (row.avatar.startsWith(AVATAR_HOST)) {
      const img = document.createElement('img');
      img.alt = '';
      img.width = 24;
      img.height = 24;
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove(), { once: true });
      img.src = row.avatar;
      avatar.append(img);
    }
  }
}
