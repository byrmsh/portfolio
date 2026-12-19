// One owner for everything a 3D session allocates: GPU resources, DOM
// listeners (through `signal`), animation frames and teardown callbacks.
// `dispose()` releases them in reverse order, so a session can be entered
// and left any number of times without leaking.

export interface Disposable {
  dispose(): void;
}

export class Disposer {
  private readonly controller = new AbortController();
  private readonly items: (() => void)[] = [];
  private disposed = false;

  /** Pass as `{ signal }` to addEventListener; aborted on dispose. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Disposes `item` with the session. A texture drawn from a canvas also has
   * that canvas freed (width = height = 0), uploaded to the GPU or not.
   */
  track<T extends Disposable>(item: T): T {
    this.items.push(() => {
      item.dispose();
      const image: unknown = (item as { image?: unknown }).image;
      if (image instanceof HTMLCanvasElement) image.width = image.height = 0;
    });
    return item;
  }

  add(teardown: () => void) {
    this.items.push(teardown);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.abort();
    for (const teardown of this.items.reverse()) {
      try {
        teardown();
      } catch {
        // Keep releasing the rest.
      }
    }
    this.items.length = 0;
  }
}
