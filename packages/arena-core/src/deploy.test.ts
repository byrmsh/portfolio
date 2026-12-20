import { describe, expect, it } from 'vitest';
import { Buttons, DEPLOY, type WeaponSlot } from './constants.ts';
import { DEPLOY_IDLE, deployInput, type DeployState } from './deploy.ts';

/** The buttons the weapons get for each input of a run. */
function run(steps: { weapon: WeaponSlot; buttons?: number; neutral?: boolean }[]) {
  let d: DeployState = DEPLOY_IDLE;
  return steps.map((s) => {
    const r = deployInput(d, s.buttons ?? Buttons.Fire, s.weapon, s.neutral);
    d = r.next;
    return r.buttons;
  });
}

describe('deployInput', () => {
  it('lets the first input of a life attack: a respawn starts with no lockout', () => {
    expect(run([{ weapon: 3 }])).toEqual([Buttons.Fire]);
  });

  it('holds Fire and Alt for DEPLOY.lockout inputs after a switch, then lets them through', () => {
    const both = Buttons.Fire | Buttons.Alt | Buttons.Jump;
    const out = run([
      { weapon: 3, buttons: both },
      ...Array.from({ length: DEPLOY.lockout + 1 }, () => ({ weapon: 2 as const, buttons: both })),
    ]);
    expect(out[0]).toBe(both);
    // The switch input and the next lockout - 1 are held; other buttons pass.
    for (let i = 1; i <= DEPLOY.lockout; i++) expect(out[i]).toBe(Buttons.Jump);
    expect(out[DEPLOY.lockout + 1]).toBe(both);
  });

  it('treats the weapon already out as no switch', () => {
    expect(run([{ weapon: 3 }, { weapon: 3 }, { weapon: 3 }])).toEqual([
      Buttons.Fire,
      Buttons.Fire,
      Buttons.Fire,
    ]);
  });

  it('restarts the lockout on a switch inside it, so toggling never attacks', () => {
    const steps = Array.from({ length: 200 }, (_, i) => ({
      weapon: (Math.floor(i / 3) % 2 ? 2 : 3) as WeaponSlot,
    }));
    // The first three inputs draw slot 3 from spawn, before any switch.
    expect(run(steps).slice(3)).not.toContain(Buttons.Fire);
  });

  it('freezes on a neutral input', () => {
    const out = run([
      { weapon: 3 },
      { weapon: 1 },
      ...Array.from({ length: 30 }, () => ({ weapon: 1 as const, neutral: true })),
      ...Array.from({ length: DEPLOY.lockout - 1 }, () => ({ weapon: 1 as const })),
      { weapon: 1 },
    ]);
    expect(out.at(-2)).toBe(0);
    expect(out.at(-1)).toBe(Buttons.Fire);
  });
});
