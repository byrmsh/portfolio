import { describe, expect, it } from 'vitest';
import { shortLogin, sortScore } from './score';

const row = (login: string, frags: number, deaths: number, me = false) => ({
  login,
  frags,
  deaths,
  me,
});

describe('sortScore', () => {
  it('sorts by frags descending', () => {
    const out = sortScore([row('a', 1, 0), row('b', 5, 0), row('c', -2, 0)]);
    expect(out.map((r) => r.login)).toEqual(['b', 'a', 'c']);
  });

  it('breaks frag ties by fewer deaths', () => {
    const out = sortScore([row('a', 3, 4), row('b', 3, 1), row('c', 3, 2)]);
    expect(out.map((r) => r.login)).toEqual(['b', 'c', 'a']);
  });

  it('breaks full ties by join order', () => {
    const out = sortScore([row('first', 2, 2), row('second', 2, 2), row('third', 2, 2)]);
    expect(out.map((r) => r.login)).toEqual(['first', 'second', 'third']);
  });

  it('keeps the own row flag and does not mutate the input', () => {
    const input = [row('a', 0, 0), row('me', 9, 0, true)];
    const out = sortScore(input);
    expect(out[0]).toBe(input[1]);
    expect(out[0].me).toBe(true);
    expect(input[0].login).toBe('a');
  });
});

describe('shortLogin', () => {
  it('leaves 16 characters alone', () => {
    expect(shortLogin('abcdefghijklmnop')).toBe('abcdefghijklmnop');
  });

  it('cuts longer logins to 16 with an ellipsis', () => {
    const out = shortLogin('abcdefghijklmnopqrstuvwxyz');
    expect(Array.from(out)).toHaveLength(16);
    expect(out.endsWith('…')).toBe(true);
  });
});
