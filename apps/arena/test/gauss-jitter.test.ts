// The gauss gun through input jitter: chained charged shots and single charges sent over
// an uneven link (seeded arrival delays, so inputs bunch up after a stall and overflow the
// queue), stepped through the server with the client's predictor run over the same inputs.
// Every shot the client predicts must reach the server with the damage it has on a clean link.

import {
  Buttons,
  dequantPitch,
  dequantYaw,
  moveCmdOf,
  quantPitch,
  quantYaw,
  type ArenaMap,
  type InputMsg,
} from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Predictor } from '../../web/src/scripts/arena/predict.ts';
import { Harness } from './bot.ts';

const MAP: ArenaMap = {
  format: 1,
  version: '0badc0de',
  plan: null,
  bounds: { minX: -1000, minY: 0, minZ: -1000, maxX: 1000, maxY: 40, maxZ: 1000 },
  statics: [],
  spawns: [{ x: 0, z: 0, yaw: 0 }],
  pickups: [],
  props: [],
};

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ticks late each input arrives: none, or 0 to 5 with half of them on time. */
type Link = 'clean' | 'rough';
const lateBy = (link: Link, x: number) =>
  link === 'clean' ? 0 : x < 0.5 ? 0 : x < 0.7 ? 1 : x < 0.85 ? 2 : x < 0.95 ? 3 : 5;

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

/**
 * One player sends `alt(i)` for `ticks` inputs, aimed down and back, jump held and moving
 * when `move`; then the link drains. Returns the charged shots' damage on the server and
 * as the client predicted them.
 */
async function fly(o: { link: Link; ticks: number; alt: (i: number) => boolean; move: boolean }) {
  h = await Harness.start({ map: MAP });
  const bot = await h.joined();
  const room = h.arena.room;
  const p = room.players[bot.you]!;
  p.protectUntil = 0;
  const next = rng(7);
  const pred = new Predictor(room.world, () => 0);
  await h.step(1);
  bot.drain('snapshot');
  pred.reset(p.state);
  const yaw = dequantYaw(quantYaw(Math.PI));
  const pitch = dequantPitch(quantPitch(-1));
  const server: number[] = [];
  const client: number[] = [];
  const pending: { at: number; input: Partial<InputMsg> }[] = [];
  let seq = bot.seq;
  let last = 0;
  for (let i = 0; i < o.ticks + 10; i++) {
    if (i < o.ticks) {
      const buttons = (o.alt(i) ? Buttons.Alt : 0) | Buttons.Jump;
      const forward = o.move ? 127 : 0;
      seq = (seq + 1) & 0xffff;
      const shot = pred.apply(seq, moveCmdOf({ buttons, forward, side: 0, yaw }), [], {
        buttons,
        weapon: 2,
        yaw,
        pitch,
      });
      if (shot?.fire?.charged) client.push(Math.round(shot.fire.damage));
      last = Math.max(last, i + lateBy(o.link, next()));
      pending.push({
        at: last,
        input: { seq, viewTick: room.tick, buttons, yaw, pitch, forward, side: 0, weapon: 2 },
      });
    }
    while (pending.length && pending[0].at <= i) {
      const { input } = pending.shift()!;
      bot.seq = (input.seq! - 1) & 0xffff;
      bot.input(input);
    }
    await h.step(1);
    for (const s of bot.drain('snapshot')) {
      for (const e of s.events)
        if (e.kind === 'beam' && e.player === bot.you && e.charged)
          server.push(Math.round(e.damage));
      if (s.self.alive) pred.reconcile(s.self, s.ackSeq, []);
    }
    p.health = 100000;
  }
  return { server, client };
}

describe('gauss shots through input jitter', () => {
  const chains: [string, (i: number) => boolean, boolean][] = [
    ['spin-up length holds, standing', (i) => i % 16 < 15, false],
    ['20-input holds, moving', (i) => i % 21 < 20, true],
    ['full charges, moving', (i) => i % 46 < 45, true],
    ['mashed Alt, moving', (i) => i % 4 < 2, true],
  ];
  for (const [name, alt, move] of chains)
    it(`fires every predicted shot of a chain at clean-link damage: ${name}`, async () => {
      const clean = await fly({ link: 'clean', ticks: 150, alt, move });
      await h!.close();
      h = null;
      const rough = await fly({ link: 'rough', ticks: 150, alt, move });
      expect(clean.server.length).toBeGreaterThan(2);
      expect(rough.client).toEqual(clean.client);
      expect(rough.server).toEqual(rough.client);
      expect(rough.server).toEqual(clean.server);
    }, 30000);

  it('gives a charge its full damage for every hold length on a rough link', async () => {
    const holds = [9, 15, 24, 30, 45];
    const starts: number[] = [];
    let t = 0;
    for (const hold of holds)
      for (let k = 0; k < 3; k++) {
        starts.push(t + 20, t + 20 + hold);
        t += 20 + hold + 40;
      }
    const alt = (i: number) => {
      for (let k = 0; k < starts.length; k += 2)
        if (i >= starts[k] && i < starts[k + 1]) return true;
      return false;
    };
    const { server, client } = await fly({ link: 'rough', ticks: t, alt, move: true });
    const want = holds.flatMap((hold) =>
      Array(3).fill(Math.round((200 * Math.min(Math.max(hold, 15), 45)) / 45)),
    );
    expect(server).toEqual(want);
    expect(client).toEqual(want);
  }, 30000);
});
