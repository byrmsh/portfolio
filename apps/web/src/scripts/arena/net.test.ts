import { Close } from '@portfolio/arena-core';
import { describe, expect, it } from 'vitest';
import { OFFLINE, shouldRetry } from './net';

describe('shouldRetry', () => {
  it('retries 1006 and 1012 with backoff until 60 s', () => {
    for (const code of [1006, 1012]) {
      expect(shouldRetry(code, 0)).toBe(500);
      expect(shouldRetry(code, 600)).toBe(1000);
      expect(shouldRetry(code, 2000)).toBe(2000);
      expect(shouldRetry(code, 4000)).toBe(4000);
      expect(shouldRetry(code, 8000)).toBe(8000);
      expect(shouldRetry(code, 59_000)).toBe(8000);
      expect(shouldRetry(code, 60_000)).toBeNull();
    }
  });

  it('retries offline and a 4003 the caller found to be a rollout', () => {
    expect(shouldRetry(OFFLINE, 0)).toBe(500);
    expect(shouldRetry(Close.Mismatch, 0)).toBe(500);
  });

  it('never retries a ban or the other application closes', () => {
    for (const code of [4000, 4001, 4002, 4004, 4005, 4006, 4007, 4008, 4009, 1000])
      expect(shouldRetry(code, 0)).toBeNull();
  });
});
