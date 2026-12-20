// The arena process: config from the environment, Dragonfly, two HTTP
// servers, and the SIGTERM drain (NOTICE, 1012 after 2 s, exit by 10 s).

import { createArena } from './arena.ts';
import { RealClock } from './clock.ts';
import { loadConfig } from './config.ts';
import { RedisKv } from './kv.ts';
import { createMetrics } from './metrics.ts';

const EXIT_BY_MS = 10_000;

async function main(): Promise<void> {
  const config = loadConfig();
  const kv = new RedisKv(config.redisUrl);
  const arena = createArena({
    config,
    kv,
    clock: new RealClock(),
    metrics: createMetrics({ defaults: true }),
  });
  const { port, metricsPort } = await arena.listen();
  arena.start();
  console.log(
    `arena listening on ${config.host}:${port} (metrics ${metricsPort}), mode ${config.mode}${config.testMode ? ', test mode' : ''}`,
  );

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: draining`);
    setTimeout(() => process.exit(0), EXIT_BY_MS).unref();
    void arena
      .drain()
      .then(() => arena.close())
      .then(() => kv.close())
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
