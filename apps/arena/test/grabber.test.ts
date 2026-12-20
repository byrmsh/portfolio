// Integration tests of the gravity grabber and the props (plan section 5, L1
// slice 5, and Revision 3): grab range, punt speed and impact damage, the
// heavy-prop slowdown, prop flying, the stand drop and the world ceiling.

import {
  Buttons,
  impactDamage,
  MOVE,
  PROPS,
  roundState,
  WORLD,
  type Aabb,
  type ArenaMap,
  type GameEvent,
  type MapProp,
} from '@portfolio/arena-core';
import { afterEach, describe, expect, it } from 'vitest';
import { STAND_DROP_TICKS } from '../src/grabber.ts';
import { Harness, OPEN_MAP, type Bot } from './bot.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const DOWN = -Math.PI / 2 + 0.01;

function mapWith(props: Omit<MapProp, 'id'>[], statics: Aabb[] = []): ArenaMap {
  return {
    ...OPEN_MAP,
    statics: [...OPEN_MAP.statics, ...statics],
    props: props.map((p, id) => ({ ...p, id })),
  };
}

function player(bot: Bot) {
  return h.arena.room.players[bot.you]!;
}

function place(bot: Bot, x: number, z: number, y = 0) {
  const p = player(bot);
  p.state = roundState({ ...p.state, x, y, z, vx: 0, vy: 0, vz: 0, onGround: true });
  p.protectUntil = 0;
}

function events(bot: Bot): GameEvent[] {
  return bot.drain('snapshot').flatMap((s) => s.events);
}

/** Pitch that looks from A's eye (standing at the origin) at a point `d` m ahead and `dy` m below the eye. */
const pitchTo = (d: number, dy: number) => -Math.atan2(dy, d);

async function start(props: Omit<MapProp, 'id'>[], bots = 1, statics: Aabb[] = []): Promise<Bot[]> {
  h = await Harness.start({ map: mapWith(props, statics) });
  const out: Bot[] = [];
  for (let i = 0; i < bots; i++) out.push(await h.joined());
  place(out[0], 0, 0);
  if (out[1]) place(out[1], 40, 40);
  await h.step(2);
  for (const b of out) events(b);
  return out;
}

describe('grab', () => {
  it('grabs a crate 2.8 m away within 10 degrees', async () => {
    // Crate centre 2.5 m ahead and 1.28 m below the eye: 2.81 m away.
    const [a] = await start([{ kind: 'crate', x: 0, y: 0.35, z: -2.5, yaw: 0 }]);
    const pitch = pitchTo(2.5, MOVE.eyeStand - 0.35) - (8 * Math.PI) / 180;
    a.input({ buttons: Buttons.Alt, pitch, weapon: 2 });
    await h.step(1);
    expect(events(a)).toContainEqual(expect.objectContaining({ kind: 'grab', player: a.you }));
    expect(player(a).held).toBe(0);
  });

  it('does not grab a crate 3.5 m away; Alt pulls it instead', async () => {
    const d = Math.sqrt(3.5 ** 2 - (MOVE.eyeStand - 0.35) ** 2);
    const [a] = await start([{ kind: 'crate', x: 0, y: 0.35, z: -d, yaw: 0 }]);
    a.input({ buttons: Buttons.Alt, pitch: pitchTo(d, MOVE.eyeStand - 0.35), weapon: 2 });
    await h.step(1);
    expect(kinds(events(a))).not.toContain('grab');
    expect(player(a).held).toBe(-1);
    const crate = h.arena.room.props[0];
    expect(crate.z).toBeGreaterThan(-d + 0.1);
  });

  it('does not grab outside the 10 degree cone', async () => {
    const [a] = await start([{ kind: 'crate', x: 0, y: 0.35, z: -2.5, yaw: 0 }]);
    const pitch = pitchTo(2.5, MOVE.eyeStand - 0.35) + (15 * Math.PI) / 180;
    a.input({ buttons: Buttons.Alt, pitch, weapon: 2 });
    await h.step(1);
    expect(player(a).held).toBe(-1);
  });
});

const kinds = (es: GameEvent[]) => es.map((e) => e.kind);

describe('punt', () => {
  it('sends a bin off at 16 m/s and hurts B by impactDamage', async () => {
    // The bin stands on a table, its centre at eye height, so the punt flies level at B.
    const table = MOVE.eyeStand - PROPS.bin.half[1];
    const [a, b] = await start([{ kind: 'bin', x: 0, y: MOVE.eyeStand, z: -2, yaw: 0 }], 2, [
      { minX: -0.5, minY: 0, minZ: -2.5, maxX: 0.5, maxY: table, maxZ: -1.5 },
    ]);
    place(b, 0, -5);
    await h.step(1);
    events(a);
    a.input({ buttons: Buttons.Fire, pitch: 0, weapon: 2 });
    await h.step(1);
    const punt = events(a).find((e) => e.kind === 'punt');
    expect(punt).toMatchObject({ player: a.you, prop: 0, launched: false });
    expect(punt && punt.kind === 'punt' && punt.speed).toBeCloseTo(16, 5);
    const bin = h.arena.room.props[0];
    expect(Math.hypot(bin.vx, bin.vy, bin.vz)).toBeCloseTo(16, 0);
    const es: GameEvent[] = [];
    for (let i = 0; i < 10 && player(b).health === 100; i++) {
      await h.step(1);
      es.push(...events(a));
    }
    const impact = es.find((e) => e.kind === 'impact' && e.surface === 'flesh');
    const hit = es.find((e) => e.kind === 'hit' && e.victim === b.you);
    expect(impact).toBeDefined();
    expect(hit).toMatchObject({ attacker: a.you, weapon: 'prop' });
    const rel = impact && impact.kind === 'impact' ? impact.speed : 0;
    expect(100 - player(b).health).toBe(impactDamage(PROPS.bin.mass, rel));
    // Below the head-on 20 of client research 3.3: the bin meets B above his centre.
    expect(100 - player(b).health).toBeGreaterThanOrEqual(10);
  });
});

describe('holding', () => {
  async function walkHolding(kind: 'crate' | 'bench'): Promise<number> {
    const [a] = await start([{ kind, x: 0, y: PROPS[kind].half[1], z: -1.6, yaw: 0 }]);
    a.input({ buttons: Buttons.Alt, pitch: pitchTo(1.6, MOVE.eyeStand), weapon: 2 });
    await h.step(1);
    expect(player(a).held).toBe(0);
    // Walk sideways (+X) holding the prop ahead, for a second.
    const x0 = player(a).state.x;
    a.hold({ side: 127, weapon: 2, pitch: -0.2 });
    await h.step(30);
    a.hold(null);
    expect(player(a).held).toBe(0);
    return player(a).state.x - x0;
  }

  it('slows the holder to 0.75 only for props of 50 kg and over', async () => {
    const light = await walkHolding('crate');
    await h.close();
    const heavy = await walkHolding('bench');
    expect(light).toBeGreaterThan(7);
    expect(heavy / light).toBeGreaterThan(0.7);
    expect(heavy / light).toBeLessThan(0.8);
  });
});

describe('prop flying (Revision 3)', () => {
  /** A on top of a crate at (5, 5), looking straight down. */
  async function onCrate(): Promise<Bot> {
    const [a] = await start([{ kind: 'crate', x: 5, y: 0.35, z: 5, yaw: 0 }]);
    place(a, 5, 5, 0.7);
    await h.step(1);
    expect(player(a).state.y).toBeCloseTo(0.7, 2);
    return a;
  }

  it('drops a held prop that carries its holder for more than standDropMs', async () => {
    const a = await onCrate();
    a.input({ buttons: Buttons.Alt, pitch: DOWN, weapon: 2 });
    await h.step(1);
    expect(player(a).held).toBe(0);
    events(a);
    let ticks = 0;
    a.hold({ pitch: DOWN, weapon: 2 });
    while (player(a).held === 0 && ticks < 60) {
      await h.step(1);
      ticks++;
    }
    a.hold(null);
    expect(player(a).held).toBe(-1);
    expect(ticks).toBeGreaterThanOrEqual(STAND_DROP_TICKS - 1);
    expect(ticks).toBeLessThanOrEqual(STAND_DROP_TICKS + 3);
    expect(events(a)).toContainEqual(expect.objectContaining({ kind: 'drop', player: a.you }));
    // It lifted A while it held.
    expect(player(a).state.y).toBeGreaterThan(1);
  });

  it('climbs at least 3 m in 5 s by dropping and regrabbing a crate underfoot', async () => {
    const a = await onCrate();
    const y0 = player(a).state.y;
    let top = y0;
    let pressed = false;
    for (let t = 0; t < 150; t++) {
      const p = player(a);
      // Grab whenever Alt may act and nothing is held; drop just before the stand drop would.
      const wantPress =
        h.arena.room.tick + 1 >= p.altReadyTick &&
        (p.held < 0 || p.standTicks >= STAND_DROP_TICKS - 2);
      const press: boolean = wantPress && !pressed;
      a.input({ buttons: press ? Buttons.Alt : 0, pitch: DOWN, weapon: 2 });
      pressed = press;
      await h.step(1);
      top = Math.max(top, player(a).state.y);
    }
    expect(top - y0).toBeGreaterThanOrEqual(3);
    expect(player(a).alive).toBe(true);
  });
});

describe('the world box', () => {
  it('stops a player at the 40 m ceiling', async () => {
    const [a] = await start([]);
    const p = player(a);
    p.state = roundState({ ...p.state, y: WORLD.ceiling - 3, vy: 30, onGround: false });
    let top = 0;
    for (let i = 0; i < 20; i++) {
      await h.step(1);
      top = Math.max(top, player(a).state.y + MOVE.hullStand);
    }
    expect(top).toBeLessThanOrEqual(WORLD.ceiling + 1e-3);
    expect(top).toBeGreaterThan(WORLD.ceiling - 0.05);
  });
});
