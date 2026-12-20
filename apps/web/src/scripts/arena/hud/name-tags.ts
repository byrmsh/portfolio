// Logins floating over other players' heads. The caller projects each head
// to client pixels every frame; tags are pooled and moved with transforms.

import { shortLogin } from '../../../lib/arena/score';

export interface NameTag {
  id: number;
  login: string;
  x: number;
  y: number;
  visible: boolean;
}

export class NameTags {
  readonly el: HTMLDivElement;
  private readonly pool = new Map<number, HTMLDivElement>();

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'arena-tags';
    this.el.setAttribute('aria-hidden', 'true');
  }

  set(tags: readonly NameTag[]) {
    const seen = new Set<number>();
    for (const t of tags) {
      seen.add(t.id);
      let el = this.pool.get(t.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'arena-tag';
        this.pool.set(t.id, el);
        this.el.append(el);
      }
      if (el.dataset.login !== t.login) {
        el.dataset.login = t.login;
        el.textContent = shortLogin(t.login);
      }
      el.hidden = !t.visible;
      if (t.visible)
        el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    for (const [id, el] of this.pool)
      if (!seen.has(id)) {
        el.remove();
        this.pool.delete(id);
      }
  }
}
