import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('reads the chart environment', () => {
    const c = loadConfig({
      PORT: '3100',
      METRICS_PORT: '3101',
      REDIS_URL: 'redis://db-service:6379/0',
      ARENA_ALLOWED_ORIGIN: 'https://bayram.sh',
      ARENA_SESSION_COOKIE: '__Host-arena_sid',
      ARENA_ENABLED: 'admin',
      ARENA_MAX_PLAYERS: '16',
      ARENA_MIN_ACCOUNT_AGE_DAYS: '30',
      ARENA_ADMIN_GITHUB_IDS: '48856944, 1',
    });
    expect(c).toMatchObject({ port: 3100, mode: 'admin', maxPlayers: 16, testMode: false });
    expect([...c.admins]).toEqual([48856944, 1]);
  });

  it('defaults to dark', () => {
    expect(loadConfig({}).mode).toBe('0');
  });

  it('rejects bad values', () => {
    expect(() => loadConfig({ ARENA_ENABLED: 'yes' })).toThrow();
    expect(() => loadConfig({ ARENA_MAX_PLAYERS: '17' })).toThrow();
    expect(() => loadConfig({ ARENA_ADMIN_GITHUB_IDS: 'byrmsh' })).toThrow();
  });

  it('refuses test mode in production and off loopback', () => {
    expect(() =>
      loadConfig({ ARENA_TEST_MODE: '1', NODE_ENV: 'production', HOST: '127.0.0.1' }),
    ).toThrow(/production/);
    expect(() => loadConfig({ ARENA_TEST_MODE: '1', HOST: '0.0.0.0' })).toThrow(/loopback/);
    expect(loadConfig({ ARENA_TEST_MODE: '1', HOST: '127.0.0.1' }).testMode).toBe(true);
  });
});
