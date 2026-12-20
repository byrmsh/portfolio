// The arena's style sheets, as text. Astro links the CSS of every module a
// page might import dynamically into that page's <head>, so a plain
// `import './x.css'` here would load the arena's styles on every page. The
// sheets come in with ?inline instead and go into one <style> element that
// lives only while the arena is open.

import type { Disposer } from '../explorer/scene/disposer';
import hud from './hud/hud.css?inline';
import touch from './touch.css?inline';

/** Adds the arena's styles to the page until `disposer` runs. */
export function mountArenaStyles(disposer: Disposer): void {
  const el = document.createElement('style');
  el.setAttribute('data-arena-styles', '');
  el.textContent = hud + touch;
  document.head.append(el);
  disposer.add(() => el.remove());
}
