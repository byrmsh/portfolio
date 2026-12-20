import { describe, expect, it } from 'vitest';
import { clientOf, createLimiter } from './limit';

describe('createLimiter', () => {
  it('allows a burst, then refuses with the wait until the next request', () => {
    const take = createLimiter({ burst: 3, refillSeconds: 10 });
    expect([take('a', 0), take('a', 0), take('a', 0)].every((t) => t.ok)).toBe(true);
    expect(take('a', 0)).toEqual({ ok: false, retryAfter: 10 });
    expect(take('a', 4000)).toEqual({ ok: false, retryAfter: 6 });
  });

  it('refills over time, up to the burst', () => {
    const take = createLimiter({ burst: 2, refillSeconds: 1 });
    take('a', 0);
    take('a', 0);
    expect(take('a', 1000).ok).toBe(true);
    expect(take('a', 1000).ok).toBe(false);
    expect(take('a', 60_000).ok).toBe(true);
    expect(take('a', 60_000).ok).toBe(true);
    expect(take('a', 60_000).ok).toBe(false);
  });

  it('keeps clients apart', () => {
    const take = createLimiter({ burst: 1, refillSeconds: 60 });
    expect(take('a', 0).ok).toBe(true);
    expect(take('a', 0).ok).toBe(false);
    expect(take('b', 0).ok).toBe(true);
  });
});

describe('clientOf', () => {
  const req = (headers: Record<string, string>) => new Request('http://x/', { headers });

  it("prefers Cloudflare's client address", () => {
    expect(clientOf(req({ 'cf-connecting-ip': ' 203.0.113.7 ' }), () => '10.0.0.1')).toBe(
      '203.0.113.7',
    );
  });

  it('falls back to the socket address, or a shared bucket without one', () => {
    expect(clientOf(req({}), () => '10.0.0.1')).toBe('10.0.0.1');
    expect(
      clientOf(req({}), () => {
        throw new Error('no address');
      }),
    ).toBe('unknown');
  });
});
