// Time for the arena. The server reads time only through a Clock, so the tests
// can drive every tick, timeout and token bucket with a manual one.

export interface Clock {
  /** Epoch milliseconds (fractional on the real clock). */
  now(): number;
  /** Calls fn every ms; returns a function that stops it. */
  every(ms: number, fn: () => void): () => void;
  /** Calls fn once after ms; returns a function that cancels it. */
  after(ms: number, fn: () => void): () => void;
}

/** Wall time. every() keeps a drift-free schedule and skips ahead after a long stall instead of running a burst of late calls. */
export class RealClock implements Clock {
  now(): number {
    return performance.timeOrigin + performance.now();
  }

  every(ms: number, fn: () => void): () => void {
    let next = this.now() + ms;
    let timer: NodeJS.Timeout;
    let stopped = false;
    const loop = () => {
      if (stopped) return;
      const now = this.now();
      if (now - next > ms * 5) next = now;
      try {
        fn();
      } catch (err) {
        console.error('clock callback failed', err);
      }
      next += ms;
      if (!stopped) timer = setTimeout(loop, Math.max(0, next - this.now()));
    };
    timer = setTimeout(loop, ms);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  after(ms: number, fn: () => void): () => void {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  }
}

interface Timer {
  id: number;
  at: number;
  period: number;
  fn: () => void;
}

/** Test time: nothing happens until advance(). Timers due at the same moment run in creation order. */
export class ManualClock implements Clock {
  private t: number;
  private timers: Timer[] = [];
  private nextId = 0;

  constructor(start = Date.UTC(2026, 0, 1)) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  every(ms: number, fn: () => void): () => void {
    return this.add(ms, ms, fn);
  }

  after(ms: number, fn: () => void): () => void {
    return this.add(ms, 0, fn);
  }

  private add(ms: number, period: number, fn: () => void): () => void {
    const timer: Timer = { id: this.nextId++, at: this.t + ms, period, fn };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((x) => x !== timer);
    };
  }

  /** Moves time forward by ms, running every timer that falls due on the way. */
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      let due: Timer | null = null;
      for (const timer of this.timers) {
        if (timer.at > end + 1e-6) continue;
        if (
          !due ||
          timer.at < due.at - 1e-9 ||
          (Math.abs(timer.at - due.at) <= 1e-9 && timer.id < due.id)
        )
          due = timer;
      }
      if (!due) break;
      this.t = Math.max(this.t, due.at);
      if (due.period > 0) due.at += due.period;
      else this.timers = this.timers.filter((x) => x !== due);
      due.fn();
    }
    this.t = end;
  }
}
