// Mouse buttons between 30 Hz input samples, pure so vitest runs it in node.

import type { View } from './look';

/**
 * Holds mouse buttons between input samples. A button pressed and let go
 * between two samples (a tap shorter than one 33 ms tick) would never reach an
 * input if only the held state were sampled, so a press is latched until the
 * next sample takes it, as Quake's kbutton_t keeps an "impulse down" bit until
 * the next command is built (cl_input.c, CL_SendMove).
 *
 * It also keeps the view at the first press since the last sample: during a
 * flick the crosshair moves on for up to a tick after the click, and the
 * input that carries the press should aim where the player clicked, as
 * Counter-Strike 2's sub-tick input records the view angle at the moment of
 * the shot rather than at the next tick.
 */
export class PressLatch {
  private held = 0;
  private fresh = 0;
  private aim: View | null = null;

  /** `bit` went down with the view at `view`. */
  down(bit: number, view?: View): void {
    if (!(this.held & bit)) {
      this.fresh |= bit;
      if (bit && view && !this.aim) this.aim = { yaw: view.yaw, pitch: view.pitch };
    }
    this.held |= bit;
  }

  up(bit: number): void {
    this.held &= ~bit;
  }

  clear(): void {
    this.held = this.fresh = 0;
    this.aim = null;
  }

  /**
   * The buttons for this sample (those held now, and those pressed since the
   * last sample) and the view at the first of those presses, or null with none.
   */
  take(): { buttons: number; aim: View | null } {
    const r = { buttons: this.held | this.fresh, aim: this.aim };
    this.fresh = 0;
    this.aim = null;
    return r;
  }
}
