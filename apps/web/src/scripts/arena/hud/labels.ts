// The arena's UI strings (plan appendix A). Lane L2's R7 renders them as JSON
// in <script data-arena-labels>; the HUD only reads the keys below. Every
// string reaches the DOM through textContent, never innerHTML.

export interface ArenaLabels {
  signin_title: string;
  signin_body: string;
  signin_button: string;
  enter: string;
  click_to_play: string;
  tap_to_play: string;
  connecting: string;
  region: string;
  paused: string;
  resume: string;
  settings: string;
  leave: string;
  sensitivity: string;
  invert_y: string;
  fov: string;
  keyboard_look: string;
  bob: string;
  volume: string;
  mute: string;
  health: string;
  armour: string;
  low: string;
  hold: string;
  kg: string;
  pickup_health: string;
  pickup_armour: string;
  fragged_by: string;
  fragged_self: string;
  respawning: string;
  click_respawn: string;
  tap_respawn: string;
  you_fragged: string;
  weapon_crowbar: string;
  weapon_grabber: string;
  weapon_prop: string;
  weapon_fall: string;
  scoreboard: string;
  players: string;
  col_player: string;
  col_frags: string;
  col_deaths: string;
  col_ping: string;
  quick_0: string;
  quick_1: string;
  quick_2: string;
  quick_3: string;
  quick_4: string;
  err_offline: string;
  err_full: string;
  err_too_new: string;
  err_banned: string;
  err_admin_only: string;
  err_updated: string;
  err_updating: string;
  err_replaced: string;
  err_idle: string;
  err_lost: string;
  retry: string;
  reload: string;
  restarting: string;
  [key: string]: string;
}

export function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
}
