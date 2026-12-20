// Small 2D pieces of the explorer UI: the hint bubble that a click on the
// figure opens (the keyboard path in) and a status toast.

let toastEl: HTMLDivElement | null = null;
let toastTimer = 0;

export function showToast(message: string) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'explorer-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('data-explorer-ui', '');
    document.body.append(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl?.classList.remove('is-visible'), 4200);
}

let announceEl: HTMLDivElement | null = null;

/** Tells screen readers without drawing anything, for changes the page already shows (the crowbar in the figure's hand). */
export function announce(message: string) {
  if (!announceEl) {
    announceEl = document.createElement('div');
    announceEl.setAttribute('role', 'status');
    announceEl.setAttribute('data-explorer-ui', '');
    Object.assign(announceEl.style, {
      position: 'fixed',
      width: '1px',
      height: '1px',
      overflow: 'hidden',
      clipPath: 'inset(50%)',
      whiteSpace: 'nowrap',
    });
    document.body.append(announceEl);
  }
  announceEl.textContent = message;
}

let closeHint: (() => void) | null = null;

/** Opens the hint above the figure; `onExplore` runs when its button is pressed. */
export function openHint(
  figure: HTMLElement,
  text: string,
  action: string,
  onExplore: () => void,
  focusButton: boolean,
) {
  if (closeHint) {
    closeHint();
    return;
  }
  const bubble = document.createElement('div');
  bubble.className = 'explorer-hint';
  bubble.id = 'explorer-hint';
  bubble.setAttribute('role', 'dialog');
  bubble.setAttribute('aria-label', text);
  bubble.setAttribute('data-explorer-ui', '');
  const p = document.createElement('p');
  p.textContent = text;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'explorer-hint__button';
  button.textContent = action;
  bubble.append(p, button);
  document.body.append(bubble);
  figure.setAttribute('aria-expanded', 'true');
  figure.setAttribute('aria-controls', bubble.id);

  const place = () => {
    const r = figure.getBoundingClientRect();
    const w = bubble.offsetWidth;
    const left = Math.min(window.innerWidth - w - 12, Math.max(12, r.left + r.width / 2 - w / 2));
    const arrow = r.left + r.width / 2 - left;
    bubble.style.setProperty('--arrow-x', `${arrow}px`);
    bubble.style.left = `${left}px`;
    bubble.style.top = `${r.top + window.scrollY - bubble.offsetHeight - 12}px`;
  };
  place();
  requestAnimationFrame(() => bubble.classList.add('is-visible'));

  const controller = new AbortController();
  const { signal } = controller;
  const close = () => {
    controller.abort();
    bubble.remove();
    figure.setAttribute('aria-expanded', 'false');
    closeHint = null;
  };
  closeHint = close;
  button.addEventListener('click', () => {
    close();
    onExplore();
  });
  window.addEventListener('resize', place, { signal });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      close();
      figure.focus();
    },
    { signal },
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as Node;
      if (!bubble.contains(target) && !figure.contains(target)) close();
    },
    { signal, capture: true },
  );
  if (focusButton) button.focus();
}

export function dismissHint() {
  closeHint?.();
}
