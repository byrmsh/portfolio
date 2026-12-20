// Mouse buttons between 30 Hz input samples, pure so vitest runs it in node.

/**
 * Holds mouse buttons between input samples. A button pressed and let go
 * between two samples (a tap shorter than one 33 ms tick) would never reach an
 * input if only the held state were sampled, so a press is latched until the
 * next sample takes it, as Quake's kbutton_t keeps an "impulse down" bit until
 * the next command is built (cl_input.c, CL_SendMove).
 */
export class PressLatch {
  private held = 0;
  private fresh = 0;

  down(bit: number): void {
    if (!(this.held & bit)) this.fresh |= bit;
    this.held |= bit;
  }

  up(bit: number): void {
    this.held &= ~bit;
  }

  clear(): void {
    this.held = this.fresh = 0;
  }

  /** The buttons for this sample: those held now, and those pressed since the last sample. */
  take(): number {
    const b = this.held | this.fresh;
    this.fresh = 0;
    return b;
  }
}
