// Player settings, kept in localStorage arena:settings (plan section 3.11).
// The HUD edits the same shape (HudSettings).

import { DEFAULT_SETTINGS, type HudSettings } from './hud/cards';

export type ArenaSettings = HudSettings;
export const SETTINGS_KEY = 'arena:settings';

const clampNum = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

/** Reads and validates the stored settings; anything missing or malformed takes its default. */
export function loadSettings(storage: Pick<Storage, 'getItem'> = localStorage): ArenaSettings {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SETTINGS_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') raw = parsed as Record<string, unknown>;
  } catch {
    // keep the defaults
  }
  const d = DEFAULT_SETTINGS;
  return {
    sensitivity: clampNum(raw.sensitivity, 0.1, 5, d.sensitivity),
    invertY: bool(raw.invertY, d.invertY),
    fov: clampNum(raw.fov, 70, 110, d.fov),
    keyboardLook: bool(raw.keyboardLook, d.keyboardLook),
    bob: bool(raw.bob, d.bob),
    volume: clampNum(raw.volume, 0, 1, d.volume),
    muted: bool(raw.muted, d.muted),
  };
}

export function saveSettings(
  s: ArenaSettings,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // private mode or full storage: the settings last for this visit
  }
}
