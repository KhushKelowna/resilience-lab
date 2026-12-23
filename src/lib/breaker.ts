import type { Clock } from "./clock.ts";
import { CircuitOpen, Declined } from "./errors.ts";

export interface BreakerOptions {
  /** How many recent calls are remembered. */
  window: number;
  /** The breaker opens when this many of them failed. */
  failures: number;
  /** How long it stays open before one trial call is let through. */
  pauseMs: number;
}

export type BreakerState = "closed" | "open" | "trial";

/** Stops calling a service that keeps failing, then tries one call to see if it is back (REQ-PROT-003). */
export class CircuitBreaker {
  #recent: boolean[] = [];
  #openedAt: number | null = null;
  #trialRunning = false;
  readonly #clock: Clock;
  readonly #options: BreakerOptions;

  constructor(clock: Clock, options: BreakerOptions) {
    this.#clock = clock;
    this.#options = options;
  }

  get state(): BreakerState {
    if (this.#openedAt === null) return "closed";
    return this.#clock.now() - this.#openedAt >= this.#options.pauseMs ? "trial" : "open";
  }

  async run<T>(call: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === "open" || (state === "trial" && this.#trialRunning)) throw new CircuitOpen();
    const isTrial = state === "trial";
    if (isTrial) this.#trialRunning = true;
    try {
      const result = await call();
      this.#record(true, isTrial);
      return result;
    } catch (error) {
      // A clear "no" is an answer: the service works.
      this.#record(error instanceof Declined, isTrial);
      throw error;
    }
  }

  #record(success: boolean, isTrial: boolean): void {
    if (isTrial) {
      this.#trialRunning = false;
      this.#recent = [];
      this.#openedAt = success ? null : this.#clock.now();
      return;
    }
    // A call that started before the breaker opened says nothing new.
    if (this.#openedAt !== null) return;
    this.#recent.push(success);
    if (this.#recent.length > this.#options.window) this.#recent.shift();
    if (this.#recent.filter((ok) => !ok).length >= this.#options.failures) {
      this.#recent = [];
      this.#openedAt = this.#clock.now();
    }
  }
}
