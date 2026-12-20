import { describe, expect, it } from 'vitest';
import { Buttons, type WeaponSlot } from './constants.ts';
import {
  decodeClient,
  decodeServer,
  dequantPitch,
  dequantPos,
  dequantYaw,
  encodeClient,
  encodeServer,
  encodeSnapshotShared,
  Msg,
  packQuat,
  patchSnapshot,
  ProtocolError,
  quantPitch,
  quantPos,
  quantYaw,
  unpackQuat,
  Writer,
  type ClientMsg,
  type GameEvent,
  type InputMsg,
  type PlayerView,
  type PropView,
  type SelfState,
  type ServerMsg,
  type SnapshotMsg,
} from './protocol.ts';
import { seqNewer } from './math.ts';
import { rng } from './test-util.ts';

const rand = rng(11);
const f32 = Math.fround;

const self = (): SelfState => ({
  state: {
    x: f32(12.5),
    y: f32(0.151),
    z: f32(-33.25),
    vx: f32(3.1),
    vy: 0,
    vz: f32(-7.9),
    onGround: true,
    ducked: false,
    duckTicks: 3,
    crouchTicks: 7,
    jumpHeld: true,
  },
  alive: true,
  protected: true,
  synth: false,
  health: 87,
  armour: 15,
  weapon: 2,
  gauss: { phase: 1, charge: 290, readyIn: 4, ammo: 37, regenIn: 6 },
  pushed: true,
  attackReadyTick: 51234,
  bombs: { ammo: [3, 0, 2], hold: 17, pinned: 2 },
});

const player = (id: number): PlayerView => ({
  id,
  x: dequantPos(quantPos(rand() * 200 - 100)),
  y: dequantPos(quantPos(rand() * 3)),
  z: dequantPos(quantPos(rand() * 200 - 100)),
  yaw: dequantYaw(quantYaw(rand() * 6)),
  pitch: dequantPitch(quantPitch(rand() * 3 - 1.5)),
  duck: Math.round(rand() * 255) / 255,
  alive: rand() < 0.8,
  protected: rand() < 0.2,
  onGround: rand() < 0.7,
  weapon: (1 + Math.floor(rand() * 4)) as WeaponSlot,
  charging: rand() < 0.3,
});

const prop = (id: number): PropView => {
  const q: [number, number, number, number] = [0, 0, 0, 1];
  unpackQuat(
    packQuat(
      [rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5].map(
        (v, _, a) => v / Math.hypot(...a),
      ) as [number, number, number, number],
    ),
    q,
  );
  return {
    id,
    x: dequantPos(quantPos(rand() * 100)),
    y: dequantPos(quantPos(rand() * 4)),
    z: dequantPos(quantPos(-rand() * 100)),
    q,
  };
};

const events = (n: number): GameEvent[] => {
  const all: GameEvent[] = [
    { kind: 'swing', tick: 100, player: 1, result: 'player' },
    {
      kind: 'hit',
      tick: 101,
      attacker: 1,
      victim: 2,
      amount: 15,
      fromYaw: dequantYaw(quantYaw(2) & ~7),
      weapon: 'gauss',
    },
    {
      kind: 'kill',
      tick: 102,
      killer: 1,
      victim: 2,
      weapon: 'crowbar',
      suicide: false,
      fragDelta: 1,
    },
    {
      kind: 'kill',
      tick: 103,
      killer: null,
      victim: 3,
      weapon: 'fall',
      suicide: true,
      fragDelta: -1,
    },
    { kind: 'spawn', tick: 104, player: 2, yaw: dequantYaw(quantYaw(1)) },
    { kind: 'pickup', tick: 105, player: 4, pickup: 11, amount: 25 },
    {
      kind: 'beam',
      tick: 106,
      player: 4,
      charged: true,
      damage: 133,
      x: dequantPos(quantPos(12.3)),
      y: dequantPos(quantPos(1.63)),
      z: dequantPos(quantPos(-40.2)),
      yaw: dequantYaw(quantYaw(2.5)),
      pitch: dequantPitch(quantPitch(-1.4)),
    },
    { kind: 'overcharge', tick: 107, player: 5 },
    {
      kind: 'shotgun',
      tick: 108,
      player: 3,
      double: true,
      seed: 201,
      x: dequantPos(quantPos(-8.1)),
      y: dequantPos(quantPos(1.63)),
      z: dequantPos(quantPos(22.4)),
      yaw: dequantYaw(quantYaw(4.1)),
      pitch: dequantPitch(quantPitch(0.3)),
    },
    {
      kind: 'kill',
      tick: 109,
      killer: 3,
      victim: 4,
      weapon: 'shotgun',
      suicide: false,
      fragDelta: 1,
    },
    { kind: 'impact', tick: 110, prop: 12, surface: 'wood', speed: 9.5 },
    { kind: 'land', tick: 111, player: 6, damage: 47 },
    { kind: 'quick', tick: 112, player: 7, index: 4 },
    { kind: 'throw', tick: 113, player: 8, bomb: 'flash', lob: true },
    { kind: 'bounce', tick: 114, id: 200, speed: 4.2 },
    {
      kind: 'detonate',
      tick: 115,
      player: 9,
      id: 201,
      bomb: 'smoke',
      x: dequantPos(quantPos(-3.3)),
      y: dequantPos(quantPos(0.06)),
      z: dequantPos(quantPos(77.7)),
    },
    {
      kind: 'hit',
      tick: 116,
      attacker: 1,
      victim: 2,
      amount: 60,
      fromYaw: dequantYaw(quantYaw(1) & ~7),
      weapon: 'grenade',
    },
  ];
  return Array.from({ length: n }, (_, i) => ({ ...all[i % all.length], tick: 1000 + i }));
};

const snapshot = (players: number, props: number, ev: number): SnapshotMsg => ({
  type: 'snapshot',
  tick: 123456,
  ackSeq: 65000,
  full: true,
  self: self(),
  pickups: 0b1010_1111_0000_0101,
  players: Array.from({ length: players }, (_, i) => player(i)),
  props: Array.from({ length: props }, (_, i) => prop(i)),
  bombs: Array.from({ length: Math.min(props, 3) }, (_, i) => ({
    id: 250 + i,
    kind: (i % 3) as 0 | 1 | 2,
    smoking: i === 1,
    x: dequantPos(quantPos(rand() * 100)),
    y: dequantPos(quantPos(rand() * 4)),
    z: dequantPos(quantPos(-rand() * 100)),
    age: i === 1 ? 440 : 0,
  })),
  events: events(ev),
});

const input = (o: Partial<InputMsg> = {}): InputMsg => ({
  type: 'input',
  seq: 65535,
  viewTick: 4_000_000_000,
  viewFrac: 200,
  buttons: Buttons.Fire | Buttons.Jump | Buttons.Paused,
  yaw: dequantYaw(quantYaw(5.5)),
  pitch: dequantPitch(quantPitch(-1.2)),
  forward: 127,
  side: -127,
  weapon: 4,
  bomb: 2,
  ...o,
});

describe('client messages', () => {
  const msgs: ClientMsg[] = [
    { type: 'hello', minor: 1, mapHash: 0xdeadbeef, flags: 1 },
    input(),
    { type: 'respawn' },
    { type: 'quick', index: 4 },
    { type: 'pong', nonce: 4242 },
  ];

  it('round-trip with the documented sizes', () => {
    const sizes = [7, 17, 1, 2, 3];
    msgs.forEach((m, i) => {
      const buf = encodeClient(m);
      expect(buf.length).toBe(sizes[i]);
      expect(decodeClient(buf)).toEqual(m);
      expect(
        decodeClient(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) as ArrayBuffer),
      ).toEqual(m);
    });
  });

  it('clamps -128 move axes to -127', () => {
    const buf = encodeClient(input());
    buf[14] = 0x80; // forward
    buf[15] = 0x80; // side
    const m = decodeClient(buf) as InputMsg;
    expect(m.forward).toBe(-127);
    expect(m.side).toBe(-127);
  });

  it('rejects at least 40 malformed buffers', () => {
    const bad: Uint8Array[] = [new Uint8Array(0)];
    for (const m of msgs) {
      const good = encodeClient(m);
      for (let n = 0; n < good.length; n++) bad.push(good.slice(0, n)); // truncated, including the bare type for multi-byte types
      bad.push(new Uint8Array([...good, 0])); // extended
      bad.push(new Uint8Array([...good, ...good])); // two messages in one frame
    }
    const withByte = (m: ClientMsg, at: number, v: number) => {
      const b = encodeClient(m);
      b[at] = v;
      return b;
    };
    bad.push(withByte(msgs[0], 6, 2), withByte(msgs[0], 6, 0x80)); // unknown hello flags
    bad.push(withByte(input(), 16, 0), withByte(input(), 16, 5), withByte(input(), 16, 255)); // weapon
    bad.push(withByte(input(), 16, 0x31), withByte(input(), 16, 0x42)); // bomb kind
    bad.push(withByte(input(), 8, 0xc5), withByte(input(), 9, 1)); // unknown button bits (bit 7, bit 8)
    bad.push(withByte(msgs[3], 1, 5), withByte(msgs[3], 1, 255)); // quick index
    for (const t of [0x00, 0x06, 0x7f, 0x81, 0x82, 0xff]) bad.push(new Uint8Array([t, 0, 0]));
    const filtered = bad.filter((b) => !(b.length === 1 && b[0] === Msg.Respawn));
    expect(filtered.length).toBeGreaterThanOrEqual(40);
    for (const b of filtered)
      expect(() => decodeClient(b), `buffer ${Array.from(b)}`).toThrow(ProtocolError);
  });

  it('has no message that carries a position', () => {
    const fields = msgs.flatMap((m) => Object.keys(m));
    for (const f of ['x', 'y', 'z', 'pos', 'position', 'vx']) expect(fields).not.toContain(f);
  });
});

describe('server messages', () => {
  it('round-trip every type', () => {
    const msgs: ServerMsg[] = [
      {
        type: 'welcome',
        you: 3,
        tickRate: 30,
        snapshotEvery: 1,
        tick: 99999,
        maxPlayers: 16,
        mapHash: 0xf6aac2f4,
      },
      { type: 'presence', id: 4, joined: true, githubId: 48856944, hair: 5, login: 'octo-cat9' },
      { type: 'presence', id: 4, joined: false },
      {
        type: 'scoreboard',
        rows: [
          { id: 1, frags: -3, deaths: 12, ping: 220 },
          { id: 2, frags: 20, deaths: 0, ping: 31 },
        ],
      },
      { type: 'notice', code: 'restarting', seconds: 2 },
      { type: 'ping', nonce: 65535 },
      snapshot(16, 40, 30),
      snapshot(0, 0, 0),
    ];
    for (const m of msgs) expect(decodeServer(encodeServer(m))).toEqual(m);
    expect(encodeServer(msgs[0]).length).toBe(13);
    expect(encodeServer(msgs[1]).length).toBe(9 + 9);
    expect(encodeServer(msgs[2]).length).toBe(3);
    expect(encodeServer(msgs[3]).length).toBe(2 + 14);
  });

  it('keeps a snapshot of 16 players, 40 props and 5 events within 800 B', () => {
    expect(encodeServer(snapshot(16, 40, 5)).length).toBeLessThanOrEqual(800);
  });

  it('patches the shared body per client', () => {
    const msg = snapshot(4, 3, 2);
    const w = new Writer(64);
    const shared = encodeSnapshotShared(msg, w).slice();
    const a = { ...self(), health: 5 };
    const out = patchSnapshot(shared, 77, a, new Uint8Array(2048));
    expect(decodeServer(out)).toEqual({ ...msg, ackSeq: 77, self: a });
    const b = {
      ...self(),
      gauss: { phase: 0 as const, charge: 0, readyIn: 0, ammo: 100, regenIn: 0 },
      pushed: false,
      alive: false,
    };
    expect(decodeServer(patchSnapshot(shared, 78, b, new Uint8Array(shared.length)))).toEqual({
      ...msg,
      ackSeq: 78,
      self: b,
    });
  });

  it('refuses a presence with an unsafe login', () => {
    expect(() =>
      encodeServer({
        type: 'presence',
        id: 1,
        joined: true,
        githubId: 1,
        hair: 0,
        login: '<img src=x>',
      }),
    ).toThrow(ProtocolError);
    const buf = encodeServer({
      type: 'presence',
      id: 1,
      joined: true,
      githubId: 1,
      hair: 0,
      login: 'abc',
    }).slice();
    buf[9] = 0x3c;
    expect(() => decodeServer(buf)).toThrow(ProtocolError);
    expect(() => decodeServer(encodeServer({ type: 'ping', nonce: 1 }).slice(0, 2))).toThrow(
      ProtocolError,
    );
  });
});

describe('quantisers', () => {
  it('rounds positions within 1/128 m', () => {
    for (let i = 0; i < 1000; i++) {
      const m = rand() * 1000 - 500;
      expect(Math.abs(dequantPos(quantPos(m)) - m)).toBeLessThanOrEqual(1 / 128 + 1e-12);
    }
  });

  it('wraps yaw and clamps pitch', () => {
    expect(quantYaw(-Math.PI / 2)).toBe(quantYaw((3 * Math.PI) / 2));
    expect(quantYaw(2 * Math.PI)).toBe(0);
    expect(dequantPitch(quantPitch(3))).toBeCloseTo(Math.PI / 2, 4);
    for (let i = 0; i < 100; i++) {
      const y = rand() * 2 * Math.PI;
      expect(Math.abs(dequantYaw(quantYaw(y)) - y)).toBeLessThan(1e-4);
    }
  });

  it('packs quaternions within 0.005 per component', () => {
    const out: [number, number, number, number] = [0, 0, 0, 0];
    for (let i = 0; i < 2000; i++) {
      const raw = [rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5];
      const n = Math.hypot(...raw);
      const q = raw.map((v) => v / n) as [number, number, number, number];
      unpackQuat(packQuat(q), out);
      const sign = Math.sign(q.reduce((a, v, k) => a + v * out[k], 0)) || 1;
      for (let k = 0; k < 4; k++) expect(Math.abs(out[k] * sign - q[k])).toBeLessThan(0.005);
    }
  });

  it('compares u16 sequence numbers across the wrap', () => {
    expect(seqNewer(1, 0)).toBe(true);
    expect(seqNewer(0, 65535)).toBe(true);
    expect(seqNewer(65535, 0)).toBe(false);
    expect(seqNewer(5, 5)).toBe(false);
  });
});
