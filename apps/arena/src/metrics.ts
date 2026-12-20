// Prometheus metrics of plan section 10.3, on a registry per arena instance so
// the tests can start several servers in one process.

import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

export type Metrics = ReturnType<typeof createMetrics>;

export function createMetrics(opts: { defaults?: boolean } = {}) {
  const registry = new Registry();
  if (opts.defaults) collectDefaultMetrics({ register: registry });
  const registers = [registry];
  return {
    registry,
    connections: new Gauge({
      name: 'arena_connections',
      help: 'Open sockets by state (auth: upgraded, waiting for the session read and HELLO; joined: in the room).',
      labelNames: ['state'] as const,
      registers,
    }),
    players: new Gauge({
      name: 'arena_players',
      help: 'Players in the room, bots included.',
      registers,
    }),
    tickDuration: new Histogram({
      name: 'arena_tick_duration_seconds',
      help: 'Time spent in one simulation tick.',
      buckets: [0.0005, 0.001, 0.002, 0.003, 0.005, 0.01, 0.02, 0.05],
      registers,
    }),
    tickOverruns: new Counter({
      name: 'arena_tick_overruns_total',
      help: 'Ticks that started more than 33 ms after the previous one.',
      registers,
    }),
    messages: new Counter({
      name: 'arena_messages_total',
      help: 'WebSocket messages by direction and type.',
      labelNames: ['dir', 'type'] as const,
      registers,
    }),
    bytes: new Counter({
      name: 'arena_bytes_total',
      help: 'WebSocket payload bytes by direction and type.',
      labelNames: ['dir', 'type'] as const,
      registers,
    }),
    rtt: new Histogram({
      name: 'arena_rtt_seconds',
      help: 'Round trip of PING and PONG.',
      buckets: [0.01, 0.025, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 1],
      registers,
    }),
    rejects: new Counter({
      name: 'arena_rejects_total',
      help: 'Upgrades refused with plain HTTP, by reason.',
      labelNames: ['reason'] as const,
      registers,
    }),
    closes: new Counter({
      name: 'arena_closes_total',
      help: 'Socket closes by WebSocket close code.',
      labelNames: ['code'] as const,
      registers,
    }),
    upgradeDuration: new Histogram({
      name: 'arena_upgrade_duration_seconds',
      help: 'From the upgrade request to the session admitted and ready for HELLO.',
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 1],
      registers,
    }),
  };
}
