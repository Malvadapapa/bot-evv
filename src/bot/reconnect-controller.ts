export const DEFAULT_BACKOFF_DELAYS_MS = [2000, 5000, 15000, 30000, 60000];

export interface ReconnectControllerOptions {
  delaysMs?: number[];
  jitterRatio?: number;
}

export interface ReconnectState {
  attempt: number;
  isScheduled: boolean;
  nextRetryAt: number | null;
}

export class ReconnectController {
  private readonly delaysMs: number[];
  private readonly jitterRatio: number;
  private attempt = 0;
  private timer: NodeJS.Timeout | null = null;
  private nextRetryAt: number | null = null;

  constructor(options: ReconnectControllerOptions = {}) {
    this.delaysMs =
      options.delaysMs && options.delaysMs.length > 0
        ? options.delaysMs
        : DEFAULT_BACKOFF_DELAYS_MS;
    this.jitterRatio = options.jitterRatio ?? 0.1;
  }

  /**
   * Computes the delay in ms for the current attempt index (capped at the last configured step).
   */
  public getNextDelayMs(attemptIndex: number = this.attempt): number {
    const idx = Math.min(Math.max(0, attemptIndex), this.delaysMs.length - 1);
    const base = this.delaysMs[idx];
    if (this.jitterRatio <= 0) return base;
    const jitter = (Math.random() * 2 - 1) * this.jitterRatio;
    return Math.max(100, Math.round(base * (1 + jitter)));
  }

  /**
   * Schedules a single reconnect attempt using a mutex so concurrent close events never spawn duplicate sockets.
   */
  public schedule(fn: () => void | Promise<void>): {
    scheduled: boolean;
    delayMs: number;
    attempt: number;
  } {
    if (this.timer) {
      return {
        scheduled: false,
        delayMs: this.nextRetryAt ? Math.max(0, this.nextRetryAt - Date.now()) : 0,
        attempt: this.attempt
      };
    }

    const delayMs = this.getNextDelayMs(this.attempt);
    const currentAttempt = this.attempt + 1;
    this.attempt = currentAttempt;
    this.nextRetryAt = Date.now() + delayMs;

    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextRetryAt = null;
      Promise.resolve(fn()).catch((err) => {
        console.error('❌ [ReconnectController] Error en intento de reconexión:', err?.message || err);
      });
    }, delayMs);

    return {
      scheduled: true,
      delayMs,
      attempt: currentAttempt
    };
  }

  /**
   * Cancels any pending retry and resets attempt counter to 0 (call on connection === 'open').
   */
  public reset(): void {
    this.cancel();
    this.attempt = 0;
  }

  /**
   * Cancels any pending retry timer without resetting the attempt counter.
   */
  public cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextRetryAt = null;
  }

  public getState(): ReconnectState {
    return {
      attempt: this.attempt,
      isScheduled: this.timer !== null,
      nextRetryAt: this.nextRetryAt
    };
  }
}
