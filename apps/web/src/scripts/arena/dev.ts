// Dev page driver (pages/arena-dev.astro): one button enters the arena, and a
// return from GitHub (arena:resume) opens it on the "Enter the arena" card.

import { DEFAULT_LOCALE, translations } from '../../i18n/translations';
import type { ArenaLabels } from './hud';
import { enterArena, resumeArena } from './index';
import { RESUME_KEY } from './signin';

const labels = translations[DEFAULT_LOCALE].arena as ArenaLabels;
const button = document.querySelector<HTMLButtonElement>('[data-arena-enter]')!;
const out = document.querySelector<HTMLElement>('[data-arena-result]')!;

function run(resume: boolean) {
  const ctx = { figure: button, labels, openedAt: performance.now() };
  out.textContent = 'opening';
  (resume ? resumeArena(ctx) : enterArena(ctx)).then(
    () => (out.textContent = 'open'),
    (e: Error) => (out.textContent = `rejected: ${e.message}`),
  );
}

button.addEventListener('click', () => run(false));
if (sessionStorage.getItem(RESUME_KEY)) run(true);
