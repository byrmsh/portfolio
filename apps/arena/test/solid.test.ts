// Players are solid hulls to one another on the server: they block, slide,
// stand on heads, spawn clear of one another, and the dead are not solid.

import { MOVE, penetrates, playerBox, roundState, type ArenaMap } from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Harness, OPEN_MAP, type Bot } from './bot.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

function player(bot: Bot) {
  return h.arena.room.players[bot.you]!;
}

/** Puts a bot's player at (x, y, z), at rest and unprotected. */
function place(bot: Bot, x: number, z: number, y = 0) {
  const p = player(bot);
  p.state = roundState({
    ...p.state,
    x,
    y: y + 0.001,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    onGround: y === 0,
    ducked: false,
    duckTicks: 0,
    crouchTicks: 0,
  });
  p.protectUntil = 0;
}

const overlapping = (a: Bot, b: Bot) =>
  penetrates(playerBox(player(a).state), playerBox(player(b).state));

const NORTH = { forward: 127, yaw: 0 };
const SOUTH = { forward: 127, yaw: Math.PI };

async function pair(map: ArenaMap = OPEN_MAP): Promise<{ a: Bot; b: Bot }> {
  h = await Harness.start({ map });
  const a = await h.joined();
  const b = await h.joined();
  return { a, b };
}

describe('solid players', () => {
  it('stops two players running head-on at contact, each having run about as far', async () => {
    const { a, b } = await pair();
    place(a, 0, 3);
    place(b, 0, -3);
    a.hold(NORTH);
    b.hold(SOUTH);
    for (let i = 0; i < 45; i++) {
      await h.step(1);
      expect(overlapping(a, b)).toBe(false);
    }
    const za = player(a).state.z;
    const zb = player(b).state.z;
    expect(za - zb).toBeCloseTo(2 * MOVE.hullHalf, 2);
    // The stepping order rotates, so neither ends far past the middle.
    expect(Math.abs(za + zb)).toBeLessThan(0.4);
  });

  it('lets a player stand on a head, and the one below walk out from under', async () => {
    const { a, b } = await pair();
    place(b, 0, 0);
    place(a, 0, 0, MOVE.hullStand + 0.4);
    a.hold({});
    b.hold({});
    await h.step(20);
    const head = playerBox(player(b).state).maxY;
    expect(player(a).state.onGround).toBe(true);
    expect(player(a).state.y - head).toBeGreaterThanOrEqual(0);
    expect(player(a).state.y - head).toBeLessThan(0.01);
    b.hold({ forward: 127, yaw: Math.PI / 2 });
    await h.step(30);
    expect(player(a).state.y).toBeLessThan(0.01);
    expect(overlapping(a, b)).toBe(false);
  });

  it('does not block with a dead player', async () => {
    const { a, b } = await pair();
    place(a, 0, 3);
    place(b, 0, 0);
    player(b).alive = false;
    player(b).diedAt = h.arena.room.tick;
    a.hold(NORTH);
    await h.step(20);
    expect(player(a).state.z).toBeLessThan(-1);
  });

  it('spawns a second player clear of one standing on the only spawn point', async () => {
    const map: ArenaMap = { ...OPEN_MAP, spawns: [{ x: 0, z: 0, yaw: 0 }] };
    const { a, b } = await pair(map);
    expect(overlapping(a, b)).toBe(false);
    const d = Math.hypot(
      player(a).state.x - player(b).state.x,
      player(a).state.z - player(b).state.z,
    );
    expect(d).toBeGreaterThan(2 * MOVE.hullHalf);
    expect(d).toBeLessThan(2.1);
  });

  it('lets two players placed inside each other walk apart', async () => {
    const { a, b } = await pair();
    place(a, 0, 0);
    place(b, 0, 0);
    a.hold(NORTH);
    b.hold(SOUTH);
    await h.step(15);
    expect(overlapping(a, b)).toBe(false);
    expect(player(b).state.z - player(a).state.z).toBeGreaterThan(2);
  });
});
