// Fall damage against a gauss brake: a fully charged shot fired straight down
// just before, on or just after the landing tick, stepped through the server.

import { Buttons, GAUSS, roundState, type GameEvent } from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Harness, OPEN_MAP, type Bot } from './bot.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

/** Nearly straight down (positive pitch looks up). */
const DOWN = -1.5;

/**
 * One bot falling at 27 m/s (a damaging landing) from `y`, holding a full gauss charge,
 * that releases it on input `release` (0 is the first input stepped). Returns the bot's
 * player after `ticks` ticks and every event seen.
 */
async function brake(y: number, release: number, ticks = 8) {
  h = await Harness.start({ map: OPEN_MAP });
  const bot: Bot = await h.joined();
  const p = h.arena.room.players[bot.you]!;
  p.protectUntil = 0;
  p.state = roundState({ ...p.state, x: 20, y, z: 20, vx: 0, vy: -27, vz: 0, onGround: false });
  p.gauss = { phase: 1, charge: GAUSS.chargeFull, readyIn: 0 };
  const es: GameEvent[] = [];
  const states = [];
  for (let i = 0; i < ticks; i++) {
    bot.input({ weapon: 2, pitch: DOWN, buttons: i < release ? Buttons.Alt : 0 });
    await h.step(1);
    states.push({ ...p.state });
    es.push(...bot.drain('snapshot').flatMap((s) => s.events));
  }
  return { p, es, states };
}

describe('fall damage and the gauss brake', () => {
  it('a brake one tick before the landing tick lands softly', async () => {
    // Input 0 leaves the player 0.29 m up; the shot then takes 25.3 m/s off the fall.
    const { p, es } = await brake(1.2, 0);
    expect(p.alive).toBe(true);
    expect(p.health).toBe(100);
    expect(es.some((e) => e.kind === 'beam')).toBe(true);
  });

  it('a brake on the landing tick counts, though the move ran first', async () => {
    // Input 0 lands at 27.3 m/s. The shot after the move throws the player back up, which
    // is what the shooter's prediction draws (predict.test.ts), so the landing is soft too.
    const { p, states } = await brake(0.3, 0);
    expect(p.alive).toBe(true);
    expect(states[0].onGround).toBe(false);
    expect(states[0].vy).toBeGreaterThan(20);
    expect(p.health).toBe(100);
  });

  it('a brake one or two ticks after the landing tick still counts', async () => {
    for (const release of [1, 2]) {
      const { p } = await brake(0.3, release);
      expect(p.alive).toBe(true);
      expect(p.health).toBe(100);
      await h.close();
    }
  });

  it('a brake three ticks after the landing tick is too late', async () => {
    const { p, es } = await brake(0.3, 3);
    expect(p.health).toBe(90);
    expect(es).toContainEqual(expect.objectContaining({ kind: 'land', damage: 10 }));
  });

  it('counts the grace in the shooter inputs, so a stall after the landing does not cut it short', async () => {
    // The landing input arrives on time; the next two, the release first, stall for two
    // ticks (a 67 ms jitter spike) and arrive together. On the shooter's screen the release
    // came one input after the landing, so it brakes the landing as on a clean link.
    h = await Harness.start({ map: OPEN_MAP });
    const bot: Bot = await h.joined();
    const p = h.arena.room.players[bot.you]!;
    p.protectUntil = 0;
    p.state = roundState({
      ...p.state,
      x: 20,
      y: 0.3,
      z: 20,
      vx: 0,
      vy: -27,
      vz: 0,
      onGround: false,
    });
    p.gauss = { phase: 1, charge: GAUSS.chargeFull, readyIn: 0 };
    const es: GameEvent[] = [];
    bot.input({ weapon: 2, pitch: DOWN, buttons: Buttons.Alt });
    await h.step(1);
    expect(p.state.onGround).toBe(true);
    await h.step(2);
    bot.input({ weapon: 2, pitch: DOWN, buttons: 0 });
    bot.input({ weapon: 2, pitch: DOWN, buttons: 0 });
    for (let i = 0; i < 6; i++) {
      await h.step(1);
      es.push(...bot.drain('snapshot').flatMap((s) => s.events));
    }
    expect(es.some((e) => e.kind === 'beam')).toBe(true);
    expect(p.health).toBe(100);
  });

  it('still takes the damage once the grace has passed in inputs, or the shooter goes quiet', async () => {
    const { p } = await brake(0.3, 3);
    expect(p.health).toBe(90);
    // No input at all after the landing: the damage lands once the server stops waiting.
    h.arena.room.players[p.id]!.health = 100;
    p.state = roundState({ ...p.state, y: 0.3, vy: -27, onGround: false });
    const bot = h.bots[0];
    bot.input({ weapon: 2, pitch: DOWN, buttons: 0 });
    await h.step(1);
    expect(p.health).toBe(100);
    await h.step(40);
    expect(p.health).toBe(90);
  });
});
