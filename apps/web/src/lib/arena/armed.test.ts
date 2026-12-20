import { describe, expect, it } from 'vitest';
import {
  ARMED_KEY,
  crowbarStep,
  initialCrowbar,
  readArmed,
  showArmed,
  writeArmed,
  type CrowbarEvent,
  type CrowbarState,
} from './armed';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

const broken = () => {
  throw new DOMException('denied', 'SecurityError');
};

describe('crowbarStep', () => {
  const cases: [CrowbarState, CrowbarEvent, CrowbarState, string][] = [
    ['locked', 'toggle', 'locked', 'prompt'],
    ['locked', 'give', 'locked', 'none'],
    ['locked', 'take', 'locked', 'none'],
    ['slot', 'toggle', 'given', 'arm'],
    ['slot', 'give', 'given', 'arm'],
    ['slot', 'take', 'slot', 'none'],
    ['given', 'toggle', 'slot', 'disarm'],
    ['given', 'take', 'slot', 'disarm'],
    ['given', 'give', 'given', 'none'],
  ];
  it.each(cases)('%s + %s goes to %s with %s', (state, event, next, action) => {
    expect(crowbarStep(state, event)).toEqual({ state: next, action });
  });
});

describe('initialCrowbar', () => {
  it('is locked when signed out, even if the tab remembers an armed figure', () => {
    expect(initialCrowbar(false, true)).toBe('locked');
    expect(initialCrowbar(false, false)).toBe('locked');
  });
  it('follows the tab when signed in, and never arms by itself', () => {
    expect(initialCrowbar(true, true)).toBe('given');
    expect(initialCrowbar(true, false)).toBe('slot');
  });
});

describe('armed storage', () => {
  it('round-trips through storage', () => {
    const s = memory();
    expect(readArmed(() => s)).toBe(false);
    expect(writeArmed(() => s, true)).toBe(true);
    expect(s.data.get(ARMED_KEY)).toBe('1');
    expect(readArmed(() => s)).toBe(true);
    expect(writeArmed(() => s, false)).toBe(true);
    expect(s.data.has(ARMED_KEY)).toBe(false);
  });

  it('tolerates storage that throws on access or on use', () => {
    expect(readArmed(broken)).toBe(false);
    expect(writeArmed(broken, true)).toBe(false);
    const full = { ...memory(), setItem: broken, getItem: broken };
    expect(readArmed(() => full)).toBe(false);
    expect(writeArmed(() => full, true)).toBe(false);
  });
});

describe('showArmed', () => {
  function el(attrs: Record<string, string> = {}) {
    const a = new Map(Object.entries(attrs));
    return {
      a,
      getAttribute: (k: string) => a.get(k) ?? null,
      setAttribute: (k: string, v: string) => void a.set(k, v),
      toggleAttribute: (k: string, on: boolean) => (on ? a.set(k, '') : a.delete(k), on),
    } as unknown as Element & { a: Map<string, string> };
  }
  it('sets the pose, the pressed state and the label', () => {
    const figure = el();
    const crowbar = el({ 'data-label-give': 'Give', 'data-label-take': 'Take' });
    showArmed(figure, crowbar, true);
    expect(figure.a.has('data-crowbar')).toBe(true);
    expect(crowbar.a.get('aria-pressed')).toBe('true');
    expect(crowbar.a.get('aria-label')).toBe('Take');
    showArmed(figure, crowbar, false);
    expect(figure.a.has('data-crowbar')).toBe(false);
    expect(crowbar.a.get('aria-pressed')).toBe('false');
    expect(crowbar.a.get('title')).toBe('Give');
  });

  it('swaps the figure between its street and arena labels', () => {
    const figure = el({ 'data-label-give': 'Explore', 'data-label-take': 'Join the arena' });
    const crowbar = el();
    showArmed(figure, crowbar, true);
    expect(figure.a.get('aria-label')).toBe('Join the arena');
    showArmed(figure, crowbar, false);
    expect(figure.a.get('title')).toBe('Explore');
  });
});
