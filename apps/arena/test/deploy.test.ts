// The weapon draw on the server (HL1's 0.5 s deploy): a Q macro that spams switches with the
// trigger held never attacks, and a shot on one weapon is at least DEPLOY.lockout ticks from
// the next on another, on a clean link and through input jitter.

import {
  Buttons,
  DEPLOY,
  type ArenaMap,
  type GameEvent,
  type InputMsg,
  type WeaponSlot,
} from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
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

type Link = 'clean' | 'rough';
const lateBy = (link: Link, x: number) =>
  link === 'clean' ? 0 : x < 0.5 ? 0 : x < 0.7 ? 1 : x < 0.85 ? 2 : x < 0.95 ? 3 : 5;

const ATTACKS = new Set(['shotgun', 'beam', 'swing', 'throw']);

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

/** One player sends `plan(i)` for each of `n` inputs over `link`; returns its attack events with their ticks. */
async function play(n: number, link: Link, plan: (i: number) => Partial<InputMsg>) {
  h = await Harness.start({ map: MAP });
  const bot = await h.joined();
  const room = h.arena.room;
  const p = room.players[bot.you]!;
  const r = rng(11);
  const pending: { at: number; o: Partial<InputMsg> }[] = [];
  const out: GameEvent[] = [];
  let seq = bot.seq;
  let last = 0;
  for (let i = 0; i < n + 10; i++) {
    if (i < n) {
      seq = (seq + 1) & 0xffff;
      last = Math.max(last, i + lateBy(link, r()));
      pending.push({ at: last, o: { ...plan(i), seq, viewTick: room.tick } });
    }
    while (pending.length && pending[0].at <= i) {
      const m = pending.shift()!.o;
      bot.seq = (m.seq! - 1) & 0xffff;
      bot.input(m);
    }
    await h.step(1);
    for (const s of bot.drain('snapshot'))
      for (const e of s.events)
        if (ATTACKS.has(e.kind) && 'player' in e && e.player === bot.you) out.push(e);
    p.health = 100000;
  }
  return out;
}

describe('weapon draw', () => {
  const PAIRS: [WeaponSlot, WeaponSlot][] = [
    [3, 2],
    [3, 1],
    [2, 1],
    [3, 4],
  ];
  for (const link of ['clean', 'rough'] as const)
    for (const [w1, w2] of PAIRS)
      for (const held of [Buttons.Fire, Buttons.Alt])
        it(`a Q macro toggling ${w1} and ${w2} every 1 to 3 inputs with ${held === Buttons.Fire ? 'Fire' : 'Alt'} held never attacks (${link})`, async () => {
          const r = rng(w1 * 10 + w2);
          let weapon = w1;
          let next = 0;
          const es = await play(300, link, (i) => {
            // The first input draws w1 from spawn, which is no switch; the macro starts after it.
            if (i > 0 && i >= next) {
              weapon = weapon === w1 ? w2 : w1;
              next = i + 1 + Math.floor(r() * 3);
            }
            return { buttons: held, weapon };
          });
          expect(es.slice(1)).toEqual([]);
        });

  for (const link of ['clean', 'rough'] as const)
    for (const to of [2, 1] as const)
      it(`a shotgun blast then a switch to slot ${to} leaves at least DEPLOY.lockout ticks to its attack (${link})`, async () => {
        // Fire held throughout; the switch comes on the input right after the blast.
        const es = await play(60, link, (i) => ({
          buttons: Buttons.Fire,
          weapon: i === 0 ? 3 : to,
        }));
        const blast = es.find((e) => e.kind === 'shotgun');
        const after = es.find((e) => e.kind !== 'shotgun');
        expect(blast).toBeDefined();
        expect(after).toBeDefined();
        expect(after!.tick - blast!.tick).toBeGreaterThanOrEqual(DEPLOY.lockout);
      });
});
