// Our own HUD icons, drawn for this HUD from simple paths. They paint with
// currentColor (the HUD amber); the cut-outs of the health and battery tiles
// use --arena-icon-ink, white by default. No icon here traces game artwork.

const svg = (viewBox: string, w: number, h: number, body: string) =>
  `<svg viewBox="${viewBox}" width="${w}" height="${h}" aria-hidden="true" focusable="false">${body}</svg>`;

/** A crowbar on its side: chisel end left, claw hook right. 48 by 24. */
export const CROWBAR_PATH =
  'M3.6 20 6.8 16.6H33.5C40.2 16.6 44.6 13.2 44.6 8.7 44.6 5.7 42.3 4.1 39.6 5.3';

export function crowbarIcon(w = 48, h = 24): string {
  return svg(
    '0 0 48 24',
    w,
    h,
    `<path d="${CROWBAR_PATH}" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>` +
      '<path d="M39.6 5.3 37.6 7.6M6.8 16.6 9.8 15.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  );
}

/** The gauss gun: a grip and receiver, a ribbed coil drum, and a long barrel to the right. 48 by 24. */
export function gaussIcon(w = 48, h = 24): string {
  return svg(
    '0 0 48 24',
    w,
    h,
    '<path d="M4 9.5A2.5 2.5 0 0 1 6.5 7H18v9h-5.5l-2 5a1.2 1.2 0 0 1-1.1.7H6.6a.8.8 0 0 1-.7-1.1L7.8 16H6.5A2.5 2.5 0 0 1 4 13.5Z" fill="currentColor"/>' +
      '<rect x="18" y="4" width="11" height="15" rx="3" fill="currentColor"/>' +
      '<path d="M21.5 6.5v10M25.5 6.5v10" stroke="var(--arena-icon-ink, #fff)" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>' +
      '<path d="M29 11.5h16" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>' +
      '<path d="M34 8.5v6M39 8.5v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  );
}

/** The shotgun: a stock left, a receiver over the trigger, a pump grip under a long barrel to the right. 48 by 24. */
export function shotgunIcon(w = 48, h = 24): string {
  return svg(
    '0 0 48 24',
    w,
    h,
    '<path d="M3 13.2 13 9.5H22V15H15.5L13.6 19.4A1.2 1.2 0 0 1 12.5 20.1H10.2A.8.8 0 0 1 9.5 19L11 15.6 4.6 17.4A1.2 1.2 0 0 1 3 16.2Z" fill="currentColor"/>' +
      '<path d="M22 10.4H45.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
      '<rect x="27" y="12.2" width="9" height="4" rx="1.4" fill="currentColor"/>' +
      '<path d="M29.2 13v2.4M31.5 13v2.4M33.8 13v2.4" stroke="var(--arena-icon-ink, #fff)" stroke-width="1" stroke-linecap="round" opacity=".55"/>',
  );
}

/** The frag grenade: an egg body with a rib, the fuze on top and the spoon down the right. 24 by 24. */
export function grenadeIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<ellipse cx="11" cy="14.5" rx="6.5" ry="7.5" fill="currentColor"/>' +
      '<path d="M5 14.5h12" stroke="var(--arena-icon-ink, #fff)" stroke-width="1.4" opacity=".55"/>' +
      '<rect x="8.5" y="3.5" width="5" height="4" rx="1" fill="currentColor"/>' +
      '<path d="M13.5 5h3.5l1.5 2.5v8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="6" cy="4.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/>',
  );
}

/** The smoke canister: a banded cylinder with a puff above it. 24 by 24. */
export function smokeIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<rect x="6.5" y="9" width="9" height="13" rx="1.6" fill="currentColor"/>' +
      '<path d="M6.5 14h9" stroke="var(--arena-icon-ink, #fff)" stroke-width="1.6" opacity=".6"/>' +
      '<rect x="9" y="6.5" width="4" height="2.5" rx=".8" fill="currentColor"/>' +
      '<path d="M13 5.5c1.2-2.4 4.2-2.6 5.4-.6 1.8-.2 2.8 1.6 1.8 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  );
}

/** The flash grenade: a slim canister with rays. 24 by 24. */
export function flashIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<rect x="9" y="9" width="6.5" height="13" rx="1.4" fill="currentColor"/>' +
      '<path d="M9 13.5h6.5M9 17h6.5" stroke="var(--arena-icon-ink, #fff)" stroke-width="1.2" opacity=".6"/>' +
      '<path d="M12.25 2.5v3.5M5.5 4.5l2.3 2.6M19 4.5l-2.3 2.6M3.5 10h2.6M18.4 10H21" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  );
}

/** A crate, for kills by a flying prop. 24 by 24. */
export function crateIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<rect x="3" y="3" width="18" height="18" rx="2" fill="currentColor"/>' +
      '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="var(--arena-icon-ink, #fff)" stroke-width="1.8" stroke-linecap="round" opacity=".7"/>',
  );
}

/** Health: a rounded tile with a white plus (never a red cross). 24 by 24. */
export function healthIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor"/>' +
      '<path d="M10 6.5h4v3.5h3.5v4H14v3.5h-4V14H6.5v-4H10Z" fill="var(--arena-icon-ink, #fff)"/>',
  );
}

/** Armour: a battery with a bolt. 24 by 24. */
export function batteryIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<rect x="1.5" y="5.5" width="18" height="13" rx="3" fill="currentColor"/>' +
      '<rect x="20" y="9.5" width="2.6" height="5" rx="1" fill="currentColor"/>' +
      '<path d="M11.6 7.6 6.8 12.6h3.3l-1.4 3.8 4.9-5.2h-3.3Z" fill="var(--arena-icon-ink, #fff)"/>',
  );
}

/** A skull for suicides and world kills in the kill feed. 24 by 24. */
export function skullIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<path fill="currentColor" fill-rule="evenodd" d="M12 2.8c-4.6 0-7.8 3.2-7.8 7.5 0 2.6 1.2 4.5 3 5.6v3.3c0 .8.6 1.4 1.4 1.4h6.8c.8 0 1.4-.6 1.4-1.4v-3.3c1.8-1.1 3-3 3-5.6 0-4.3-3.2-7.5-7.8-7.5ZM8.9 13.4a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2Zm6.2 0a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2ZM12 13.6l-1.2 2.2h2.4ZM10 17.6h1.1v3H10Zm2.9 0H14v3h-1.1Z"/>',
  );
}

/** A fall: an arrow down onto the ground. 24 by 24. */
export function fallIcon(size = 24): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<path d="M12 3v12m-5-5 5 5 5-5M4 20.5h16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  );
}

/** The scoreboard toggle: a list. 24 by 24. */
export function listIcon(size = 22): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<path d="M9 6.5h11M9 12h11M9 17.5h11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="4.6" cy="6.5" r="1.5" fill="currentColor"/><circle cx="4.6" cy="12" r="1.5" fill="currentColor"/><circle cx="4.6" cy="17.5" r="1.5" fill="currentColor"/>',
  );
}

/** Quick messages: a speech bubble. 24 by 24. */
export function bubbleIcon(size = 22): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<path d="M5 4.5h14a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-7l-4.5 3.5v-3.5H5A2.5 2.5 0 0 1 2.5 15V7A2.5 2.5 0 0 1 5 4.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  );
}

export function leaveIcon(size = 16): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<path d="M19 12H5m7-7-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  );
}

export function githubIcon(size = 18): string {
  return svg(
    '0 0 24 24',
    size,
    size,
    '<path fill="currentColor" d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"/>',
  );
}

export type KillIconKind = 'crowbar' | 'gauss' | 'shotgun' | 'grenade' | 'crate' | 'fall' | 'skull';

export function killIcon(kind: KillIconKind): string {
  switch (kind) {
    case 'crowbar':
      return crowbarIcon(36, 18);
    case 'gauss':
      return gaussIcon(36, 18);
    case 'shotgun':
      return shotgunIcon(36, 18);
    case 'grenade':
      return grenadeIcon(18);
    case 'crate':
      return crateIcon(18);
    case 'fall':
      return fallIcon(18);
    case 'skull':
      return skullIcon(18);
  }
}

/** Parses one of the strings above into an element (all of them are our own constants). */
export function iconEl(markup: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstElementChild as SVGSVGElement;
}
