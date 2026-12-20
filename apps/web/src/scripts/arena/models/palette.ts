// Colours of the arena's models. The suit is two constants on purpose: the
// whole look can move to another colour (the site's yellow, say) by changing
// SUIT and SUIT_SHADOW alone.

export const SUIT = '#f97316';
export const SUIT_SHADOW = '#c2410c';
/** Reflective bands round the chest and shins: the footer figure's yellow. */
export const BAND = '#facc15';
/** The site accent: the sleeve patch, the grabber's core, the battery band, spawn decals. */
export const EMERALD = '#10b981';
/** The power battery's glow, and the HUD armour past 100. */
export const POWER_GLOW = '#38bdf8';
export const BOOT = '#52525b';
export const GLOVE = '#71717a';
export const SKIN = '#e9b48c';
export const SKIN_SHADOW = '#d29a72';
export const FRAME = '#27272a';
export const LENS = '#e0f2fe';
export const INK = '#27272a';
export const WHITE = '#fafafa';

/** Hair colours by a hash of the login: browns, blacks and greys. */
export const HAIR = ['#3b2a20', '#5a3e2b', '#1f1b18', '#7a5a3a', '#6b6b6b', '#a8a29e'] as const;

export const CROWBAR_RED = '#dc2626';
export const STEEL = '#a1a1aa';

export const GRABBER_ORANGE = '#ea580c';
export const GRABBER_GREY = '#52525b';
export const GRABBER_DARK = '#3f3f46';

export const WOOD = '#a47148';
export const WOOD_DARK = '#7c5232';
/** A spent shotgun shell: a red hull on a brass head. */
export const SHELL_RED = '#b91c1c';
export const BRASS = '#d4a72c';
export const WOOD_FRAME = '#6b4428';

/** The thrown bombs: the frag's olive drab, the smoke canister and its band, the flash's body. */
export const OLIVE = '#5b6b2f';
export const OLIVE_DARK = '#434f22';
export const SMOKE_GREY = '#8a8f98';
export const SMOKE_BAND = '#38bdf8';
export const FLASH_BODY = '#52525b';

/** The first-aid sign's green (ISO 7010), never a red cross. */
export const AID_GREEN = '#16a34a';

/** The hit flash: instance colours lerp here for 120 ms. */
export const FLASH = '#ff6b6b';

/** A stable index into HAIR for a GitHub login (FNV-1a). */
export function hairIndex(login: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < login.length; i++) {
    h ^= login.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % HAIR.length;
}
