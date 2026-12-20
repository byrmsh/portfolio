// Weapon draw, after HL1's DefaultDeploy: a switch holds every attack for DEPLOY.lockout
// consumed inputs, and a switch inside that time starts it over. The weapons step on the
// buttons this leaves them, so the server and the client predictor gate them the same way.

import { Buttons, DEPLOY, type WeaponSlot } from './constants.ts';

export interface DeployState {
  /** The weapon out after the last input; 0 before the first input of a life, which is never a switch. */
  weapon: WeaponSlot | 0;
  /** Inputs before an attack may start. */
  readyIn: number;
}

export const DEPLOY_IDLE: DeployState = { weapon: 0, readyIn: 0 };

const ATTACK = Buttons.Fire | Buttons.Alt;

/** The buttons the weapons may act on: Fire and Alt cleared while the drawn weapon is not ready. */
export function deployButtons(d: DeployState, buttons: number): number {
  return d.readyIn > 0 ? buttons & ~ATTACK : buttons;
}

/** A switch to another weapon (re)starts the lockout; the weapon already out is no switch. */
export function deploySwitch(d: DeployState, weapon: WeaponSlot): DeployState {
  if (d.weapon === weapon) return d;
  return { weapon, readyIn: d.weapon === 0 ? d.readyIn : DEPLOY.lockout };
}

/** One consumed input of a living player: the switch, then one input off the lockout unless this input switched. A neutral input freezes it. */
export function deployInput(
  d: DeployState,
  buttons: number,
  weapon: WeaponSlot,
  neutral = false,
): { next: DeployState; buttons: number } {
  if (neutral) return { next: d, buttons: deployButtons(d, buttons) };
  let next = deploySwitch(d, weapon);
  if (next === d && d.readyIn > 0) next = { weapon, readyIn: d.readyIn - 1 };
  return { next, buttons: deployButtons(next, buttons) };
}
