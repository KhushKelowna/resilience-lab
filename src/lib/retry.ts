import { type Clock, sleep } from "./clock.ts";
import type { Random } from "./random.ts";

export interface RetryOptions {
  attempts: number;
  /** The wait before the second attempt. It doubles each time. 0 retries at once. */
  waitMs: number;
  shouldRetry: (error: unknown) => boolean;
}

/** Tries a call again when it fails. Waits vary by up to half, so callers do not all return together (REQ-PROT-002). */
export async function withRetry<T>(
  clock: Clock,
  random: Random,
  options: RetryOptions,
  call: (attempt: number) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call(attempt);
    } catch (error) {
      if (attempt >= options.attempts || !options.shouldRetry(error)) throw error;
      if (options.waitMs > 0) await sleep(clock, options.waitMs * 2 ** (attempt - 1) * (0.5 + random() / 2));
    }
  }
}
