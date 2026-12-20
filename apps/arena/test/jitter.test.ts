// Unit tests of the input jitter buffer (Player.takeInputs): one input per
// tick through uneven arrivals, repeats that stand in for late seqs, and the
// caps that keep a burst from speeding anyone up.

import { Buttons, type InputMsg, type PlayerState } from '@portfolio/arena-core';
import { describe, expect, it } from 'vitest';
import { Player } from '../src/player.ts';

const input = (seq: number, o: Partial<InputMsg> = {}): InputMsg => ({
  type: 'input',
  seq,
  viewTick: 0,
  viewFrac: 0,
  buttons: 0,
  yaw: 0,
  pitch: 0,
  forward: 127,
  side: 0,
  weapon: 1,
  ...o,
});

/** A player fed by `send` and ticked like tick.ts does: acks follow every non-neutral input. */
function rig() {
  const p = new Player(0, 1, 'tester', null, {} as PlayerState, 0, 0);
  let seq = 0;
  let now = 0;
  const log: { n: number; repeat: boolean; inputs: InputMsg[] }[] = [];
  return {
    p,
    log,
    send(o: Partial<InputMsg> = {}) {
      seq = (seq + 1) & 0xffff;
      p.offer(input(seq, o), now);
      return seq;
    },
    tick() {
      now += 1000 / 30;
      const r = p.takeInputs();
      for (const i of r.inputs) if (!r.neutral) p.ackSeq = i.seq;
      log.push({ n: r.inputs.length, repeat: r.repeat, inputs: r.inputs });
      return r;
    },
  };
}

describe('input jitter buffer', () => {
  it('consumes one input per tick at once from a steady sender', () => {
    const r = rig();
    for (let t = 0; t < 60; t++) {
      const s = r.send();
      expect(r.tick().inputs.map((i) => i.seq)).toEqual([s]);
    }
    expect(r.p.depth).toBe(0);
  });

  it('simulates exactly one command every tick when arrivals bunch up', () => {
    const r = rig();
    // 30 inputs a second on average, arriving in clumps of 1, 0, 2, 1, 0, 2 per tick.
    const pattern = [1, 0, 2, 1, 0, 2];
    let deepest = 0;
    for (let t = 0; t < 300; t++) {
      for (let k = 0; k < pattern[t % pattern.length]; k++) r.send();
      r.tick();
      deepest = Math.max(deepest, r.p.depth);
    }
    // After the first dry spells deepen it, no tick stands still and none runs two commands.
    const steady = r.log.slice(30);
    expect(steady.every((e) => e.n === 1)).toBe(true);
    expect(deepest).toBeGreaterThan(0);
    expect(deepest).toBeLessThanOrEqual(2);
  });

  it('repeats a moving command without its presses, acked as the late seq it stands in for', () => {
    const r = rig();
    r.send();
    r.tick();
    r.send({ buttons: Buttons.Alt | Buttons.Jump });
    r.tick();
    // Its next input is late: the tick repeats the last one, Alt cleared.
    const rep = r.tick();
    expect(rep.repeat).toBe(true);
    expect(rep.inputs[0].buttons).toBe(Buttons.Jump);
    expect(rep.inputs[0].forward).toBe(127);
    expect(r.p.ackSeq).toBe(3);
    // The late input for seq 3 arrives with a click; it is dropped and its Fire rides on seq 4.
    r.send({ buttons: Buttons.Fire });
    r.send();
    r.send();
    const next = r.tick();
    expect(next.repeat).toBe(false);
    expect(next.inputs.map((i) => [i.seq, i.buttons])).toEqual([[4, Buttons.Fire]]);
    // The dry tick deepened the buffer by one.
    expect(r.p.depth).toBe(1);
  });

  it('fires a carried click with the aim and view tick of the input that clicked', () => {
    const r = rig();
    r.send();
    r.tick();
    r.send();
    r.tick();
    expect(r.tick().repeat).toBe(true);
    // Seq 3 clicked aiming at 0.5 and is dropped; seq 4 has flicked on to 0.9.
    r.send({ buttons: Buttons.Fire, yaw: 0.5, pitch: 0.1, viewTick: 40, viewFrac: 128 });
    r.send({ buttons: Buttons.Fire, yaw: 0.9, pitch: 0.2, viewTick: 41, viewFrac: 0 });
    r.send({ yaw: 1.2 });
    const [carried] = r.tick().inputs;
    expect(carried.seq).toBe(4);
    expect(carried.buttons & Buttons.Fire).toBe(Buttons.Fire);
    expect([carried.yaw, carried.pitch, carried.viewTick, carried.viewFrac]).toEqual([
      0.5, 0.1, 40, 128,
    ]);
    // The next input aims as sent.
    expect(r.tick().inputs[0].yaw).toBe(1.2);
  });

  it('carries no held Alt into the input that releases it', () => {
    // A gauss charge held through a dry tick: the late seq 3 still holds Alt and is dropped,
    // and seq 4 lets go. The release must fire on seq 4, as the client predicted it.
    const r = rig();
    r.send({ buttons: Buttons.Alt });
    r.tick();
    r.send({ buttons: Buttons.Alt });
    r.tick();
    expect(r.tick().repeat).toBe(true);
    r.send({ buttons: Buttons.Alt });
    r.send();
    r.send();
    const next = r.tick();
    expect(next.inputs.map((i) => [i.seq, i.buttons])).toEqual([[4, 0]]);
  });

  it('still carries a click made entirely inside dropped inputs', () => {
    const r = rig();
    for (let t = 0; t < 10; t++) {
      r.send();
      r.tick();
    }
    // A burst: the oldest inputs are dropped, and the one click among them rides on.
    r.send();
    r.send({ buttons: Buttons.Alt });
    r.send();
    r.send();
    r.send();
    const next = r.tick();
    expect(next.inputs).toHaveLength(1);
    expect(next.inputs[0].buttons & Buttons.Alt).toBe(Buttons.Alt);
  });

  it('repeats at most twice, and never a command that stands still', () => {
    const r = rig();
    r.send();
    r.tick();
    const kinds = Array.from({ length: 5 }, () => r.tick().repeat);
    expect(kinds).toEqual([true, true, false, false, false]);

    const still = rig();
    still.send({ forward: 0 });
    still.tick();
    expect(still.tick().inputs).toHaveLength(0);
  });

  it('keeps inputs after a long stop and does not deepen for it', () => {
    const r = rig();
    r.send();
    r.tick();
    for (let t = 0; t < 10; t++) r.tick();
    const ack = r.p.ackSeq;
    const s = r.send({ buttons: Buttons.Fire, forward: 0 });
    // Seq 2 and 3 were stood in for by the repeats, but the client had stopped: this one is seq 2 and is kept.
    expect(s).toBeLessThanOrEqual(ack);
    const t = r.tick();
    expect(t.inputs.map((i) => i.seq)).toEqual([s]);
    expect(r.p.depth).toBe(0);
  });

  it('never runs more than one command a tick from a burst, dropping the excess', () => {
    const r = rig();
    for (let t = 0; t < 10; t++) {
      r.send();
      r.tick();
    }
    for (let k = 0; k < 30; k++) r.send();
    let moved = 0;
    for (let t = 0; t < 10; t++) moved += r.tick().inputs.length;
    expect(Math.max(...r.log.slice(10).map((e) => e.n))).toBe(1);
    expect(moved).toBeLessThanOrEqual(10);
  });

  it('shrinks the hold-back after a calm spell', () => {
    const r = rig();
    // Two short dry spells deepen it to 2.
    for (const gap of [1, 1]) {
      r.send();
      r.tick();
      for (let t = 0; t < gap; t++) r.tick();
      for (let t = 0; t < 4; t++) {
        r.send();
        r.tick();
      }
    }
    expect(r.p.depth).toBe(2);
    for (let t = 0; t < 400; t++) {
      r.send();
      r.tick();
    }
    expect(r.p.depth).toBe(0);
  });
});
